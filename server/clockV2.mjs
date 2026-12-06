// §53. New flags deliberately bypass the finished-feature defaults.
import gymConfig from '../src/config/gyms/mima.json' with { type: 'json' };
import { classMinutes, ENR } from './mapping.mjs';
import { weekdayNumber } from './schedule.mjs';
import { builtInClosures } from './rollingAttendance.mjs';
import { zonedToMs } from './payrollClock.mjs';
export const CLOCK_SETTINGS = gymConfig.timeTracking;
export const clockV2Enabled = (env = {}) => /^(1|on|true)$/i.test(String(env.MIMA_CLOCK_V2 ?? (env.AIRTABLE_PROFILE === 'test' ? '1' : '0')).trim());
/**
 * v1.14.64: any coach clocks in or out from Coach tools with their OWN PIN, on any device,
 * without signing in or changing who is in Coach Mode. MIMA_ANY_COACH_CLOCK: TEST on, LIVE off unless =1
 * (independent of MIMA_CLOCK_V2, which stays OFF on LIVE).
 */
export function anyCoachClockEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env.MIMA_ANY_COACH_CLOCK ?? '').trim();
  if (/^(0|off|false)$/i.test(v)) return false;
  if (/^(1|on|true)$/i.test(v)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}
export const roundClock = (ms) => Math.round(ms / 300_000) * 300_000;
export const dateAt = (ms, tz = 'Pacific/Honolulu') => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
export const inLoginWindow = (ms, classes, minutes = 120) => classes.some((c) => ms >= c.start - minutes * 60_000 && ms <= c.start);
export function endOfNightTime(inMs, classes) {
  const last = classes.length ? Math.max(...classes.map((c) => c.end)) + 15 * 60_000 : null;
  return last !== null && last > inMs ? last : inMs + 15 * 60_000;
}
/** Read the schedule, not the iPad's selected date or its attendance marks. Unknown schedule throws; never guess a window. */
export function createClockSchedule({ client, closures, settings = CLOCK_SETTINGS, tz = 'Pacific/Honolulu', requireCalendar = false }) {
  return async (date) => {
    const enr = await client.generatorEnrollments();
    if (!enr.complete) throw new Error('schedule_unavailable');
    const ids = [...new Set(enr.records.flatMap((e) => e.fields?.[ENR.classLink] || []))];
    const info = client.clockClassInfo ? await client.clockClassInfo(ids) : await client.classInfo(ids);
    if (ids.some((id) => !info.has(id))) throw new Error('schedule_unavailable');
    const calendar = await closures?.list?.(date, date);
    if (requireCalendar && !calendar) throw new Error('schedule_unavailable');
    const closed = builtInClosures(Number(date.slice(0, 4))).some((c) => c.date === date) || (calendar || []).some((c) => c.date === date);
    if (closed) return [];
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
    return [...info.values()].filter((c) => weekdayNumber(c.day) === dow && !/inactive/i.test(c.active || '')).map((c) => {
      const label = c.name || c.simpleName;
      const m = classMinutes(label);
      if (m >= 1440) throw new Error('schedule_unavailable');
      const start = zonedToMs(date, `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, tz);
      // Age-group metadata supplies minutes; known labels and the existing default cover older/missing metadata.
      const duration = Number.isFinite(c.durationMinutes) && c.durationMinutes > 0 ? c.durationMinutes : /mini ninjas/i.test(label) ? 45 : /samurai squad/i.test(label) ? 55 : settings.defaultClassMinutes;
      return { start, end: start + duration * 60_000 };
    });
  };
}
