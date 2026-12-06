// Background sync: sends queued writes to the proxy, one at a time (well under
// Airtable's 5 req/s even before the proxy's own throttle), retries with
// backoff, and survives Safari restarts by keeping the queue in IndexedDB.
import { markPatch } from '../domain/attendanceMark';
import { signal, computed } from '@preact/signals';
import { get, set, del } from 'idb-keyval';
import { durableDel, durableGet, durableSet } from '../platform/durable';
import { beacon } from '../platform/beacon';
import { abortSend, alreadySent, beginSend, emptyLedger, finishSend, isAppendOp, recoverQueue, UNCONFIRMED_MESSAGE, type SendLedger } from './ledger';
import { withSendLock } from './sendLock';
import { auditQueued, auditResult, auditRetry, configureAudit, loadAudit } from '../platform/auditLog';
import { describeOp, fallbackName } from './auditDescribe';
import { api, ApiError, NetworkError, type Attachment, type AuthSession, type RosterRow, type TimeEntry } from '../api';
import { testTools } from '../testTools';
import {
  backoffMs,
  completeEntry,
  enqueueOp,
  opKey,
  nextDue,
  syncRetryInfo,
  syncStatus,
  type QueueCoach,
  type QueueEntry,
  type QueueOp,
} from './queue';

// Scoped by gym so a multi-gym build never mixes queues.
const QUEUE_KEY = `sync:${api.gymId}:queue:v1`;
const BLOB_PREFIX = `sync:${api.gymId}:blob:`;
// Platform (never double-write): what this iPad already sent; see ledger.ts.
const LEDGER_KEY = `sync:${api.gymId}:ledger:v1`;
const LOCK_NAME = `mima-sync-${api.gymId}`;
/** A NetworkError faster than this means the request never left the iPad (no wifi), so an append is safe to resend. */
let FAST_FAIL_MS = 3000;
/** Tests shorten the fast-fail window. */
export function setFastFailMs(ms: number) {
  FAST_FAIL_MS = ms;
}
/** Safety timeout around any single queued write so a hung request never stalls the queue forever. */
let SEND_TIMEOUT_MS = 15_000;
const UPLOAD_SEND_TIMEOUT_MS = 65_000;
/** Tests shorten the per-send timeout. */
export function setSendTimeoutMs(ms: number) {
  SEND_TIMEOUT_MS = ms;
}
let computeBackoff: (attempts: number) => number = backoffMs;
/** Tests shorten or customize the retry backoff schedule. */
export function setBackoffFn(fn: ((attempts: number) => number) | null) {
  computeBackoff = fn ?? backoffMs;
}
const MIN_SPACING_MS = 220;
const MAX_SERVER_RETRIES = 3;

export const queue = signal<QueueEntry[]>([]);
const signedInQueueCoach = signal<QueueCoach | undefined>(undefined);
let queueCoachSession: AuthSession | undefined;
export function setQueueCoach(coach?: QueueCoach, session?: AuthSession) {
  queueCoachSession = session;
  signedInQueueCoach.value = coach;
}
export const heldCoachWrites = computed(() => {
  const groups = new Map<string, { key: string; name: string; marks: number; changes: number }>();
  for (const entry of queue.value) {
    const coach = entry.coach;
    if (!coach || canSendEntry(entry)) continue;
    const group = groups.get(coach.key) ?? { ...coach, marks: 0, changes: 0 };
    if (entry.op.kind === 'mark' || entry.op.kind === 'present') group.marks++;
    else group.changes++;
    groups.set(coach.key, group);
  }
  return [...groups.values()];
});
export const browserOnline = signal<boolean>(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
export const isOnline = computed(() => browserOnline.value && !testTools.value.offline);
export const status = computed(() => syncStatus(queue.value, isOnline.value));
export const retryInfo = computed(() => syncRetryInfo(queue.value.filter(canSendEntry)));
export const sending = signal<boolean>(false);

export interface SyncHandlers {
  onRowSaved(row: RosterRow): void;
  onPhotoSaved(studentId: string, attachment: Attachment, requestId: string): void;
  onDropped(op: QueueOp, message: string): void;
  onSuggestionSaved?(requestId: string): void;
  onTimeEntrySaved?(entry: TimeEntry): void;
}

let handlers: SyncHandlers | null = null;
let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let loaded = false;
let lastWakeAt = 0;

function onWindowOnline() {
  browserOnline.value = true;
  wakeAll();
}

function onWindowOffline() {
  browserOnline.value = false;
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    if (typeof navigator === 'undefined' || navigator.onLine !== false) browserOnline.value = true;
    wakeAll();
  }
}

