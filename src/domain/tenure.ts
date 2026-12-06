// v1.9.0: how long a student has been attending, shown on every roster card.
// Student mode shows it instead of the 60-day class count ("2y, 3mo"); Coach mode shows it next to the
// percentages. Source date: RosterRow.startedOn (earliest first_day_of_class; see server/mapping.mjs).
import { daysBetween, formatLong, isIsoDate } from './dates';

export interface Tenure {
  /** Whole calendar months from start to today (0 when under a month). */
  months: number;
  /** Whole days from start to today (negative = starts in the future). */
  days: number;
}

/** Calendar months between two YYYY-MM-DD dates, counting a month only once its day-of-month is reached. */
export function wholeMonths(start: string, today: string): number {
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  let m = (ty - sy) * 12 + (tm - sm);
  if (td < sd) {
    // Short months: Jan 31 -> Feb 28 counts as a month on the last day of February.
    const lastDayOfThisMonth = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
    if (!(td === lastDayOfThisMonth && sd > lastDayOfThisMonth)) m -= 1;
  }
  return Math.max(0, m);
}

export function tenureOf(start: string | null | undefined, today: string): Tenure | null {
  if (!isIsoDate(start) || !isIsoDate(today)) return null;
  const days = daysBetween(start, today);
  return { days, months: days < 0 ? 0 : wholeMonths(start, today) };
}

/**
 * Short form for the card: "New" (under a week, or a start date still ahead), "3 wk", "5mo", "1y", "2y, 3mo".
 * Long form ("where space allows" and for screen readers): "New", "3 weeks", "5 months", "1 year", "2 years, 3 months".
 */
export function formatTenure(start: string | null | undefined, today: string, style: 'short' | 'long' = 'short'): string | null {
  const t = tenureOf(start, today);
  if (!t) return null;
  const long = style === 'long';
  if (t.days < 7) return 'New';
  if (t.months < 1) {
    const w = Math.max(1, Math.floor(t.days / 7));
    return long ? `${w} ${w === 1 ? 'week' : 'weeks'}` : `${w} wk`;
  }
  const y = Math.floor(t.months / 12);
  const m = t.months % 12;
  if (y === 0) return long ? `${m} ${m === 1 ? 'month' : 'months'}` : `${m}mo`;
  const ys = long ? `${y} ${y === 1 ? 'year' : 'years'}` : `${y}y`;
  if (m === 0) return ys;
  return long ? `${ys}, ${m} ${m === 1 ? 'month' : 'months'}` : `${ys}, ${m}mo`;
}

/**
 * v1.14: the card's tenure line. v1.14.10: "Connected for 8 years", "Connected for 1 year, 2 months"
 * for everyone (it used to say Head coach / Coach / Assistant / Student for ...). Unknown start -> null (never made up).
 */
export function tenureLine(p: { role: string; headCoach?: boolean; start: string | null | undefined; today: string }): string | null {
  // v1.14.10 (Gabe, 20 Nov 2026): the same words for everyone, coaches and students. v1.14.128 (CALAHR 1.14.124 item f): the words are
  // now "Member since 2022 (4 yrs, 4 mos)" (was "Connected for 4 years, 4 months"); first week: "New member".
  return memberSinceLine(p.start, p.today);
}

/** v1.14.128: the phone card's short form: "Member since 2022 (4y, 4mo)"; first week: "New member". */
export function tenureLineShort(p: { start: string | null | undefined; today: string }): string | null {
  const short = formatTenure(p.start, p.today, 'short');
  if (!short) return null;
  return short === 'New' ? 'New member' : `Member since ${p.start!.slice(0, 4)} (${short})`;
}

/** "Attending since March 2024" style hint for the tooltip / aria label. */
export function tenureLabel(start: string | null | undefined, today: string): string | null {
  const long = formatTenure(start, today, 'long');
  if (!long || !isIsoDate(start)) return null;
  if (long === 'New') return start! > today ? `New: starts ${formatLong(start!)}` : `New: started ${formatLong(start!)}`;
  return `Attending ${long}, since ${formatLong(start!)}`;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Feb 2026" */
export function monthYear(date: string): string {
  const [y, m] = date.split('-').map(Number);
  return `${MON[m - 1]} ${y}`;
}

/**
 * v1.10.8 (Gabe, Nov 18 2026): the Students' View / Coach Details line.
 * { main: "Attending for 2 years, 3 months", since: "since Feb 2024" }. Under a week: "New this week".
 * null when the start is unknown (the tile shows a dash, never a made-up tenure).
 */
export function attendingFor(start: string | null | undefined, today: string): { main: string; since: string } | null {
  const long = formatTenure(start, today, 'long');
  if (!long || !isIsoDate(start)) return null;
  const since = `since ${monthYear(start)}`;
  if (long === 'New') return { main: start > today ? 'Starts soon' : 'New this week', since };
  return { main: `Attending for ${long}`, since };
}

/**
 * v1.14.125 (Gabe 28 Nov, 5:22 AM): "Member since 2024 (2 yrs, 3 mos)" for lists of people (Share My Contact Info picker).
 * Under a year: "Member since 2026 (5 mos)"; under a month: "(< 1 mo)"; first week: "New member". Unknown start: null.
 */
export function memberSinceLine(start: string | null | undefined, today: string): string | null {
  const t = tenureOf(start, today);
  if (!t) return null;
  if (t.days < 7) return 'New member';
  const y = Math.floor(t.months / 12);
  const m = t.months % 12;
  const parts = [y ? `${y} ${y === 1 ? 'yr' : 'yrs'}` : '', m ? `${m} ${m === 1 ? 'mo' : 'mos'}` : ''].filter(Boolean);
  return `Member since ${start!.slice(0, 4)} (${parts.length ? parts.join(', ') : '< 1 mo'})`;
}
