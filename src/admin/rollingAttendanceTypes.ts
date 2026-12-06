export type RollingWeekLabel = 'WEEK 1' | 'WEEK 2' | 'WEEK 3';

export interface RollingWindow {
  from: string;
  to: string;
  weeks: number;
}

export interface RollingClosure {
  date: string;
  title: string;
  scope: 'studio' | 'class';
  classId?: string;
  className?: string;
}

export interface RollingClassSummary {
  id: string;
  name: string;
  code: string | null;
  day: string;
  time: string;
  status: string;
  dayOfWeek: string;
  capacity: number | null;
  /** Enrollments that count toward fullness (excludes Cancelling / Switching / Reducing Soon and Staff). */
  activeSpotCount: number;
  /** Cancelling / Switching / Reducing Soon enrollments (shown separately; never counted toward fullness). */
  leavingCount: number;
  pausedCount: number;
  staffCount: number;
  /** capacity - activeSpotCount (negative when over capacity; null if capacity is not recorded). */
  openSpots: number | null;
  /** Positive integer when activeSpotCount > capacity, else 0. */
  overCapacityBy: number;
  existingCount: number;
  createCount: number;
  protectedCount: number;
  wouldTagCount: number;
  pausedSkipCount: number;
  closedSkipCount: number;
}

export interface RollingSessionRow {
  rowId: string | null;
  studentId: string;
  studentName: string;
  detail: string;
  source: 'existing' | 'create';
  protectedReason: string | null;
  pauseEnd: string | null;
}

export interface RollingClassSession {
  key: string;
  date: string;
  day: string;
  week: RollingWeekLabel;
  classId: string;
  className: string;
  time: string;
  closedTitle: string | null;
  capacity: number | null;
  /** Total non-stale rows expected on this date (kept existing + planned creates). */
  expectedCount: number;
  /** Expected rows that count toward class spots (excludes Leaving Soon and Staff). */
  spotCount: number;
  leavingCount: number;
  staffCount: number;
  specialCount: number;
  openSpots: number | null;
  overCapacityBy: number;
  existingCount: number;
  createCount: number;
  protectedCount: number;
  rows: RollingSessionRow[];
}

export interface RollingCreateRow {
  key: string;
  studentId: string;
  studentName: string;
  classId: string;
  className: string;
  date: string;
  day: string;
  week: RollingWeekLabel;
  detail: string;
  enrollmentId: string;
  pauseEnd: string | null;
}

export interface RollingProtectedRow {
  rowId: string;
  studentId: string | null;
  studentName: string;
  classId: string | null;
  className: string;
  date: string;
  day: string;
  week: RollingWeekLabel;
  detail: string;
  reason: string;
}

export interface RollingCleanupRow {
  rowId: string;
  studentId: string | null;
  studentName: string;
  classId: string | null;
  className: string;
  date: string;
  day: string;
  week: RollingWeekLabel;
  detail: string;
  reason: string;
}

export interface RollingPausedItem {
  enrollmentId: string;
  studentId: string;
  studentName: string;
  classId: string;
  className: string;
  day: string;
  status: string;
  pauseStarts: string | null;
  pauseEnds: string | null;
  skippedDates: string[];
}

export interface RollingProblemItem {
  enrollmentId: string;
  studentId: string | null;
  studentName: string | null;
  classId: string | null;
  className: string | null;
  why: string;
}

export interface RollingAttendanceCounts {
  enrollments: number;
  existingInWindow: number;
  taggedIgnored: number;
  expectedTotal: number;
  create: number;
  keptProtected: number;
  keptUnchanged: number;
  wouldTag: number;
  tagCap: number;
  overTagCap: boolean;
  skippedExists: number;
  skippedClosed: number;
  skippedPaused: number;
  skippedBeforeFirstDay: number;
  skippedAfterLastDay: number;
  pausedEnrollments: number;
  problems: number;
}

export interface RollingAttendanceReport {
  asOf: string;
  window: RollingWindow;
  readOnly: true;
  calendarConfigured: boolean;
  generateFlagOn: boolean;
  warnings: string[];
  closed: RollingClosure[];
  counts: RollingAttendanceCounts;
  classes: RollingClassSummary[];
  sessions: RollingClassSession[];
  creates: RollingCreateRow[];
  protectedRows: RollingProtectedRow[];
  cleanupCandidates: RollingCleanupRow[];
  keptSummary: Record<string, number>;
  tagReasonSummary: Record<string, number>;
  paused: RollingPausedItem[];
  problems: RollingProblemItem[];
}

export type RollingSpotsFilter = '' | 'open' | 'full-or-over' | 'over';

export interface RollingAttendanceFilters {
  week: '' | RollingWeekLabel;
  day: string;
  classId: string;
  detail: string;
  spots: RollingSpotsFilter;
  search: string;
}
