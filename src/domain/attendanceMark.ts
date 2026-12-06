// v1.5.1-dev: three-state attendance mark (Gabe approved, Nov 15 2026).
// Tapping a photo cycles Present -> Absent -> blank -> Present, the same way in a
// live class and when a coach edits a past class. Attendance Completed turns every
// remaining blank into Absent, then locks the roster.
import { v15 } from '../config/v15';

export type AttendanceMark = 'present' | 'absent' | 'blank';

export interface MarkableRow {
  present: boolean;
  /** Proposed absent_yes_no. Missing = not marked Absent. */
  absent?: boolean;
}

export function markOf(row: MarkableRow): AttendanceMark {
  if (row.present) return 'present';
  if (row.absent) return 'absent';
  return 'blank';
}

const CYCLE: Record<AttendanceMark, AttendanceMark> = { present: 'absent', absent: 'blank', blank: 'present' };

/** The mark one tap moves to. */
export function nextMark(mark: AttendanceMark): AttendanceMark {
  return CYCLE[mark];
}

/** What a mark writes: Present and Absent are never both true. */
export function markPatch(mark: AttendanceMark): { present: boolean; absent: boolean } {
  return { present: mark === 'present', absent: mark === 'absent' };
}

export const MARK_LABEL: Record<AttendanceMark, string> = { present: 'Present', absent: 'Absent', blank: 'Not yet marked' };

export interface CompletableRow extends MarkableRow {
  id: string;
  isTest: boolean;
  role: string;
}

/**
 * Attendance Completed: the rows whose blank becomes Absent. Live (non-TEST) rows are
 * never written in Phase 1. Staff cards are left alone unless the config says otherwise.
 */
export function blanksToMarkAbsent<T extends CompletableRow>(rows: T[], includeStaff = v15.completeMarksStaffAbsent): T[] {
  return rows.filter((r) => (v15.liveWrites || r.isTest) && markOf(r) === 'blank' && (includeStaff || r.role === 'student'));
}

/**
 * v1.7.7 (Gabe, 16 Nov 2026): every visible card on the roster (students AND staff) is
 * marked Present or Absent. Then "Mark attendance completed" skips the two confirm steps.
 * An empty roster is never "all marked" (it keeps the normal flow).
 */
export function allCardsMarked(rows: MarkableRow[]): boolean {
  return rows.length > 0 && rows.every((r) => markOf(r) !== 'blank');
}