function onPageShow() {
  if (typeof navigator === 'undefined' || navigator.onLine !== false) browserOnline.value = true;
  wakeAll();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Platform phase 2: local write log (never sent anywhere). The store tells us the student's name for an op.
configureAudit({ gymId: api.gymId });
let auditNamer: (op: QueueOp) => string | null = () => null;
// Gemini H1 (v1.14.43): a planned-date mark needs the coach session on the server. The store hands us the current coach
// session token (null when none / expired); it is read at send time, so a wait for the coach PIN never loses the tap.
let coachTokenOf: () => string | null = () => null;
export function setCoachTokenProvider(fn: () => string | null) {
  coachTokenOf = fn;
}
function currentCoachToken(entry: QueueEntry): string | undefined {
  if (entry.coach) {
    return queueCoachSession && queueCoachSession.expiresAt > Date.now() ? queueCoachSession.token : undefined;
  }
  try {
    return coachTokenOf() || undefined;
  } catch {
    return undefined;
  }
}
export function setAuditNamer(fn: (op: QueueOp) => string | null) {
  auditNamer = fn;
}
function auditName(op: QueueOp): string {
  try {
    return auditNamer(op) || fallbackName(op);
  } catch {
    return fallbackName(op);
  }
}

async function persist() {
  // Platform: IndexedDB + a localStorage mirror (older Safari can lose or refuse IndexedDB), newest copy wins on load.
  await durableSet(QUEUE_KEY, queue.value).catch(() => false);
}

let ledger: SendLedger = emptyLedger();
async function loadLedger(): Promise<SendLedger> {
  const r = await durableGet<SendLedger>(LEDGER_KEY).catch(() => ({ value: undefined }));
  const v = r.value;
  ledger = v && typeof v === 'object' && v.sent && v.inflight ? v : emptyLedger();
  return ledger;
}
async function saveLedger(l: SendLedger) {
  ledger = l;
  await durableSet(LEDGER_KEY, l).catch(() => false);
}

export async function startSync(h: SyncHandlers) {
  handlers = h;
  void loadAudit();
  if (!loaded) {
    loaded = true;
    try {
      const saved = (await durableGet<QueueEntry[]>(QUEUE_KEY)).value;
      if (Array.isArray(saved) && saved.length) {
        // Marks and field edits that were mid-flight when Safari closed are simply sent again (they SET a value, so a
        // repeat is harmless). Appends (notes, photos, suggestions) that were mid-flight are parked for the coach, and
        // anything this iPad already sent is dropped (ledger.ts), so nothing is ever written twice.
        const rec = recoverQueue(saved, await loadLedger());
        if (rec.parked) beacon('queue_unconfirmed', `parked ${rec.parked}`);
        if (rec.dropped) beacon('queue_superseded', `dropped ${rec.dropped}`);
        queue.value = rec.entries.map((e) => ({ ...e, nextAttemptAt: 0 }));
        if (rec.parked || rec.dropped) await persist();
      }
    } catch {
      /* ignore */
    }
    window.addEventListener('online', onWindowOnline);
    window.addEventListener('offline', onWindowOffline);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  kick();
}

/** Tests only: remove timers and listeners and reset defaults cleanly. */
export function stopSyncForTests() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (loaded && typeof window !== 'undefined') {
    window.removeEventListener('online', onWindowOnline);
    window.removeEventListener('offline', onWindowOffline);
    window.removeEventListener('pageshow', onPageShow);
  }
  if (loaded && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }
  loaded = false;
  running = false;
  sending.value = false;
  handlers = null;
  lastWakeAt = 0;
  SEND_TIMEOUT_MS = 15_000;
  FAST_FAIL_MS = 3000;
  computeBackoff = backoffMs;
}

/** Platform phase 2: a send is running right now (never reload mid-send). */
export function isSending(): boolean {
  return running;
}
/** Platform phase 2: make sure the queue on disk matches memory (before an update reload). */
export async function persistQueue(): Promise<void> {
  await persist();
}

/** Re-check now (e.g., browser came online, tab became visible, or Test tools turned "offline" back off). */
export function wakeAll() {
  lastWakeAt = Date.now();
  if (!queue.value.some((e) => e.state === 'pending')) return;
  queue.value = queue.value.map((e) => (e.state === 'pending' ? { ...e, nextAttemptAt: 0 } : e));
  kick();
}

/** Called when a network read succeeds, proving wifi is up even if Safari missed an `online` event. */
export function reportOnline() {
  if (!browserOnline.peek()) browserOnline.value = true;
  if (queue.peek().some((e) => e.state === 'pending')) wakeAll();
}

export async function enqueue(op: QueueOp, blob?: Blob) {
  const coach = signedInQueueCoach.peek();
  const now = Date.now();
  if (op.kind === 'photo' && blob) {
    await set(BLOB_PREFIX + op.requestId, blob).catch(() => undefined);
    memoryBlobs.set(op.requestId, blob);
  }
  queue.value = enqueueOp(queue.value, op, now, undefined, coach);
  const added = queue.value.find((e) => e.key === opKey(op, coach));
  if (added) auditQueued(added.key, added.version, auditName(op), describeOp(op));
  await persist();
  kick();
}

// Fallback when IndexedDB can't hold the blob.
const memoryBlobs = new Map<string, Blob>();

export function retryErrors(rowId?: string) {
  queue.value = queue.value.map((e) => {
    if (e.state === 'error' && (!rowId || ('rowId' in e.op && e.op.rowId === rowId))) {
      auditRetry(e.key);
      return { ...e, state: 'pending', attempts: 0, nextAttemptAt: 0, error: undefined };
    }
    return e;
  });
  persist();
  kick();
}

/** Test tools: forget everything queued on this iPad. */
export async function clearQueue() {
  queue.value = [];
  await durableDel(QUEUE_KEY);
  await durableDel(LEDGER_KEY);
  ledger = emptyLedger();
}

export function discardEntry(key: string) {
  auditResult(key, null, 'dropped', 'Discarded on this iPad');
  queue.value = queue.value.filter((e) => e.key !== key);
  persist();
}

function update(key: string, fn: (e: QueueEntry) => QueueEntry) {
  queue.value = queue.value.map((e) => (e.key === key ? fn(e) : e));
}

let canSyncSession = () => true;
export function setSyncSessionCheck(check: () => boolean) {
  canSyncSession = check;
}

function canSendEntry(entry: QueueEntry): boolean {
  return !entry.coach || entry.coach.key === signedInQueueCoach.value?.key;
}

function schedule(minDelayMs = 50) {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!isOnline.value || !canSyncSession()) return;
  const pending = queue.value.filter((e) => e.state === 'pending' && canSendEntry(e));
  if (!pending.length) return;
  const soonest = Math.min(...pending.map((e) => e.nextAttemptAt));
  timer = setTimeout(kick, Math.max(minDelayMs, soonest - Date.now()));
}

