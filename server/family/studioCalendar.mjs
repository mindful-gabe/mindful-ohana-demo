// Mindful Ohana — Read-only Upcoming Studio Events & Closures Calendar (FAMILY_FLAG_STUDIO_CALENDAR).
// Flag: ON in TEST by default, OFF in LIVE/production and local dev (explicit override always wins; MIMA_FLAG_DEFAULTS=0 turns TEST default off).
// Strictly READ-ONLY:
//  - GET /family-api/studio-calendar[?days=N] only (non-GET -> 405, flag off -> 404, signed out -> 401).
//  - Zero Airtable writes, zero Blobs writes, zero sends, zero public links.
//  - Never exposes RSVP lists, attendee counts, other families' names, or internal studio notes.
//  - Reuses built-in studio holidays + CLOSED_DATES (airtable/rolling/src/rules.js), optional MIMA_CLOSURES_ICS_URL
//    (same allowlisted Google/Wix hosts as server/closures.mjs), and published studio events from the existing board store.
import { CLOSED_DATES, builtInClosures, closedDatesList } from '../../airtable/rolling/src/rules.js';
import { CLOSURE_WORDS, closuresIcsUrl } from '../closures.mjs';

export const STUDIO_CALENDAR_PATH = '/family-api/studio-calendar';
export const DEFAULT_WINDOW_DAYS = 90;
export const MIN_WINDOW_DAYS = 7;
export const MAX_WINDOW_DAYS = 180;
const MAX_ITEMS = 60;
const MAX_CLOSURE_SPAN_DAYS = 45;
const CACHE_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
const DAY_NAMES = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
const VALID_KINDS = Object.freeze(['open_mat', 'belt_test', 'potluck', 'tournament', 'seminar', 'other']);

// Special studio events on the public studio iCal feed (routine weekly classes are excluded).
export const STUDIO_EVENT_ICS_WORDS =
  /\b(belt\s*test|belt\s*ceremony|belt\s*promotion|promotion\s*(day|ceremony|test|event)|stripe\s*day|grading|open\s*mat|potluck|tournament|in-house|seminar|workshop|clinic|beach\s*day|picnic|movie\s*night|family\s*night|parents['’]?\s*night|friday\s*night\s*fun|showcase|demo\s*day|fundraiser|camp|graduation|awards?\s*(night|ceremony)|holiday\s*party|ohana\s*(day|night|event))\b/i;

const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v) => typeof v === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(v);
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const dowName = (date) => DAY_NAMES[new Date(`${date}T12:00:00Z`).getUTCDay()];
const normKey = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const cleanText = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const isInactiveEnrollment = (status) => /cancel|withdraw|inactive|drop|chose not/i.test(String(status || ''));

function inPauseRange(e, date) {
  const s = e.pauseStart || null;
  const end = e.pauseEnd || null;
  if (!s && !end) return false;
  return (!s || date >= s) && (!end || date <= end);
}

/** Infer a studio event kind from an iCal event title. */
export function inferStudioEventKind(title) {
  const t = String(title || '');
  if (/\b(belt\s*test|belt\s*ceremony|belt\s*promotion|promotion\s*(day|ceremony|test|event)|stripe\s*day|grading)\b/i.test(t)) return 'belt_test';
  if (/\bopen\s*mat\b/i.test(t)) return 'open_mat';
  if (/\b(potluck|picnic|holiday\s*party)\b/i.test(t)) return 'potluck';
  if (/\b(tournament|in-house)\b/i.test(t)) return 'tournament';
  if (/\b(seminar|workshop|clinic)\b/i.test(t)) return 'seminar';
  return 'other';
}

/**
 * Unfold iCal lines and read ONLY public scheduling fields (DTSTART, DTEND, SUMMARY, LOCATION).
 * Never reads DESCRIPTION, ATTENDEE, or ORGANIZER so private notes/contacts can never leak.
 */
export function parseStudioCalendarIcs(text) {
  const lines = String(text ?? '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let ev = null;

  const parseDt = (rawVal) => {
    const val = String(rawVal ?? '').trim();
    // UTC date-time -> Hawaii Standard Time (UTC-10, no DST)
    const utc = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z$/.exec(val);
    if (utc) {
      const ms = Date.UTC(+utc[1], +utc[2] - 1, +utc[3], +utc[4], +utc[5]) - 10 * 3600_000;
      const d = new Date(ms);
      return {
        date: d.toISOString().slice(0, 10),
        time: `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`,
        allDay: false,
      };
    }
    // Floating or TZID=Pacific/Honolulu date-time -> use wall clock directly
    const dt = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/.exec(val);
    if (dt) {
      return {
        date: `${dt[1]}-${dt[2]}-${dt[3]}`,
        time: `${dt[4]}:${dt[5]}`,
        allDay: false,
      };
    }
    // All-day date (VALUE=DATE)
    const dOnly = /^(\d{4})(\d{2})(\d{2})/.exec(val);
    if (dOnly) return { date: `${dOnly[1]}-${dOnly[2]}-${dOnly[3]}`, time: null, allDay: true };
    return null;
  };

  const unesc = (v, max) =>
    String(v ?? '')
      .replace(/\\n/gi, ' ')
      .replace(/\\([,;\\])/g, '$1')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT') {
      if (ev?.start?.date) out.push(ev);
      ev = null;
    } else if (ev) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const key = line.slice(0, i).split(';')[0].toUpperCase();
      const val = line.slice(i + 1);
      if (key === 'DTSTART') ev.start = parseDt(val);
      else if (key === 'DTEND') ev.end = parseDt(val);
      else if (key === 'SUMMARY') ev.title = unesc(val, 80);
      else if (key === 'LOCATION') ev.place = unesc(val, 80);
    }
  }
  return out;
}

