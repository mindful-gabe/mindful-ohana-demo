// Nov 28, 2026: Pure domain helpers for past-date editing sessions .
// No DOM, no signals, no network calls — easy to unit-test in isolation.
import type { RosterRow } from '../api';
import { chipLabel, isMakeupDetail } from './attendanceDetail';
import { markOf, MARK_LABEL, type AttendanceMark } from './attendanceMark';
import { isClassDay, type ClassDayOpts } from './classDays';
import { isVisible } from './roster';
import type { QueueEntry } from '../sync/queue';

export const PAST_EDIT_IDLE_MS = 10 * 60_000;
export const PAST_EDIT_KEEPALIVE_MS = 15 * 60_000;

export interface PastEditSnapshotEntry {
  rowId: string;
  studentName: string;
  mark: AttendanceMark;
  detail: string;
}

export type PastEditChange =
  | { kind: 'mark'; rowId: string; studentName: string; from: AttendanceMark; to: AttendanceMark }
  | { kind: 'added'; rowId: string; studentName: string; to: AttendanceMark; detail: string };

export interface PastEditUndoEntry {
  rowId: string;
  studentName: string;
  from: AttendanceMark;
  to: AttendanceMark;
}

export interface PastEditFailedWrite {
  rowId: string;
  name: string;
  error?: string;
}

export interface PastEditSyncSummary {
  pendingCount: number;
  retryingCount: number;
  nextRetryAt: number | null;
  failed: PastEditFailedWrite[];
  offline: boolean;
  allSaved: boolean;
}

export interface DatePickerDayInfo {
  date: string;
  hasClasses: boolean;
  isPast: boolean;
  isToday: boolean;
  isFuture: boolean;
  isClosed: boolean;
}

export function rowLabelName(row: Pick<RosterRow, 'studentName' | 'zapierName'>): string {
  return (row.studentName || row.zapierName || 'Student').trim() || 'Student';
}

/** Capture the initial attendance mark for every row in the class when editing starts. */
export function snapshotClassRows(classRows: readonly RosterRow[]): Map<string, PastEditSnapshotEntry> {
  const out = new Map<string, PastEditSnapshotEntry>();
  for (const r of classRows) {
    out.set(r.id, {
      rowId: r.id,
      studentName: rowLabelName(r),
      mark: markOf(r),
      detail: r.attendanceDetail || '',
    });
  }
  return out;
}

/** Compute net visible changes made during this past-date edit session. */
export function diffPastEditChanges(
  baseline: ReadonlyMap<string, PastEditSnapshotEntry>,
  currentRows: readonly RosterRow[],
): PastEditChange[] {
  const changes: PastEditChange[] = [];
  for (const r of currentRows) {
    if (!isVisible(r)) continue;
    const base = baseline.get(r.id);
    const curr = markOf(r);
    if (!base) {
      changes.push({
        kind: 'added',
        rowId: r.id,
        studentName: rowLabelName(r),
        to: curr,
        detail: r.attendanceDetail || '',
      });
    } else if (base.mark !== curr) {
      changes.push({
        kind: 'mark',
        rowId: r.id,
        studentName: rowLabelName(r),
        from: base.mark,
        to: curr,
      });
    }
  }
  return changes;
}

/** Plain-language single-line description of one change for the finish summary. */
export function formatPastEditChange(change: PastEditChange): string {
  if (change.kind === 'added') {
    const detailText = change.detail ? ` (${chipLabel(change.detail)})` : '';
    return `${change.studentName}: added${detailText} · ${MARK_LABEL[change.to]}`;
  }
  return `${change.studentName}: ${MARK_LABEL[change.from]} → ${MARK_LABEL[change.to]}`;
}

export function formatPastEditCount(count: number): string {
  if (count <= 0) return 'No changes yet';
  return count === 1 ? '1 change' : `${count} changes`;
}

/** True when any change could affect make-up or attendance credits (so the summary shows an honest reminder). */
export function hasCreditAffectingChange(changes: readonly PastEditChange[]): boolean {
  return changes.some((c) => {
    if (c.kind === 'added') return isMakeupDetail(c.detail) || c.to === 'present';
    return c.from === 'present' || c.to === 'present';
  });
}

function entryRowId(entry: QueueEntry): string | null {
  const op = entry.op;
  if (op.kind === 'mark' || op.kind === 'present' || op.kind === 'field' || op.kind === 'coachNote') return op.rowId;
  return null;
}

/** Summarize pending and failed queued writes belonging to the edited class. */
export function summarizePastClassSync(
  classRowIds: ReadonlySet<string>,
  rowNames: ReadonlyMap<string, string>,
  entries: readonly QueueEntry[],
  online: boolean,
): PastEditSyncSummary {
  let pendingCount = 0;
  let retryingCount = 0;
  let nextRetryAt: number | null = null;
  const failedMap = new Map<string, PastEditFailedWrite>();
  for (const e of entries) {
    const rowId = entryRowId(e);
    if (!rowId || !classRowIds.has(rowId)) continue;
    if (e.state === 'error') {
      if (!failedMap.has(rowId)) {
        failedMap.set(rowId, {
          rowId,
          name: rowNames.get(rowId) || 'Student',
          error: e.error,
        });
      }
    } else if (e.state === 'pending') {
      pendingCount++;
      if (e.attempts > 0) {
        retryingCount++;
        if (nextRetryAt === null || e.nextAttemptAt < nextRetryAt) nextRetryAt = e.nextAttemptAt;
      }
    }
  }
  const failed = [...failedMap.values()];
  return {
    pendingCount,
    retryingCount,
    nextRetryAt,
    failed,
    offline: !online,
    allSaved: pendingCount === 0 && failed.length === 0,
  };
}

/** True when the coach has been idle in an open past-date edit session for at least idleMs (default 10 min). */
export function shouldShowIdleWarning(lastActivityAt: number, nowMs: number, idleDismissedAt: number | null, idleMs = PAST_EDIT_IDLE_MS): boolean {
  const ref = idleDismissedAt != null && idleDismissedAt > lastActivityAt ? idleDismissedAt : lastActivityAt;
  return nowMs - ref >= idleMs;
}

/** Determine whether a date in the date picker had/has classes (or was closed / empty). */
export function pastDayClassMarker(
  date: string,
  today: string,
  counts: Record<string, number>,
  opts: ClassDayOpts = {},
): DatePickerDayInfo {
  const isPast = date < today;
  const isToday = date === today;
  const isFuture = date > today;
  const isClosed = Boolean(
    opts.schedule?.closures.includes(date) ||
      (opts.breakWeeks ?? []).some((b) => date >= b.start && date <= b.end),
  );
  const hasClasses = isClassDay(date, counts, opts);
  return { date, hasClasses, isPast, isToday, isFuture, isClosed };
}
