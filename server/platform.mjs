// Platform reliability: GET /api/health and POST /api/beacon, kept out of secure.mjs so the
// request handler only needs a two-line hook (easy to merge with the other work on test).
//
// GET /api/health          -> { ok, version, time, studio, checks: { config } }  (no Airtable call, no session)
// GET /api/health?deep=1   -> also one tiny Airtable read (1 record, 1 field), cached 60 s per function instance,
//                             so it can't be used to hammer Airtable. Says ok / slow / failing with the upstream status.
// POST /api/beacon         -> one short line from an iPad (error codes, app version, Safari version) written to the
//                             function log. No session needed (the roster may be failing BECAUSE the session is gone),
//                             but: same-origin only (secure.mjs checks Origin first), JSON only, <= 1.5 KB, fixed keys,
//                             scrubbed values, 20 per minute per IP. Nothing is stored and nothing is written to Airtable.

import { CLASSES_TABLE } from './mapping.mjs';
import { LIVE_BASE_ID } from './config.mjs';

/** A well-formed record id that never exists; the deep health check only proves Airtable answers. */
export const HEALTH_PROBE_ID = 'recDemodTRBJUdHPu';

export const BEACON_KINDS = Object.freeze([
  'roster_load_failed',
  'roster_cache_shown',
  'roster_empty_suspicious',
  'app_error',
  'unhandled_rejection',
  'compat',
  'queue_unconfirmed',
  'queue_superseded',
]);
export const BEACON_KEYS = Object.freeze(['v', 'kind', 'code', 'app', 'route', 'online', 'ua', 'msg', 'missing']);
export const BEACON_MAX_BYTES = 1536;
export const BEACON_PER_MINUTE = 20;
export const DEEP_HEALTH_CACHE_MS = 60_000;
export const SERVERLOG_PREFIX = 'platformlog:';
export const SERVERLOG_PER_DAY = 300;
export const SERVERLOG_KEEP_DAYS = 14;

/** YYYY-MM-DD in the studio's time zone (Hawaii). */
export function hstDay(ms, timeZone = 'Pacific/Honolulu') {
  timeZone = timeZone || 'Pacific/Honolulu'; // platform phase 4: cfg.timezone (undefined on old configs -> HST)
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(ms));
}

/** Same scrubbing as the iPad (src/platform/beacon.ts): no record ids, phones, emails, tokens or URLs in the log. */
export function scrubText(text, max = 160) {
  let s = String(text ?? '');
  s = s
    .replace(/\b(rec|tbl|fld|app|sel|viw|pat)[A-Za-z0-9]{14,}\b[.\w]*/g, '$1…')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '[number]')
    .replace(/\b(Bearer|token|pin|secret|key)\b\s*[:=]?\s*\S+/gi, '$1 [hidden]')
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/** Validates and flattens a beacon body into one log line. Returns null when the body is refused. */
export function beaconLine(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  if (Object.keys(body).some((k) => !BEACON_KEYS.includes(k))) return null;
  if (body.v !== 1 || !BEACON_KINDS.includes(body.kind)) return null;
  const code = String(body.code ?? '').replace(/[^A-Za-z0-9 _.:-]/g, '').slice(0, 60);
  const app = String(body.app ?? '').replace(/[^0-9A-Za-z.-]/g, '').slice(0, 20);
  const parts = [`kind=${body.kind}`, `code=${JSON.stringify(code)}`, `app=${app || '?'}`];
  if (body.route) parts.push(`route=${JSON.stringify(scrubText(body.route, 40))}`);
  parts.push(`online=${body.online === false ? 0 : 1}`);
  if (body.ua) parts.push(`ua=${JSON.stringify(scrubText(body.ua, 60))}`);
  if (body.msg) parts.push(`msg=${JSON.stringify(scrubText(body.msg))}`);
  if (Array.isArray(body.missing) && body.missing.length)
    parts.push(`missing=${JSON.stringify(body.missing.slice(0, 20).map((m) => scrubText(m, 30)))}`);
  return parts.join(' ');
}

