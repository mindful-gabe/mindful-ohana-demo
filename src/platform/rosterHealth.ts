// Platform reliability: what the stale-data banner shows, and the background retry of a failed roster read.
// Kept apart from src/state/store.ts so the store only calls a few functions (small, easy-to-merge diff).
import { signal } from '@preact/signals';
import { backoffDelayMs, ROSTER_BACKOFF, type BackoffOptions } from './backoff';

export type RosterReason = 'offline' | 'server' | 'rate_limited' | 'empty' | 'app';

export interface RosterFreshness {
  date: string;
  /** network = fresh from the server; cache = a saved copy is on screen; none = nothing to show. */
  source: 'network' | 'cache' | 'none';
  savedAt: number | null;
  reason?: RosterReason;
  /** Short status/code for the banner and beacon ("503 unavailable"); never names or secrets. */
  code?: string;
}

export const rosterFreshness = signal<RosterFreshness | null>(null);
export const rosterRetry = signal<{ attempt: number; nextAt: number } | null>(null);

let timer: ReturnType<typeof setTimeout> | null = null;
let attempt = 0;
let opts: BackoffOptions = ROSTER_BACKOFF;

/** Tests shorten the backoff. */
export function setRosterBackoff(o: BackoffOptions) {
  opts = o;
}

export function reasonOf(err: unknown): { reason: RosterReason; code: string } {
  const e = (err ?? {}) as { name?: string; status?: number; code?: string };
  if (e.name === 'NetworkError') return { reason: 'offline', code: 'network' };
  if (e.name === 'ApiError' && typeof e.status === 'number') {
    const code = `${e.status} ${String(e.code || 'error').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}`;
    return { reason: e.status === 429 ? 'rate_limited' : 'server', code };
  }
  if (e.name === 'BadResponseError') return { reason: 'server', code: `bad_response ${typeof e.status === 'number' ? e.status : ''}`.trim() };
  if (e.name === 'RosterEmptyError') return { reason: 'empty', code: 'empty_response' };
  return { reason: 'app', code: `app ${String(e.name || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 30)}` };
}

/** Schedule one more quiet roster load. Each call waits longer (5 s, 10 s, 20 s … 2 min). */
export function scheduleRosterRetry(run: () => void, now = Date.now()) {
  if (timer) clearTimeout(timer);
  attempt += 1;
  const delay = backoffDelayMs(attempt, opts);
  rosterRetry.value = { attempt, nextAt: now + delay };
  timer = setTimeout(() => {
    timer = null;
    // A hidden app (iPad asleep / other app) waits; the store reloads on visibilitychange anyway.
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    run();
  }, delay);
}

export function clearRosterRetry() {
  if (timer) clearTimeout(timer);
  timer = null;
  attempt = 0;
  rosterRetry.value = null;
}

export function retryAttempt(): number {
  return attempt;
}

// ---------- prefetch ----------
const prefetchedAt = new Map<string, number>();
export const PREFETCH_EVERY_MS = 30 * 60_000;
export let PREFETCH_DELAY_MS = 15_000;
/** Tests shorten the prefetch delay. */
export function setPrefetchDelay(ms: number) {
  PREFETCH_DELAY_MS = ms;
}

/**
 * After today's roster loads, quietly fetch tomorrow's planned roster once every 30 minutes and save it, so the next
 * morning starts with a copy on this iPad even if the first load fails. Never touches the screen.
 */
export function maybePrefetch(date: string, fetchAndSave: (date: string) => Promise<unknown>, now = Date.now()) {
  const last = prefetchedAt.get(date) ?? 0;
  if (now - last < PREFETCH_EVERY_MS) return false;
  prefetchedAt.set(date, now);
  setTimeout(() => {
    fetchAndSave(date).catch(() => prefetchedAt.delete(date));
  }, PREFETCH_DELAY_MS);
  return true;
}

export function resetPrefetch() {
  prefetchedAt.clear();
}
