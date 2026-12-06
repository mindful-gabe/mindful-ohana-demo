// Mindful Ohana — Read-only Belt & Promotion Journey + Upcoming Belt Tests (FAMILY_FLAG_BELT_JOURNEY).
// Flag: ON in TEST by default, OFF in LIVE/production and local dev (explicit override always wins; MIMA_FLAG_DEFAULTS=0 turns TEST default off).
// Strictly READ-ONLY:
//  - Airtable reader uses GET only with returnFieldsByFieldId=true and explicit fields[].
//  - Never requests attendance_code, admin_promotion_notes, birthdate_DOB, or coach/billing notes.
//  - Verifies the requested child belongs to the signed-in guardian BEFORE reading promotions, attendance, or events.
//  - Never exposes other families' names, RSVP lists, counts, or internal coach promotion-due fields.
//  - No writes, no sends, no public links.
import { closuresIcsUrl } from '../closures.mjs';
import { EVT, PROMOTION_EVENTS_TABLE, RANK, RANKS_TABLE, SOTM_EVENT, rankNameOf } from '../promotions.mjs';

const DAY_MS = 86_400_000;
const CACHE_MS = 10 * 60_000;
const RANKS_CACHE_MS = 60 * 60_000;
const UPCOMING_WINDOW_DAYS = 90;
const MAX_UPCOMING = 10;
const READINESS_WINDOW_DAYS = 60;
const READINESS_THRESHOLD_PERCENT = 50;

export const PROMO_READ_FIELDS = Object.freeze([
  EVT.student,
  EVT.event,
  EVT.date,
  'fldDemoivcdZcVacF', // promotion_from (link -> Ranks)
  'fldDemoDLITcdxVwT', // promotion_to (link -> Ranks)
  EVT.undoStatus,
]);
const FIELD_FROM_RANK = 'fldDemoivcdZcVacF';
const FIELD_TO_RANK = 'fldDemoDLITcdxVwT';

// Belt-test / promotion events on the studio public iCal feed (excluding closures/cancellations).
export const BELT_TEST_WORDS = /\b(belt\s*test|belt\s*ceremony|belt\s*promotion|promotion\s*(day|ceremony|test|event)|stripe\s*day|grading)\b/i;
const EXCLUDE_ICS_WORDS = /\b(closed|closure|no class(es)?|cancel+ed)\b/i;

const isRec = (v) => typeof v === 'string' && /^rec[A-Za-z0-9]{14}$/.test(v);
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const txt = (v) => {
  const x = Array.isArray(v) ? v[0] : v;
  if (x == null) return null;
  const s = (typeof x === 'object' ? x.name ?? '' : String(x)).trim();
  return s || null;
};
const recIds = (v) => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? x.id : x)).filter(isRec) : []);
const escFormula = (s) => String(s ?? '').replace(/["\\]/g, '').trim();

function isRealRankName(name) {
  const s = String(name ?? '').trim();
  if (!s) return false;
  if (/^\s*n\/?a\b/i.test(s)) return false;
  if (/^\s*to be confirmed\b/i.test(s)) return false;
  return true;
}

/**
 * Unfold iCal lines and extract VEVENTs with HST date & optional HH:MM times.
 * Reuses the studio calendar feed (MIMA_CLOSURES_ICS_URL) in read-only mode.
 */
export function parseBeltTestIcs(text) {
  const lines = String(text ?? '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let ev = null;
  const parseDt = (rawKey, rawVal) => {
    const val = String(rawVal ?? '').trim();
    // Date-time with UTC Z: convert to HST (UTC-10)
    const utc = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z$/.exec(val);
    if (utc) {
      const ms = Date.UTC(+utc[1], +utc[2] - 1, +utc[3], +utc[4], +utc[5]) - 10 * 3600_000;
      const d = new Date(ms);
      return {
        date: d.toISOString().slice(0, 10),
        time: `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`,
      };
    }
    // Floating or TZID=Pacific/Honolulu date-time: use wall clock directly
    const dt = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/.exec(val);
    if (dt) {
      return {
        date: `${dt[1]}-${dt[2]}-${dt[3]}`,
        time: `${dt[4]}:${dt[5]}`,
      };
    }
    // All-day date
    const dOnly = /^(\d{4})(\d{2})(\d{2})/.exec(val);
    if (dOnly) return { date: `${dOnly[1]}-${dOnly[2]}-${dOnly[3]}`, time: null };
    void rawKey;
    return null;
  };
  const unesc = (v, max) => String(v ?? '').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').replace(/\s+/g, ' ').trim().slice(0, max);

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT') {
      if (ev?.start?.date) out.push(ev);
      ev = null;
    } else if (ev) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const fullKey = line.slice(0, i);
      const key = fullKey.split(';')[0].toUpperCase();
      const val = line.slice(i + 1);
      if (key === 'DTSTART') ev.start = parseDt(fullKey, val);
      else if (key === 'DTEND') ev.end = parseDt(fullKey, val);
      else if (key === 'SUMMARY') ev.title = unesc(val, 80);
      else if (key === 'LOCATION') ev.place = unesc(val, 80);
    }
  }
  return out;
}

