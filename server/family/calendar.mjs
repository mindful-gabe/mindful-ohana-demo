// Mindful Ohana v1.1: signed, per-guardian, unguessable, revocable .ics calendar export (behind FAMILY_FLAG_CALENDAR_FEED).
// Read-only over Airtable (never writes Airtable, never sends texts/emails). Stores only opaque per-family feed token state
// in Netlify Blobs ('mima-family-calendar', memory fallback in dev/tests) so rotating/revoking immediately invalidates old links.
import crypto from 'node:crypto';
import { CLOSED_DATES, builtInClosures, closedDatesList } from '../../airtable/rolling/src/rules.js';
import { familyIdOf } from './session.mjs';

export const CALENDAR_AUD = 'mima-family-cal';
export const CALENDAR_STORE_NAME = 'mima-family-calendar';
export const CALENDAR_DAYS = 28;
export const EVENT_MINUTES = 45;

export const ICS_NO_CACHE_HEADERS = Object.freeze({
  'cache-control': 'private, no-store, no-cache, must-revalidate, max-age=0',
  pragma: 'no-cache',
  'cdn-cache-control': 'no-store',
  'netlify-cdn-cache-control': 'no-store',
  'surrogate-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
});

export const ICS_HEADERS = Object.freeze({
  'content-type': 'text/calendar; charset=utf-8',
  'content-disposition': 'inline; filename="mima-classes.ics"',
  ...ICS_NO_CACHE_HEADERS,
});

const DAY_IDX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const dowOf = (date) => new Date(date + 'T12:00:00Z').getUTCDay();

/** "4pm" / "3:10pm" -> [hour, minute] (null if unknown). */
export function parseClassTime(t) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(String(t || '').trim());
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === 'pm') h += 12;
  return [h, Number(m[2] || 0)];
}