export function kick() {
  if (running || !handlers) return;
  running = true;
  sending.value = true;
  let minDelay = 50;
  // Platform: only one copy of the app on this iPad sends at a time (sendLock.ts); the other just tries again later.
  withSendLock(LOCK_NAME, run)
    .then((ran) => {
      if (!ran) minDelay = 2000;
    })
    .catch(() => undefined)
    .finally(() => {
      running = false;
      sending.value = false;
      schedule(minDelay);
    });
}

async function send(entry: QueueEntry, isAborted: () => boolean): Promise<boolean | void> {
  const { op } = entry;
  switch (op.kind) {
    case 'present': {
      const row = await api.patchAttendance(op.rowId, { present: op.value }, currentCoachToken(entry));
      if (!isAborted()) handlers!.onRowSaved(row);
      return;
    }
    case 'mark': {
      const row = await api.patchAttendance(op.rowId, markPatch(op.value), currentCoachToken(entry));
      if (!isAborted()) handlers!.onRowSaved(row);
      return;
    }
    case 'field': {
      const row = await api.patchAttendance(op.rowId, { [op.field]: op.value });
      if (!isAborted()) handlers!.onRowSaved(row);
      return;
    }
    case 'coachNote': {
      const row = await api.patchAttendance(op.rowId, { recordCoachNote: op.value });
      if (!isAborted()) handlers!.onRowSaved(row);
      return;
    }
    case 'photo': {
      const blob = memoryBlobs.get(op.requestId) ?? (await get<Blob>(BLOB_PREFIX + op.requestId).catch(() => undefined));
      if (isAborted() || !canSyncSession() || !canSendEntry(entry)) return false;
      if (!blob) throw new ApiError(410, 'photo_missing', 'The photo file was lost before it could upload.');
      const att = await api.uploadPhoto(op.studentId, blob, op.filename, op.requestId);
      if (isAborted()) return;
      memoryBlobs.delete(op.requestId);
      await del(BLOB_PREFIX + op.requestId).catch(() => undefined);
      handlers!.onPhotoSaved(op.studentId, att, op.requestId);
      return;
    }
    case 'suggestion':
      await api.suggestEnrollment(op.request);
      if (!isAborted()) handlers!.onSuggestionSaved?.(op.requestId);
      return;
    case 'timeEntry': {
      const saved = await api.upsertTimeEntry(op.entry);
      if (!isAborted()) handlers!.onTimeEntrySaved?.(saved);
      return;
    }
  }
}

