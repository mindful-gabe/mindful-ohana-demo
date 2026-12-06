// Platform reliability: only ONE copy of the app on this iPad sends queued writes at a time (Safari tab + home-screen
// app, or a reload overlapping the old page). Uses the Web Locks API where it exists (Safari 15.4+); older Safari gets
// a localStorage lease that expires on its own if a page dies while holding it.
export const LEASE_MS = 15_000;

type Release = () => void;

interface LocksLike {
  request(name: string, opts: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<void> | void): Promise<unknown>;
}

const ownerId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** localStorage lease: returns a release function, or null when another live page holds it. */
export function tryLease(name: string, now = Date.now(), owner = ownerId, s: Storage | null = storage()): Release | null {
  if (!s) return () => undefined; // no storage at all: nothing to coordinate with
  const key = `mima.lease.${name}`;
  try {
    const cur = JSON.parse(s.getItem(key) || 'null') as { owner: string; until: number } | null;
    if (cur && cur.owner !== owner && cur.until > now) return null;
    s.setItem(key, JSON.stringify({ owner, until: now + LEASE_MS }));
    const back = JSON.parse(s.getItem(key) || 'null') as { owner: string } | null;
    if (!back || back.owner !== owner) return null;
  } catch {
    return () => undefined;
  }
  return () => {
    try {
      const cur = JSON.parse(s.getItem(key) || 'null') as { owner: string } | null;
      if (cur?.owner === owner) s.removeItem(key);
    } catch {
      /* ignore */
    }
  };
}

/**
 * Runs `fn` while holding the send lock. Resolves false (without running) when another page holds it; the caller just
 * tries again on its next timer.
 */
export async function withSendLock(name: string, fn: () => Promise<void>, locks: LocksLike | null | undefined = (globalThis.navigator as unknown as { locks?: LocksLike } | undefined)?.locks): Promise<boolean> {
  if (locks && typeof locks.request === 'function') {
    let ran = false;
    await locks.request(name, { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      ran = true;
      await fn();
    });
    return ran;
  }
  const release = tryLease(name);
  if (!release) return false;
  // Keep the lease alive while a long send is running (each renewal pushes the expiry out again).
  const renew = setInterval(() => tryLease(name), LEASE_MS / 3);
  try {
    await fn();
  } finally {
    clearInterval(renew);
    release();
  }
  return true;
}
