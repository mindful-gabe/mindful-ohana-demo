// v1.9.3 (Gabe, 18 Nov 2026): Lost & Found. Coach takes photos of left-behind items at the end of the day; ONE text per
// guardian of the students who came that day goes to the coach review queue (never auto-sent) and links to ONE permanent
// public page, /lost, that lists the unclaimed items (photos, date found, optional note; NO student names). A parent taps
// "This might be ours" and leaves a name + phone; that claim request lands in Office's Lost & Found list.
// Storage: the function's Blobs store (JSON). Items drop off /lost 60 days after found or once claimed / donated.
// No Airtable, Notion, Zapier or Wix dependency.

import { flagOn } from './flagDefaults.mjs';
import { DEFAULT_TZ, dayIn } from './studioTime.mjs';
import { studioVoice } from './voice.mjs';

export const LF_KEEP_DAYS = 60;
export const LF_MAX_PHOTOS = 4;
export const LF_PHOTO_MAX_BYTES = 1.5 * 1024 * 1024;
export const LF_MAX_ITEMS = 200;
export const LF_MAX_CLAIMS_PER_ITEM = 20;
export const LF_STATUSES = ['unclaimed', 'claimed', 'donated'];
const ITEMS_KEY = 'lf:items';
const photoKey = (id, n) => `lf:photo:${id}:${n}`;

/** TEST: on unless MIMA_LOST_FOUND=0. Production: only with MIMA_LOST_FOUND=1. */
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function lostFoundEnabled(env = {}, profile = 'test') {
  return flagOn(env, 'MIMA_LOST_FOUND', profile !== 'production');
}

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const validDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400e3);

/** Coach input for a new item. */
export function parseNewItem(body, todayHst) {
  const keys = Object.keys(body || {});
  if (keys.some((k) => !['note', 'foundOn', 'requestId'].includes(k))) return null;
  const foundOn = body.foundOn === undefined ? todayHst : String(body.foundOn);
  if (!validDate(foundOn) || dayDiff(todayHst, foundOn) < 0 || dayDiff(todayHst, foundOn) > 7) return null;
  const requestId = body.requestId === undefined ? null : String(body.requestId);
  if (requestId !== null && !/^[A-Za-z0-9_-]{6,64}$/.test(requestId)) return null;
  return { note: clean(body.note, 200), foundOn, requestId };
}

/** Parent claim form (urlencoded or JSON). website = honeypot (bots fill it). */
export function parseClaim(body) {
  const itemId = String(body?.itemId ?? '');
  if (!/^lf_[A-Za-z0-9_-]{8,40}$/.test(itemId)) return { error: 'bad_item' };
  const honeypot = String(body?.website ?? '').trim() !== '';
  const name = clean(body?.name, 60);
  const digits = String(body?.phone ?? '').replace(/\D/g, '');
  const phone = digits.length === 10 ? `+1${digits}` : digits.length === 11 && digits[0] === '1' ? `+${digits}` : null;
  if (!honeypot && (name.length < 2 || !phone)) return { error: 'bad_claim', itemId };
  return { itemId, name, phone, message: clean(body?.message, 200), honeypot };
}

/** Drop items older than 60 days (and their photos). Returns { items, dropped }. */
export function pruneItems(items, todayHst) {
  const keep = [];
  const dropped = [];
  for (const it of Array.isArray(items) ? items : []) (dayDiff(todayHst, it.foundOn) > LF_KEEP_DAYS ? dropped : keep).push(it);
  return { items: keep.slice(-LF_MAX_ITEMS), dropped: [...dropped, ...keep.slice(0, Math.max(0, keep.length - LF_MAX_ITEMS))] };
}

