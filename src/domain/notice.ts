// Coach notice ("N roster changes") in the roster bar.
// Computed from Enrollments (tblDemouxUHCNlnbX), never from attendance rows.
// This runs server-side (in the proxy; in Phase 1, inside the mock adapter) so
// names never reach the iPad until the coach PIN is accepted.
import {
  addDays,
  formatShortDay,
  formatShortDayNoComma,
  pluralDays,
} from './dates';

export const ENROLLMENT_STATUS = {
  CANCELLING_SOON: 'Enrolled! - Cancelling Soon (ending membership)', // selDemovSRGyyHdeo
  SWITCHING_SOON: 'Enrolled! - Switching Soon (switching or reducing classes)', // selDemoUNOZLwWXSr
} as const;

export interface NoticeEnrollment {
  id: string;
  studentId: string;
  studentName: string;
  classId: string;
  status: string;
  lastDayOfClass?: string | null;
  notesAboutEnrollment?: string | null;
}

export interface NoticeClass {
  id: string;
  dayOfWeek?: string | null;
  label: string;
}

export type RosterChangeKind = 'dropping' | 'switching' | 'switched' | 'leaving' | 'left';

export interface RosterChange {
  enrollmentId: string;
  studentName: string;
  kind: RosterChangeKind;
  /** e.g. "Dropping Thursdays, last Thu Nov 19 (staying Mondays)" */
  change: string;
  /** e.g. "Last day Thu, Nov 19" or "No last day set" */
  dateLabel: string;
  lastDay: string | null;
}

const isCancelling = (s: string) => s === ENROLLMENT_STATUS.CANCELLING_SOON || /cancelling soon/i.test(s);
const isSwitching = (s: string) => s === ENROLLMENT_STATUS.SWITCHING_SOON || /switching soon/i.test(s);

/** Last day in the past 4 weeks, through today. */
function lastDayRecentlyReached(lastDay: string | null | undefined, today: string): boolean {
  if (!lastDay) return false;
  return lastDay <= today && lastDay >= addDays(today, -28);
}

export function qualifiesForNotice(e: NoticeEnrollment, today: string): boolean {
  return isCancelling(e.status) || isSwitching(e.status) || lastDayRecentlyReached(e.lastDayOfClass, today);
}

/**
 * An enrollment the student is staying in: an enrolled-like status that is not
 * itself ending, paused without a spot, waitlisted, or previously enrolled, and
 * whose last day (if any) has not been reached.
 */
export function isStayingEnrollment(e: NoticeEnrollment, today: string): boolean {
  const s = e.status ?? '';
  // v1.3 role statuses are active enrollments too (Assistant, Junior Assistant, Parent Enrollment).
  const roleStatus = /^\s*(assistant|junior assistant|parent enrollment|coach|coaching staff|head coach)\s*$/i.test(s);
  if (!roleStatus && !/^enrolled!/i.test(s)) return false;
  if (isCancelling(s) || isSwitching(s)) return false;
  if (/without (a )?spot|wait\s*-?list|previously|deprecated/i.test(s)) return false;
  if (e.lastDayOfClass && e.lastDayOfClass <= today) return false;
  return true;
}

/** Destination from notes_about_enrollment, e.g. "Switching to 5:05 Teen and Adult after Nov 19." */
export function switchDestination(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const m = /switch(?:ing|ed)?\s+(?:classes\s+)?to\s+(.+?)(?:\s+(?:after|on|starting|from|beginning)\b|[.;\n]|$)/i.exec(notes);
  const dest = m?.[1]?.trim();
  return dest ? dest : null;
}

export function computeRosterChanges(
  classId: string,
  enrollments: NoticeEnrollment[],
  classes: Map<string, NoticeClass>,
  today: string,
): RosterChange[] {
  const seen = new Set<string>();
  const out: RosterChange[] = [];

  for (const e of enrollments) {
    if (e.classId !== classId || seen.has(e.id)) continue;
    if (!qualifiesForNotice(e, today)) continue;
    seen.add(e.id);

    const lastDay = e.lastDayOfClass ?? null;
    const reached = !!lastDay && lastDay < today;
    const thisDay = classes.get(e.classId)?.dayOfWeek ?? null;

    const stayingDays = enrollments
      .filter((o) => o.studentId === e.studentId && o.id !== e.id && isStayingEnrollment(o, today))
      .map((o) => classes.get(o.classId)?.dayOfWeek)
      .filter((d): d is string => !!d && d !== thisDay);

    let kind: RosterChangeKind;
    let change: string;

    // v1.5.0-dev: a Switching Soon enrollment whose notes name a destination class is a
    // switch (the new class is its own enrollment record), even if other days stay.
    const namedSwitch = isSwitching(e.status) && !!switchDestination(e.notesAboutEnrollment);
    if (stayingDays.length > 0 && thisDay && !namedSwitch) {
      // Partial schedule change: dropping <Day>s, last <Day> <date> (staying <other days>)
      kind = 'dropping';
      const last = lastDay ? `, last ${formatShortDayNoComma(lastDay)}` : '';
      change = `Dropping ${pluralDays([thisDay])}${last} (staying ${pluralDays(stayingDays)})`;
    } else if (isSwitching(e.status)) {
      const dest = switchDestination(e.notesAboutEnrollment);
      kind = reached ? 'switched' : 'switching';
      change = dest
        ? `${reached ? 'Switched' : 'Switching'} to ${dest}`
        : `${reached ? 'Switched' : 'Switching'} classes`;
    } else if (reached) {
      // Last day already passed (within the past 4 weeks): Left.
      kind = 'left';
      change = 'Left';
    } else {
      // Cancelling Soon with the last day today or still ahead (or not set yet),
      // or any enrollment whose last day is today: Leaving.
      kind = 'leaving';
      change = 'Leaving';
    }

    out.push({
      enrollmentId: e.id,
      studentName: e.studentName,
      kind,
      change,
      dateLabel: lastDay ? `Last day ${formatShortDay(lastDay)}` : 'No last day set',
      lastDay,
    });
  }

  out.sort((a, b) => {
    if (a.lastDay && b.lastDay && a.lastDay !== b.lastDay) return a.lastDay < b.lastDay ? -1 : 1;
    if (a.lastDay && !b.lastDay) return -1;
    if (!a.lastDay && b.lastDay) return 1;
    return a.studentName.localeCompare(b.studentName);
  });
  return out;
}