/**
 * Extract upcoming closures and special studio events from iCal text between `from` and `to` (inclusive).
 * Routine regular classes are ignored; multi-day closures are expanded one day per entry (capped at 45 days).
 */
export function extractStudioCalendarFromIcs(text, { from, to }) {
  const raw = parseStudioCalendarIcs(text);
  const closures = [];
  const events = [];

  for (const e of raw) {
    const title = cleanText(e.title, 80);
    if (!title || !isDate(e.start?.date)) continue;

    if (CLOSURE_WORDS.test(title)) {
      const endDate = e.end?.date && e.end.date > e.start.date ? e.end.date : addDays(e.start.date, 1);
      // For timed same-day closures, include that single date; for multi-day all-day events, DTEND is exclusive.
      const exclusiveEnd = e.start.allDay ? endDate : addDays(e.start.date, 1);
      for (let d = e.start.date, n = 0; d < exclusiveEnd && n < MAX_CLOSURE_SPAN_DAYS; d = addDays(d, 1), n++) {
        if (d >= from && d <= to) closures.push({ date: d, title: title || 'Studio closed', source: 'calendar' });
      }
      continue;
    }

    if (!STUDIO_EVENT_ICS_WORDS.test(title)) continue;
    const date = e.start.date;
    if (date < from || date > to) continue;
    const endTime = e.end?.date === date && e.end?.time && e.end.time !== e.start.time ? e.end.time : null;
    events.push({
      kind: inferStudioEventKind(title),
      date,
      time: e.start.time || null,
      endTime,
      title,
      place: e.place || 'MiMA studio, Kihei',
      ages: null,
      details: null,
      source: 'calendar',
    });
  }

  return { closures, events };
}

/**
 * Cached, read-only studio iCal reader using the same host allowlist as server/closures.mjs.
 * Never throws; fails gracefully to empty lists.
 */
export function createStudioCalendarIcsReader({ url = null, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  let cache = null;
  return {
    configured: !!url,
    async read(from, to) {
      if (!url) return { configured: false, closures: [], events: [] };
      try {
        if (!cache || now() - cache.at > CACHE_MS) {
          const r = await fetchImpl(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(6000) });
          if (!r.ok) throw new Error(`ics ${r.status}`);
          const text = await r.text();
          if (text.length > 2_000_000) throw new Error('ics too large');
          cache = { at: now(), text };
        }
        return { configured: true, ...extractStudioCalendarFromIcs(cache.text, { from, to }) };
      } catch {
        return { configured: true, closures: [], events: [] };
      }
    },
  };
}

export function studioCalendarIcsFromEnv(env = process.env, opts = {}) {
  return createStudioCalendarIcsReader({ url: closuresIcsUrl(env), ...opts });
}

