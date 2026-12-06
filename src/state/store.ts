import { COACH_HIDE_DETAIL } from '../domain/hideRow';
// App state (Preact signals) and the actions the UI calls.
import { markOf, nextMark, type AttendanceMark } from '../domain/attendanceMark';
import { signal, computed, effect } from '@preact/signals';
import { classDayCounts, classDayOpts, recordClassCount, setClassSchedule } from './classDays';
import { isClassDay, nextClassDay, openingDate, type DayDir } from '../domain/classDays';
import { del, get, set } from 'idb-keyval';
import {
  api,
  ApiError,
  NetworkError,
  BadResponseError,
  TEST_MODE,
  type Attachment,
  type AuthSession,
  type ClassTab,
  type EnrollmentSuggestionRequest,
  type RosterResponse,
  type RosterRow,
} from '../api';
import { gymConfig } from '../config/gymConfig';
import { v15 } from '../config/v15';
import { hstEndOfDay } from '../lib/hstDay';
import { dateMode, formatShortDay, todayInStudioTz, zonedTimeToMs, type DateMode } from '../domain/dates';
import { classTimeMinutes, sortedRoster, presentCount, upcomingClassId } from '../domain/roster';
import { clock } from '../lib/clock';
import { can, type Permission } from '../domain/permissions';
import { sha256Hex, randomId } from '../lib/sha256';
import { pendingPresent, pendingAbsent, pendingFields, errorRows, type FieldName, type QueueOp } from '../sync/queue';
import { enqueue, queue, startSync, isOnline, wakeAll, reportOnline, retryErrors, setAuditNamer, setCoachTokenProvider, setSyncSessionCheck, isSending } from '../sync/syncEngine';
import { setStaleReloadBlocker } from '../lib/staleChunk';
import { compressPhoto } from '../photos/compress';
import { primePhoto } from '../photos/photoCache';
import { config, APP_VERSION } from '../config';
import { isSuspiciousEmpty, loadCachedRoster, patchCachedRow, pruneRosterCache, saveRoster } from '../platform/rosterCache';
import { clearRosterRetry, maybePrefetch, reasonOf, rosterFreshness, scheduleRosterRetry } from '../platform/rosterHealth';
import { isRetryableLoadError } from '../platform/backoff';
import { beacon, uaSummary } from '../platform/beacon';
import { startPlatform } from '../platform';
import { auditDirect } from '../platform/auditLog';
import { addDays } from '../domain/dates';
import { showAdminReviewConfirm, inboxOpen, reviewItemId } from './inbox';
import { reviewerSession } from './review';
import { clearTrust, readTrust, saveTrust } from './trustStore';
import { clearOfflineCoachCopies, OFFLINE_STUDIO_MESSAGE, offlineCoachEnabled, offlineCoachPending, refreshOfflineCoachCopies, rememberOfflineCoachEnabled } from './offlineCoach';

const GYM = api.gymId;

// ---------- session / lock / PIN elevation ----------

/** The iPad's own session (studio passcode). */
export const deviceSession = signal<AuthSession | null>(null);
export const unlocked = computed(() => !!deviceSession.value);
/** Short-lived Coach or Admin elevation (4-digit PIN). */
export const elevation = signal<AuthSession | null>(null);

/**
 * v1.8.0 (Gabe, 17 Nov 2026): Coach mode ends after 5 minutes with no taps, never just because time passed since
 * the PIN. The server's coach session lasts 10 minutes, so while the coach is active (any tap in Coach mode) the
 * app renews it once it has under 6 minutes left (at most once a minute). Failures are quiet: the next coach-only
 * call simply asks for the PIN, as before.
 */
let lastRefreshAt = 0;
export async function maybeRefreshElevation(now = Date.now()): Promise<void> {
  const e = elevation.value;
  if (!e || e.role === 'device' || e.expiresAt <= now) return;
  if (e.expiresAt - now > 6 * 60_000 || now - lastRefreshAt < 60_000) return;
  lastRefreshAt = now;
  try {
    const next = await api.refreshCoachSession(e.token);
    if (elevation.value?.token === e.token && next?.token) {
      const { reviewer, ...coach } = next;
      elevation.value = coach;
      if (reviewer?.token) reviewerSession.value = reviewer; // v1.14.2: a phone's personal session is renewed with it
    }
  } catch {
    // keep the current one; it still works until it expires
  }
}
const LOCAL_VERIFIER_KEY = `auth:${GYM}:local-verifier`;

/** Gemini H1 (v1.14.43): the live coach/admin session token (X-Coach-Token) for planned-date marks, or null. */
export function currentCoachToken(now = Date.now()): string | null {
  const e = elevation.value;
  if (!e || (e.role !== 'coach' && e.role !== 'admin') || e.expiresAt <= now || !e.token || e.token === 'offline') return null;
  return e.token;
}

/** Planned (future) marks go up to this many days ahead; the server refuses later dates (PLANNED_MARK_DAYS). */
export const PLANNED_MARK_DAYS = 31;

export function currentRole(): AuthSession['role'] | null {
  const e = elevation.value;
  if (e && e.expiresAt > Date.now()) return e.role;
  return deviceSession.value?.role ?? null;
}

/** Studio passcode. The proxy checks it; after one online unlock a salted hash lets the iPad unlock offline. */
/** v1.14: run at every online sign-in (App sets it: a waiting new version is applied with no prompt). */
let signInHook: (() => void) | null = null;
export function setSignInHook(fn: (() => void) | null) {
  signInHook = fn;
}
/** v1.14.25: the coach login (state/coachLogin.ts) runs the same sign-in hook as the passcode (apply a waiting update). */
export function runSignInHook() {
  try {
    signInHook?.();
  } catch {
    /* never block sign-in */
  }
}

// ---------- v1.14.13 (Gabe: "tired of entering codes"): trusted devices ----------
// The studio passcode is asked ONCE per device, ever: the server returns a device trust token that this device keeps (in
// localStorage AND IndexedDB, so it survives restarts and app updates) and trades for today's device session on every open
// and at midnight. A phone also keeps a coach trust (state/phoneSignIn.ts). "Sign out this device" forgets both, on the
// server too. The trust tokens are server-signed and revocable; they hold no PIN and no write token.
/** true while the app is opening with a trusted device (show the splash, not the passcode screen). */
export const trustResuming = signal(false);
function afterUnlock() {
  if (!TEST_MODE) wakeAll(); // v1.5.3: send any taps that waited for this sign-in
  try {
    signInHook?.();
  } catch {
    /* never block sign-in */
  }
}
/**
 * Open with the device trust: 'ok' (today's session), 'offline' (no wifi: an offline session, like the remembered passcode),
 * 'invalid' (the server forgot it: the passcode screen shows again) or 'none' (this device was never trusted).
 */
export async function resumeTrustedDevice(): Promise<'ok' | 'offline' | 'invalid' | 'none'> {
  const t = await readTrust('device');
  // v1.14.27 (Gabe 22 Nov 2:19 PM, SECURITY): a device with no trust token ALWAYS gets the passcode screen. The v1.14.14
  // "open access" (a session for anyone, no passcode) is removed, on the server too; there is no offline way in either.
  if (!t) return 'none';
  trustResuming.value = true;
  try {
    deviceSession.value = await api.authTrusted(t);
    afterUnlock();
    return 'ok';
  } catch (err) {
    if (err instanceof NetworkError) {
      deviceSession.value = { token: 'offline', role: 'device', gymId: GYM, expiresAt: TEST_MODE ? Date.now() + 12 * 3600_000 : hstEndOfDay(Date.now()) };
      return 'offline';
    }
    await clearTrust();
    return 'invalid';
  } finally {
    trustResuming.value = false;
  }
}
/** "Sign out this device": the server forgets the trust tokens, this device forgets them, and the passcode screen shows. */
export async function signOutThisDevice(): Promise<void> {
  const [device, coach] = await Promise.all([readTrust('device'), readTrust('coach')]);
  try {
    if (device || coach) await api.signOutDevice({ device, coach });
  } catch {
    /* offline: still forgotten here */
  }
  await clearOfflineCoachCopies();
  await clearTrust();
  lock('signout'); // v1.14.27: the passcode screen shows (no open access any more)
}

