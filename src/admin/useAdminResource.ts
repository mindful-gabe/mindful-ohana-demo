import { useEffect, useRef, useState } from 'preact/hooks';
import { AdminRequestError, requestAdmin, type AdminSession } from './api';

export type Resource<T> = { data?: T; failed?: boolean; errorStatus?: number };

// v1.14.47 (CALAHR round 2, item 2): Office reads are kept for this session (in memory only, per signed-in person), so going
// back to a tab shows the last copy at once while a fresh read runs behind it. Prefetch fills the same cache.
const MAX_CACHED = 40;
const READ_TIMEOUT_MS = 30_000;
const cache = new Map<string, unknown>();
type PendingRead = {
  promise: Promise<unknown>;
  consumers: number;
  cancel: () => void;
};
const inFlight = new Map<string, PendingRead>();
const cacheKey = (path: string, s: AdminSession) => `${s.personalToken ?? s.coachToken}|${path}`;
function remember(key: string, data: unknown) {
  cache.delete(key);
  cache.set(key, data);
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
}
export function cachedAdminResource<T>(path: string, s: AdminSession): T | undefined {
  return cache.get(cacheKey(path, s)) as T | undefined;
}
/** Share ordinary reads and prefetches; unmounting one consumer must not cancel another's read. */
function acquireAdminResource<T>(path: string, s: AdminSession, force = false) {
  const key = cacheKey(path, s);
  const pending = (!force && inFlight.get(key)) || startAdminRead(key, path, s);
  pending.consumers++;
  return {
    promise: pending.promise as Promise<T>,
    release: () => {
      if (--pending.consumers === 0) pending.cancel();
    },
  };
}

function startAdminRead(key: string, path: string, s: AdminSession): PendingRead {
  const controller = new AbortController();
  let settled = false;
  const discard = () => {
    clearTimeout(timer);
    if (inFlight.get(key) === pending) inFlight.delete(key);
  };
  const cancel = () => {
    if (settled) return;
    discard();
    controller.abort();
  };
  const timer = setTimeout(cancel, READ_TIMEOUT_MS);
  const pending: PendingRead = {
    consumers: 0,
    cancel,
    promise: requestAdmin(path, s, { signal: controller.signal }).then((data) => {
      if (inFlight.get(key) === pending) remember(key, data);
      return data;
    }).finally(() => {
      settled = true;
      discard();
    }),
  };
  inFlight.set(key, pending);
  return pending;
}
/** Read in the background once; failures are retried when the screen opens. */
export function prefetchAdminResource(path: string, s: AdminSession): Promise<void> {
  if (cache.has(cacheKey(path, s))) return Promise.resolve();
  const read = acquireAdminResource(path, s);
  return read.promise.then(() => undefined, () => undefined).finally(read.release);
}
/** Tests / sign-out: forget every cached Office read. */
export function clearAdminResourceCache() {
  cache.clear();
  inFlight.clear();
}

export function useAdminResource<T>(path: string | null, session: AdminSession, refresh: number, onUnauthorized: () => void, keepPrevious = false) {
  const { coachToken, personalToken } = session;
  const [result, setResult] = useState<Resource<T>>({});
  const onDenied = useRef(onUnauthorized);
  const lastRead = useRef<{ path: string; coachToken: string; personalToken?: string; refresh: number }>();
  const sameRead = lastRead.current?.path === path && lastRead.current.coachToken === coachToken &&
    lastRead.current.personalToken === personalToken;
  onDenied.current = onUnauthorized;

  useEffect(() => {
    if (!path) return;
    let active = true;
    const retain = keepPrevious && sameRead;
    const key = cacheKey(path, { coachToken, personalToken });
    const cached = cache.get(key) as T | undefined;
    const force = refresh > 0 && (!sameRead || lastRead.current?.refresh !== refresh);
    lastRead.current = { path, coachToken, personalToken, refresh };
    setResult((old) => retain ? { data: old.data } : cached !== undefined ? { data: cached } : {});
    const read = acquireAdminResource<T>(path, { coachToken, personalToken }, force);
    void read.promise.then((data) => {
      if (active) setResult({ data });
    }).catch((error) => {
      if (!active) return;
      if (error instanceof AdminRequestError && (error.status === 401 || error.status === 403)) {
        cache.delete(key);
        setResult({});
        onDenied.current();
      } else setResult((old) => ({ failed: true, errorStatus: error instanceof AdminRequestError ? error.status : undefined, data: retain || cached !== undefined ? old.data : undefined }));
    });
    return () => {
      active = false;
      read.release();
    };
  }, [path, coachToken, personalToken, refresh, keepPrevious]);

  if (sameRead) return result;
  if (path) {
    const cached = cache.get(cacheKey(path, { coachToken, personalToken })) as T | undefined;
    if (cached !== undefined) return { data: cached };
  }
  return {};
}
