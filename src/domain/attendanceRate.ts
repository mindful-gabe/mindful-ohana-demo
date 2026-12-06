/** 60-day attendance rate: % of possible classes, per enrollment and overall (v1.4.5).
 *  Possible classes run from the later of enrollment start or 60 days ago, through today,
 *  excluding pauses and break weeks. Make-ups do not add possible classes. % is capped at 100. */
import { addDays, formatMonthDay, shortWeekday, weekdayName } from './dates';
import { isMakeupDetail } from './attendanceDetail';

export const ATTENDANCE_LOOKBACK_DAYS = 60;

export interface DateRange {
  start: string;
  end: string;
}

export interface AttendanceRate {
  /** 0–100, capped. 0 when there were no possible classes. */
  percent: number;
  attended: number;
  possible: number;
  makeups: number;
  /** Enrollment first day, for “since Sep 2”. */
  since: string | null;
}

export interface EnrollmentRateInput {
  classId: string;
  className: string;
  dayOfWeek: string;
  time: string;
  firstDayOfClass: string | null;
  lastDayOfClass: string | null;
  pauses: DateRange[];
}

export interface AttendanceEvent {
  date: string;
  classId: string;
  present: boolean;
  detail: string | null;
}

export function inInclusiveRange(date: string, start: string, end: string): boolean {
  return date >= start && date <= end;
}

export function windowStart(today: string, firstDayOfClass: string | null): string {
  const sixtyAgo = addDays(today, -ATTENDANCE_LOOKBACK_DAYS);
  if (firstDayOfClass && firstDayOfClass > sixtyAgo) return firstDayOfClass;
  return sixtyAgo;
}

export function windowEnd(today: string, lastDayOfClass: string | null): string {
  if (lastDayOfClass && lastDayOfClass < today) return lastDayOfClass;
  return today;
}

export function dateIsExcluded(date: string, pauses: DateRange[], breakWeeks: DateRange[]): boolean {
  return pauses.some((p) => inInclusiveRange(date, p.start, p.end)) || breakWeeks.some((b) => inInclusiveRange(date, b.start, b.end));
}

/** Scheduled class dates that count as “possible” for one enrollment. */
export function possibleClassDates(
  input: Pick<EnrollmentRateInput, 'dayOfWeek' | 'firstDayOfClass' | 'lastDayOfClass' | 'pauses'>,
  today: string,
  breakWeeks: DateRange[],
): string[] {
  const start = windowStart(today, input.firstDayOfClass);
  const end = windowEnd(today, input.lastDayOfClass);
  if (start > end) return [];
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (weekdayName(d) !== input.dayOfWeek) continue;
    if (dateIsExcluded(d, input.pauses, breakWeeks)) continue;
    out.push(d);
  }
  return out;
}

export function computeRate(opts: {
  possibleDates: string[];
  attendedDates: string[];
  makeups: number;
  since: string | null;
}): AttendanceRate {
  const possible = opts.possibleDates.length;
  const possibleSet = new Set(opts.possibleDates);
  const attendedDates = [...new Set(opts.attendedDates)];
  let attended = attendedDates.filter((d) => possibleSet.has(d)).length;
  let makeups = opts.makeups + attendedDates.filter((d) => !possibleSet.has(d)).length;
  if (possible > 0 && attended > possible) {
    makeups += attended - possible;
    attended = possible;
  }
  const percent = possible === 0 ? 0 : Math.min(100, Math.round((attended / possible) * 100));
  return { percent, attended, possible, makeups, since: opts.since };
}

export function aggregateRates(parts: AttendanceRate[], makeups: number): AttendanceRate {
  // v1.7.7 (Gabe): make-ups attended fill missed classes in the all-classes rate (capped at 100%).
  const attended = parts.reduce((s, p) => s + p.attended, 0) + makeups;
  const possible = parts.reduce((s, p) => s + p.possible, 0);
  const since = parts.map((p) => p.since).filter((d): d is string => !!d).sort()[0] ?? null;
  const percent = possible === 0 ? 0 : Math.min(100, Math.round((attended / possible) * 100));
  return { percent, attended, possible, makeups, since };
}

