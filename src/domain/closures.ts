// v1.14: "Will we see him back on the mats next week?" is only right if the student's class runs next week.
// Closures come from the studio calendar (server route GET /api/closures: the website's Google Calendar iCal feed, read only)
// plus a built-in public-holiday fallback list. Pure functions; dates are studio-time YYYY-MM-DD strings.

export interface Closure {
  date: string;
  title: string;
  /** Where it came from: the studio calendar, or the built-in holiday list. */
  source: 'calendar' | 'holiday';
}

const DAY = 86_400_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDaysIso = (d: string, n: number) => iso(ms(d) + n * DAY);
export const weekdayOf = (d: string) => new Date(ms(d)).getUTCDay();

/** n-th weekday of a month (n = -1: the last one). month 0-11, weekday 0-6. */
function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    return iso(Date.UTC(year, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7));
  }
  const lastDate = new Date(Date.UTC(year, month + 1, 0));
  return iso(Date.UTC(year, month, lastDate.getUTCDate() - ((lastDate.getUTCDay() - weekday + 7) % 7)));
}

/**
 * Fallback list. Kept to the days a kids' studio is most likely closed;
 * the studio calendar, when connected, is the real source. Which of these the studio really closes on is an open question for Gabe.
 */
export function holidayClosures(year: number): Closure[] {
  const h = (date: string, title: string): Closure => ({ date, title, source: 'holiday' });
  return [
    h(`${year}-01-01`, "New Year's Day"),
    h(nthWeekday(year, 4, 1, -1), 'Memorial Day'),
    h(`${year}-07-04`, 'Independence Day'),
    h(nthWeekday(year, 8, 1, 1), 'Labor Day'),
    h(nthWeekday(year, 10, 4, 4), 'Thanksgiving'),
    h(`${year}-12-25`, 'Christmas'),
  ];
}

/** The calendar closures plus the holiday list for the years the window touches (the calendar wins on the same date). */
export function mergeClosures(calendar: Closure[] | null, from: string, to: string): Closure[] {
  const years = new Set([Number(from.slice(0, 4)), Number(to.slice(0, 4))]);
  const out = new Map<string, Closure>();
  for (const y of years) for (const c of holidayClosures(y)) if (c.date >= from && c.date <= to) out.set(c.date, c);
  for (const c of calendar ?? []) if (c.date >= from && c.date <= to) out.set(c.date, c);
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** "Thursday, Dec 3" */
export function longDay(d: string): string {
  const t = new Date(ms(d));
  return `${WEEKDAYS[t.getUTCDay()]}, ${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}`;
}

/**
 * A4 rule. weekdays = the days the student's classes run (0 = Sunday). Next week = the 7 days after today.
 *  - any class day next week is open -> "next week" (no reason chip);
 *  - every class day next week is closed -> the next open class day: "on Thursday, Dec 3" when it is within two weeks,
 *    else "after the break"; the chip says why ("Thursday Nov 26 closed: Thanksgiving").
 * No weekdays known -> "next week".
 */
export function nextClassWhen(p: { today: string; weekdays: number[]; closures: Closure[] | null }): { when: string; reason: string | null } {
  const days = new Set(p.weekdays);
  if (!days.size) return { when: 'next week', reason: null };
  const closed = new Map((p.closures ?? []).map((c) => [c.date, c]));
  const nextWeek: string[] = [];
  for (let i = 1; i <= 7; i++) {
    const d = addDaysIso(p.today, i);
    if (days.has(weekdayOf(d))) nextWeek.push(d);
  }
  if (!nextWeek.length || nextWeek.some((d) => !closed.has(d))) return { when: 'next week', reason: null };
  const first = closed.get(nextWeek[0])!;
  const t = new Date(ms(first.date));
  const reason = `${WEEKDAYS[t.getUTCDay()]} ${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()} closed: ${first.title}`;
  for (let i = 8; i <= 42; i++) {
    const d = addDaysIso(p.today, i);
    if (!days.has(weekdayOf(d)) || closed.has(d)) continue;
    return { when: i <= 14 ? `on ${longDay(d)}` : 'after the break', reason };
  }
  return { when: 'after the break', reason };
}
