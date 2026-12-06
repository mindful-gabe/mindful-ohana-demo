import { ENROLL_STATUS, enrollmentFullness, validEnrollmentDate } from '../shared/enrollmentRules.mjs';
import type { EnrollmentFullness } from '../api/enrollmentWrites';
import { classWeekday, classWeekdays, compareScheduledClasses, isCurrentScheduledClass } from './adminClassSchedule';
import { countsTowardSpots } from './enrollmentStatus';

export type RowActionKind = 'enroll' | 'waitlist' | 'pause' | 'move' | 'remove' | 'trial-outcome';
export type RemoveReason = 'not-continuing' | 'schedule' | 'switching' | 'reducing' | 'other';

export interface ActionEnrollmentTarget {
  id: string;
  studentId: string;
  studentName: string;
  classId: string | null;
  className: string;
  status: string;
  firstDay?: string | null;
  lastDay?: string | null;
  pauseStart?: string | null;
  pauseEnd?: string | null;
}

export interface ActionClassOption {
  id: string;
  name: string;
  code: string | null;
  status: string;
  dayOfWeek?: string;
  capacity: number | null;
  filled: number | null;
  available: number | null;
  enrollments?: { status: string; lastDay?: string | null }[];
}

export interface FieldChange {
  section?: string;
  field: string;
  from: string;
  to: string;
}

export const REMOVE_REASONS: readonly { value: RemoveReason; label: string }[] = [
  { value: 'not-continuing', label: 'Not continuing' },
  { value: 'schedule', label: 'Schedule conflict' },
  { value: 'switching', label: 'Switching classes' },
  { value: 'reducing', label: 'Reducing classes' },
  { value: 'other', label: 'Other' },
];

export const ACTION_LABELS: Record<RowActionKind, string> = {
  enroll: 'Enroll',
  waitlist: 'Waitlist',
  pause: 'Pause',
  move: 'Move',
  remove: 'Remove',
  'trial-outcome': 'Not continuing',
};

const WEEKDAY_PREFIXES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export function weekdayIndexOf(dayName: string | undefined | null): number {
  if (!dayName) return -1;
  return WEEKDAY_PREFIXES.indexOf(dayName.trim().slice(0, 3).toLowerCase() as typeof WEEKDAY_PREFIXES[number]);
}