/** What the public page (and, later, the family app board) may show: no names, no phones, no claims. */
export function publicItems(items, todayHst) {
  return pruneItems(items, todayHst)
    .items.filter((it) => it.status === 'unclaimed' && it.photos > 0)
    .sort((a, b) => (a.foundOn < b.foundOn ? 1 : a.foundOn > b.foundOn ? -1 : b.createdAt.localeCompare(a.createdAt)))
    .map((it) => ({ id: it.id, foundOn: it.foundOn, note: it.note || '', photos: Array.from({ length: it.photos }, (_, n) => `/api/lost/photo/${it.id}/${n}`) }));
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

export const LOST_PAGE_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/** The public /lost page: plain HTML, no JavaScript, no names. */
export function renderLostPage(items, { voice = studioVoice(), studioName = voice.name, notice = '' } = {}) {
  const cards = items
    .map(
      (it) => `<article class="it">
  <div class="ph">${it.photos.map((u, i) => `<img src="${esc(u)}" alt="Item found ${esc(fmtDay(it.foundOn))}, photo ${i + 1}" loading="lazy">`).join('')}</div>
  <p class="d">Found ${esc(fmtDay(it.foundOn))}</p>${it.note ? `\n  <p class="n">${esc(it.note)}</p>` : ''}
  <details><summary>This might be ours</summary>
    <form method="post" action="/api/lost/claim">
      <input type="hidden" name="itemId" value="${esc(it.id)}">
      <label>Your name<input name="name" autocomplete="name" required maxlength="60"></label>
      <label>Phone<input name="phone" type="tel" autocomplete="tel" required maxlength="20"></label>
      <label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
      <button type="submit">Send</button>
    </form>
  </details>
</article>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Lost &amp; Found · ${esc(studioName)}</title>
<style>
body{margin:0;font:16px/1.4 -apple-system,system-ui,"Segoe UI",sans-serif;background:#f3f6fa;color:#14202e}
header{background:#0f2238;color:#fff;padding:18px 16px}header h1{margin:0;font-size:22px}header p{margin:4px 0 0;opacity:.85;font-size:14px}
main{max-width:960px;margin:0 auto;padding:14px;display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.it{background:#fff;border:1px solid #dfe6ee;border-radius:14px;padding:10px}
.ph{display:grid;gap:6px;grid-template-columns:repeat(auto-fit,minmax(110px,1fr))}.ph img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px;background:#e6ebf1}
.d{margin:8px 2px 0;font-weight:700}.n{margin:2px 2px 0;color:#3a4654}
details{margin-top:8px}summary{cursor:pointer;display:inline-block;background:#128efe;color:#fff;font-weight:700;padding:9px 14px;border-radius:10px;list-style:none}
summary::-webkit-details-marker{display:none}form{display:grid;gap:8px;margin-top:10px}label{display:grid;gap:3px;font-size:14px;font-weight:600}
input{font:inherit;padding:9px;border:1.5px solid #c9d3de;border-radius:9px}button{font:inherit;font-weight:700;padding:10px;border:0;border-radius:10px;background:#0f2238;color:#fff}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}.empty,.notice{max-width:960px;margin:14px auto;padding:0 14px}
.notice p{background:#e5f6ec;color:#1b5e38;border-radius:12px;padding:12px 14px;margin:0;font-weight:600}.notice.warn p{background:#fff3cf;color:#6b4a00}
</style></head><body>
<header><h1>Lost &amp; Found</h1><p>${esc(studioName)} · Items left at the studio in the last ${LF_KEEP_DAYS} days. Tap "This might be ours" and we'll text you.</p></header>
${notice}${items.length ? `<main>\n${cards}\n</main>` : `<p class="empty">${esc(voice.lostFound.pageEmpty)}</p>`}
</body></html>`;
}

export function claimNotice(kind, voice = studioVoice()) {
  if (kind === 'ok') return `<div class="notice"><p>${esc(voice.lostFound.claimThanks)}</p></div>`;
  if (kind === 'rate') return '<div class="notice warn"><p>Too many tries just now. Please wait a minute, or text the studio.</p></div>';
  return '<div class="notice warn"><p>Please add your name and a 10-digit phone number, then Send again.</p></div>';
}

/** The guardian text (signed at send time by the reviewer: "- Mindful Martial Arts Team (message reviewed by …)"). */
export function lostFoundText(origin, voice = studioVoice(), { guardian = 'there', dayword = 'today' } = {}) {
  // Platform phase 4: the studio's wording (voice.lostFound.text; "{url}" = this site's /lost page).
  // GDB-25: {guardian} = the guardian's first name, {dayword} = today / yesterday / on Monday; the pickup note is always in it.
  const link = `${String(origin).replace(/\/+$/, '')}/lost`;
  let t = voice.lostFound.text.split('{url}').join(link).split('{guardian}').join(guardian || 'there').split('{dayword}').join(dayword || 'today');
  const note = voice.lostFound.pickupNote;
  if (note && !t.includes(note)) {
    const at = t.indexOf(`${link}.`); // right after the photos link sentence, else at the end
    t = at >= 0 ? `${t.slice(0, at + link.length + 1)} ${note}${t.slice(at + link.length + 1)}` : `${t} ${note}`;
  }
  return t;
}

function decodeForm(text) {
  const p = new URLSearchParams(text);
  return Object.fromEntries([...p.keys()].map((k) => [k, p.get(k)]));
}

/**
 * Routes. Public (no session): GET /lost, GET /api/lost/photo/:id/:n, POST /api/lost/claim (same-origin, rate-limited,
 * honeypot). Coach/admin (the caller checks the sessions): /api/lostfound/*.
 */
export function createLostFoundRoutes(cfg, { store, now, ipAllow, log, randomId }) {
  // Platform phase 4: the studio's day (cfg.timezone; MiMA = Pacific/Honolulu, same date as the old UTC-10 math).
  const today = () => dayIn(now(), cfg.timezone || DEFAULT_TZ);
  const V = cfg.voice || studioVoice(); // platform phase 4: the studio's Lost & Found wording
  async function load() {
    const raw = (await store.get(ITEMS_KEY)) || [];
    const { items, dropped } = pruneItems(raw, today());
    if (dropped.length) {
      for (const it of dropped) for (let n = 0; n < (it.photos || 0); n++) await store.del?.(photoKey(it.id, n));
      await store.set(ITEMS_KEY, items);
      log(`lostfound pruned ${dropped.length}`);
    }
    return items;
  }
  const save = (items) => store.set(ITEMS_KEY, items);
  const html = (status, body, extra = {}) =>
    new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': LOST_PAGE_CSP, 'X-Frame-Options': 'DENY', ...extra } });

  /** Public routes. Returns a Response, or null when the path is not one of them. */
  async function publicRoute(req, url, { ip, sameOrigin }) {
    const path = url.pathname;
    const method = req.method.toUpperCase();
    if (path !== '/lost' && path !== '/lost/' && !path.startsWith('/api/lost/')) return null;
    if (!cfg.lostFound) return html(404, '<!doctype html><title>Not found</title><p>Not found.</p>');
    if (path === '/lost' || path === '/lost/') {
      if (method !== 'GET' && method !== 'HEAD') return html(405, 'Method not allowed');
      if (!ipAllow(`lostpage:${ip}`, 30)) return html(429, renderLostPage([], { voice: V, notice: claimNotice('rate', V) }));
      const sent = url.searchParams.get('sent');
      return html(200, renderLostPage(publicItems(await load(), today()), { voice: V, notice: sent === '1' ? claimNotice('ok', V) : sent === 'rate' ? claimNotice('rate', V) : sent === 'bad' ? claimNotice('bad', V) : '' }));
    }
    const pm = /^\/api\/lost\/photo\/(lf_[A-Za-z0-9_-]{8,40})\/(\d)$/.exec(path);
    if (pm) {
      if (method !== 'GET') return html(405, 'Method not allowed');
      if (!ipAllow(`lostphoto:${ip}`, 120)) return new Response(null, { status: 429 });
      const items = await load();
      const it = items.find((x) => x.id === pm[1]);
      const n = Number(pm[2]);
      if (!it || n >= it.photos) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
      const p = await store.get(photoKey(it.id, n));
      if (!p?.b64) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
      return new Response(Buffer.from(p.b64, 'base64'), { status: 200, headers: { 'Content-Type': p.type === 'image/png' ? 'image/png' : 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' } });
    }
    if (path === '/api/lost/claim') {
      if (method !== 'POST') return html(405, 'Method not allowed');
      if (!sameOrigin) return html(403, 'Forbidden');
      const type = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const text = await req.text();
      if (text.length > 2000) return html(413, 'Too large');
      let body;
      try {
        body = type === 'application/json' ? JSON.parse(text) : type === 'application/x-www-form-urlencoded' ? decodeForm(text) : null;
      } catch {
        body = null;
      }
      if (!body || typeof body !== 'object') return html(400, 'Bad request');
      const wantsJson = type === 'application/json';
      const done = (kind, status = 303) => (wantsJson ? new Response(JSON.stringify({ ok: kind === '1' }), { status: kind === '1' ? 200 : kind === 'rate' ? 429 : 400, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }) : new Response(null, { status, headers: { Location: `/lost?sent=${kind}`, 'Cache-Control': 'no-store' } }));
      // 3 claims a minute per IP, 10 a day per IP (the day cap lives in the store so it spans instances).
      if (!ipAllow(`lostclaim:${ip}`, 3)) return done('rate');
      const dayKey = `lf:claimrate:${today()}`;
      const counts = (await store.get(dayKey)) || {};
      const ipKey = String(ip).slice(0, 64);
      if ((counts[ipKey] || 0) >= 10) return done('rate');
      const c = parseClaim(body);
      if (c.error) return done('bad');
      if (c.honeypot) {
        log('lostfound claim honeypot');
        return done('1'); // looks fine to a bot; nothing stored
      }
      const items = await load();
      const it = items.find((x) => x.id === c.itemId && x.status === 'unclaimed');
      if (!it) return done('bad');
      it.claims = Array.isArray(it.claims) ? it.claims : [];
      if (it.claims.length >= LF_MAX_CLAIMS_PER_ITEM) return done('rate');
      it.claims.push({ id: randomId('lc'), at: new Date(now()).toISOString(), name: c.name, phone: c.phone, message: c.message || '' });
      await save(items);
      counts[ipKey] = (counts[ipKey] || 0) + 1;
      await store.set(dayKey, counts);
      log('lostfound claim stored');
      return done('1');
    }
    return html(404, 'Not found');
  }

  /** Coach/admin JSON routes under /api/lostfound/. role = 'coach' | 'admin'. */
  async function staffRoute(req, url, { role, ip = 'unknown', json, note, readBody, readRaw, photoBytesOk }) {
    const path = url.pathname;
    const method = req.method.toUpperCase();
    if (!cfg.lostFound) return note('lostfound_off', 404);
    if (path === '/api/lostfound/items') {
      if (method === 'GET') {
        const items = await load();
        // Claims (parent names + phones) are for Office (admin) only.
        const list = [...items].reverse().map((it) => ({ ...it, claims: role === 'admin' ? it.claims || [] : undefined, claimCount: (it.claims || []).length, photoUrls: Array.from({ length: it.photos }, (_, n) => `/api/lost/photo/${it.id}/${n}`) }));
        return json(200, { items: list, publicPath: '/lost', keepDays: LF_KEEP_DAYS });
      }
      if (method !== 'POST') return note('method', 405);
      if (!ipAllow(`lostnew:${ip}`, 20)) return note('lostfound_rate', 429);
      const body = await readBody(req, 1024);
      const p = parseNewItem(body, today());
      if (!p) return note('bad_request', 400);
      const items = await load();
      if (p.requestId) {
        const dup = items.find((x) => x.requestId === p.requestId);
        if (dup) return json(200, { item: dup, duplicate: true });
      }
      const item = { id: randomId('lf'), requestId: p.requestId, foundOn: p.foundOn, createdAt: new Date(now()).toISOString(), note: p.note, photos: 0, status: 'unclaimed', claimedBy: null, statusAt: null, by: role, claims: [] };
      items.push(item);
      await save(pruneItems(items, today()).items);
      log('200 POST /api/lostfound/items');
      return json(200, { item });
    }
    const m = /^\/api\/lostfound\/items\/(lf_[A-Za-z0-9_-]{8,40})\/(photo|status)$/.exec(path);
    if (!m) return note('route', 404);
    if (method !== 'POST') return note('method', 405);
    const items = await load();
    const it = items.find((x) => x.id === m[1]);
    if (!it) return note('not_found', 404);
    if (m[2] === 'photo') {
      if (it.photos >= LF_MAX_PHOTOS) return note('too_many_photos', 409);
      const type = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const buf = await readRaw(req, LF_PHOTO_MAX_BYTES);
      if (!buf) return note('photo_size', 413);
      if (!photoBytesOk(buf, type)) return note('photo_bytes', 415);
      await store.set(photoKey(it.id, it.photos), { type, b64: Buffer.from(buf).toString('base64') });
      it.photos += 1;
      await save(items);
      log(`200 POST /api/lostfound/items/lf…/photo ${buf.length}b`);
      return json(200, { item: it });
    }
    // status: Office (admin) only.
    if (role !== 'admin') return note('no_admin_session', 403);
    const body = await readBody(req, 1024);
    const status = String(body.status ?? '');
    if (!LF_STATUSES.includes(status) || Object.keys(body).some((k) => !['status', 'claimedBy'].includes(k))) return note('bad_request', 400);
    const claimedBy = status === 'claimed' ? clean(body.claimedBy, 60) : '';
    if (status === 'claimed' && claimedBy.length < 2) return note('bad_request', 400);
    it.status = status;
    it.claimedBy = claimedBy || null;
    it.statusAt = new Date(now()).toISOString();
    await save(items);
    log(`200 POST /api/lostfound/items/lf…/status ${status}`);
    return json(200, { item: it });
  }

  return { publicRoute, staffRoute };
}
