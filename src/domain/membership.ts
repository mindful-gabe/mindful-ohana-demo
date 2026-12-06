// Week 1–4 memberships.
//
// The month is split into four weeks that start on Sunday (matching the website
// members calendar). A date belongs to the week of the Sunday on or before it, and
// that Sunday's day of the month picks the week: 1st–7th = week 1, 8th–14th = week 2,
// 15th–21st = week 3, 22nd–28th = week 4. A 5th Sunday (29th–31st) is not covered by
// this schedule. The v15.fifthWeekRule setting defaults to the week 4 schedule.
//
// A Week N membership starts on a week-N Sunday and covers weeks N, N+1, … 4, then
// wraps to week 1 (a Week 2 membership covers 2, 3, 4, 1).
import { v15, type FifthWeekRule } from '../config/v15';
import { addDays, formatShortDayYear, isIsoDate, weekdayName } from './dates';

export type WeekType = 1 | 2 | 3 | 4;
export const WEEK_TYPES: WeekType[] = [1, 2, 3, 4];

export function isWeekType(n: unknown): n is WeekType {
  return n === 1 || n === 2 || n === 3 || n === 4;
}

export function isSunday(date: string): boolean {
  return weekdayName(date) === 'Sunday';
}

/** The Sunday that starts the week containing `date` (the date itself if it is a Sunday). */
export function sundayOnOrBefore(date: string): string {
  let d = date;
  for (let i = 0; i < 7 && !isSunday(d); i++) d = addDays(d, -1);
  return d;
}

/** 1–5: which Sunday of its month the week's Sunday is (no 5th-week rule applied). */
export function rawWeekOfMonth(date: string): number {
  const sunday = sundayOnOrBefore(date);
  const day = Number(sunday.slice(8, 10));
  return Math.floor((day - 1) / 7) + 1;
}

/** 1–4: the membership week a date falls in. */
export function weekOfMonth(date: string, fifth: FifthWeekRule = v15.fifthWeekRule): WeekType {
  const n = rawWeekOfMonth(date);
  if (n <= 4) return n as WeekType;
  return fifth === 'counts-as-week-1' ? 1 : 4;
}

/** Weeks a Week N membership covers, in order: Week 2 → [2, 3, 4, 1]. */
export function coveredWeekOrder(type: WeekType): WeekType[] {
  return WEEK_TYPES.map((_, i) => (((type - 1 + i) % 4) + 1) as WeekType);
}

/** 1–4: how far into its 4-week cycle a Week N membership is on `date`. */
export function cycleWeekIndex(type: WeekType, date: string, fifth: FifthWeekRule = v15.fifthWeekRule): number {
  return ((weekOfMonth(date, fifth) - type + 4) % 4) + 1;
}

/** A Sunday on which a Week N cycle starts: the Nth Sunday of the month. */
export function isCycleStart(type: WeekType, date: string): boolean {
  return isSunday(date) && rawWeekOfMonth(date) === type;
}

/** The cycle start on or before `date` (searches back up to 6 weeks). */
export function cycleStartOnOrBefore(type: WeekType, date: string): string {
  let s = sundayOnOrBefore(date);
  for (let i = 0; i < 7; i++) {
    if (isCycleStart(type, s)) return s;
    s = addDays(s, -7);
  }
  return sundayOnOrBefore(date);
}

/** The next cycle start strictly after `date`. */
export function nextCycleStart(type: WeekType, date: string): string {
  let s = addDays(sundayOnOrBefore(date), 7);
  for (let i = 0; i < 7; i++) {
    if (isCycleStart(type, s)) return s;
    s = addDays(s, 7);
  }
  return s;
}

export type MembershipStartProblem = 'not-a-date' | 'not-sunday' | 'week-mismatch';

/** Checks a membership's start: it must be a Sunday, and that Sunday must be in its week. */
export function membershipStartProblems(type: WeekType, startDate: string): MembershipStartProblem[] {
  if (!isIsoDate(startDate)) return ['not-a-date'];
  const out: MembershipStartProblem[] = [];
  if (!isSunday(startDate)) out.push('not-sunday');
  if (rawWeekOfMonth(startDate) !== type) out.push('week-mismatch');
  return out;
}

/** Normalizes a first day of class to its membership start date (that week's Sunday). */
export function membershipStartFor(firstDay: string): { startDate: string; weekType: WeekType } {
  const startDate = sundayOnOrBefore(firstDay);
  return { startDate, weekType: weekOfMonth(startDate) };
}

/** "Week 2 membership" */
export function formatWeekType(type: WeekType): string {
  return `Week ${type} membership`;
}

/** "Starts Sun, Nov 8, 2026" */
export function formatMembershipStart(startDate: string): string {
  return `Starts ${formatShortDayYear(startDate)}`;
}

/** One active membership per student: the ids of students with more than one. */
export function studentsWithSeveralActiveMemberships(list: { status: string; memberStudentIds: string[] }[]): string[] {
  const n = new Map<string, number>();
  for (const m of list) {
    if (m.status !== 'active') continue;
    for (const s of m.memberStudentIds) n.set(s, (n.get(s) ?? 0) + 1);
  }
  return [...n].filter(([, c]) => c > 1).map(([s]) => s);
}

// ---- Enrollment records shown under a membership ----

/** New Enrollments.status option (proposal): a waitlist spot is its own enrollment record. */
export const WAITLISTED_STATUS = 'Waitlisted';

export function isWaitlisted(status: string | null | undefined): boolean {
  return /^waitlist/i.test((status ?? '').trim());
}

/** Start date always; end date only when one exists. */
export function enrollmentDateFacts(e: { startDate: string | null; endDate: string | null }): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  out.push({ label: 'Starts', value: e.startDate ? formatShortDayYear(e.startDate) : 'Not on file' });
  if (e.endDate) out.push({ label: 'Ends', value: formatShortDayYear(e.endDate) });
  return out;
}
