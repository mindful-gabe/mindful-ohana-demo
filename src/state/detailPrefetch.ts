// v1.10.2 (Gabe, 18 Nov 2026): "when I've clicked into the details view for a student from student mode, but
// especially from coach mode, it takes too long to load their data. Can all that data be loaded in the backend
// shortly after the main menu cards are loaded?"
//
// After the roster's cards are on screen, this quietly fetches every rostered student's detail data in idle time:
// Students' View data always, Coach view data only while Coach mode already has a live coach session (it never asks
// for a PIN). Tapping in then draws instantly from this in-memory cache and refreshes quietly.
//
// Gentle on the server and Airtable (the 17 Nov 429 incident): at most 2 requests at a time, a gap between starts,
// paused while the iPad has attendance writes waiting (marking present always goes first) or the screen is hidden,
// and a run stops at the first 429 / 5xx / no-wifi answer. Read-only routes the app already calls; nothing new is
// asked of the server, no field list changes, and only the existing coach session token is used (never a write key).
import { effect } from '@preact/signals';
import { api, ApiError, type CoachDetail, type RosterRow, type StudentFacing } from '../api';
import { elevation, serverRows, activeClassId, route } from './store';
import { coachModeOn } from './rosterMode';
import { queue } from '../sync/syncEngine';

export const PREFETCH = Object.freeze({
  /** Wait this long after the cards change before starting (lets the screen settle first). */
  startDelayMs: 1500,
  /** v1.14.72 (CALAHR D4): the first run after launch / unlock waits longer. */
  firstDelayMs: 6000,
  concurrency: 2,
  /** Minimum gap between two request starts: ≤ 30 a minute. The server allows 90 a minute per IP address and every
   *  iPad on the studio wifi shares one address, so two iPads prefetching at once still leave room for attendance. */
  gapMs: 2000,
  /** A cached copy younger than this is not fetched again by the prefetcher. */
  ttlMs: 5 * 60_000,
  /** Never more than this many requests in one run. */
  maxPerRun: 60,
});

export interface Cached<T> {
  data: T;
  at: number;
}
type Kind = 'student' | 'coach';
const caches: Record<Kind, Map<string, Cached<unknown>>> = { student: new Map(), coach: new Map() };
const inflight: Record<Kind, Map<string, Promise<unknown>>> = { student: new Map(), coach: new Map() };

export function cachedDetail<T>(kind: Kind, key: string, now = Date.now()): Cached<T> | null {
  const c = caches[kind].get(key) as Cached<T> | undefined;
  if (!c) return null;
  if (now - c.at > 30 * 60_000) {
    caches[kind].delete(key); // too old to show at all
    return null;
  }
  return c;
}

export function putDetail<T>(kind: Kind, key: string, data: T, now = Date.now()) {
  caches[kind].set(key, { data, at: now });
}

export function clearDetailCache() {
  caches.student.clear();
  caches.coach.clear();
}

/** One shared request per row: a tap while the prefetch is already fetching that row waits for the same answer. */
export function fetchDetail<T>(kind: Kind, key: string, load: () => Promise<T>): Promise<T> {
  const running = inflight[kind].get(key) as Promise<T> | undefined;
  if (running) return running;
  const p = load()
    .then((d) => {
      putDetail(kind, key, d);
      return d;
    })
    .finally(() => inflight[kind].delete(key));
  inflight[kind].set(key, p);
  return p;
}

/** Cache key: the row AND its student (a "change student" on the row must never show the old student's data). */
export const detailKey = (rowId: string, studentId: string | null | undefined) => `${rowId}:${studentId ?? ''}`;
export const loadStudentDetail = (rowId: string, key: string) => fetchDetail<StudentFacing>('student', key, () => api.getStudentFacing(rowId));
export const loadCoachDetailWithToken = (rowId: string, key: string, token: string) => fetchDetail<CoachDetail>('coach', key, () => api.getCoachDetail(rowId, token));

// ---------------- the background run ----------------

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const idle = (): Promise<void> =>
  new Promise((r) => {
    const w = typeof window !== 'undefined' ? (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }) : undefined;
    if (w?.requestIdleCallback) w.requestIdleCallback(() => r(), { timeout: 2000 });
    else setTimeout(r, 50); // Safari has no requestIdleCallback
  });

/** The live coach session, without ever prompting (null = Student mode or no session: skip coach data). */
function liveCoachToken(now = Date.now()): string | null {
  if (!coachModeOn.value) return null;
  const e = elevation.value;
  if (!e || (e.role !== 'coach' && e.role !== 'admin') || e.expiresAt - now < 30_000) return null;
  return e.token;
}