export function escapeIcsText(s) {
  return String(s ?? '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** RFC 5545 folding: max 75 octets per line, continuation lines begin with a single space. */
export function foldIcsLine(line) {
  if (Buffer.byteLength(line, 'utf8') <= 75) return line;
  const out = [];
  let cur = '';
  let len = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8');
    if (len + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      len = 0;
    }
    cur += ch;
    len += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

function inPause(e, date) {
  const s = e.pauseStart || null;
  const end = e.pauseEnd || null;
  if (!s && !end) return false;
  return (!s || date >= s) && (!end || date <= end);
}

/**
 * Merge studio closures from the repo's existing closure sources:
 *   1. Built-in studio holidays (airtable/rolling/src/rules.js) + CLOSED_DATES
 *   2. Studio calendar iCal feed (server/closures.mjs `closures.list(from, to)`, MIMA_CLOSURES_ICS_URL) when configured
 * Calendar title wins on the same date (matches src/domain/closures.ts).
 * Returns Map<YYYY-MM-DD, { date, title }>.
 */
export async function collectClosures({ closures = null, from, to }) {
  const map = new Map();
  const y0 = Number(String(from).slice(0, 4));
  const y1 = Number(String(to).slice(0, 4));
  if (Number.isFinite(y0) && Number.isFinite(y1)) {
    for (let y = y0; y <= y1; y++) {
      for (const c of builtInClosures(y)) {
        if (c.date >= from && c.date <= to) map.set(c.date, { date: c.date, title: c.title });
      }
    }
  }
  for (const date of closedDatesList(CLOSED_DATES)) {
    if (date >= from && date <= to && !map.has(date)) map.set(date, { date, title: 'Studio closed' });
  }
  if (closures && typeof closures.list === 'function') {
    try {
      const cal = await closures.list(from, to);
      if (Array.isArray(cal)) {
        for (const c of cal) {
          if (c && typeof c.date === 'string' && c.date >= from && c.date <= to) {
            map.set(c.date, { date: c.date, title: String(c.title || 'Studio closed').trim() || 'Studio closed' });
          }
        }
      }
    } catch {
      /* fail gracefully to built-in holidays when calendar fetch fails */
    }
  }
  return map;
}

/** Signed, opaque, unguessable calendar token: cal1.<base64url(json)>.<base64url(hmac-sha256)>. Zero PII. */
export function signCalendarToken({ fam, gym, tid, ver }, secret) {
  if (!secret || secret.length < 32) throw new Error('calendar secret missing');
  const payload = { aud: CALENDAR_AUD, gym, fam, tid, ver };
  const body = b64u(JSON.stringify(payload));
  const sig = b64u(crypto.createHmac('sha256', secret).update(`cal1.${body}`).digest());
  return `cal1.${body}.${sig}`;
}

export function verifyCalendarToken(token, secret, { gym } = {}) {
  if (typeof token !== 'string' || token.length > 512) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'cal1') return null;
  let bodyBuf;
  let gotSig;
  try {
    bodyBuf = Buffer.from(parts[1], 'base64url');
    gotSig = Buffer.from(parts[2], 'base64url');
  } catch {
    return null;
  }
  // Canonical base64url only: reject trailing bit-padding tampering on either payload or signature.
  if (bodyBuf.toString('base64url') !== parts[1] || gotSig.toString('base64url') !== parts[2]) return null;
  const expectSig = crypto.createHmac('sha256', secret).update(`cal1.${parts[1]}`).digest();
  if (gotSig.length !== expectSig.length || !crypto.timingSafeEqual(gotSig, expectSig)) return null;
  let p;
  try {
    p = JSON.parse(bodyBuf.toString('utf8'));
  } catch {
    return null;
  }
  if (!p || p.aud !== CALENDAR_AUD) return null;
  if (gym && p.gym !== gym) return null;
  if (typeof p.fam !== 'string' || !/^fam_[A-Za-z0-9_-]{16,40}$/.test(p.fam)) return null;
  if (typeof p.tid !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(p.tid)) return null;
  if (!Number.isInteger(p.ver) || p.ver < 1) return null;
  return p;
}

export function memoryCalendarStore() {
  const m = new Map();
  return {
    name: 'memory',
    async get(key) {
      return m.has(key) ? structuredClone(m.get(key)) : null;
    },
    async set(key, value) {
      m.set(key, structuredClone(value));
    },
    async del(key) {
      m.delete(key);
    },
    _map: m,
  };
}

export function blobsCalendarStore(getStore, gym = 'mima') {
  const s = getStore({ name: CALENDAR_STORE_NAME, consistency: 'strong' });
  const k = (key) => `${gym}/${key}`;
  return {
    name: 'blobs',
    get: async (key) => (await s.get(k(key), { type: 'json' })) ?? null,
    set: (key, value) => s.setJSON(k(key), value),
    del: (key) => s.delete(k(key)),
  };
}

export function createCalendarService({ secret, gym, store = memoryCalendarStore(), now = () => Date.now() }) {
  const recKey = (fam) => `cal/${fam}`;
  const newTid = () => crypto.randomBytes(18).toString('base64url'); // 144 bits of entropy

  return {
    async getLink(fam) {
      const rec = await store.get(recKey(fam));
      if (!rec || rec.revoked || !rec.tid || !Number.isInteger(rec.ver)) return null;
      return {
        token: signCalendarToken({ fam, gym, tid: rec.tid, ver: rec.ver }, secret),
        ver: rec.ver,
        createdAt: rec.createdAt || null,
        rotatedAt: rec.rotatedAt || null,
      };
    },
    async ensureLink({ fam, gids }) {
      const cleanGids = [...new Set(gids)].sort();
      const prev = await store.get(recKey(fam));
      if (prev && !prev.revoked && prev.tid && Number.isInteger(prev.ver)) {
        if (JSON.stringify(prev.gids || []) !== JSON.stringify(cleanGids)) {
          prev.gids = cleanGids;
          await store.set(recKey(fam), prev);
        }
        return {
          token: signCalendarToken({ fam, gym, tid: prev.tid, ver: prev.ver }, secret),
          ver: prev.ver,
          createdAt: prev.createdAt || null,
          rotatedAt: prev.rotatedAt || null,
        };
      }
      const at = new Date(now()).toISOString();
      const ver = (prev && Number.isInteger(prev.ver) ? prev.ver : 0) + 1;
      const tid = newTid();
      await store.set(recKey(fam), { tid, ver, gids: cleanGids, revoked: false, createdAt: prev?.createdAt || at, rotatedAt: at });
      return {
        token: signCalendarToken({ fam, gym, tid, ver }, secret),
        ver,
        createdAt: prev?.createdAt || at,
        rotatedAt: at,
      };
    },
    async rotateLink({ fam, gids }) {
      const cleanGids = [...new Set(gids)].sort();
      const prev = await store.get(recKey(fam));
      const at = new Date(now()).toISOString();
      const ver = (prev && Number.isInteger(prev.ver) ? prev.ver : 0) + 1;
      const tid = newTid();
      await store.set(recKey(fam), { tid, ver, gids: cleanGids, revoked: false, createdAt: prev?.createdAt || at, rotatedAt: at });
      return {
        token: signCalendarToken({ fam, gym, tid, ver }, secret),
        ver,
        createdAt: prev?.createdAt || at,
        rotatedAt: at,
      };
    },
    async revokeLink({ fam }) {
      const prev = await store.get(recKey(fam));
      const at = new Date(now()).toISOString();
      const ver = (prev && Number.isInteger(prev.ver) ? prev.ver : 0) + 1;
      await store.set(recKey(fam), { tid: null, ver, gids: [], revoked: true, createdAt: prev?.createdAt || at, rotatedAt: at });
      return { revoked: true, rotatedAt: at };
    },
    async resolveToken(token) {
      const p = verifyCalendarToken(token, secret, { gym });
      if (!p) return null;
      const rec = await store.get(recKey(p.fam));
      if (!rec || rec.revoked || rec.ver !== p.ver || typeof rec.tid !== 'string') return null;
      const a = Buffer.from(rec.tid);
      const b = Buffer.from(p.tid);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
      const gids = Array.isArray(rec.gids) ? rec.gids.filter((x) => typeof x === 'string') : [];
      if (!gids.length || familyIdOf(gids, secret) !== p.fam) return null;
      return { fam: p.fam, gids, ver: rec.ver };
    },
  };
}

function uidHash(input, secret) {
  if (secret) return crypto.createHmac('sha256', secret).update(`ics-uid:${input}`).digest('hex').slice(0, 16);
  return crypto.createHash('sha256').update(`ics-uid:${input}`).digest('hex').slice(0, 16);
}

const icsStamp = (date, h, m) => `${date.replace(/-/g, '')}T${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}00`;

/**
 * Pure RFC 5545 .ics builder for ONE guardian's linked children's upcoming classes.
 * - HST times (Pacific/Honolulu, UTC-10, no DST)
 * - Excludes studio closures, paused ranges, cancelled/inactive enrollments, and dates outside enrollment firstDay/lastDay
 * - Contains ONLY first names, class titles, and HST times (zero other families, zero coach names, zero PII/IDs)
 */
export function buildGuardianIcs({
  children,
  classesById,
  hiddenClassCodes = [],
  closedDates = new Map(),
  today,
  days = CALENDAR_DAYS,
  now = Date.now(),
  studioName = 'Mindful Martial Arts',
  secret = '',
}) {
  const closedSet = closedDates instanceof Map ? closedDates : new Map((Array.isArray(closedDates) ? closedDates : []).map((c) => (typeof c === 'string' ? [c, { date: c, title: 'Studio closed' }] : [c.date, c])));
  const hidden = new Set(hiddenClassCodes || []);
  const dtstamp = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Mindful Martial Arts//Mindful Ohana//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(`${studioName} classes`)}`,
    'X-WR-TIMEZONE:Pacific/Honolulu',
    'BEGIN:VTIMEZONE',
    'TZID:Pacific/Honolulu',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:-1000',
    'TZOFFSETTO:-1000',
    'TZNAME:HST',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  let count = 0;
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    if (closedSet.has(date)) continue;
    const dow = dowOf(date);
    const dayEvents = [];
    for (const c of children || []) {
      const seenClass = new Set();
      for (const e of c.enrollments || []) {
        if (!e || !e.classId || seenClass.has(e.classId)) continue;
        if (/cancel|unenrol|inactive/i.test(String(e.status || ''))) continue;
        if (e.firstDay && date < e.firstDay) continue;
        if (e.lastDay && date > e.lastDay) continue;
        if (inPause(e, date)) continue;
        const cl = classesById.get(e.classId);
        if (!cl || hidden.has(cl.code) || DAY_IDX[cl.day] !== dow) continue;
        const parsed = parseClassTime(cl.time);
        if (!parsed) continue;
        seenClass.add(e.classId);
        dayEvents.push({
          childId: c.id,
          firstName: String(c.firstName || 'Student').trim(),
          classId: cl.id,
          title: String(cl.title || cl.name || 'Class').trim(),
          startMin: parsed[0] * 60 + parsed[1],
          h: parsed[0],
          m: parsed[1],
        });
      }
    }
    dayEvents.sort((a, b) => a.startMin - b.startMin || a.firstName.localeCompare(b.firstName));
    for (const ev of dayEvents) {
      const endMin = ev.startMin + EVENT_MINUTES;
      const endDate = endMin >= 1440 ? addDays(date, 1) : date;
      const endH = Math.floor(endMin / 60) % 24;
      const endM = endMin % 60;
      const uid = `${date}-${uidHash(`${date}|${ev.childId}|${ev.classId}`, secret)}@calendar.mindfulmartialarts`;
      lines.push(
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `DTSTAMP:${dtstamp}`,
        `DTSTART;TZID=Pacific/Honolulu:${icsStamp(date, ev.h, ev.m)}`,
        `DTEND;TZID=Pacific/Honolulu:${icsStamp(endDate, endH, endM)}`,
        `SUMMARY:${escapeIcsText(`${ev.firstName}: ${ev.title}`)}`,
        `DESCRIPTION:${escapeIcsText(`Length shown is a guess (${EVENT_MINUTES} min). ${studioName}.`)}`,
        `LOCATION:${escapeIcsText(studioName)}`,
        'STATUS:CONFIRMED',
        'END:VEVENT',
      );
      count++;
    }
  }
  lines.push('END:VCALENDAR');
  return { text: lines.map(foldIcsLine).join('\r\n') + '\r\n', count };
}

export function createCalendarRoutes({ cfg, directory, calendarService, closures = null, now = () => Date.now(), tag, json, err, body, familySession, siteUrl = '', hstToday, log = () => {} }) {
  function linkUrl(req, token) {
    const path = `/family-api/calendar/${token}.ics`;
    const base = (siteUrl || new URL(req.url).origin).replace(/\/+$/, '');
    return { path, url: `${base}${path}` };
  }

  return async function calendarRoute(route, req) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '');

    if (!cfg.flags.calendarFeed) {
      return new Response(JSON.stringify({ error: 'not_enabled', message: 'Calendar export is not turned on yet.' }), {
        status: 404,
        headers: { 'content-type': 'application/json; charset=utf-8', ...ICS_NO_CACHE_HEADERS },
      });
    }

    // Public (capability-token) .ics feed endpoint: no cookie required; token must be valid & active.
    const icsMatch = /^\/family-api\/calendar\/([A-Za-z0-9_.-]+)\.ics$/.exec(path);
    if (icsMatch) {
      if (req.method !== 'GET') {
        return new Response(JSON.stringify({ error: 'read_only', message: 'This endpoint is read-only.' }), {
          status: 405,
          headers: { 'content-type': 'application/json; charset=utf-8', ...ICS_NO_CACHE_HEADERS },
        });
      }
      const resolved = await calendarService.resolveToken(icsMatch[1]);
      if (!resolved) {
        log('GET /family-api/calendar/:token.ics 404 invalid');
        return new Response('Calendar link is invalid or has been reset.', {
          status: 404,
          headers: { 'content-type': 'text/plain; charset=utf-8', ...ICS_NO_CACHE_HEADERS },
        });
      }
      const today = hstToday(now());
      const to = addDays(today, CALENDAR_DAYS - 1);
      const [fam, classes, closedDates] = await Promise.all([
        directory.loadFamily(resolved.gids),
        directory.listClasses(),
        collectClosures({ closures, from: today, to }),
      ]);
      const classesById = new Map(classes.map((c) => [c.id, c]));
      const { text } = buildGuardianIcs({
        children: fam.children,
        classesById,
        hiddenClassCodes: cfg.studio.hiddenClassCodes,
        closedDates,
        today,
        days: CALENDAR_DAYS,
        now: now(),
        studioName: cfg.studio.name,
        secret: cfg.secret,
      });
      log(`GET /family-api/calendar/:token.ics 200 f=${tag(resolved.fam)}`);
      return new Response(text, { status: 200, headers: ICS_HEADERS });
    }

    // Signed-in guardian calendar link management
    const s = familySession(req);
    if (!s) return err(401, 'signed_out', 'Please sign in.');
    const ftag = tag(s.fam);

    if (route === 'GET /family-api/calendar/link') {
      const link = await calendarService.getLink(s.fam);
      if (!link) return json(200, { active: false, url: null, path: null, createdAt: null, rotatedAt: null });
      const u = linkUrl(req, link.token);
      return json(200, { active: true, url: u.url, path: u.path, createdAt: link.createdAt, rotatedAt: link.rotatedAt });
    }

    if (route === 'POST /family-api/calendar/link') {
      const b = await body(req, 512);
      const link = b.rotate ? await calendarService.rotateLink({ fam: s.fam, gids: s.gids }) : await calendarService.ensureLink({ fam: s.fam, gids: s.gids });
      const u = linkUrl(req, link.token);
      log(`POST /family-api/calendar/link 200 rotate=${b.rotate ? 1 : 0} f=${ftag}`);
      return json(200, { active: true, url: u.url, path: u.path, createdAt: link.createdAt, rotatedAt: link.rotatedAt });
    }

    if (route === 'POST /family-api/calendar/link/rotate') {
      const link = await calendarService.rotateLink({ fam: s.fam, gids: s.gids });
      const u = linkUrl(req, link.token);
      log(`POST /family-api/calendar/link/rotate 200 f=${ftag}`);
      return json(200, { active: true, url: u.url, path: u.path, createdAt: link.createdAt, rotatedAt: link.rotatedAt });
    }

    if (route === 'POST /family-api/calendar/link/revoke') {
      const r = await calendarService.revokeLink({ fam: s.fam });
      log(`POST /family-api/calendar/link/revoke 200 f=${ftag}`);
      return json(200, { active: false, url: null, path: null, createdAt: null, rotatedAt: r.rotatedAt });
    }

    return err(404, 'not_found', 'Not found.');
  };
}
