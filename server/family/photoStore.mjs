// Storage adapters for family photo bytes.
// Two adapters with the same shape:
//   memoryPhotoStore()  tests and local dev. URLs are memory://… (never fetched by a browser in tests).
//   r2PhotoStore(...)   Cloudflare R2, PRIVATE bucket, S3 SigV4 presigned URLs (signed locally, no network call to presign).
// The server never proxies image bytes: browsers PUT/GET straight to the store with short-lived presigned URLs. The ONLY bytes the
// server reads are the first 64 KB of each rendition on finalize (a ranged GET), to check the JPEG has no EXIF/XMP/GPS.
// Never built: a public bucket URL, an r2.dev URL or a custom public domain.
import crypto from 'node:crypto';

export const PUT_SECONDS = 300; // 5 minutes
export const GET_THUMB_SECONDS = 600; // 10 minutes
export const GET_DISPLAY_SECONDS = 300; // 5 minutes
export const HEAD_BYTES = 65536;
const KEY_RE = /^[a-z0-9-]{1,32}\/ph_[A-Za-z0-9_-]{8,40}\/(thumb|display)\.jpg$/;

export const photoKey = (gym, photoId, rendition) => `${gym}/${photoId}/${rendition}.jpg`;
export function assertKey(key) {
  if (!KEY_RE.test(key)) throw new Error('bad photo key');
  return key;
}

/** In-memory store. `uploads` lets tests play the browser's PUT; `reads` counts every byte the server read. */
export function memoryPhotoStore({ now = () => Date.now() } = {}) {
  const objects = new Map();
  const stats = { bytesRead: 0, ranged: 0 };
  const url = (verb, key, seconds) => `memory://photos/${assertKey(key)}?verb=${verb}&exp=${Math.floor(now() / 1000) + seconds}`;
  return {
    kind: 'memory',
    stats,
    presignPut(key, { seconds = PUT_SECONDS } = {}) {
      return { url: url('PUT', key, Math.min(seconds, PUT_SECONDS)), expiresIn: Math.min(seconds, PUT_SECONDS), headers: { 'content-type': 'image/jpeg' } };
    },
    presignGet(key, { seconds = GET_DISPLAY_SECONDS } = {}) {
      return url('GET', key, Math.min(seconds, GET_THUMB_SECONDS));
    },
    /** Test helper: what the browser's PUT would have stored. */
    upload(key, bytes) {
      objects.set(assertKey(key), Buffer.from(bytes));
    },
    async head(key) {
      const b = objects.get(assertKey(key));
      return b ? { size: b.length } : null;
    },
    async readStart(key, n = HEAD_BYTES) {
      const b = objects.get(assertKey(key));
      if (!b) return null;
      const out = b.subarray(0, Math.min(n, HEAD_BYTES));
      stats.bytesRead += out.length;
      stats.ranged += 1;
      return out;
    },
    async del(key) {
      objects.delete(assertKey(key));
    },
    has: (key) => objects.has(key),
  };
}

// ---------------- Cloudflare R2 (S3 API, SigV4) ----------------
const sha256hex = (v) => crypto.createHash('sha256').update(v).digest('hex');
const hmac = (k, v) => crypto.createHmac('sha256', k).update(v).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encPath = (p) => p.split('/').map(enc).join('/');

export function r2PhotoStore({ accountId, accessKeyId, secret, bucket, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
  if (!/^[a-f0-9]{32}$/.test(String(accountId || '')) || !accessKeyId || !secret || !/^[a-z0-9][a-z0-9-]{2,62}$/.test(String(bucket || ''))) throw new Error('R2 photo store is not configured');
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const region = 'auto';
  const stamp = () => {
    const d = new Date(now()).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    return { amz: d, day: d.slice(0, 8) };
  };
  const signingKey = (day) => hmac(hmac(hmac(hmac(`AWS4${secret}`, day), region), 's3'), 'aws4_request');

  /** Presigned URL (query-string auth). Only host (and content-type for PUT) are signed headers. */
  function presign(method, key, seconds, contentType = null) {
    const { amz, day } = stamp();
    const scope = `${day}/${region}/s3/aws4_request`;
    const path = `/${bucket}/${encPath(assertKey(key))}`;
    const signedHeaders = contentType ? 'content-type;host' : 'host';
    const q = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': `${accessKeyId}/${scope}`,
      'X-Amz-Date': amz,
      'X-Amz-Expires': String(seconds),
      'X-Amz-SignedHeaders': signedHeaders,
    };
    const qs = Object.keys(q).sort().map((k) => `${enc(k)}=${enc(q[k])}`).join('&');
    const canonHeaders = contentType ? `content-type:${contentType}\nhost:${host}\n` : `host:${host}\n`;
    const canonical = [method, path, qs, canonHeaders, signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n');
    const toSign = ['AWS4-HMAC-SHA256', amz, scope, sha256hex(canonical)].join('\n');
    const sig = crypto.createHmac('sha256', signingKey(day)).update(toSign).digest('hex');
    return `https://${host}${path}?${qs}&X-Amz-Signature=${sig}`;
  }

  /** Server-side request with header auth (HEAD, ranged GET, DELETE). Never sends or receives a whole photo. */
  async function call(method, key, extraHeaders = {}) {
    const { amz, day } = stamp();
    const scope = `${day}/${region}/s3/aws4_request`;
    const path = `/${bucket}/${encPath(assertKey(key))}`;
    const headers = { host, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD', 'x-amz-date': amz, ...extraHeaders };
    const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
    const canonHeaders = names.map((n) => `${n}:${String(headers[Object.keys(headers).find((h) => h.toLowerCase() === n)]).trim()}\n`).join('');
    const canonical = [method, path, '', canonHeaders, names.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
    const toSign = ['AWS4-HMAC-SHA256', amz, scope, sha256hex(canonical)].join('\n');
    const sig = crypto.createHmac('sha256', signingKey(day)).update(toSign).digest('hex');
    const { host: _h, ...send } = headers;
    return fetchImpl(`https://${host}${path}`, {
      method,
      headers: { ...send, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}` },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
  }

  return {
    kind: 'r2',
    presignPut(key, { seconds = PUT_SECONDS } = {}) {
      const s = Math.min(seconds, PUT_SECONDS);
      return { url: presign('PUT', key, s, 'image/jpeg'), expiresIn: s, headers: { 'content-type': 'image/jpeg' } };
    },
    presignGet(key, { seconds = GET_DISPLAY_SECONDS } = {}) {
      return presign('GET', key, Math.min(seconds, GET_THUMB_SECONDS));
    },
    async head(key) {
      const r = await call('HEAD', key);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`r2 head ${r.status}`);
      return { size: Number(r.headers.get('content-length') || 0) };
    },
    async readStart(key, n = HEAD_BYTES) {
      const r = await call('GET', key, { range: `bytes=0-${Math.min(n, HEAD_BYTES) - 1}` });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`r2 get ${r.status}`);
      const b = Buffer.from(await r.arrayBuffer());
      return b.subarray(0, Math.min(n, HEAD_BYTES));
    },
    async del(key) {
      const r = await call('DELETE', key);
      if (!r.ok && r.status !== 404) throw new Error(`r2 delete ${r.status}`);
    },
  };
}