// v1.14.82 (CALAHR item 4): also wait while a student's details window is open (the coach's own read goes first)
const busy = () => (typeof document !== 'undefined' && document.hidden) || queue.value.some((q) => q.state !== 'error') || route.value.name !== 'roster';

/** Rows worth prefetching: the class on screen first, then the rest of the day. */
export function prefetchOrder(list: RosterRow[], activeId: string | null): RosterRow[] {
  const seen = new Set<string>();
  const out: RosterRow[] = [];
  for (const r of [...list.filter((r) => r.classId === activeId), ...list.filter((r) => r.classId !== activeId)]) {
    if (!r.id || seen.has(r.id) || !r.studentId) continue;
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

let gen = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
export const prefetchStats = { runs: 0, requests: 0, stoppedBy: null as string | null };

export function schedulePrefetch(delay: number = PREFETCH.startDelayMs) {
  if (timer) clearTimeout(timer);
  const my = ++gen;
  timer = setTimeout(() => {
    timer = null;
    void runPrefetch(my);
  }, delay);
}

export async function runPrefetch(my = ++gen): Promise<void> {
  prefetchStats.runs++;
  prefetchStats.stoppedBy = null;
  const jobs: { kind: Kind; rowId: string; key: string }[] = [];
  const now = Date.now();
  const coachToken = liveCoachToken(now);
  for (const r of prefetchOrder(serverRows.value, activeClassId.value)) {
    const key = detailKey(r.id, r.studentId);
    if (coachToken && !fresh('coach', key, now)) jobs.push({ kind: 'coach', rowId: r.id, key });
    if (!fresh('student', key, now)) jobs.push({ kind: 'student', rowId: r.id, key });
  }
  // Coach mode: the coach rows first (that's the slow tap Gabe meant), then Students' View rows.
  jobs.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'coach' ? -1 : 1));
  const todo = jobs.slice(0, PREFETCH.maxPerRun);
  let lastStart = 0;
  let stop = false;
  const worker = async () => {
    while (!stop && todo.length) {
      if (my !== gen) return; // the date or roster changed: a newer run takes over
      while (busy()) {
        await sleep(1000);
        if (my !== gen) return;
      }
      await idle();
      const wait = lastStart + PREFETCH.gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      if (my !== gen || stop) return;
      const job = todo.shift();
      if (!job) return;
      lastStart = Date.now();
      prefetchStats.requests++;
      try {
        if (job.kind === 'student') await loadStudentDetail(job.rowId, job.key);
        else {
          const tok = liveCoachToken();
          if (!tok) continue; // Coach mode ended: skip the rest of the coach rows quietly
          await loadCoachDetailWithToken(job.rowId, job.key, tok);
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) continue; // that row is gone; keep going
        stop = true; // 429 / 5xx / 403 / no wifi: stop and leave it to the next roster load
        prefetchStats.stoppedBy = e instanceof ApiError ? `${e.status}` : e instanceof Error ? e.name : 'error';
      }
    }
  };
  await Promise.all(Array.from({ length: PREFETCH.concurrency }, worker));
}

function fresh(kind: Kind, key: string, now: number) {
  const c = caches[kind].get(key);
  return !!c && now - c.at < PREFETCH.ttlMs;
}

let started = false;
/** Call once at app start. Re-plans whenever the roster's rows change or Coach mode gets a session. */
export function startDetailPrefetch() {
  if (started) return;
  started = true;
  let lastKey = '';
  effect(() => {
    const ids = serverRows.value.map((r) => r.id).join(',');
    const coach = coachModeOn.value && !!elevation.value?.token;
    const key = `${ids}|${coach ? 'c' : 's'}`;
    if (!ids || key === lastKey) return;
    const firstRun = !lastKey;
    lastKey = key;
    // v1.14.72 (CALAHR D4): the first run after launch waits until the cards have been on screen a while, so the start-up reads
    // (status, card rates, ratings...) go first; later changes keep the short delay.
    schedulePrefetch(firstRun ? PREFETCH.firstDelayMs : PREFETCH.startDelayMs);
  });
}

/** Tests only. */
export function resetDetailPrefetch() {
  gen++;
  if (timer) clearTimeout(timer);
  timer = null;
  clearDetailCache();
  inflight.student.clear();
  inflight.coach.clear();
  prefetchStats.runs = 0;
  prefetchStats.requests = 0;
  prefetchStats.stoppedBy = null;
}