/** Which of this family's own children have an active regular class on `date`? First names only. */
export function affectedChildrenOnDate(children, classesById, date) {
  const wd = dowName(date);
  const names = new Set();
  for (const child of children || []) {
    for (const enr of child.enrollments || []) {
      if (isInactiveEnrollment(enr.status)) continue;
      if (enr.firstDay && date < enr.firstDay) continue;
      if (enr.lastDay && date > enr.lastDay) continue;
      if (inPauseRange(enr, date)) continue;
      const cls = classesById.get(enr.classId);
      if (cls && cls.day === wd) {
        if (child.firstName) names.add(child.firstName);
        break;
      }
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/**
 * Build the merged, read-only upcoming studio events & closures list for a single signed-in family.
 * Pure over the already-loaded family, classes, board events, and closure/iCal sources.
 */
export async function buildStudioCalendar({
  children = [],
  classesById = new Map(),
  board = null,
  closures = null,
  icsReader = null,
  today,
  windowDays = DEFAULT_WINDOW_DAYS,
}) {
  const from = today;
  const to = addDays(today, windowDays);

  // 1. Collect built-in holidays + CLOSED_DATES
  const closureByDate = new Map();
  const y0 = Number(from.slice(0, 4));
  const y1 = Number(to.slice(0, 4));
  if (Number.isFinite(y0) && Number.isFinite(y1)) {
    for (let y = y0; y <= y1; y++) {
      for (const c of builtInClosures(y)) {
        if (c.date >= from && c.date <= to) {
          closureByDate.set(c.date, { date: c.date, title: c.title, source: 'holiday' });
        }
      }
    }
  }
  for (const date of closedDatesList(CLOSED_DATES)) {
    if (date >= from && date <= to && !closureByDate.has(date)) {
      closureByDate.set(date, { date, title: 'Studio closed', source: 'holiday' });
    }
  }

  // 2. Read studio iCal feed + fallback closure reader + published board studio events in parallel
  const [icsRes, fallbackClosures, boardList] = await Promise.all([
    icsReader && typeof icsReader.read === 'function' ? icsReader.read(from, to).catch(() => ({ configured: false, closures: [], events: [] })) : Promise.resolve({ configured: false, closures: [], events: [] }),
    closures && typeof closures.list === 'function' ? closures.list(from, to).catch(() => null) : Promise.resolve(null),
    board && typeof board.list === 'function' ? board.list('sevent').catch(() => []) : Promise.resolve([]),
  ]);

  if (Array.isArray(fallbackClosures)) {
    for (const c of fallbackClosures) {
      if (c && isDate(c.date) && c.date >= from && c.date <= to) {
        closureByDate.set(c.date, { date: c.date, title: cleanText(c.title, 80) || 'Studio closed', source: 'calendar' });
      }
    }
  }
  for (const c of icsRes.closures || []) {
    if (c && isDate(c.date) && c.date >= from && c.date <= to) {
      closureByDate.set(c.date, { date: c.date, title: cleanText(c.title, 80) || 'Studio closed', source: 'calendar' });
    }
  }

  // 3. Build active classId -> own children first names map for class-targeted studio events
  const activeClassChildren = new Map();
  for (const child of children || []) {
    for (const enr of child.enrollments || []) {
      if (isInactiveEnrollment(enr.status) || !enr.classId) continue;
      const set = activeClassChildren.get(enr.classId) || new Set();
      if (child.firstName) set.add(child.firstName);
      activeClassChildren.set(enr.classId, set);
    }
  }

  // 4. Collect published staff studio events (stripping all RSVP / capacity / other-family fields)
  const eventItems = [];
  const seenEventKeys = new Set();
  for (const ev of boardList || []) {
    if (!ev || ev.status !== 'published') continue;
    if (!isDate(ev.date) || ev.date < from || ev.date > to) continue;
    const targets = Array.isArray(ev.forClassIds) ? ev.forClassIds.filter(Boolean) : [];
    let forChildren = [];
    if (targets.length > 0) {
      const matched = new Set();
      for (const cid of targets) {
        const kidsInClass = activeClassChildren.get(cid);
        if (kidsInClass) for (const name of kidsInClass) matched.add(name);
      }
      if (matched.size === 0) continue; // event is targeted at classes this family is not enrolled in
      forChildren = [...matched].sort((a, b) => a.localeCompare(b));
    }
    const title = cleanText(ev.title, 80);
    if (!title) continue;
    const dedupeKey = `${ev.date}|${normKey(title)}`;
    if (seenEventKeys.has(dedupeKey)) continue;
    seenEventKeys.add(dedupeKey);
    eventItems.push({
      id: typeof ev.id === 'string' && ev.id ? ev.id : `studio:${ev.date}:${seenEventKeys.size}`,
      category: 'event',
      kind: VALID_KINDS.includes(ev.kind) ? ev.kind : 'other',
      date: ev.date,
      time: isTime(ev.time) ? ev.time : null,
      endTime: isTime(ev.endTime) ? ev.endTime : null,
      title,
      place: cleanText(ev.place, 80) || 'MiMA studio, Kihei',
      ages: cleanText(ev.ages, 40) || null,
      details: cleanText(ev.details, 300) || null,
      affectedChildren: [],
      forChildren,
      source: 'studio',
    });
  }

  // 5. Merge special studio events from studio iCal feed (staff-published event wins on duplicate date+title)
  let calIdx = 0;
  for (const ev of icsRes.events || []) {
    if (!ev || !isDate(ev.date) || ev.date < from || ev.date > to) continue;
    const title = cleanText(ev.title, 80);
    if (!title) continue;
    const dedupeKey = `${ev.date}|${normKey(title)}`;
    if (seenEventKeys.has(dedupeKey)) continue;
    seenEventKeys.add(dedupeKey);
    calIdx++;
    eventItems.push({
      id: `cal:${ev.date}:${calIdx}`,
      category: 'event',
      kind: VALID_KINDS.includes(ev.kind) ? ev.kind : 'other',
      date: ev.date,
      time: isTime(ev.time) ? ev.time : null,
      endTime: isTime(ev.endTime) ? ev.endTime : null,
      title,
      place: cleanText(ev.place, 80) || 'MiMA studio, Kihei',
      ages: null,
      details: null,
      affectedChildren: [],
      forChildren: [],
      source: 'calendar',
    });
  }

  // 6. Convert closures to items with affected own children
  const closureItems = [...closureByDate.values()].map((c) => ({
    id: `closure:${c.date}`,
    category: 'closure',
    kind: 'closure',
    date: c.date,
    time: null,
    endTime: null,
    title: c.title,
    place: 'MiMA studio, Kihei',
    ages: null,
    details: 'Studio closed — no regular classes.',
    affectedChildren: affectedChildrenOnDate(children, classesById, c.date),
    forChildren: [],
    source: c.source,
  }));

  // 7. Sort chronologically: date asc, closures first on same day, timed events in order, then title
  const items = [...closureItems, ...eventItems]
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.category !== b.category) return a.category === 'closure' ? -1 : 1;
      const ta = a.time || '99:99';
      const tb = b.time || '99:99';
      if (ta !== tb) return ta.localeCompare(tb);
      return a.title.localeCompare(b.title);
    })
    .slice(0, MAX_ITEMS);

  let closuresCount = 0;
  let eventsCount = 0;
  for (const item of items) {
    if (item.category === 'closure') closuresCount++;
    else eventsCount++;
  }

  return {
    today,
    windowDays,
    from,
    to,
    calendarConfigured: !!(icsRes.configured || Array.isArray(fallbackClosures)),
    summary: {
      total: items.length,
      closures: closuresCount,
      events: eventsCount,
    },
    items,
  };
}

