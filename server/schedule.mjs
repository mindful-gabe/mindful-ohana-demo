// v1.14.19 (Gabe 21 Nov 2026 9:08 PM item 2: "Never land on a date with no classes, on open or on swipe").
// GET /api/schedule (the iPad's device session; READ only): which weekdays have classes and which dates the studio is closed,
// so the app opens on today only when it has classes (else the next class date) and the date swipe skips empty dates.
// Weekdays come from the same source as the rolling generator: the Enrollments in its view and their classes' day_of_week.
// Closures = the built-in holidays (this, last and next year) plus the studio calendar when MIMA_CLOSURES_ICS_URL is set.
// Cached 30 minutes per server instance. No names, no record ids in the answer.
import { builtInClosures } from './rollingAttendance.mjs';

export const SCHEDULE_PATH = '/api/schedule';
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const CACHE_MS = 30 * 60_000;
const CLASS_LINK = 'fldDemoeFWHxbNLBq'; // Enrollments.class (same field the generator reads: GEN_ENR.classLink)

/** 'Thursday' / 'thu' / 'Thursdays' -> 4; anything else -> null. */
export function weekdayNumber(text) {
  const t = String(text ?? '').trim().toLowerCase();
  if (t.length < 3) return null;
  const i = DAYS.findIndex((d) => d.startsWith(t.slice(0, 3)));
  return i >= 0 ? i : null;
}

const idsOf = (v) => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? x.id : x)).filter((x) => typeof x === 'string') : []);
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Pure: enrollments + class info -> sorted weekday numbers that have classes. */
export function weekdaysFrom(enrollments, info) {
  const out = new Set();
  for (const e of enrollments || []) {
    for (const id of idsOf(e?.fields?.[CLASS_LINK])) {
      const n = weekdayNumber(info.get(id)?.day);
      if (n != null) out.add(n);
    }
  }
  return [...out].sort((a, b) => a - b);
}

export function createScheduleRoute({ client, closures, now = () => Date.now() }) {
  let cache = null;
  return async function schedule(today) {
    if (cache && cache.today === today && now() - cache.at < CACHE_MS) return cache.body;
    const enr = await client.generatorEnrollments();
    const classIds = [...new Set((enr.records || []).flatMap((e) => idsOf(e.fields?.[CLASS_LINK])))];
    const info = classIds.length ? await client.classInfo(classIds) : new Map();
    const weekdays = weekdaysFrom(enr.records, info);
    const year = Number(today.slice(0, 4));
    const cal = (await closures?.list?.(addDays(today, -120), addDays(today, 180))) || null;
    const dates = new Set([year - 1, year, year + 1].flatMap((y) => builtInClosures(y).map((c) => c.date)));
    for (const c of cal || []) dates.add(c.date);
    const body = { weekdays, closures: [...dates].sort(), complete: !!enr.complete && weekdays.length > 0, calendar: cal ? 'ok' : 'not_configured' };
    cache = { at: now(), today, body };
    return body;
  };
}