/** Extract upcoming belt test / promotion events from iCal text between `from` and `to` (inclusive). */
export function beltTestsFromIcs(text, { from, to }) {
  const events = parseBeltTestIcs(text);
  const out = [];
  for (const e of events) {
    const title = String(e.title || '').trim();
    if (!title || !BELT_TEST_WORDS.test(title) || EXCLUDE_ICS_WORDS.test(title)) continue;
    const date = e.start?.date;
    if (!isDate(date) || date < from || date > to) continue;
    const endTime = e.end?.date === date && e.end?.time && e.end.time !== e.start.time ? e.end.time : null;
    out.push({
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
  return out.sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`));
}

/**
 * Cached, read-only studio calendar reader for upcoming belt tests (uses existing MIMA_CLOSURES_ICS_URL allowlist).
 * Returns null if unconfigured or fetch fails. Never throws.
 */
export function createBeltTestCalendarReader({ url = null, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  let cache = null;
  return {
    async list(from, to) {
      if (!url) return [];
      try {
        if (!cache || now() - cache.at > CACHE_MS) {
          const r = await fetchImpl(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(6000) });
          if (!r.ok) throw new Error(`ics ${r.status}`);
          const text = await r.text();
          if (text.length > 2_000_000) throw new Error('ics too large');
          cache = { at: now(), text };
        }
        return beltTestsFromIcs(cache.text, { from, to });
      } catch {
        return [];
      }
    },
  };
}

/**
 * Read-only Airtable reader for a single student's Rank_Promotion_Events and Ranks lookup.
 * GET-only by construction; never writes, never requests attendance_code or admin_promotion_notes.
 */
export function createAirtablePromotionsReader({ baseId, pat, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  if (!baseId || !/^app[A-Za-z0-9]{14}$/.test(baseId)) throw new Error('promotions reader: baseId missing');
  if (!pat) throw new Error('promotions reader: pat missing');
  const root = `https://api.airtable.com/v0/${baseId}`;
  let ranksCache = null;
  const studentCache = new Map();

  async function get(table, { formula = null, fields = [], maxPages = 4 } = {}) {
    const qs = new URLSearchParams({ returnFieldsByFieldId: 'true', pageSize: '100' });
    if (formula) qs.set('filterByFormula', formula);
    for (const f of fields) qs.append('fields[]', f);
    const records = [];
    let offset;
    let pages = 0;
    do {
      if (offset) qs.set('offset', offset);
      const res = await fetchImpl(`${root}/${table}?${qs}`, { method: 'GET', headers: { authorization: `Bearer ${pat}` } });
      if (!res.ok) throw new Error(`airtable_${res.status}`);
      const page = await res.json();
      records.push(...(page.records || []));
      offset = page.offset;
      pages++;
    } while (offset && pages < maxPages);
    return records;
  }

  async function loadRanks() {
    if (ranksCache && now() - ranksCache.at < RANKS_CACHE_MS) return ranksCache.map;
    const recs = await get(RANKS_TABLE, { fields: [RANK.long, RANK.simple], maxPages: 3 });
    const map = new Map();
    for (const r of recs) {
      const name = rankNameOf(r);
      if (name) map.set(r.id, name);
    }
    ranksCache = { at: now(), map };
    return map;
  }

  return {
    name: 'airtable',
    async forStudent(student) {
      if (!student || !isRec(student.id)) return { ok: false, promotions: [], awards: [] };
      const cached = studentCache.get(student.id);
      if (cached && now() - cached.at < CACHE_MS) return cached.value;
      try {
        const fullName = escFormula(`${student.firstName || ''} ${student.lastName || ''}`.trim());
        const formula = fullName ? `FIND("${fullName}", ARRAYJOIN({student}, "|"))` : null;
        const [ranks, recs] = await Promise.all([
          loadRanks(),
          get(PROMOTION_EVENTS_TABLE, { formula, fields: PROMO_READ_FIELDS, maxPages: 4 }),
        ]);
        const promotions = [];
        const awards = [];
        const seenPromo = new Set();
        const seenAward = new Set();

        for (const r of recs) {
          const f = r?.fields || {};
          // Strict per-student ownership guard: linked student record ID must match (protects against namesakes).
          const sids = recIds(f[EVT.student]);
          if (!sids.includes(student.id)) continue;

          const eventType = txt(f[EVT.event]) || '';
          const undoStatus = txt(f[EVT.undoStatus]) || '';
          if (/undone/i.test(eventType) || /^undone$/i.test(undoStatus)) continue;

          const rawDate = txt(f[EVT.date]);
          const date = rawDate && isDate(rawDate.slice(0, 10)) ? rawDate.slice(0, 10) : null;

          if (eventType === SOTM_EVENT) {
            const title = 'Student of the Month';
            const key = `${date || ''}|${title}`;
            if (!seenAward.has(key)) {
              seenAward.add(key);
              awards.push({ date, title });
            }
            continue;
          }

          if (eventType === 'Promoted' || eventType === 'Promotion Recorded') {
            const toId = recIds(f[FIELD_TO_RANK])[0] || null;
            const fromId = recIds(f[FIELD_FROM_RANK])[0] || null;
            const toName = toId ? ranks.get(toId) || null : null;
            const fromName = fromId ? ranks.get(fromId) || null : null;
            if (!date || !isRealRankName(toName)) continue;
            const key = `${date}|${toName.toLowerCase()}`;
            if (!seenPromo.has(key)) {
              seenPromo.add(key);
              promotions.push({ date, rank: toName, fromRank: isRealRankName(fromName) ? fromName : null });
            }
          }
        }

        promotions.sort((a, b) => b.date.localeCompare(a.date));
        awards.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
        const value = { ok: true, promotions, awards };
        studentCache.set(student.id, { at: now(), value });
        return value;
      } catch {
        return { ok: false, promotions: [], awards: [] };
      }
    },
  };
}

/** Normalize fixture/directory promotion and award records into the same clean read-only shape. */
export function promotionsFromChildRecord(child) {
  const rec = child?.record || {};
  const promotions = Array.isArray(rec.promotions)
    ? rec.promotions
        .filter((p) => p && isDate(String(p.date || '').slice(0, 10)) && isRealRankName(p.rank))
        .map((p) => ({
          date: String(p.date).slice(0, 10),
          rank: String(p.rank).trim(),
          fromRank: isRealRankName(p.fromRank) ? String(p.fromRank).trim() : null,
        }))
        .sort((a, b) => b.date.localeCompare(a.date))
    : [];
  const awards = Array.isArray(rec.awards)
    ? rec.awards
        .map((a) => {
          if (typeof a === 'string' && a.trim()) return { date: null, title: a.trim() };
          if (a && typeof a === 'object' && typeof a.title === 'string' && a.title.trim()) {
            const d = a.date && isDate(String(a.date).slice(0, 10)) ? String(a.date).slice(0, 10) : null;
            return { date: d, title: a.title.trim() };
          }
          return null;
        })
        .filter(Boolean)
    : [];
  return { promotions, awards };
}

/**
 * 60-day attendance readiness summary (Gabe's Nov 23 rule,: 50%+ over 60 days).
 * Follows SOP Rule 9:
 *  - Unmarked sessions (neither Present nor Absent ticked) never count in percentages.
 *  - Same-day student Present counts once.
 *  - Attended make-ups/drop-ins raise overall % (capped at 100%); missed make-ups never lower %.
 *  - Trial rows do not count toward regular possible sessions.
 */
export function computeReadiness({ history = [], classes60 = 0, today, lastPromotionDate = null }) {
  const from = addDays(today, -READINESS_WINDOW_DAYS);
  const inWindow = (history || []).filter((h) => h && isDate(h.date) && h.date >= from && h.date <= today && !h.unmarked);
  const regular = inWindow.filter((h) => !h.kind || h.kind === 'regular');
  const possible60 = regular.length;
  const regularPresentDays = new Set(regular.filter((h) => h.present).map((h) => h.date)).size;
  const attendedMakeups = inWindow.filter((h) => h.present && (h.kind === 'makeup' || h.kind === 'dropin')).length;
  const attended60 = regularPresentDays + attendedMakeups;
  const percent60 = possible60 > 0 ? Math.min(100, Math.round((attended60 / possible60) * 100)) : null;
  const meetsAttendanceRule = percent60 == null ? null : percent60 >= READINESS_THRESHOLD_PERCENT;

  let note;
  if (meetsAttendanceRule === true) {
    note = 'On track on attendance (50%+ over the last 60 days). Coaches award stripes and belt promotions in class when ready.';
  } else if (meetsAttendanceRule === false) {
    note = 'Steady attendance (50%+ over 60 days) helps students stay ready for their next stripe or belt. Make-up classes count toward overall attendance.';
  } else {
    note = 'Coaches look for steady attendance (50%+ over 60 days) and class readiness. Stripes and belts are awarded in class — keep showing up!';
  }

  return {
    thresholdPercent: READINESS_THRESHOLD_PERCENT,
    windowDays: READINESS_WINDOW_DAYS,
    classes60: Number(classes60) || 0,
    percent60,
    attended60,
    possible60,
    meetsAttendanceRule,
    lastPromotionDate: lastPromotionDate && isDate(lastPromotionDate) ? lastPromotionDate : null,
    note,
  };
}

/** Merge & deduplicate upcoming belt tests from studio board events and studio iCal calendar (strictly read-only). */
export async function collectUpcomingBeltTests({ child, board = null, beltTestCalendar = null, today }) {
  const to = addDays(today, UPCOMING_WINDOW_DAYS);
  const childClassIds = new Set((child?.enrollments || []).map((e) => e.classId).filter(Boolean));
  const [boardEvents, calEvents] = await Promise.all([
    board?.list ? board.list('sevent').catch(() => []) : Promise.resolve([]),
    beltTestCalendar?.list ? beltTestCalendar.list(today, to).catch(() => []) : Promise.resolve([]),
  ]);

  const studioTests = (boardEvents || [])
    .filter((e) => {
      if (!e || e.status !== 'published' || e.kind !== 'belt_test') return false;
      if (!isDate(e.date) || e.date < today || e.date > to) return false;
      if (Array.isArray(e.forClassIds) && e.forClassIds.length > 0) {
        return e.forClassIds.some((cid) => childClassIds.has(cid));
      }
      return true;
    })
    .map((e) => ({
      date: e.date,
      time: e.time || null,
      endTime: e.endTime || null,
      title: String(e.title || 'Belt test').trim(),
      place: String(e.place || 'MiMA studio, Kihei').trim(),
      ages: e.ages ? String(e.ages).trim() : null,
      details: e.details ? String(e.details).trim() : null,
      source: 'studio',
    }));

  const merged = [];
  const seen = new Set();
  // Studio-published events take precedence over iCal entries with the same date + title.
  for (const item of [...studioTests, ...(calEvents || [])]) {
    const key = `${item.date}|${String(item.title || '').toLowerCase().trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  merged.sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`));
  return merged.slice(0, MAX_UPCOMING);
}

/**
 * Route handler for GET /family-api/children/:id/promotions.
 * Mounted inside server/family/handler.mjs behind FAMILY_FLAG_BELT_JOURNEY.
 */
export function createPromotionsRoutes({
  cfg,
  directory,
  board = null,
  promotionsReader = null,
  beltTestCalendar = null,
  withHistory,
  beltGuidePublished = () => false,
  now = () => Date.now(),
  tag,
  json,
  err,
  familySession,
  hstToday,
  log = () => {},
}) {
  return async function handlePromotions(route, req, path) {
    const match = /^\/family-api\/children\/([A-Za-z0-9_-]+)\/promotions$/.exec(path);
    if (!match) return null;

    if (!cfg.flags.beltJourney) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
    if (req.method !== 'GET') return err(405, 'read_only', 'This endpoint is read-only.');

    const s = familySession(req);
    if (!s) return err(401, 'signed_out', 'Please sign in.');
    const ftag = tag(s.fam);

    const fam = await directory.loadFamily(s.gids);
    const child = (fam.children || []).find((c) => c.id === match[1]) || null;
    // Strict authorization: verify ownership BEFORE reading promotions, attendance, or events.
    if (!child) {
      log(`GET /family-api/children/:id/promotions 403 f=${ftag}`);
      return err(403, 'not_your_child', "We couldn't find that student on your account.");
    }

    const today = hstToday(now());
    const [promoData, upcomingBeltTests] = await Promise.all([
      (async () => {
        if (promotionsReader) {
          const r = await promotionsReader.forStudent(child);
          if (r.ok) return { promotions: r.promotions, awards: r.awards, source: 'airtable' };
          return { promotions: [], awards: [], source: 'unavailable' };
        }
        const fx = promotionsFromChildRecord(child);
        return { ...fx, source: 'fixture' };
      })(),
      collectUpcomingBeltTests({ child, board, beltTestCalendar, today }),
      withHistory ? withHistory(s.fam, [child]) : Promise.resolve(),
    ]);

    const lastPromotionDate = promoData.promotions[0]?.date || null;
    const readiness = computeReadiness({
      history: child.history || [],
      classes60: child.classes60 || 0,
      today,
      lastPromotionDate,
    });

    log(`GET /family-api/children/:id/promotions 200 f=${ftag}`);
    return json(200, {
      today,
      childId: child.id,
      rank: child.rank || null,
      readiness,
      promotions: promoData.promotions,
      awards: promoData.awards,
      upcomingBeltTests,
      historySource: promoData.source,
      beltGuideReady: !!beltGuidePublished(),
    });
  };
}

/** Build the default iCal belt-test reader from env (same allowlisted MIMA_CLOSURES_ICS_URL as server/closures.mjs). */
export function beltTestCalendarFromEnv(env = {}, opts = {}) {
  const url = closuresIcsUrl(env);
  return url ? createBeltTestCalendarReader({ url, ...opts }) : null;
}