/**
 * Route handler for GET /family-api/studio-calendar[?days=N].
 * Mounted inside server/family/handler.mjs behind FAMILY_FLAG_STUDIO_CALENDAR.
 */
export function createStudioCalendarRoutes({
  cfg,
  directory,
  board = null,
  closures = null,
  studioCalendarIcs = null,
  now = () => Date.now(),
  tag,
  json,
  err,
  familySession,
  hstToday,
  log = () => {},
}) {
  return async function handleStudioCalendar(route, req, path) {
    if (path !== STUDIO_CALENDAR_PATH) return null;
    if (!cfg.flags.studioCalendar) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
    if (req.method !== 'GET') return err(405, 'read_only', 'This endpoint is read-only.');

    const s = familySession(req);
    if (!s) return err(401, 'signed_out', 'Please sign in.');

    const url = new URL(req.url);
    const paramKeys = [...url.searchParams.keys()];
    if (paramKeys.some((k) => k !== 'days')) return err(400, 'bad_query', 'Unsupported calendar parameter.');

    let windowDays = DEFAULT_WINDOW_DAYS;
    if (url.searchParams.has('days')) {
      const rawDays = String(url.searchParams.get('days') || '').trim();
      if (!/^\d{1,3}$/.test(rawDays)) return err(400, 'bad_query', 'Days must be a whole number.');
      const parsed = Number(rawDays);
      if (parsed < MIN_WINDOW_DAYS || parsed > MAX_WINDOW_DAYS) {
        return err(400, 'bad_query', `Days must be between ${MIN_WINDOW_DAYS} and ${MAX_WINDOW_DAYS}.`);
      }
      windowDays = parsed;
    }

    const [fam, allClasses] = await Promise.all([directory.loadFamily(s.gids), directory.listClasses()]);
    const classesById = new Map((allClasses || []).map((c) => [c.id, c]));
    const today = hstToday(now());
    const data = await buildStudioCalendar({
      children: fam.children || [],
      classesById,
      board,
      closures,
      icsReader: studioCalendarIcs,
      today,
      windowDays,
    });

    log(`${route} 200 f=${tag(s.fam)}`);
    return json(200, data);
  };
}