function shiftIso(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function matchesClassWeekday(isoDate: string, dayName: string | undefined | null): boolean {
  if (!validEnrollmentDate(isoDate)) return false;
  const target = weekdayIndexOf(dayName);
  if (target < 0) return true;
  return new Date(`${isoDate}T00:00:00Z`).getUTCDay() === target;
}

export function nextWeekdayDate(fromIso: string, dayName: string | undefined | null): string {
  const target = weekdayIndexOf(dayName);
  if (target < 0 || !validEnrollmentDate(fromIso)) return fromIso;
  const current = new Date(`${fromIso}T00:00:00Z`).getUTCDay();
  const delta = (target - current + 7) % 7;
  return shiftIso(fromIso, delta);
}

export function previousWeekdayDate(fromIso: string, dayName: string | undefined | null): string {
  const target = weekdayIndexOf(dayName);
  if (target < 0 || !validEnrollmentDate(fromIso)) return fromIso;
  const current = new Date(`${fromIso}T00:00:00Z`).getUTCDay();
  const delta = (current - target + 7) % 7;
  return shiftIso(fromIso, -delta);
}

export function addWeeksIso(isoDate: string, weeks: number): string {
  if (!validEnrollmentDate(isoDate)) return isoDate;
  return shiftIso(isoDate, weeks * 7);
}

/**
 * Returns the action buttons allowed for an enrollment row (always <= 5 options).
 * Replaces Airtable's 31-option status picker with Renee's direct workflow buttons.
 */
export function availableRowActions(target: Pick<ActionEnrollmentTarget, 'status' | 'classId'>): RowActionKind[] {
  const raw = target.status.trim();
  if (raw === ENROLL_STATUS.trial) {
    return target.classId ? ['enroll', 'trial-outcome', 'waitlist'] : ['trial-outcome', 'waitlist'];
  }
  if (raw === ENROLL_STATUS.waitlist) {
    return target.classId ? ['enroll', 'remove'] : [];
  }
  if (countsTowardSpots(raw) || raw === ENROLL_STATUS.released) {
    return target.classId ? ['pause', 'move', 'waitlist', 'remove'] : ['waitlist'];
  }
  if (raw === ENROLL_STATUS.cancelling || raw === ENROLL_STATUS.switching || raw === ENROLL_STATUS.reducing) {
    return target.classId ? ['move', 'remove'] : [];
  }
  return [];
}

/**
 * Computes current or projected fullness for a class.
 * When enrollments are available, uses the canonical countsEnrollmentSpot/enrollmentFullness helper so
 * students marked Cancelling/Switching/Reducing Soon do NOT count toward fullness.
 */
export function classFullnessFor(
  cls: Pick<ActionClassOption, 'capacity' | 'filled' | 'enrollments'>,
  today: string,
  delta = 0,
): EnrollmentFullness {
  if (cls.enrollments) {
    const base = enrollmentFullness(cls.enrollments, cls.capacity, today);
    const count = Math.max(0, base.count + delta);
    const capacity = base.capacity;
    return {
      count,
      capacity,
      available: capacity === null ? null : capacity - count,
      overCapacity: capacity !== null && count > capacity,
      label: `${count}/${capacity === null ? '?' : capacity}`,
    };
  }
  const baseCount = typeof cls.filled === 'number' && Number.isFinite(cls.filled) ? cls.filled : 0;
  const count = Math.max(0, baseCount + delta);
  const capacity = typeof cls.capacity === 'number' && Number.isFinite(cls.capacity) && cls.capacity >= 0 ? cls.capacity : null;
  return {
    count,
    capacity,
    available: capacity === null ? null : capacity - count,
    overCapacity: capacity !== null && count > capacity,
    label: `${count}/${capacity === null ? '?' : capacity}`,
  };
}

export interface DayClassGroup {
  day: typeof classWeekdays[number];
  classes: ActionClassOption[];
}

/** Groups active scheduled classes by weekday (day chips -> class, max 7 day chips). */
export function groupClassesByDay(classes: ActionClassOption[], excludeClassId?: string | null): DayClassGroup[] {
  const candidates = classes.filter((cls) => cls.id !== excludeClassId);
  const active = candidates.filter(isCurrentScheduledClass);
  const pool = (active.length ? active : candidates).slice().sort(compareScheduledClasses);
  const groups: DayClassGroup[] = [];
  for (const day of classWeekdays) {
    const matching = pool.filter((cls) => classWeekday(cls) === day);
    if (matching.length) groups.push({ day, classes: matching });
  }
  return groups;
}

export function futureRemoveStatus(reason: RemoveReason): 'cancelling' | 'switching' | 'reducing' {
  if (reason === 'switching') return 'switching';
  if (reason === 'reducing') return 'reducing';
  return 'cancelling';
}

const show = (value: string | null | undefined, fallback = 'Not set') => (value && value.trim() ? value : fallback);

export function buildFieldDiffs(input:
  | { kind: 'add'; studentName: string; className: string; mode: 'enrolled' | 'waitlist'; firstDay: string }
  | { kind: 'enroll'; target: ActionEnrollmentTarget; firstDay: string }
  | { kind: 'pause'; target: ActionEnrollmentTarget; pauseStart: string; pauseEnd: string; holdSpot: boolean }
  | { kind: 'move'; target: ActionEnrollmentTarget; targetClassName: string; lastDay: string; firstDay: string }
  | { kind: 'remove'; target: ActionEnrollmentTarget; lastDay: string; reason: RemoveReason; today: string }
  | { kind: 'trial-outcome'; target: ActionEnrollmentTarget },
): FieldChange[] {
  if (input.kind === 'add') {
    const isEnrolled = input.mode === 'enrolled';
    return [
      { field: 'Student', from: '—', to: input.studentName },
      { field: 'Class', from: '—', to: input.className },
      { field: 'Status', from: 'New enrollment', to: isEnrolled ? ENROLL_STATUS.enrolled : ENROLL_STATUS.waitlist },
      { field: 'First day', from: 'Not set', to: show(input.firstDay) },
      { field: 'Default attendance', from: 'Not set', to: isEnrolled ? 'Regular' : 'Chose Not To Enroll' },
    ];
  }
  if (input.kind === 'enroll') {
    const diffs: FieldChange[] = [
      { field: 'Status', from: show(input.target.status), to: ENROLL_STATUS.enrolled },
      { field: 'First day', from: show(input.target.firstDay), to: show(input.firstDay) },
      { field: 'Default attendance', from: 'Trial / waitlist', to: 'Regular' },
    ];
    if (input.target.lastDay) diffs.push({ field: 'Last day', from: input.target.lastDay, to: 'Cleared' });
    if (input.target.pauseStart) diffs.push({ field: 'Pause start', from: input.target.pauseStart, to: 'Cleared' });
    if (input.target.pauseEnd) diffs.push({ field: 'Pause end', from: input.target.pauseEnd, to: 'Cleared' });
    return diffs;
  }
  if (input.kind === 'pause') {
    return [
      { field: 'Status', from: show(input.target.status), to: input.holdSpot ? ENROLL_STATUS.held : ENROLL_STATUS.released },
      { field: 'Pause start', from: show(input.target.pauseStart), to: show(input.pauseStart) },
      { field: 'Pause end', from: show(input.target.pauseEnd), to: show(input.pauseEnd) },
    ];
  }
  if (input.kind === 'move') {
    return [
      {
        section: `Current class (${input.target.className})`,
        field: 'Status',
        from: show(input.target.status),
        to: ENROLL_STATUS.switching,
      },
      {
        section: `Current class (${input.target.className})`,
        field: 'Last day',
        from: show(input.target.lastDay),
        to: show(input.lastDay),
      },
      {
        section: `New class (${input.targetClassName})`,
        field: 'Class',
        from: '—',
        to: input.targetClassName,
      },
      {
        section: `New class (${input.targetClassName})`,
        field: 'Status',
        from: 'New enrollment',
        to: ENROLL_STATUS.enrolled,
      },
      {
        section: `New class (${input.targetClassName})`,
        field: 'First day',
        from: 'Not set',
        to: show(input.firstDay),
      },
      {
        section: `New class (${input.targetClassName})`,
        field: 'Default attendance',
        from: 'Not set',
        to: 'Regular',
      },
    ];
  }
  if (input.kind === 'remove') {
    const isFuture = validEnrollmentDate(input.lastDay) && input.lastDay > input.today;
    const nextStatus = isFuture ? ENROLL_STATUS[futureRemoveStatus(input.reason)] : ENROLL_STATUS.remove;
    return [
      { field: 'Status', from: show(input.target.status), to: nextStatus },
      { field: 'Last day', from: show(input.target.lastDay), to: show(input.lastDay) },
    ];
  }
  return [
    { field: 'Status', from: show(input.target.status), to: ENROLL_STATUS.previous },
    { field: 'Default attendance', from: 'Trial', to: 'Chose Not To Enroll' },
  ];
}

export function enrollmentErrorMessage(code: string | undefined): string {
  switch (code) {
    case 'pin_confirm_required':
      return 'Your personal 4-digit PIN did not match. Please try again.';
    case 'locked_out':
      return 'Too many incorrect PIN attempts. Wait a few minutes before trying again.';
    case 'no_admin_session':
      return 'Only Gabe and Renee can make enrollment changes (no_admin_session).';
    case 'route':
      return 'Enrollment writes are turned off on this site (route).';
    case 'already_in_class':
      return 'This student already has an active enrollment in that class (already_in_class).';
    case 'class_weekday_required':
      return 'The chosen date must match that class’s day of the week (class_weekday_required).';
    case 'bad_last_day':
      return 'Last day must match the class day of the week and cannot be before the first day (bad_last_day).';
    case 'bad_pause_dates':
      return 'Pause start and end dates must match the class weekday, with end after start (bad_pause_dates).';
    case 'use_soon_status':
      return 'A future last day uses Cancelling/Switching/Reducing Soon instead of immediate removal (use_soon_status).';
    case 'same_class':
      return 'Pick a different class to move this student into (same_class).';
    case 'waitlist_or_trial_required':
      return 'Only Trial or Waitlisted enrollments can be promoted with Enroll (waitlist_or_trial_required).';
    case 'trial_required':
      return 'Only Onboarding/Trial enrollments can use this trial outcome (trial_required).';
    case 'active_enrollment_required':
      return 'This enrollment’s current status cannot be changed with that action (active_enrollment_required).';
    case 'class_required':
      return 'This enrollment must be linked to one class before changing it (class_required).';
    case 'student_required':
      return 'This enrollment must be linked to one student before enrolling (student_required).';
    case 'not_found':
      return 'The enrollment, student, or class record was not found (not_found).';
    case 'incomplete_enrollments':
      return 'Could not check every enrollment in Airtable right now. Please try again (incomplete_enrollments).';
    case 'write_uncertain':
      return 'The save timed out before Airtable replied. Refresh first to check whether it went through (write_uncertain).';
    case 'undo_expired':
      return 'The 10-minute undo window has passed (undo_expired).';
    case 'already_undone':
      return 'This change was already undone (already_undone).';
    case 'changed_since':
      return 'This enrollment changed after your edit, so undo was refused (changed_since).';
    case 'session_expired':
      return 'Your Admin session expired. Please sign in again.';
    default:
      return code ? `Enrollment change refused (${code}).` : 'Could not save enrollment change. Please try again.';
  }
}