/** v1.5.2-dev Coach view top right: "Sun 4pm Samurai Squad · Nov 15" from "4:00 Samurai Squad". */
export function formatClassDateLine(date: string, classLabel: string): string {
  const m = classLabel.trim().match(/^(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s+(.+)$/i);
  const cls = m ? `${formatClassTime(m[1])} ${m[2]}` : classLabel.trim();
  return `${shortWeekday(weekdayName(date))} ${cls} · ${formatMonthDay(date)}`;
}

/** "4:00" → "4pm", "3:10" → "3:10pm", "5:05" → "5:05pm". */
export function formatClassTime(time: string): string {
  const m = time.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return time;
  const hour = Number(m[1]);
  const min = m[2] ?? '00';
  const suffix = (m[3] ?? 'pm').toLowerCase();
  return min === '00' ? `${hour}${suffix}` : `${hour}:${min}${suffix}`;
}

export function formatRateCount(rate: AttendanceRate): string {
  return `${rate.attended} of ${rate.possible} classes`;
}

export function formatMakeupBadge(n: number): string | null {
  if (n <= 0) return null;
  return n === 1 ? '+1 make-up' : `+${n} make-ups`;
}

/** "Tue 4pm Samurai Squad: 92% (12 of 13) since Sep 2" */
export function formatEnrollmentRateLine(e: {
  dayOfWeek: string;
  time: string;
  className: string;
  attendanceRate: AttendanceRate;
}): string {
  const day = shortWeekday(e.dayOfWeek);
  const time = formatClassTime(e.time);
  const r = e.attendanceRate;
  const rate = r.possible === 0 ? '—' : `${r.percent}% (${r.attended} of ${r.possible})`;
  const since = r.since ? ` since ${formatMonthDay(r.since)}` : '';
  return `${day} ${time} ${e.className}: ${rate}${since}`;
}

export function isMakeupEvent(ev: AttendanceEvent): boolean {
  return ev.present && isMakeupDetail(ev.detail);
}

/**
 * From attendance events, count scheduled presents (on possible dates for that class)
 * and make-up presents (makeup detail, or a present on a day/class that is not possible
 * for any of the given enrollments). Make-ups do not add possible classes.
 */
export function ratesForEnrollments(
  enrollments: EnrollmentRateInput[],
  today: string,
  breakWeeks: DateRange[],
  events: AttendanceEvent[],
): { perEnrollment: AttendanceRate[]; overall: AttendanceRate } {
  const scheduledKeys = new Set<string>();
  const perEnrollment = enrollments.map((en) => {
    const possible = possibleClassDates(en, today, breakWeeks);
    for (const d of possible) scheduledKeys.add(`${en.classId}:${d}`);
    const attendedDates = events
      .filter((ev) => ev.present && ev.classId === en.classId && !isMakeupEvent(ev))
      .map((ev) => ev.date);
    const makeupsHere = events.filter((ev) => ev.classId === en.classId && isMakeupEvent(ev) && ev.date >= windowStart(today, null) && ev.date <= today).length;
    return computeRate({ possibleDates: possible, attendedDates, makeups: makeupsHere, since: en.firstDayOfClass });
  });

  const lookback = windowStart(today, null);
  let makeupCount = 0;
  for (const ev of events) {
    if (!ev.present || ev.date < lookback || ev.date > today) continue;
    if (isMakeupEvent(ev) || !scheduledKeys.has(`${ev.classId}:${ev.date}`)) makeupCount += 1;
  }
  return { perEnrollment, overall: aggregateRates(perEnrollment, makeupCount) };
}

export const LOW_ATTENDANCE_PERCENT = 50;

export const ATTENDANCE_RATE_INFO =
  "These percentages are attendance for this class vs attendance for all of this student's classes, as a moving average over the last 60 days. Make-ups do not add possible classes. Make-ups attended count toward all classes only, never toward one class. The percentage is capped at 100%.";

/** Under 50% is flagged red. A rate with no possible classes is not flagged. */
export function isLowAttendance(percent: number | null | undefined, possible?: number): boolean {
  if (percent == null) return false;
  if (possible === 0) return false;
  return percent < LOW_ATTENDANCE_PERCENT;
}

export function formatPercentOrDash(rate: AttendanceRate | null | undefined): string {
  if (!rate || rate.possible === 0) return '—';
  return `${rate.percent}%`;
}

/** "10% / 75%" (this class / all classes). Missing or empty windows show as an em dash. */
export function formatDualRate(
  thisClass: AttendanceRate | null | undefined,
  allClasses: AttendanceRate | null | undefined,
): string {
  return `${formatPercentOrDash(thisClass)} / ${formatPercentOrDash(allClasses)}`;
}

export function thisClassRate<T extends { classId: string; attendanceRate: AttendanceRate }>(
  enrollments: T[],
  classId: string,
): AttendanceRate | null {
  return enrollments.find((e) => e.classId === classId)?.attendanceRate ?? null;
}

export function isCurrentlyPaused(
  today: string,
  opts: { pauses?: DateRange[]; pauseEndDate?: string | null; status?: string | null },
): boolean {
  if (opts.status && /paused/i.test(opts.status)) return true;
  if (opts.pauses?.some((p) => inInclusiveRange(today, p.start, p.end))) return true;
  if (opts.pauseEndDate && opts.pauseEndDate >= today && !(opts.pauses && opts.pauses.length)) return true;
  return false;
}

/** Pause ranges to show once the coach taps “See Pause Start and End Dates”. */
export function visiblePauseRanges(
  today: string,
  pauses: DateRange[] | undefined,
  pauseEndDate?: string | null,
): DateRange[] {
  const list = pauses ?? [];
  const active = list.filter((p) => inInclusiveRange(today, p.start, p.end) || p.end >= today);
  if (active.length) return active;
  if (pauseEndDate && pauseEndDate >= today) return [{ start: '', end: pauseEndDate }];
  return list;
}