/**
 * Builds the platform routes. Returns `handle(req, url, ctx)` which answers a Response for its own paths and null for
 * everything else. ctx = { json, note, ipAllow, ip, readBody }. Deps (cfg, client, now) come from createSecureHandler.
 */
export function createPlatformRoutes(cfg, { client, now = () => Date.now(), store = null } = {}) {
  let deep = null; // { at, result }

  /** Phase 2: beacon lines are also kept 14 days in the server store (per HST day, newest 300) for Office mode. */
  async function keepBeacon(line) {
    if (!store) return;
    const t = now();
    const key = `${SERVERLOG_PREFIX}${hstDay(t, cfg.timezone)}`;
    try {
      const day = (await store.get(key)) || [];
      await store.set(key, [...(Array.isArray(day) ? day : []), { at: new Date(t).toISOString(), line }].slice(-SERVERLOG_PER_DAY));
      // The store has no list/delete: overwrite the day that just fell out of the 14-day window.
      await store.set(`${SERVERLOG_PREFIX}${hstDay(t - SERVERLOG_KEEP_DAYS * 86_400_000, cfg.timezone)}`, []);
    } catch {
      /* the log line in the function log is enough */
    }
  }

  async function deepCheck() {
    const t = now();
    if (deep && t - deep.at < DEEP_HEALTH_CACHE_MS) return { ...deep.result, cachedForMs: t - deep.at };
    let result;
    const started = Date.now();
    try {
      if (!client || typeof client.recordExists !== 'function') result = { airtable: 'unknown' };
      else {
        // The smallest possible read: one filtered GET on Classes (maxRecords 1, one field) for an id that doesn't exist.
        await client.recordExists(CLASSES_TABLE, HEALTH_PROBE_ID);
        const ms = Date.now() - started;
        result = { airtable: ms > 4000 ? 'slow' : 'ok', airtableMs: ms };
      }
    } catch (e) {
      result = { airtable: 'failing', upstream: typeof e?.status === 'number' ? e.status : 'error' };
    }
    deep = { at: t, result };
    return { ...result, cachedForMs: 0 };
  }

  return async function handle(req, url, ctx) {
    const path = url.pathname;
    const method = req.method.toUpperCase();
    if (path === '/api/health') {
      if (method !== 'GET') return ctx.note('method', 405);
      const keys = [...url.searchParams.keys()];
      if (keys.some((k) => k !== 'deep')) return ctx.note('bad_query', 400);
      const body = {
        ok: true,
        version: cfg.version,
        time: new Date(now()).toISOString(),
        studio: cfg.gymId,
        // v1.10.4 (Gabe, 18 Nov 12:35 PM HST): footer TEST / LIVE badge. From the server's profile AND its pinned base
        // (never the hostname): "live" only when the production profile is on the live MiMA base; "test" only when the
        // test profile is on the MiMA TEST copy; anything else "unknown". No base ids in the answer.
        environment: environmentOf(cfg),
        checks: { config: 'ok' },
      };
      // v1.14.38 (review R10): is this instance really using Netlify Blobs (lockouts, PIN changes)? Error class only, no values.
      if (store?.state) {
        body.checks.store = store.state.kind !== 'blobs' ? `memory (${store.state.lastError || 'unavailable'})` : store.state.lastError ? `falling back (${store.state.lastError})` : 'blobs';
      }
      if (url.searchParams.get('deep') === '1') {
        if (!ctx.ipAllow(`health:${ctx.ip}`, 6)) return ctx.note('health_rate', 429);
        const d = await deepCheck();
        body.checks = { ...body.checks, ...d };
        if (typeof store?.probe === 'function') body.checks.storeProbe = await store.probe(); // R10: write + read one key in Blobs
        body.ok = d.airtable !== 'failing';
        return ctx.json(body.ok ? 200 : 503, body);
      }
      return ctx.json(200, body);
    }
    if (path === '/api/beacon') {
      if (method !== 'POST') return ctx.note('method', 405);
      if (!ctx.ipAllow(`beacon:${ctx.ip}`, BEACON_PER_MINUTE)) return ctx.note('beacon_rate', 429);
      const body = await ctx.readBody(req, BEACON_MAX_BYTES);
      const line = beaconLine(body);
      if (!line) return ctx.note('bad_beacon', 400);
      ctx.log(`beacon ${line}`);
      await keepBeacon(line);
      return new Response(null, { status: 204, headers: ctx.headers });
    }
    // Phase 2: GET /api/platform/serverlog?date=YYYY-MM-DD  (iPad session + ADMIN session, read only)
    // The day's server-side log lines for Office mode: iPad beacons, review-queue sends and Quo sends. Numbers masked,
    // no message text, no record ids.
    if (path === '/api/platform/serverlog') {
      if (method !== 'GET') return ctx.note('method', 405);
      const m = /^Bearer ([A-Za-z0-9._-]+)$/.exec(req.headers.get('authorization') || '');
      const device = m && ctx.verify(m[1]);
      if (!device || device.r === 'reviewer') return ctx.note('no_session', 401);
      const ct = /^([A-Za-z0-9._-]+)$/.exec(req.headers.get('x-coach-token') || '');
      const admin = ct && ctx.verify(ct[1]);
      // secure.mjs supplies the same request-cached guard used by Coach/Office and refresh routes.
      if (admin && ['coach', 'admin'].includes(admin.r) && await ctx.coachRevoked(admin)) return ctx.json(401, { error: 'signed_out' });
      if (!admin || admin.r !== 'admin') return ctx.note('no_admin_session', 403);
      const keys = [...url.searchParams.keys()];
      const date = url.searchParams.get('date') || hstDay(now(), cfg.timezone);
      if (keys.some((k) => k !== 'date') || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return ctx.note('bad_query', 400);
      if (!store) return ctx.json(200, { date, beacons: [], reviews: [], texts: [], stored: false });
      const arr = async (k) => {
        const v = await store.get(k).catch(() => null);
        return Array.isArray(v) ? v : [];
      };
      const beacons = (await arr(`${SERVERLOG_PREFIX}${date}`)).map((b) => ({ at: b.at, line: scrubText(b.line, 400) }));
      const reviews = (await arr(`reviewlog:${date}`)).map((r) => ({
        at: r.sentAt || r.at || r.approvedAt || null,
        by: r.reviewerLabel || r.reviewer || null,
        kind: r.kind || null,
        result: r.result || null,
        to: r.to || null, // already masked (***1234)
        edited: !!r.edited,
      }));
      const texts = (await arr(`smslog:${date}`)).map((e) => ({
        at: e.at || null,
        by: e.by || null,
        to: e.to ? `***${String(e.to).slice(-4)}` : null,
        status: e.status || e.state || null,
        test: !!e.test,
      }));
      return ctx.json(200, { date, beacons, reviews, texts, stored: true });
    }
    if (path.startsWith('/api/platform/')) return ctx.note('route', 404);
    return null;
  };
}

/** v1.10.4: 'live' | 'test' | 'unknown' for the footer badge. The profile AND the base it is pinned to must agree
 *  (loadSecureConfig already refuses any other base for the profile); the live MiMA base is never called test. */
export function environmentOf(cfg) {
  const base = String((cfg && cfg.baseId) || '');
  if (!cfg || !base) return 'unknown';
  if (base === LIVE_BASE_ID) return cfg.profile === 'production' && !cfg.isTestBase ? 'live' : 'unknown';
  if (cfg.profile === 'test' && cfg.isTestBase) return 'test'; // MiMA: only the TEST copy (PROFILES.test.baseId)
  if (cfg.profile === 'production' && !cfg.isTestBase && cfg.gymId !== 'mima-honolulu') return 'live'; // another studio's pinned live base
  return 'unknown';
}
