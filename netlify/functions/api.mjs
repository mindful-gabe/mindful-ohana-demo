// Netlify Function (v2, Web Request/Response): the only server code in the v1.5.3 launch.
// Reads AIRTABLE_PAT, SESSION_SECRET and the PIN hashes from Netlify environment variables.
// See server/secure.mjs for the allowlist, PIN check, sessions and lockout.
import { getStore } from '@netlify/blobs';
import { blobsErrorName, blobsStore, createSecureHandler, loadSecureConfig, memoryFallbackStore, API_HEADERS } from '../../server/secure.mjs';
import { OFFICE_INBOX_STORE_OPTIONS } from '../../server/officeInboxStore.mjs';
import { CONTACT_SHARE_STORE_OPTIONS } from '../../server/contactShareLive.mjs';

let handler = null;
let bootFailed = false;

function envObject() {
  try {
    // eslint-disable-next-line no-undef
    if (typeof Netlify !== 'undefined' && Netlify.env && Netlify.env.toObject) return { ...process.env, ...Netlify.env.toObject() };
  } catch {
    /* fall through */
  }
  return { ...process.env };
}

function boot() {
  if (handler || bootFailed) return handler;
  try {
    const env = envObject();
    const cfg = loadSecureConfig(env);
    // Office Inbox v1 : its own Blobs store, opened lazily so flag-off requests never touch it.
    let rawInboxStore;
    const inboxBlobs = () => (rawInboxStore ||= getStore(OFFICE_INBOX_STORE_OPTIONS));
    const officeInboxStore = {
      get: (...args) => inboxBlobs().get(...args),
      getWithMetadata: (...args) => inboxBlobs().getWithMetadata(...args),
      setJSON: (...args) => inboxBlobs().setJSON(...args),
      list: (...args) => inboxBlobs().list(...args),
    };
    let store;
    const log = (m) => console.log(`[mima-api] ${m}`);
    try {
      // v1.14.38 (review R10): failures are logged (error class only) and reported by /api/health instead of silent
      store = blobsStore(getStore, { log });
    } catch (e) {
      const why = blobsErrorName(e);
      const mem = memoryFallbackStore(why);
      store = {
        ...mem,
        async get(k, { strict = false } = {}) { if (strict || /^(payroll-|notif:)/.test(k)) throw new Error('durable_store_unavailable'); return mem.get(k); },
        async set(k, v, { strict = false } = {}) { if (strict || /^(payroll-|notif:)/.test(k)) throw new Error('durable_store_unavailable'); return mem.set(k, v); },
      };
      log(`lockout store: Blobs unavailable (${why}), using memory`);
    }
    // v1.14.71: contact share's own strong-consistency Blobs store (conditional writes + lease lock). Opened lazily; if Blobs is
    // unavailable every contact-share call fails closed (503). Never the memory fallback above.
    let rawShareStore;
    const shareBlobs = () => (rawShareStore ||= getStore(CONTACT_SHARE_STORE_OPTIONS));
    const contactShareStore = {
      getWithMetadata: (...args) => shareBlobs().getWithMetadata(...args),
      setJSON: (...args) => shareBlobs().setJSON(...args),
      delete: (...args) => shareBlobs().delete(...args),
      list: (...args) => shareBlobs().list(...args),
    };
    handler = createSecureHandler(cfg, { store, log: (s) => console.log(`[mima-api] ${s}`), officeInboxDeps: { env, store: officeInboxStore }, contactShareStore });
  } catch (e) {
    bootFailed = true;
    // GuardError messages never contain secrets (they name the variable, not its value).
    console.log(`[mima-api] NOT SERVING: ${e && e.name === 'GuardError' ? e.message : 'config error'}`);
  }
  return handler;
}

export default async function api(req, context) {
  const h = boot();
  if (!h) return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: API_HEADERS });
  return h(req, { ip: context?.ip, siteUrl: context?.site?.url });
}

export const config = {
  path: ['/api/*', '/lost'], // v1.9.3: /lost = the public Lost & Found page (server/lostFound.mjs)
  // Netlify edge rate limit (all plans, code-based), per IP. v1.14.47 (CALAHR round 2, item 1): this was 120 / 60 s, and the whole
  // studio (every iPad and phone) shares ONE public IP. Opening Office (about 15 reads) while an iPad marks a class went over it,
  // and Netlify answered 429 before the function ran (nothing in the function logs), so Pay & hours showed "busy" every time.
  // The function's own brakes (400 / min per IP, 200 / min per device, PIN limits and lockouts) stay in server/secure.mjs.
  rateLimit: { windowLimit: 600, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