export async function unlockWithPin(pin: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const { trust, offlineCoachPasscodes, ...s } = await api.auth(pin, 'studio', { remember: true });
    if (trust) await saveTrust('device', trust);
    if (offlineCoachPasscodes) offlineCoachEnabled.value = true;
    if (offlineCoachEnabled.value) {
      await del(LOCAL_VERIFIER_KEY).catch(() => undefined);
      await rememberOfflineCoachEnabled();
      await refreshOfflineCoachCopies({ studioUnlock: true });
    } else {
      rememberStudioPin(pin);
    }
    deviceSession.value = s;
    if (!TEST_MODE) wakeAll(); // v1.5.3: send any taps that waited for this sign-in
    try {
      signInHook?.();
    } catch {
      /* never block sign-in */
    }
    return { ok: true };
  } catch (err) {
    if (err instanceof NetworkError) {
      if (offlineCoachEnabled.value) {
        await del(LOCAL_VERIFIER_KEY).catch(() => undefined);
        return { ok: false, message: OFFLINE_STUDIO_MESSAGE };
      }
      const v = await get<{ salt: string; hash: string }>(LOCAL_VERIFIER_KEY).catch(() => undefined);
      if (v && sha256Hex(v.salt + pin) === v.hash) {
        deviceSession.value = { token: 'offline', role: 'device', gymId: GYM, expiresAt: TEST_MODE ? Date.now() + 12 * 3600_000 : hstEndOfDay(Date.now()) };
        return { ok: true };
      }
      return { ok: false, message: v ? 'That PIN is not right.' : 'No wifi. Unlock once online first.' };
    }
    return { ok: false, message: err instanceof Error ? err.message : 'Could not unlock.' };
  }
}

/** After the studio passcode is changed on this iPad, refresh the offline-unlock hash. */
export function rememberStudioPin(pin: string): void {
  if (offlineCoachEnabled.value) return;
  const salt = randomId('s');
  set(LOCAL_VERIFIER_KEY, { salt, hash: sha256Hex(salt + pin) }).catch(() => undefined);
}

// v1.5.3 production: the server stopped accepting this iPad's session (it expired, or the iPad
// was unlocked offline). Show the studio passcode again; queued Present/Absent writes are kept.
if (typeof window !== 'undefined') {
  window.addEventListener('mima:session-lost', () => {
    if (!deviceSession.value || offlineCoachPending.value) return;
    // v1.14.13: a trusted device gets a new session silently; only an untrusted (or revoked) one shows the passcode.
    void resumeTrustedDevice().then((r) => {
      if (r === 'none' || r === 'invalid') lock();
    });
  });
}

// v1.5.3 production: the session ends at 11:59:59 PM HST. Lock right then (and on wake/resume,
// since timers sleep with the iPad) so the passcode pad comes up cleanly instead of failed saves.
// Queued Present/Absent taps stay in the queue and go out after the next sign-in.
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
let renewing = false;
export function checkSessionExpiry(now = Date.now()): boolean {
  const s = deviceSession.value;
  if (TEST_MODE || !s || offlineCoachPending.value || s.expiresAt > now) return false;
  // v1.14.13: a trusted device renews silently at midnight instead of showing the passcode screen.
  if (renewing) return true;
  renewing = true;
  void resumeTrustedDevice()
    .then((r) => {
      if (r === 'none' || r === 'invalid') lock();
    })
    .finally(() => {
      renewing = false;
    });
  return true;
}
if (typeof window !== 'undefined' && !TEST_MODE) {
  effect(() => {
    const s = deviceSession.value;
    if (expiryTimer) clearTimeout(expiryTimer);
    expiryTimer = null;
    if (s) expiryTimer = setTimeout(() => checkSessionExpiry(), Math.max(0, Math.min(s.expiresAt - Date.now() + 50, 2 ** 31 - 1)));
  });
  setInterval(() => checkSessionExpiry(), 30_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkSessionExpiry();
  });
  window.addEventListener('focus', () => checkSessionExpiry());
}

/**
 * Gemini review of v1.14.44 (1.1): locking (idle lock, midnight) or "Sign out this device" must also end Coach Mode, the
 * coach's personal session and the Office session, and drop Office data held in memory. Those live in modules that import
 * this one, so they register here (src/state/lockCleanup.ts) instead of being imported.
 */
const lockHooks = new Set<(why: 'lock' | 'signout') => void>();
export function onLock(fn: (why: 'lock' | 'signout') => void): () => void {
  lockHooks.add(fn);
  return () => lockHooks.delete(fn);
}

export function lock(why: 'lock' | 'signout' = 'lock') {
  deviceSession.value = null;
  if (offlineCoachEnabled.value) api.setDeviceToken?.(null);
  offlineCoachPending.value = false;
  elevation.value = null;
  for (const fn of lockHooks) {
    try {
      fn(why);
    } catch {
      /* a cleanup must never stop the lock */
    }
  }
  route.value = { name: 'roster' };
  closeOverlays();
}

export interface PinPromptState {
  role: 'coach' | 'admin';
  title: string;
  lede: string;
  resolve: (s: AuthSession | null) => void;
}
export const pinPrompt = signal<PinPromptState | null>(null);

/** v1.14.2 (Gabe t314u): set on phones only (state/phoneSignIn.ts): the coach's personal sign-in replaces the coach PIN pad. */
let phoneCoachAsk: ((lede: string) => Promise<AuthSession | null>) | null = null;
export function setPhoneCoachAsk(fn: ((lede: string) => Promise<AuthSession | null>) | null) {
  phoneCoachAsk = fn;
}

/**
 * Ask for the Coach or Admin PIN (4 digits). Resolves with the elevated session,
 * or null if cancelled. An unexpired elevation that already covers it is reused.
 */
export function requestPin(role: 'coach' | 'admin', lede: string, opts: { fresh?: boolean } = {}): Promise<AuthSession | null> {
  const e = elevation.value;
  // v1.14.2 (Gabe t314u): on a phone the coach signed in with their OWN PIN, so a coach PIN is never asked again ("fresh"
  // included) while that sign-in lasts; with no sign-in, the phone asks for the personal PIN once (it opens Coach mode too).
  if (role === 'coach' && phoneCoachAsk) {
    if (e && e.expiresAt > Date.now() && (e.role === 'admin' || e.role === 'coach')) return Promise.resolve(e);
    return phoneCoachAsk(lede);
  }
  if (!opts.fresh && e && e.expiresAt > Date.now() && (e.role === 'admin' || e.role === role)) return Promise.resolve(e);
  return new Promise((resolve) => {
    pinPrompt.value = {
      role,
      title: role === 'admin' ? 'Admin PIN' : 'Coach passcode',
      lede,
      resolve: (s) => {
        pinPrompt.value = null;
        if (s) elevation.value = s;
        resolve(s);
      },
    };
  });
}

