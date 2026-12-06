// Platform reliability: small JSON values that must survive a reload even when IndexedDB is
// broken. Older iPad Safari (and private mode) can throw on IndexedDB open/put, or lose it after a storage purge, so
// every write goes to IndexedDB AND a localStorage mirror, each stamped with a revision. A read returns the copy with
// the higher revision, so a stale mirror can never resurrect data that was already removed (e.g. a write that was sent).
// Only for small values (queues, ledgers). Big values (rosters) use rosterCache.ts.
import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval';

interface Stamped<T> {
  rev: number;
  v: T;
}

let lastRev = 0;
/** Strictly increasing on this device, even within one millisecond. */
export function nextRev(now = Date.now()): number {
  lastRev = Math.max(lastRev + 1, now * 1000);
  return lastRev;
}

function ls(): Storage | null {
  try {
    const s = globalThis.localStorage;
    return s && typeof s.getItem === 'function' ? s : null;
  } catch {
    return null; // Safari with storage blocked throws on access
  }
}

function isStamped<T>(x: unknown): x is Stamped<T> {
  return !!x && typeof x === 'object' && typeof (x as Stamped<T>).rev === 'number' && 'v' in (x as object);
}

export interface DurableReadResult<T> {
  value: T | undefined;
  /** Where the winning copy came from (tests and the error beacon only). */
  from: 'idb' | 'localStorage' | 'none';
}

export async function durableGet<T>(key: string): Promise<DurableReadResult<T>> {
  let a: Stamped<T> | undefined;
  let b: Stamped<T> | undefined;
  try {
    // The IndexedDB value stays in its original shape (an older build after a rollback still reads it); its revision
    // lives beside it. A value written before the platform layer has no revision and counts as 0.
    const raw = await idbGet<unknown>(key);
    if (raw !== undefined) {
      const rev = await idbGet<unknown>(`${key}:rev`).catch(() => undefined);
      a = { rev: typeof rev === 'number' ? rev : 0, v: raw as T };
    }
  } catch {
    /* IndexedDB unavailable */
  }
  try {
    const t = ls()?.getItem(`durable:${key}`);
    if (t) {
      const parsed = JSON.parse(t) as unknown;
      if (isStamped<T>(parsed)) b = parsed;
    }
  } catch {
    /* corrupt mirror: ignore */
  }
  if (a && b) return b.rev > a.rev ? { value: b.v, from: 'localStorage' } : { value: a.v, from: 'idb' };
  if (a) return { value: a.v, from: 'idb' };
  if (b) return { value: b.v, from: 'localStorage' };
  return { value: undefined, from: 'none' };
}

/** Writes both copies. Resolves true when at least one copy was saved. */
export async function durableSet<T>(key: string, value: T): Promise<boolean> {
  const s: Stamped<T> = { rev: nextRev(), v: value };
  let ok = false;
  try {
    ls()?.setItem(`durable:${key}`, JSON.stringify(s));
    ok = true;
  } catch {
    /* quota or blocked */
  }
  try {
    await idbSet(key, value);
    await idbSet(`${key}:rev`, s.rev);
    ok = true;
  } catch {
    /* IndexedDB unavailable */
  }
  return ok;
}

export async function durableDel(key: string): Promise<void> {
  try {
    ls()?.removeItem(`durable:${key}`);
  } catch {
    /* ignore */
  }
  await idbDel(key).catch(() => undefined);
  await idbDel(`${key}:rev`).catch(() => undefined);
}
