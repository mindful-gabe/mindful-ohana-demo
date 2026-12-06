/** A student's current class enrollments, shown on Student view (v1.4.5). */
import { chipLabel } from './attendanceDetail';
import { weekdayIndex } from './dates';

export interface StudentEnrollment {
  classId: string;
  /** Class title, e.g. "Mini Ninjas". */
  className: string;
  /** Full roster label, e.g. "3:10 Mini Ninjas". */
  label: string;
  dayOfWeek: string;
  time: string;
  /** Airtable enrollment type / default attendance detail, e.g. Regular, Assisting. */
  enrollmentType: string;
}

export function enrollmentTypeLabel(defaultAttendanceDetail: string | null | undefined, status?: string | null): string {
  const raw = (defaultAttendanceDetail ?? '').trim();
  if (raw) return chipLabel(raw);
  const statusName = (status ?? '').replace(/^Enrolled!\s*-?\s*/i, '').trim();
  return statusName || 'Regular';
}

export function sortEnrollments<T extends { dayOfWeek: string; time: string; className: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const day = (weekdayIndex(a.dayOfWeek) + 6) % 7 - ((weekdayIndex(b.dayOfWeek) + 6) % 7); // Monday first
    if (day !== 0) return day;
    const time = a.time.localeCompare(b.time, undefined, { numeric: true });
    if (time !== 0) return time;
    return a.className.localeCompare(b.className);
  });
}

/** Lifetime total on Student view: "Approx. 190", rounded to 10 when 20 or more. */
export function formatApproxTotal(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  if (n < 20) return `Approx. ${n}`;
  return `Approx. ${Math.round(n / 10) * 10}`;
}
