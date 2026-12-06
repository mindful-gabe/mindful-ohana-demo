// All "today" logic uses Pacific/Honolulu. Dates travel as
// plain YYYY-MM-DD strings, the same shape Airtable uses for date fields.
import { clock } from '../lib/clock';
import { gymConfig } from '../config/gymConfig';

/** Platform: the studio's time zone from its config (src/config/studio.ts); MiMA = Pacific/Honolulu. */
export const STUDIO_TZ: string = gymConfig.timezone;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Today's date in Hawaii as YYYY-MM-DD. */
export function todayInStudioTz(now: Date = new Date(clock.now())): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: STUDIO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function toUtcNoon(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

export function isIsoDate(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export function addDays(date: string, days: number): string {
  const d = toUtcNoon(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtcNoon(b).getTime() - toUtcNoon(a).getTime()) / 86_400_000);
}

export function weekdayName(date: string): string {
  return WEEKDAYS[toUtcNoon(date).getUTCDay()];
}

export function weekdayShort(date: string): string {
  return weekdayName(date).slice(0, 3);
}

/** "November 12, 2026" */
export function formatLong(date: string): string {
  const d = toUtcNoon(date);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/** "Thursday, November 12, 2026" */
export function formatFull(date: string): string {
  return `${weekdayName(date)}, ${formatLong(date)}`;
}

/** "Thu, Nov 19" */
export function formatShortDay(date: string): string {
  const d = toUtcNoon(date);
  return `${weekdayShort(date)}, ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}`;
}

/** Walk-in / picker date label: "Thu, Nov 12 (today)" or "Thu, Nov 12 (past date)". Never calls a past date today. */
export function walkInWhenLabel(date: string, today: string): string {
  const day = formatShortDay(date);
  if (date === today) return `${day} (today)`;
  // v1.14.137 (CALAHR on TEST 1.14.135 item 3): a planned date said "(past date)"
  if (date > today) return `${day} (planned)`;
  return `${day} (past date)`;
}

/** "Thu Nov 19" (notice copy: "last Thu Nov 19") */
export function formatShortDayNoComma(date: string): string {
  const d = toUtcNoon(date);
  return `${weekdayShort(date)} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}`;
}

/** "Thu, Nov 19, 2026" */
export function formatShortDayYear(date: string): string {
  return `${formatShortDay(date)}, ${toUtcNoon(date).getUTCFullYear()}`;
}

/** "Sep 2" (no year). */
export function formatMonthDay(date: string): string {
  const d = toUtcNoon(date);
  return `${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}`;
}

/** "Mondays and Wednesdays" / "Mondays, Tuesdays and Thursdays" */
export function pluralDays(days: string[]): string {
  const order = WEEKDAYS;
  const uniq = Array.from(new Set(days)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const plural = uniq.map((d) => `${d}s`);
  if (plural.length <= 1) return plural.join('');
  return `${plural.slice(0, -1).join(', ')} and ${plural[plural.length - 1]}`;
}

export function weekdayIndex(name: string): number {
  return WEEKDAYS.findIndex((w) => w.toLowerCase() === name.toLowerCase());
}

export function shortWeekday(name: string): string {
  return name.slice(0, 3);
}

export { WEEKDAYS };

// ---- Date header and picker ----

export type DateMode = 'today' | 'past' | 'future';

export function dateMode(date: string, today: string): DateMode {
  if (date === today) return 'today';
  return date < today ? 'past' : 'future';
}

/** "Friday, November 13" */
export function formatHeaderDate(date: string): string {
  const d = toUtcNoon(date);
  return `${weekdayName(date)}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** v1.12.8 (Gabe t289u): the phone header's short date, "Thu, Nov 19". */
export function formatHeaderDateShort(date: string): string {
  const d = toUtcNoon(date);
  return `${weekdayName(date).slice(0, 3)}, ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}`;
}

export function monthName(monthIndex: number): string {
  return MONTHS[monthIndex];
}

export function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

export function monthOf(date: string): number {
  return Number(date.slice(5, 7)) - 1;
}

/** Weeks (Sunday first) for a month; days outside the month are null. */
export function monthGrid(year: number, monthIndex: number): (string | null)[][] {
  const first = new Date(Date.UTC(year, monthIndex, 1, 12));
  const days = new Date(Date.UTC(year, monthIndex + 1, 0, 12)).getUTCDate();
  const cells: (string | null)[] = Array(first.getUTCDay()).fill(null);
  for (let d = 1; d <= days; d++) {
    cells.push(`${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function addMonths(year: number, monthIndex: number, delta: number): { year: number; monthIndex: number } {
  const m = year * 12 + monthIndex + delta;
  return { year: Math.floor(m / 12), monthIndex: ((m % 12) + 12) % 12 };
}

// ---- Zoned times (time tracking needs ISO timestamps with the studio offset) ----

function zonedParts(ms: number, tz: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ms));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: n('year'), m: n('month'), d: n('day'), h: n('hour') % 24, mi: n('minute'), s: n('second') };
}

/** Minutes the zone is ahead of UTC at that instant (Hawaii: -600). */
export function tzOffsetMinutes(ms: number, tz: string = STUDIO_TZ): number {
  const p = zonedParts(ms, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-11-13T15:41:00-10:00" */
export function toZonedIso(ms: number, tz: string = STUDIO_TZ): string {
  const p = zonedParts(ms, tz);
  const off = tzOffsetMinutes(ms, tz);
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

/** Local date (YYYY-MM-DD) of an instant in the zone. */
export function dateInTz(ms: number, tz: string = STUDIO_TZ): string {
  const p = zonedParts(ms, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

/** Instant for a local wall time ("15:10") on a local date in the zone. */
export function zonedTimeToMs(date: string, hhmm: string, tz: string = STUDIO_TZ): number {
  const [h, mi] = hhmm.split(':').map(Number);
  const guess = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), h, mi);
  const off1 = tzOffsetMinutes(guess, tz);
  const ms = guess - off1 * 60_000;
  const off2 = tzOffsetMinutes(ms, tz);
  return off2 === off1 ? ms : guess - off2 * 60_000;
}

/** "3:41 pm" */
export function formatClockTime(ms: number, tz: string = STUDIO_TZ): string {
  const p = zonedParts(ms, tz);
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${h12}:${pad(p.mi)} ${p.h < 12 ? 'am' : 'pm'}`;
}

/** "15:41" for <input type=time>. */
export function formatHhmm(ms: number, tz: string = STUDIO_TZ): string {
  const p = zonedParts(ms, tz);
  return `${pad(p.h)}:${pad(p.mi)}`;
}

/** "Mar 1" this year, "Mar 1, 2020" for any other year (CALAHR E: old dates looked like this year's). */
export function formatMonthDayYear(date: string, today: string): string {
  const md = formatMonthDay(date);
  return date.slice(0, 4) === today.slice(0, 4) ? md : `${md}, ${date.slice(0, 4)}`;
}