export async function submitPrompt(pin: string): Promise<{ ok: boolean; message?: string }> {
  const p = pinPrompt.value;
  if (!p) return { ok: false };
  try {
    // v1.14.35 (Gabe item 9): the Admin PIN goes with the signed-in coach's personal session (Admin = Gabe and Renee only)
    const personal = reviewerSession.value && reviewerSession.value.expiresAt > Date.now() ? reviewerSession.value.token : null;
    const s = await api.auth(pin, p.role, p.role === 'admin' && personal ? { personal } : undefined);
    p.resolve(s);
    return { ok: true };
  } catch (err) {
    if (err instanceof NetworkError) return { ok: false, message: err.timedOut ? 'The server took too long to answer (the wifi may be fine). Try again in a moment.' : 'Checking a PIN needs wifi.' }; // v1.14.90
    if (err instanceof ApiError && (err.status === 429 || err.code === 'must_change' || err.code === 'admin_limited')) return { ok: false, message: err.message };
    return { ok: false, message: p.role === 'coach' ? "That passcode isn't right." : `That ${p.role} PIN is not right.` };
  }
}

export function hasPermission(p: Permission): boolean {
  return can(currentRole(), p);
}

// ---------- routing & overlays ----------

export type Route = { name: 'roster' } | { name: 'coach'; rowId: string } | { name: 'student'; rowId: string };
export const route = signal<Route>({ name: 'roster' });

export const gearMenu = signal<{ rowId: string; rect: { left: number; top: number; right: number; bottom: number } } | null>(null);
export const addStudentOpen = signal(false);
export const noticeOpen = signal(false);
export const testToolsOpen = signal(false);
export const adminOpen = signal(false);
export const datePickerOpen = signal(false);
export const linkFallback = signal<{ kind: 'call' | 'text'; name: string; phone: string; tried: string } | null>(null);
export const photoCrop = signal<{ rowId: string; url: string; file: Blob } | null>(null);
export const shareSheet = signal<{ studentId: string; studentName: string; classId: string; date: string; guardians?: { id: string; name: string; relationship: string | null }[] } | null>(null);
export const purchaseSheet = signal<{ studentId: string; studentName: string } | null>(null);
/**
 * Once-per-launch intro has already played. v1.14.66 (CALAHR 1.14.64): kept for the tab's session (sessionStorage), so a reload
 * (an update applying at a quiet moment, e.g. after Student Mode or opening Messages) never replays it; a fresh launch still plays it.
 */
const INTRO_KEY = 'mima.introPlayed';
const readIntroPlayed = () => {
  try { return globalThis.sessionStorage?.getItem(INTRO_KEY) === '1'; } catch { return false; }
};
export const introPlayed = signal(readIntroPlayed());
introPlayed.subscribe((v) => {
  try { if (v) globalThis.sessionStorage?.setItem(INTRO_KEY, '1'); } catch { /* private mode: memory only */ }
});

export function beginPhotoCrop(row: RosterRow, file: File): void {
  if (!row.studentId) {
    showToast('This row is not linked to a student record, so a photo can’t be added.', 'warn');
    return;
  }
  if (photoCrop.value) URL.revokeObjectURL(photoCrop.value.url);
  photoCrop.value = { rowId: row.id, url: URL.createObjectURL(file), file }; // v1.11.2: the crop step reads the file itself
}

/**
 * t269u (Gabe): "Crop this photo". Loads the current profile photo (this iPad's fresh copy if there is one, else from
 * Airtable through the server; coach PIN) into the crop step. Saving adds the re-cropped photo as the newest one; the
 * server copies the original to Students.old_photos first. Nothing is removed.
 */
export async function recropCurrentPhoto(row: RosterRow): Promise<boolean> {
  if (!row.studentId) {
    showToast('This row is not linked to a student record, so a photo can’t be added.', 'warn');
    return false;
  }
  const studentId = row.studentId;
  try {
    let blob: Blob | null = null;
    const local = localPhotos.value.get(studentId);
    if (local) {
      try {
        const res = await fetch(local);
        if (res.ok) blob = await res.blob();
      } catch {
        blob = null;
      }
    }
    if (!blob) {
      const e = elevation.value;
      // v1.14.60 (Gabe 23 Nov: photo asked for the PIN twice in Student Mode): re-use the PIN that just unlocked this student's photo.
      const token = e && e.expiresAt > Date.now() && e.role !== 'device' ? e.token : photoUnlockToken(studentId) ?? (await requestPin('coach', 'Cropping a profile photo needs the coach PIN.'))?.token;
      if (!token) return false;
      showToast('Loading the photo…', 'info', 4000);
      blob = await api.getCurrentPhoto(studentId, token);
    }
    beginPhotoCrop(row, new File([blob], 'current.jpg', { type: blob.type || 'image/jpeg' }));
    return true;
  } catch (err) {
    const msg =
      err instanceof NetworkError
        ? 'No wifi: the photo could not be loaded. Try again when wifi is back.'
        : err instanceof ApiError && err.status === 404
          ? 'No photo to crop yet. Use “Take a new photo”.'
          : 'The photo could not be loaded. Try again.';
    showToast(msg, 'error', 5000);
    return false;
  }
}

export function openShareSheet(opts: { studentId: string; studentName: string; classId: string; date: string; guardians?: { id: string; name: string; relationship: string | null }[] }): void {
  shareSheet.value = { studentId: opts.studentId, studentName: opts.studentName, classId: opts.classId, date: opts.date,
    guardians: opts.guardians?.map((g) => ({ id: g.id, name: g.name, relationship: g.relationship })) };
}

export function openPurchaseSheet(opts: { studentId: string; studentName: string }): void {
  purchaseSheet.value = opts;
}

export function closeOverlays() {
  gearMenu.value = null;
  addStudentOpen.value = false;
  noticeOpen.value = false;
  testToolsOpen.value = false;
  adminOpen.value = false;
  datePickerOpen.value = false;
  linkFallback.value = null;
  inboxOpen.value = false;
  reviewItemId.value = null;
  if (photoCrop.value) URL.revokeObjectURL(photoCrop.value.url);
  photoCrop.value = null;
  shareSheet.value = null;
  purchaseSheet.value = null;
  if (pinPrompt.value) pinPrompt.value.resolve(null);
}

// ---------- toast ----------

export const toast = signal<{ id: number; text: string; kind: 'info' | 'warn' | 'error' } | null>(null);
/** After a Change student, keep card order until the next roster refresh. */
export const stickyRosterOrder = signal<string[] | null>(null);

let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function showToast(text: string, kind: 'info' | 'warn' | 'error' = 'info', ms = 3200) {
  toast.value = { id: Date.now(), text, kind };
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = null), ms);
}

// ---------- dates ----------

export const today = signal(todayInStudioTz());
/** The date the roster shows. Defaults to today on open. */
export const selectedDate = signal(today.value);
export const selectedMode = computed<DateMode>(() => dateMode(selectedDate.value, today.value));

export function modeOf(date: string): DateMode {
  return dateMode(date, today.value);
}

// ---------- roster data ----------

export const classes = signal<ClassTab[]>([]);
export const serverRows = signal<RosterRow[]>([]);
export const loadState = signal<'idle' | 'loading' | 'ready' | 'error'>('idle');
export const loadMessage = signal<string | null>(null);
export const showingCachedRoster = signal(false);

const ACTIVE_TAB_KEY = 'mima.activeTabLabel';
/** Remember the tab by label, so it survives changing dates (class ids differ per weekday). */
const activeLabel = signal<string | null>(sessionStorage.getItem(ACTIVE_TAB_KEY));
export const activeClassId = signal<string | null>(null);
effect(() => {
  const c = classes.value.find((x) => x.id === activeClassId.value);
  if (c) {
    activeLabel.value = c.label;
    sessionStorage.setItem(ACTIVE_TAB_KEY, c.label);
  }
});

export const localPhotos = signal<Map<string, string>>(new Map());

const presentOverlay = computed(() => pendingPresent(queue.value));
const absentOverlay = computed(() => pendingAbsent(queue.value));
export const fieldOverlay = computed(() => pendingFields(queue.value));
export const rowsWithErrors = computed(() => errorRows(queue.value));