function sendWithTimeout(entry: QueueEntry): Promise<boolean | void> {
  const limit = entry.op.kind === 'photo' ? UPLOAD_SEND_TIMEOUT_MS : SEND_TIMEOUT_MS;
  let aborted = false;
  let t: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_res, rej) => {
    t = setTimeout(() => {
      aborted = true;
      rej(new NetworkError('Request timed out', true));
    }, limit);
  });
  const work = send(entry, () => aborted);
  work.catch(() => undefined);
  return Promise.race([work, timeout]).finally(() => {
    if (t) clearTimeout(t);
  });
}

async function run() {
  for (;;) {
    if (!isOnline.value || !canSyncSession()) return;
    const entry = nextDue(queue.value.filter(canSendEntry), Date.now());
    if (!entry) return;
    const sentVersion = entry.version;
    // Platform: another copy of the app may have sent this change already (re-read the shared ledger first).
    if (alreadySent(await loadLedger(), entry)) {
      queue.value = queue.value.filter((e) => !(e.key === entry.key && e.version === sentVersion));
      await persist();
      auditResult(entry.key, sentVersion, 'synced', 'Already sent by this iPad');
      beacon('queue_superseded', entry.op.kind);
      continue;
    }
    const append = isAppendOp(entry.op);
    if (append) await saveLedger(beginSend(ledger, entry));
    // The coach can switch while the ledger is loading or being saved.
    if (!canSyncSession() || !canSendEntry(entry)) {
      if (append) await saveLedger(abortSend(ledger, entry));
      continue;
    }
    const started = Date.now();
    try {
      if (await sendWithTimeout(entry) === false) {
        await saveLedger(abortSend(ledger, entry));
        continue;
      }
      await saveLedger(finishSend(ledger, entry, Date.now()));
      queue.value = completeEntry(queue.value, entry.key, sentVersion);
      await persist();
      auditResult(entry.key, sentVersion, 'synced');
    } catch (err) {
      // If a newer tap replaced this entry while the old request was in flight/hung, never punish the newer version.
      const current = queue.value.find((e) => e.key === entry.key);
      if (!current || current.version !== sentVersion) {
        if (append) await saveLedger(abortSend(ledger, entry));
        continue;
      }
      // An append that may have reached the server is never re-sent automatically: park it for the coach.
      const maybeArrived =
        append &&
        ((err instanceof NetworkError && (err.timedOut || Date.now() - started >= FAST_FAIL_MS)) || (err instanceof ApiError && err.status >= 500 && err.code !== 'session_lost'));
      if (maybeArrived) {
        update(entry.key, (e) => (e.version !== sentVersion ? e : { ...e, attempts: e.attempts + 1, state: 'error', error: UNCONFIRMED_MESSAGE }));
        await persist();
        auditResult(entry.key, sentVersion, 'failed', UNCONFIRMED_MESSAGE);
        beacon('queue_unconfirmed', entry.op.kind);
        continue;
      }
      if (append) await saveLedger(abortSend(ledger, entry));
      if (err instanceof NetworkError) {
        const retryNow = lastWakeAt > started;
        const nextAttempts = current.attempts + 1;
        const delay = retryNow ? 0 : computeBackoff(nextAttempts);
        update(entry.key, (e) =>
          e.version !== sentVersion
            ? e
            : { ...e, attempts: nextAttempts, nextAttemptAt: delay ? Date.now() + delay : 0, error: err.timedOut ? 'Timed out — retrying' : undefined },
        );
        await persist();
        if (retryNow) continue;
        return; // wait for backoff or the 'online' / 'visibilitychange' event
      }
      if (err instanceof ApiError && err.code === 'session_lost') {
        // v1.5.3: the server session ended (e.g. just after midnight HST). Keep the write exactly
        // as it is (no retry count, no error) and wait: signing in again calls wakeAll().
        update(entry.key, (e) => (e.version !== sentVersion ? e : { ...e, nextAttemptAt: Date.now() + 60_000 }));
        await persist();
        return;
      }
      if (err instanceof ApiError && err.code === 'no_coach_session') {
        // Gemini H1: a planned-date mark whose coach session ran out before it was sent. Keep it waiting (no red error
        // pill); the next coach PIN calls wakeAll() and it goes out then.
        update(entry.key, (e) => (e.version !== sentVersion ? e : { ...e, nextAttemptAt: Date.now() + 60_000 }));
        await persist();
        return;
      }
      if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
        queue.value = queue.value.filter((e) => !(e.key === entry.key && e.version === sentVersion));
        await persist();
        auditResult(entry.key, null, 'dropped', err.message);
        handlers!.onDropped(entry.op, err.message);
        continue;
      }
      const msg = err instanceof Error ? err.message : 'Could not save';
      const retryable = err instanceof ApiError ? err.retryable : true;
      update(entry.key, (e) =>
        e.version !== sentVersion
          ? e
          : retryable && e.attempts + 1 < MAX_SERVER_RETRIES
            ? { ...e, attempts: e.attempts + 1, nextAttemptAt: Date.now() + computeBackoff(e.attempts + 1), error: msg }
            : { ...e, attempts: e.attempts + 1, state: 'error', error: msg },
      );
      await persist();
      if (queue.value.find((e) => e.key === entry.key)?.state === 'error') auditResult(entry.key, sentVersion, 'failed', msg);
    }
    await sleep(MIN_SPACING_MS);
  }
}
