import type { InboxBlobStore } from '../server/officeInboxStore.mjs';

/** Fake raw Netlify store, including etags, preconditions, and pagination. */
export function officeInboxFakeStore({ conditional = true, pageSize = 50 } = {}) {
  const blobs = new Map<string, { value: unknown; etag: string }>();
  let version = 0;
  const fake: InboxBlobStore = {
    async get(key) { return structuredClone(blobs.get(key)?.value ?? null); },
    async setJSON(key, value, options = {}) {
      const existing = blobs.get(key);
      if (conditional && ((options.onlyIfNew && existing) || (options.onlyIfMatch && existing?.etag !== options.onlyIfMatch))) return { modified: false };
      blobs.set(key, { value: structuredClone(value), etag: String(++version) });
      return { modified: true };
    },
    async list({ prefix, cursor }) {
      const keys = [...blobs.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = Number(cursor || 0), end = start + pageSize;
      return { blobs: keys.slice(start, end).map((key) => ({ key })), ...(end < keys.length ? { cursor: String(end) } : {}) };
    },
    ...(conditional ? { async getWithMetadata(key: string) {
      const entry = blobs.get(key); return entry ? { data: structuredClone(entry.value), etag: entry.etag } : null;
    } } : {}),
  };
  return { store: fake, blobs };
}
