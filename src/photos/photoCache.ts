// Photo cache keyed by attachment id (Airtable attachment URLs can
// expire, so keep our own copy). Blobs live in IndexedDB; this module hands out
// object URLs. Falls back to the original URL if caching fails.
import { get, set } from 'idb-keyval';
import type { Attachment } from '../api';

const PREFIX = 'photo:';
export const IDB_CAP_MS = 1500;
export const FETCH_CAP_MS = 10_000;
function capped<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p.catch(() => fallback), new Promise<T>((r) => { t = setTimeout(() => r(fallback), ms); })]).finally(() => clearTimeout(t));
}
const objectUrls = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

export function cachedUrlSync(att: Attachment): string | null {
  return objectUrls.get(att.id) ?? null;
}

export function photoUrl(att: Attachment): Promise<string> {
  const hit = objectUrls.get(att.id);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(att.id);
  if (pending) return pending;
  const p = (async () => {
    try {
      // v1.14.83 (CALAHR item 5): a stuck IndexedDB read or download can never hold a photo: both are capped
      let blob = await capped(get<Blob>(PREFIX + att.id), IDB_CAP_MS, undefined);
      if (!blob) {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), FETCH_CAP_MS) : null;
        const res = await fetch(att.url, ctrl ? { signal: ctrl.signal } : undefined).finally(() => timer && clearTimeout(timer));
        if (!res.ok) throw new Error(String(res.status));
        blob = await res.blob();
        set(PREFIX + att.id, blob).catch(() => undefined);
      }
      const url = URL.createObjectURL(blob);
      objectUrls.set(att.id, url);
      return url;
    } catch {
      return att.url;
    } finally {
      inflight.delete(att.id);
    }
  })();
  inflight.set(att.id, p);
  return p;
}

/** Put a just-taken photo into the cache so it shows immediately and offline. */
export function primePhoto(attId: string, blob: Blob): string {
  const url = URL.createObjectURL(blob);
  objectUrls.set(attId, url);
  set(PREFIX + attId, blob).catch(() => undefined);
  return url;
}