/** Rows as the coach should see them: server state + this iPad's pending writes. */
export const rows = computed<RosterRow[]>(() => {
  const ov = presentOverlay.value;
  const ab = absentOverlay.value;
  const fields = fieldOverlay.value;
  return serverRows.value.map((r) => {
    const p = ov.get(r.id);
    const a = ab.get(r.id);
    const detail = fields.get(r.id)?.attendanceDetail;
    if (p === undefined && a === undefined && detail === undefined) return r;
    const present = p ?? r.present;
    return { ...r, present, absent: present ? false : (a ?? r.absent), attendanceDetail: detail ?? r.attendanceDetail };
  });
});

export const activeClass = computed(() => classes.value.find((c) => c.id === activeClassId.value) ?? classes.value[0] ?? null);
export const activeRows = computed(() => rows.value.filter((r) => r.classId === activeClass.value?.id));
export const activeRoster = computed(() => {
  const sorted = sortedRoster(activeRows.value);
  const sticky = stickyRosterOrder.value;
  if (!sticky) return sorted;
  const byId = new Map(sorted.map((r) => [r.id, r]));
  const pinned = sticky.map((id) => byId.get(id)).filter((r): r is (typeof sorted)[number] => !!r);
  const rest = sorted.filter((r) => !sticky.includes(r.id));
  return [...pinned, ...rest];
});
export const activeCount = computed(() => presentCount(activeRows.value));

export function tabCount(classId: string): number {
  return sortedRoster(rows.value.filter((r) => r.classId === classId)).filter((r) => r.role === 'student').length;
}

export function rowById(id: string): RosterRow | undefined {
  return rows.value.find((r) => r.id === id);
}

// Platform: rosters are saved by src/platform/rosterCache.ts (versioned; the old `cache:<gym>:roster:<date>` key is
// still written and read, so a rollback keeps today's copy).

/** Which date the loaded class list belongs to (so a stale list is never used to pick by time). */
export const classesFor = signal<{ date: string; list: ClassTab[] } | null>(null);

