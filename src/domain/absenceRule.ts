// v1.14.86 (CALAHR 3:15 PM item 8: "1 missed in last 7 days; 7 in a row" on one draft, "Absent this week" tags from different
// windows). ONE absence rule for every warning, tag and count in the app (Check-ins, Office Home, Print, Do today, the week's
// absence drafts):
//   - a MISS is a regular class MARKED Absent. A class where attendance was never taken (not Present, not Absent) is not a miss
//     and does not break a streak (sessions with no attendance taken don't count);
//   - IN A ROW = misses since the last class the student came to (one per class per date);
//   - THIS WEEK = the current HST week, Monday up to (not including) today.
import type { RetentionEvent } from '../api/contract';
import { addDays } from './dates';

/** [date, kind, present, absent, classId]: a regular class marked Absent. */
export const isMiss = (e: RetentionEvent): boolean => e[1] === 'r' && e[2] === 0 && e[3] === 1;

/** Monday of the HST week that contains `today` (YYYY-MM-DD). */
export function hstWeekStart(today: string): string {
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay(); // the date string is already the HST day
  return addDays(today, -((dow + 6) % 7));
}

/** The week's window: [Monday, today). */
export function absenceWeek(today: string): { from: string; to: string } {
  return { from: hstWeekStart(today), to: today };
}

/** Distinct missed dates in [from, to). */
export function missesBetween(events: RetentionEvent[], from: string, to: string): string[] {
  return [...new Set(events.filter((e) => isMiss(e) && e[0] >= from && e[0] < to).map((e) => e[0]))].sort();
}

/** Misses since the last class the student came to (before today), one per class per date. */
export function missStreak(events: RetentionEvent[], lastPresent: string | null, today: string): number {
  return new Set(events.filter((e) => isMiss(e) && e[0] < today && (!lastPresent || e[0] > lastPresent)).map((e) => `${e[4]}:${e[0]}`)).size;
}

/** The words every draft and tag uses. */
export function absenceSummary(missedThisWeek: number, streak: number): string {
  const week = `${missedThisWeek} marked Absent this week`;
  return streak > missedThisWeek ? `${week}; ${streak} in a row` : week;
}