// v1.14.52 (CALAHR round 4, item 2): a past date used to show "Loading the roster… 0 of 0 present" with no class tabs for
// 20+ seconds. This iPad remembers the class tabs it last saw for each weekday (labels only, no students), so a date that is
// still loading shows those tabs (with a "…" count) and a loading line, never an empty "0 of 0".
const WEEKDAY_CLASSES_KEY = 'mima:weekday-classes';
function weekdayKey(date: string): string {
  return String(new Date(`${date}T12:00:00Z`).getUTCDay());
}
function rememberWeekdayClasses(date: string, list: ClassTab[]) {
  if (!list?.length || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  try {
    const all = JSON.parse(localStorage.getItem(WEEKDAY_CLASSES_KEY) || '{}') as Record<string, { id: string; label: string }[]>;
    all[weekdayKey(date)] = list.slice(0, 12).map((c) => ({ id: c.id, label: c.label }));
    localStorage.setItem(WEEKDAY_CLASSES_KEY, JSON.stringify(all));
  } catch {
    /* private mode: no placeholder tabs */
  }
}
/** The tabs to show while `date` is loading (this weekday's last-seen classes), or [] if none are known. */
export function placeholderClassesFor(date: string): { id: string; label: string }[] {
  try {
    const all = JSON.parse(localStorage.getItem(WEEKDAY_CLASSES_KEY) || '{}') as Record<string, { id: string; label: string }[]>;
    const got = all[weekdayKey(date)];
    return Array.isArray(got) ? got.filter((c) => c && typeof c.label === 'string') : [];
  } catch {
    return [];
  }
}

/** Set when the app opens (launch or studio-passcode unlock): the next roster load picks the class by the time. */
let pickClassByTime = true;

/** Today's next upcoming class (in progress counts until it ends; after the last class, the last one). */
function classForNow(list: ClassTab[], date: string): string | null {
  return upcomingClassId(
    list,
    clock.now(),
    (label) => {
      const m = classTimeMinutes(label);
      return zonedTimeToMs(date, `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
    },
    gymConfig.timeTracking.defaultClassMinutes,
  );
}

/**
 * On open, the roster shows today's next upcoming class. Called on
 * launch and after the studio passcode. Other dates, later reloads and the coach's own
 * tab choice are left alone.
 */
/** v1.5.1-dev: rosterMode prefers the class whose Student check-in is open. */
let checkInClassPicker: ((list: ClassTab[], date: string) => string | null) | null = null;
export function setCheckInClassPicker(fn: typeof checkInClassPicker) {
  checkInClassPicker = fn;
}
const pickByTime = (list: ClassTab[], date: string) => checkInClassPicker?.(list, date) ?? classForNow(list, date);

export function openOnUpcomingClass() {
  pickClassByTime = true;
  const cur = classesFor.value;
  // Not showing today's loaded roster yet: the next load of it picks the class.
  if (!cur || cur.date !== today.value || selectedDate.value !== today.value || !cur.list.length) return;
  pickClassByTime = false;
  const id = pickByTime(cur.list, cur.date);
  if (id) activeClassId.value = id;
}

function applyRoster(t: RosterResponse) {
  stickyRosterOrder.value = null;
  rememberWeekdayClasses(t.date, t.classes);
  classes.value = t.classes;
  serverRows.value = t.rows;
  classesFor.value = { date: t.date, list: t.classes };
  recordClassCount(t.date, t.classes.length); // v1.14.18: the date swipe skips days with no classes
  // v1.14.19 (Gabe item 2): a date reached on open or by a swipe that turns out to have no classes moves on again, the same way.
  // v1.14.24 (found by the touch suite): an auto-skip never wanders past the 3-week window (rows further out aren't generated
  // yet) and never lands far away on an empty date: if it finds no class, it goes back to where it started and says so.
  const horizon = addDays(today.value, 21);
  if (!t.classes.length && autoSkip && t.date === selectedDate.value && t.date <= horizon) {
    const { dir, origin } = autoSkip;
    const left = autoSkip.left - 1;
    const target = nextClassDay(t.date, dir, classDayCounts.value, classDayOpts(today.value));
    const giveUp = left < 0 || (dir === 'next' && target > horizon);
    setTimeout(() => {
      if (selectedDate.value !== t.date) return;
      if (!giveUp) return selectDate(target, { auto: dir, left, origin });
      autoSkip = null;
      showToast(`No classes found ${dir === 'next' ? 'in the next 3 weeks' : 'before this'}${origin && origin !== t.date ? `, so it stays on ${formatShortDay(origin)}` : ''}.`, 'warn', 4200);
      if (origin && origin !== t.date) selectDate(origin);
    }, 0);
  } else if (t.date === selectedDate.value) autoSkip = null;
  if (pickClassByTime && t.date === today.value && t.classes.length) {
    pickClassByTime = false;
    const id = pickByTime(t.classes, t.date);
    if (id) {
      activeClassId.value = id;
      return;
    }
  }
  if (pickClassByTime && t.date !== today.value) pickClassByTime = false; // only today's roster opens by the time
  const keep = t.classes.find((c) => c.id === activeClassId.value) ?? t.classes.find((c) => c.label === activeLabel.value);
  activeClassId.value = keep?.id ?? t.classes[0]?.id ?? null;
}

let loadSeq = 0;
/** v1.14.81 (CALAHR item 3): this iPad's saved copy is read with a cap, so a blocked IndexedDB (an app update with the old tab
 *  still open) can never hold the roster on "Loading…" forever. */
export const CACHE_READ_CAP_MS = 1500;
export function withCap<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p.catch(() => fallback), new Promise<T>((r) => { t = setTimeout(() => r(fallback), ms); })]).finally(() => clearTimeout(t));
}
const cachedRoster = (date: string) => withCap(loadCachedRoster(GYM, date), CACHE_READ_CAP_MS, null);
/** v1.14.81: the roster has been loading this long -> the screen says so and offers Try again (never an endless spinner). */
export const ROSTER_SLOW_MS = 8000;
export const rosterSlow = signal(false);
let slowTimer: ReturnType<typeof setTimeout> | null = null;
function watchSlow(on: boolean) {
  if (slowTimer) clearTimeout(slowTimer);
  slowTimer = null;
  rosterSlow.value = false;
  if (on) slowTimer = setTimeout(() => { if (loadState.value === 'loading') rosterSlow.value = true; }, ROSTER_SLOW_MS);
}
effect(() => { if (loadState.value !== 'loading') { if (slowTimer) clearTimeout(slowTimer); slowTimer = null; rosterSlow.value = false; } });
// v1.14.43 (CALAHR 23 Nov B): a quiet refresh (60 s timer, tab visible again, back online) while another roster read for the same
// date is still on its way is skipped, so overlapping triggers never double the requests from one iPad.
// Gemini review of v1.14.44 (4.1): an older read finishing no longer clears the marker of a newer one (token, not date).
let quietInFlight: { date: string } | null = null;
export async function loadRoster(opts: { quiet?: boolean } = {}) {
  if (opts.quiet && quietInFlight !== null && quietInFlight.date === selectedDate.value) return;
  const mine = { date: selectedDate.value };
  quietInFlight = mine;
  try {
    await loadRosterOnce(opts);
  } finally {
    if (quietInFlight === mine) quietInFlight = null;
  }
}
/** v1.14.43 (CALAHR G): a roster read is on its way (the small inline spinner). */
export const rosterUpdating = signal(false);
async function loadRosterOnce(opts: { quiet?: boolean } = {}) {
  const before = loadSeq;
  try {
    await loadRosterInner(opts);
  } finally {
    // Only the newest read turns the "updating" spinner off (a superseded one finishing early must not).
    if (loadSeq <= before + 1) rosterUpdating.value = false;
  }
}
async function loadRosterInner(opts: { quiet?: boolean } = {}) {
  const t0 = todayInStudioTz();
  if (t0 !== today.value) {
    // Midnight in Hawaii: if the coach was on "today", follow it.
    const follow = selectedDate.value === today.value;
    today.value = t0;
    if (follow) openOnClassDate(); // v1.14.19: the new day, or the next date with classes
  }
  if (!scheduleLoaded) void loadSchedule(); // v1.14.19 (Gabe item 2)
  const date = selectedDate.value;
  const n = ++loadSeq;
  if (!opts.quiet) loadState.value = serverRows.value.length && serverRows.value[0]?.date === date ? 'ready' : 'loading';
  if (!opts.quiet) watchSlow(loadState.value === 'loading');
  // v1.14.43 (CALAHR 23 Nov G): going to another date shows this iPad's recent copy of it at once (past dates: up to 30 min old,
  // other dates: 3 min) while the server copy loads; the header and tabs never disappear behind "Loading the roster…".
  if (!opts.quiet && loadState.value === 'loading') {
    const saved = await cachedRoster(date);
    const maxAge = date < today.value ? 30 * 60_000 : 3 * 60_000;
    if (n === loadSeq && saved && typeof saved.savedAt === 'number' && Date.now() - saved.savedAt < maxAge) {
      // Gemini 4.1: a later local save (hide, photo) keeps this copy's real server time instead of stamping "now".
      if (!lastNetworkSavedAt.has(date)) lastNetworkSavedAt.set(date, saved.savedAt);
      try {
        applyRoster(saved.data);
        loadState.value = 'ready';
      } catch {
        /* the network copy below decides */
      }
    }
  }
  if (n !== loadSeq) return;
  rosterUpdating.value = true;
  try {
    if (offlineCoachPending.value) throw new NetworkError();
    let t: RosterResponse;
    try {
      t = await api.getRoster(date);
    } catch (first) {
      // Incident 17 Nov 2026: one busy answer left the iPad on "Could not load the roster." Retry once after a short pause.
      // Gemini review of v1.14.44 (4.1): 429 / 503 are already retried twice inside HttpProxyAdapter (GET), so retrying them
      // here too made up to 6 requests per load on a busy studio wifi. Only other 5xx (500 / 502 / 504) get this one retry.
      // v1.14.81 (CALAHR item 3): a read that timed out (cold server, slow Airtable) is tried once more right away.
      const timedOut = first instanceof NetworkError && first.timedOut;
      if (!timedOut && !(first instanceof ApiError && first.status >= 500 && first.status !== 503)) throw first;
      if (!timedOut) await new Promise((r) => setTimeout(r, ROSTER_RETRY_MS));
      if (n !== loadSeq) return;
      t = await api.getRoster(date);
    }
    if (n !== loadSeq) return;
    // Platform: never SILENTLY swap a roster that had students for an empty answer (v1.7.4 cached-empty lesson).
    if (Array.isArray(t?.rows) && Array.isArray(t.classes) && t.rows.length === 0 && t.classes.length === 0 && isSuspiciousEmpty(t, await cachedRoster(date))) {
      throw new RosterEmptyError();
    }
    if (n !== loadSeq) return;
    try {
      applyRoster(t);
    } catch (e) {
      throw new RosterApplyError(e);
    }
    showingCachedRoster.value = false;
    loadState.value = 'ready';
    loadMessage.value = null;
    const savedAt = Date.now();
    lastNetworkSavedAt.set(date, savedAt);
    rosterFreshness.value = { date, source: 'network', savedAt };
    clearRosterRetry();
    reportOnline();
    saveRoster(GYM, t, { appVersion: APP_VERSION, now: savedAt }).catch(() => undefined);
    // Platform: tomorrow's planned roster is saved ahead of time, so tomorrow never starts with nothing on this iPad.
    if (date === today.value) {
      const next = addDays(date, 1);
      maybePrefetch(next, async (d) => {
        const r = await api.getRoster(d);
        await saveRoster(GYM, r, { appVersion: APP_VERSION });
        lastNetworkSavedAt.set(d, Date.now());
      });
      void pruneRosterCache(GYM, date);
    }
  } catch (err) {
    if (n !== loadSeq) return;
    const saved = await cachedRoster(date);
    if (n !== loadSeq) return;
    let cachedOk = false;
    if (saved) {
      try {
        applyRoster(saved.data);
        cachedOk = true;
      } catch {
        cachedOk = false; // a saved copy this build can't show must not hide the real error
      }
    }
    // v1.9.2: a timeout is "the server is not answering", not "No wifi" (reasonOf only sees the error name).
    const why = err instanceof NetworkError && err.timedOut ? { reason: 'server' as const, code: 'timeout' } : reasonOf(err);
    if (cachedOk) {
      showingCachedRoster.value = true;
      loadState.value = 'ready';
      rosterFreshness.value = { date, source: 'cache', savedAt: saved!.savedAt, reason: why.reason, code: why.code };
      beacon(err instanceof RosterEmptyError ? 'roster_empty_suspicious' : 'roster_cache_shown', why.code);
    } else {
      serverRows.value = [];
      classes.value = [];
      loadState.value = 'error';
      loadMessage.value = rosterLoadMessage(err);
      rosterFreshness.value = { date, source: 'none', savedAt: null, reason: why.reason, code: why.code };
      beacon('roster_load_failed', why.code, { msg: err instanceof RosterApplyError ? err.message : undefined });
    }
    // Platform: keep trying quietly with backoff (5 s … 2 min) while the coach sees the saved copy or the error.
    if (isRetryableLoadError(err) || err instanceof RosterEmptyError) scheduleRosterRetry(() => void loadRoster({ quiet: true }));
  }
}

/** Platform: when each date's copy last came from the server (local edits keep this time, so the banner stays honest). */
const lastNetworkSavedAt = new Map<string, number>();

/** Platform: save the roster on screen after a local change (hide, add student, photo), keeping its server time. */
function saveLocalCopy() {
  const date = selectedDate.value;
  void saveRoster(GYM, { gymId: GYM, date, classes: classes.value, rows: serverRows.value }, { appVersion: APP_VERSION, origin: 'local', now: lastNetworkSavedAt.get(date) }).catch(() => undefined);
}

/** Platform: the server answered with no classes and no rows for a date whose saved copy had students. */
export class RosterEmptyError extends Error {
  constructor() {
    super('The server sent an empty roster for a day that had students.');
    this.name = 'RosterEmptyError';
  }
}

/** Pause before the one automatic retry of a busy roster read (tests shorten it). */
export let ROSTER_RETRY_MS = 2500;
export function setRosterRetryMs(ms: number) {
  ROSTER_RETRY_MS = ms;
}

/** An exception inside applyRoster (app code), kept apart from server errors so the message says which. */
export class RosterApplyError extends Error {
  constructor(readonly cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'RosterApplyError';
  }
}

/**
 * Incident 17 Nov 2026: "Could not load the roster." gave no clue whether the server, Airtable, the rate limit or the
 * app failed. The message now ends with a short reason code (status + code, or "app error") so a screenshot is enough
 * to diagnose. No record data, names or secrets are ever shown.
 */
function deviceSummary(): string {
  try {
    return uaSummary().replace(/[^A-Za-z0-9 .]/g, '').slice(0, 40) || 'unknown device';
  } catch {
    return 'unknown device';
  }
}

export function rosterLoadMessage(err: unknown): string {
  if (err instanceof NetworkError && err.timedOut) return 'The server took too long to answer (timeout), and this date’s roster isn’t saved on this iPad yet. Trying again.';
  if (err instanceof NetworkError) return 'No wifi, and this date’s roster isn’t saved on this iPad yet.';
  if (err instanceof ApiError) {
    const code = String(err.code || 'error').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    const hint = err.status === 429 ? ' Too many requests: wait a minute, then Try again.' : err.status >= 500 ? ' The server or Airtable is busy: Try again in a minute.' : '';
    return `Could not load the roster (${err.status} ${code}).${hint}`;
  }
  // v1.10.2 (old-iPad incident 18 Nov 2026): say what the server actually sent, and name the iPad's iOS/Safari on
  // app errors so one screenshot tells us which device version broke (no names, data or secrets).
  if (err instanceof BadResponseError) return `Could not load the roster (bad_response ${err.status}: ${err.kind === 'html' ? 'the server sent a web page instead of data' : err.kind === 'empty' ? 'the server sent an empty answer' : 'unreadable data'}). Trying again.`;
  if (err instanceof RosterApplyError) return `Could not load the roster (app error: ${String(err.cause instanceof Error ? err.cause.name : 'Error').slice(0, 40)}; ${deviceSummary()}).`;
  return `Could not load the roster (${err instanceof Error ? err.name.slice(0, 40) : 'error'}).`;
}

/**
 * v1.14.19 (Gabe item 2): set while the app is opening or a swipe is moving the date; if that date loads with no classes the
 * app moves on in the same direction (at most `left` more times). A date picked in the calendar is shown as picked.
 */
let autoSkip: { dir: DayDir; left: number; origin: string | null } | null = null;

export function selectDate(date: string, opts: { auto?: DayDir; left?: number; origin?: string | null } = {}) {
  datePickerOpen.value = false;
  // origin = the date the swipe started from (kept through the hops), so a fruitless skip can go back there
  autoSkip = opts.auto ? { dir: opts.auto, left: opts.left ?? 14, origin: opts.origin ?? (opts.left == null ? selectedDate.value : null) } : null;
  if (date === selectedDate.value) return;
  selectedDate.value = date;
  serverRows.value = [];
  classes.value = [];
  void loadRoster();
}

function replaceServerRow(row: RosterRow) {
  // Gemini review of v1.14.44 (4.1): this iPad's saved copy of that date gets the synced row too, so a past date opened
  // again from the copy shows the new mark. The copy keeps its server time (never looks fresher than it is).
  if (row.date !== selectedDate.value) {
    void patchCachedRow(GYM, row, { appVersion: APP_VERSION }).catch(() => false);
    return;
  }
  const list = serverRows.value;
  const i = list.findIndex((r) => r.id === row.id);
  serverRows.value = i >= 0 ? [...list.slice(0, i), row, ...list.slice(i + 1)] : [...list, row];
}

// ---------- guards ----------

function guardTest(row: RosterRow): boolean {
  if (TEST_MODE && !row.isTest && !v15.liveWrites) {
    showToast('Phase 1 is TEST-only: this is a live roster row, so nothing was changed.', 'warn', 4200);
    return false;
  }
  return true;
}

/**
 * Today: go ahead. Future: planned roster, view only. Past: needs the 4-digit
 * Coach PIN (Phase 1 stub gate in the PWA).
 */
export async function ensureCanEdit(date: string): Promise<boolean> {
  const mode = modeOf(date);
  if (mode === 'today') return true;
  if (mode === 'future') {
    // Gemini H1 (v1.14.43): beyond 31 days the server refuses the change, so say so here instead of queuing an error.
    if (date > addDays(todayInStudioTz(), PLANNED_MARK_DAYS)) {
      showToast(`Attendance can be planned up to ${PLANNED_MARK_DAYS} days ahead. ${formatShortDay(date)} is further out, so nothing changed.`, 'warn', 5000);
      return false;
    }
    // v1.14.19 (Gabe 9:09 PM): a planned date can be changed too (e.g. a family says they'll miss next week), by a coach,
    // with the "Are you sure?" question.
    const s = await requestPin('coach', `Changing attendance on ${formatShortDay(date)} (a planned date) needs the coach PIN.`);
    return !!s;
  }
  if (hasPermission('editPastAttendance')) return true;
  const s = await requestPin('coach', `Changing attendance on ${formatShortDay(date)} needs the coach PIN.`);
  return !!s;
}

// ---------- actions ----------

/** v1.5: roster-mode guard (src/state/rosterMode.ts). Returns false to block a Present tap (locked roster). */
let presentGuard: ((row: RosterRow) => boolean) | null = null;
export function setPresentGuard(fn: ((row: RosterRow) => boolean) | null) {
  presentGuard = fn;
}

// ---------- v1.14.19 (Gabe 21 Nov item 4): attendance-change confirmation ----------
// "Even on an unlocked past date, changing a student's attendance status shows a confirmation: 'You are changing this
// student's attendance status. Are you sure?' with 'Yes, change to [option]' for each of the two statuses it isn't
// currently ... plus 'No, never mind. Cancel.'" Gabe's clarification (9:09 PM): it applies on ANY date other than today,
// past AND future; only today's class stays one-tap (the Present -> Absent -> Unmarked cycle, as before).
export const MARK_LABEL: Record<AttendanceMark, string> = { present: 'Present', absent: 'Absent', blank: 'Unmarked' };
export interface MarkChangeAsk {
  rowId: string;
  name: string;
  from: AttendanceMark;
  options: AttendanceMark[];
}
export const markChangeAsk = signal<MarkChangeAsk | null>(null);
/** The two statuses a row is NOT in now, in the order Present, Absent, Unmarked. */
export function markChangeOptions(from: AttendanceMark): AttendanceMark[] {
  return (['present', 'absent', 'blank'] as AttendanceMark[]).filter((m) => m !== from);
}
/** Does this tap ask first? Every date except today (past and future); today stays one tap. */
export function needsMarkConfirm(row: { present: boolean; absent?: boolean; date: string }): boolean {
  return modeOf(row.date) !== 'today';
}
/** The coach's answer: one of the offered statuses, or null (No, never mind. Cancel.). true = a change was queued. */
export function answerMarkChange(to: AttendanceMark | null): boolean {
  const a = markChangeAsk.value;
  markChangeAsk.value = null;
  if (!a || !to || !a.options.includes(to)) return false;
  const row = rowById(a.rowId);
  if (!row || markOf(row) !== a.from) return false; // it changed meanwhile (another iPad): don't overwrite blindly
  void enqueue({ kind: 'mark', rowId: a.rowId, value: to });
  return true;
}

/** Photo tap: today = one tap (Present -> Absent -> Unmarked); any other date asks first (v1.14.19). Writes go through the queue. */
export async function togglePresent(rowId: string) {
  const row = rowById(rowId);
  if (!row || !guardTest(row)) return;
  if (presentGuard && !presentGuard(row)) return;
  if (!(await ensureCanEdit(row.date))) return;
  const fresh = rowById(rowId) ?? row;
  const from = markOf(fresh);
  if (needsMarkConfirm(fresh)) {
    markChangeAsk.value = { rowId, name: fresh.studentName || fresh.zapierName || 'this student', from, options: markChangeOptions(from) };
    return;
  }
  void enqueue({ kind: 'mark', rowId, value: nextMark(from) });
}

/** v1.5.1-dev: set a mark directly (Attendance Completed turning blanks into Absent). TEST rows only. */
export function setMark(rowId: string, mark: AttendanceMark): boolean {
  const row = rowById(rowId);
  if (!row || (!row.isTest && !v15.liveWrites)) return false;
  if (modeOf(row.date) === 'future') return false;
  void enqueue({ kind: 'mark', rowId, value: mark });
  return true;
}

/** Freeze the current visible card order until the next roster refresh (Change student). */
export function pinRosterOrder() {
  stickyRosterOrder.value = activeRoster.peek().map((r) => r.id);
}

export async function setField(rowId: string, field: FieldName, value: string): Promise<boolean> {
  const row = rowById(rowId);
  if (!row || !guardTest(row)) return false;
  if (!(await ensureCanEdit(row.date))) return false;
  void enqueue({ kind: 'field', rowId, field, value });
  return true;
}

export async function sendCoachNote(rowId: string, option: string): Promise<boolean> {
  const row = rowById(rowId);
  if (!row || !guardTest(row)) return false;
  if (!(await ensureCanEdit(row.date))) return false;
  void enqueue({ kind: 'coachNote', rowId, value: option, requestId: randomId('cn') });
  return true;
}

/** "Suggest as enrollment": Phase 1 stub queue for admin. Never creates an Enrollment. */
export function suggestEnrollment(req: Omit<EnrollmentSuggestionRequest, 'clientRequestId'>): void {
  const requestId = randomId('sug');
  void enqueue({ kind: 'suggestion', requestId, request: { ...req, clientRequestId: requestId } });
  showAdminReviewConfirm();
}

/**
 * v1.14.58 (Gabe, 23 Nov 3:11 PM: "photo icon available via student mode, unlocked with PIN"): in Student Mode the card's camera
 * asks for a coach PIN first. That PIN unlocks the photo for THIS student only (5 minutes), and the iPad stays in Student Mode:
 * no Coach Mode, and the coach session is not kept for anything else (other coach actions still ask).
 */
let studentPhotoUnlocking = false;
export const isStudentPhotoUnlock = () => studentPhotoUnlocking;
export const photoUnlock = signal<{ studentId: string; token: string; until: number } | null>(null);
export const PHOTO_UNLOCK_MS = 5 * 60_000;
export async function unlockStudentPhoto(studentId: string): Promise<boolean> {
  const e = elevation.value;
  if (e && e.expiresAt > Date.now() && e.role !== 'device') return true;
  const u = photoUnlock.value;
  if (u && u.studentId === studentId && u.until > Date.now()) return true;
  const prevElevation = elevation.value;
  const prevReviewer = reviewerSession.value;
  studentPhotoUnlocking = true;
  try {
    const s = await requestPin('coach', 'Taking a student photo needs a coach PIN.', { fresh: true });
    if (!s || s.role === 'device') return false;
    photoUnlock.value = { studentId, token: s.token, until: Date.now() + PHOTO_UNLOCK_MS };
    return true;
  } finally {
    studentPhotoUnlocking = false;
    // Back to exactly how Student Mode was: the PIN was for this photo only.
    elevation.value = prevElevation;
    reviewerSession.value = prevReviewer;
  }
}
const photoUnlockToken = (studentId: string) => {
  const u = photoUnlock.value;
  return u && u.studentId === studentId && u.until > Date.now() ? u.token : null;
};

/** v1.8.2: a profile photo upload is running (Coach view shows "Saving photo…"). */
export const photoSaving = signal<string | null>(null);

/**
 * v1.8.2: save a profile photo to Students.main_photo. Needs the coach PIN (re-used while Coach mode is on)
 * and wifi; it uploads right away (not queued) so the coach sees at once whether it worked. The server APPENDS the
 * photo (Airtable content API); the app shows the newest. Nothing is deleted.
 */
export async function addPhoto(row: RosterRow, file: File, opts: { alreadySquare?: boolean } = {}): Promise<boolean> {
  if (!row.studentId) {
    showToast('This row is not linked to a student record, so a photo can’t be added.', 'warn');
    return false;
  }
  if (!guardTest(row)) return false;
  const studentId = row.studentId;
  try {
    const blob = opts.alreadySquare ? file : await compressPhoto(file);
    const e = elevation.value;
    const token = e && e.expiresAt > Date.now() && e.role !== 'device' ? e.token : photoUnlockToken(studentId) ?? (await requestPin('coach', 'Saving a profile photo needs the coach PIN.'))?.token;
    if (!token) return false;
    if (photoUnlock.value?.studentId === studentId) photoUnlock.value = null; // v1.14.58: one unlock = one saved photo
    const requestId = randomId('ph');
    photoSaving.value = studentId;
    showToast('Saving photo…', 'info', 8000);
    const att = await api.uploadPhoto(studentId, blob, `ipad-${requestId}.jpg`, requestId, token);
    if (att.url) onPhotoSaved(studentId, att); // else: saved, but Airtable sent no URL yet; the local copy shows until reload
    const m = new Map(localPhotos.value);
    m.set(studentId, primePhoto(`local-${requestId}`, blob));
    localPhotos.value = m;
    saveLocalCopy();
    showToast('Profile photo saved.');
    auditDirect(row.studentName, 'Profile photo', 'synced');
    return true;
  } catch (err) {
    const msg =
      err instanceof NetworkError
        ? 'No wifi: the photo was not saved. Try again when wifi is back.'
        : err instanceof ApiError && err.status === 413
          ? 'That photo is too large. Try again.'
          : err instanceof ApiError && err.status === 403
            ? 'The coach PIN timed out. Enter it again and retry.'
            : err instanceof ApiError && err.code === 'archive_failed'
              ? 'Could not copy the current photo to Old photos, so nothing changed. Try again.'
              : 'The photo could not be saved. Nothing changed. Try again.';
    showToast(msg, 'error', 5000);
    auditDirect(row.studentName, 'Profile photo', 'failed', msg);
    return false;
  } finally {
    photoSaving.value = null;
  }
}

/**
 * v1.6.0 (Gabe, 16 Nov 2026): Coach view "Hide from roster". Needs the coach PIN (re-used if it
 * was just entered for Coach view) and wifi; it is not queued, so the coach sees right away
 * whether it worked. Sets attendance_detail to the hidden value only; nothing is deleted.
 */
export const hideConfirm = signal<{ rowId: string; name: string } | null>(null);

export async function hideRowFromRoster(rowId: string): Promise<boolean> {
  const row = rowById(rowId);
  if (!row || !guardTest(row)) return false;
  const s = await requestPin('coach', 'Hiding a row needs the coach PIN.');
  if (!s) return false;
  try {
    const saved = await api.hideAttendance(rowId, s.token);
    const current = serverRows.value.find((r) => r.id === rowId) ?? row;
    replaceServerRow({ ...current, attendanceDetail: saved.attendanceDetail ?? COACH_HIDE_DETAIL });
    saveLocalCopy();
    route.value = { name: 'roster' };
    showToast('Hidden from the roster. Nothing was deleted.');
    auditDirect(row.studentName, 'Hid from roster', 'synced');
    return true;
  } catch (err) {
    showToast(err instanceof NetworkError ? 'Hiding a row needs wifi. Nothing changed.' : 'Could not hide this row. Nothing changed.', 'error');
    auditDirect(row.studentName, 'Hid from roster', 'failed', err instanceof NetworkError ? 'No wifi' : 'Server refused');
    return false;
  }
}

/**
 * Gemini review of v1.14.44 (4.1): a mark the sync engine saved updates the row on screen AND this iPad's saved copy of
 * its date (on screen: the whole copy; another date: that row in its copy), keeping the copy's server time.
 */
export function syncedRowSaved(row: RosterRow) {
  replaceServerRow(row);
  if (row.date === selectedDate.value && lastNetworkSavedAt.has(row.date)) saveLocalCopy();
}

/** t292: put one row in place (optimistic type change, its rollback, or the row the server saved). */
export function putRow(row: RosterRow) {
  replaceServerRow(row);
  saveLocalCopy();
}

/** t292: the same TEST-only guard the other writes use (false = a toast was shown, do nothing). */
export function rowWritable(row: RosterRow): boolean {
  return guardTest(row);
}

/** A new roster row from Add student (already created on the proxy and marked Present). */
export function addedRow(row: RosterRow) {
  replaceServerRow(row);
  auditDirect(row.studentName, 'Added to class (marked Present)', 'synced');
  saveLocalCopy();
}

export { retryErrors };

// ---------- sync wiring ----------

function onPhotoSaved(studentId: string, att: Attachment) {
  serverRows.value = serverRows.value.map((r) =>
    r.studentId === studentId ? { ...r, photos: [...r.photos.filter((p) => p.id !== att.id), att] } : r,
  );
}

function onDropped(op: QueueOp, message: string) {
  showToast(`A change could not be applied and was dropped: ${message}`, 'error', 5000);
  if (op.kind === 'present' || op.kind === 'mark' || op.kind === 'field' || op.kind === 'coachNote') void loadRoster({ quiet: true });
}

let started = false;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

function resetIdle() {
  if (!config.idleLockMinutes) return;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => lock(), config.idleLockMinutes * 60_000);
}

// v1.14.127 (CALAHR 1.14.124 item c: "a hard reload jumps to Mon Nov 30 (planned)"): the viewed date is kept in this tab's
// sessionStorage, and a reload the same day comes back to it. A new tab or a new day still opens on Gabe's class-date rule.
export const VIEWED_DATE_KEY = 'mima:viewed-date';
function tabStore(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}
/** The date this tab was showing before a reload (same studio day only), or null. */
export function viewedDateForReload(todayDate: string): string | null {
  try {
    const v = JSON.parse(tabStore()?.getItem(VIEWED_DATE_KEY) || 'null');
    return v && v.on === todayDate && typeof v.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v.date : null;
  } catch {
    return null;
  }
}
let viewedDateWatch = false;
function watchViewedDate() {
  if (viewedDateWatch) return;
  viewedDateWatch = true;
  effect(() => {
    const date = selectedDate.value;
    const on = today.peek(); // the day the date was chosen (not re-stamped at midnight, so a new day opens on the class-date rule)
    try {
      tabStore()?.setItem(VIEWED_DATE_KEY, JSON.stringify({ date, on }));
    } catch {
      /* private mode: a reload uses the class-date rule */
    }
  });
}

/** v1.14.19 (Gabe item 2): the date the app opens on: today if it has classes, else the next date with classes. */
export function openOnClassDate() {
  const kept = viewedDateForReload(today.value);
  watchViewedDate();
  if (kept) {
    autoSkip = null;
    if (kept !== selectedDate.value) {
      selectedDate.value = kept;
      serverRows.value = [];
      classes.value = [];
    }
    return;
  }
  const open = openingDate(today.value, classDayCounts.value, classDayOpts(today.value));
  autoSkip = { dir: 'next', left: 14, origin: today.value };
  if (open !== selectedDate.value) {
    selectedDate.value = open;
    serverRows.value = [];
    classes.value = [];
  }
}

let scheduleLoaded = false;
/** v1.14.19: the server's class weekdays + closed dates (read once per app start; the saved copy is used meanwhile). */
export async function loadSchedule() {
  if (scheduleLoaded) return;
  try {
    const r = await api.getSchedule();
    scheduleLoaded = true;
    setClassSchedule(r);
    // Still on the opening date and it turns out to have no classes: move to the next class date.
    if (autoSkip?.dir === 'next' && selectedDate.value >= today.value && !isClassDay(selectedDate.value, classDayCounts.value, classDayOpts(today.value))) {
      selectDate(nextClassDay(selectedDate.value, 'next', classDayCounts.value, classDayOpts(today.value)), { auto: 'next' });
    }
  } catch {
    // no session yet / offline: tried again on the next roster load
  }
}

export function startApp() {
  if (started) return;
  started = true;
  openOnClassDate(); // v1.14.19 (Gabe item 2)
  startPlatform({ routeName: () => route.value.name }); // platform: error beacon + older-Safari check
  // Platform phase 2: the local write log shows the student's name (kept on this iPad only).
  setAuditNamer((op) =>
    'rowId' in op ? (rowById(op.rowId)?.studentName ?? null) : op.kind === 'photo' ? (serverRows.peek().find((r) => r.studentId === op.studentId)?.studentName ?? null) : null,
  );
  setCoachTokenProvider(() => currentCoachToken());
  setSyncSessionCheck(() => !offlineCoachEnabled.value || (!!deviceSession.value && !offlineCoachPending.value));
  // Gemini H2: never reload onto a new build while marks are queued or being sent.
  setStaleReloadBlocker(() => queue.peek().length > 0 || isSending());
  void startSync({ onRowSaved: syncedRowSaved, onPhotoSaved, onDropped });
  // Gemini H1: a planned-date mark waiting for a coach session goes out as soon as a coach PIN is entered.
  let hadCoach = !!currentCoachToken();
  effect(() => {
    const has = !!(elevation.value && currentCoachToken());
    if (has && !hadCoach && !TEST_MODE) wakeAll();
    hadCoach = has;
  });
  void loadRoster();

  setInterval(() => {
    if (unlocked.value && isOnline.value && route.value.name === 'roster') void loadRoster({ quiet: true });
  }, 60_000);
  document.addEventListener('visibilitychange', () => {
    // Gemini 4.1: not while locked (that read could only answer 401).
    if (document.visibilityState === 'visible' && unlocked.value && isOnline.value) void loadRoster({ quiet: true });
  });

  let wasOnline = isOnline.value;
  effect(() => {
    const on = isOnline.value;
    if (on && !wasOnline) {
      wakeAll();
      void loadRoster({ quiet: true });
    }
    wasOnline = on;
  });
  window.addEventListener('online', () => {
    if (unlocked.value && isOnline.value && rosterFreshness.value && rosterFreshness.value.source !== 'network') {
      void loadRoster({ quiet: true });
    }
  });

  if (config.idleLockMinutes) {
    for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, resetIdle, { passive: true });
    resetIdle();
  }
}

export const gym = gymConfig;
