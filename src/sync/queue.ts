// Write queue model (pure functions, no IndexedDB here so it's easy to test).
// Optimistic UI; enqueue writes; coalesce rapid present/undo on
// the same row so only the latest intended state is sent; last coach action on
// this device wins; persist across Safari restarts (see syncEngine.ts).

import type { EnrollmentSuggestionRequest } from '../api/contract';
import type { TimeEntry } from '../domain/timeTracking';
import type { AttendanceMark } from '../domain/attendanceMark';

export type FieldName = 'attendanceDetail' | 'inClassCoachNotes' | 'notesAboutEnrollment';

export type QueueOp =
  | { kind: 'present'; rowId: string; value: boolean }
  /** v1.5.1-dev tap cycle: shares the present:<row> key, so rapid taps coalesce to the last mark. */
  | { kind: 'mark'; rowId: string; value: AttendanceMark }
  | { kind: 'field'; rowId: string; field: FieldName; value: string }
  | { kind: 'coachNote'; rowId: string; value: string; requestId: string }
  | { kind: 'photo'; studentId: string; filename: string; requestId: string }
  | { kind: 'suggestion'; requestId: string; request: EnrollmentSuggestionRequest }
  /** Coach time entry: the whole record; a newer version of the same entry replaces the pending one. */
  | { kind: 'timeEntry'; entry: TimeEntry };

export interface QueueCoach {
  key: string;
  name: string;
}

export interface QueueEntry {
  key: string;
  op: QueueOp;
  coach?: QueueCoach;
  /** Position in the queue (order of first enqueue). */
  seq: number;
  /** Bumped every time a newer value replaces this entry. */
  version: number;
  attempts: number;
  nextAttemptAt: number;
  state: 'pending' | 'error';
  error?: string;
  createdAt: number;
  /** Platform (never double-write): when the coach made the latest change in this entry. See ledger.ts. */
  updatedAt?: number;
}

function targetKey(op: QueueOp): string {
  switch (op.kind) {
    case 'present':
    case 'mark':
      return `present:${op.rowId}`;
    case 'field':
      return `field:${op.rowId}:${op.field}`;
    case 'coachNote':
      // Each quick note is its own event for the automation, so never coalesce.
      return `coachNote:${op.rowId}:${op.requestId}`;
    case 'photo':
      return `photo:${op.requestId}`;
    case 'suggestion':
      return `suggestion:${op.requestId}`;
    case 'timeEntry':
      return `timeEntry:${op.entry.entry_id}`;
  }
}

export function opKey(op: QueueOp, coach?: QueueCoach): string {
  const target = targetKey(op);
  return coach ? `coach:${encodeURIComponent(coach.key)}:${target}` : target;
}

/** Add an op, or replace the pending op with the same key (latest intent wins). */
/**
 * v1.5.2-dev: an attendance mark waits this long after the LAST tap before it is sent, so
 * rapid taps (Present -> Absent -> blank -> ...) become ONE write of the final mark.
 */
export const MARK_SETTLE_MS = 700;

export function enqueueOp(entries: QueueEntry[], op: QueueOp, now: number, settleMs = MARK_SETTLE_MS, coach?: QueueCoach): QueueEntry[] {
  const key = opKey(op, coach);
  const due = op.kind === 'mark' ? now + settleMs : 0;
  const existing = entries.find((e) => e.key === key);
  if (existing) {
    return entries.map((e) =>
      e.key === key
        ? { ...e, op, version: e.version + 1, attempts: 0, nextAttemptAt: due, state: 'pending', error: undefined, updatedAt: Math.max(now, (e.updatedAt ?? e.createdAt) + 1) }
        : e,
    );
  }
  const seq = entries.reduce((m, e) => Math.max(m, e.seq), 0) + 1;
  return [...entries, { key, op, ...(coach ? { coach } : {}), seq, version: 1, attempts: 0, nextAttemptAt: due, state: 'pending', createdAt: now, updatedAt: now }];
}

/** Remove an entry after a successful send, unless a newer value arrived meanwhile. */
export function completeEntry(entries: QueueEntry[], key: string, sentVersion: number): QueueEntry[] {
  return entries.filter((e) => !(e.key === key && e.version === sentVersion));
}

/** Backoff steps for pending writes: 1 s, 2 s, 5 s, 10 s, then every 30 s while pending. */
export const SYNC_BACKOFF_STEPS_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;

export function backoffMs(attempts: number): number {
  const idx = Math.max(0, Math.min(SYNC_BACKOFF_STEPS_MS.length - 1, Math.floor(attempts) - 1));
  return SYNC_BACKOFF_STEPS_MS[idx];
}

export interface SyncRetryInfo {
  /** Number of pending entries that have already failed at least once and are retrying automatically. */
  retryingCount: number;
  /** Earliest scheduled nextAttemptAt (ms) among retrying pending entries, or null if none. */
  nextRetryAt: number | null;
  /** True when any pending entry's latest failure was a request timeout. */
  timedOut: boolean;
}

export function syncRetryInfo(entries: readonly QueueEntry[]): SyncRetryInfo {
  let retryingCount = 0;
  let nextRetryAt: number | null = null;
  let timedOut = false;
  for (const e of entries) {
    if (e.state !== 'pending' || e.attempts <= 0) continue;
    retryingCount++;
    if (nextRetryAt === null || e.nextAttemptAt < nextRetryAt) nextRetryAt = e.nextAttemptAt;
    if (e.error && /timed out/i.test(e.error)) timedOut = true;
  }
  return { retryingCount, nextRetryAt, timedOut };
}

export function nextDue(entries: QueueEntry[], now: number): QueueEntry | undefined {
  return entries
    .filter((e) => e.state === 'pending' && e.nextAttemptAt <= now)
    .sort((a, b) => a.seq - b.seq)[0];
}

export type SyncStatus =
  | { kind: 'synced' }
  | { kind: 'waiting'; count: number }
  | { kind: 'offline'; count: number }
  | { kind: 'error'; count: number };

export function syncStatus(entries: QueueEntry[], online: boolean): SyncStatus {
  const errors = entries.filter((e) => e.state === 'error').length;
  if (errors) return { kind: 'error', count: errors };
  if (!online) return { kind: 'offline', count: entries.length };
  if (entries.length) return { kind: 'waiting', count: entries.length };
  return { kind: 'synced' };
}

/** Optimistic present state per row from the queue. */
export function pendingPresent(entries: QueueEntry[]): Map<string, boolean> {
  const m = new Map<string, boolean>();
  for (const e of entries) {
    if (e.op.kind === 'present') m.set(e.op.rowId, e.op.value);
    else if (e.op.kind === 'mark') m.set(e.op.rowId, e.op.value === 'present');
  }
  return m;
}

/** v1.5.1-dev: optimistic Absent state per row from the queue. */
export function pendingAbsent(entries: QueueEntry[]): Map<string, boolean> {
  const m = new Map<string, boolean>();
  for (const e of entries) {
    if (e.op.kind === 'present') { if (e.op.value) m.set(e.op.rowId, false); }
    else if (e.op.kind === 'mark') m.set(e.op.rowId, e.op.value === 'absent');
  }
  return m;
}

export function pendingFields(entries: QueueEntry[]): Map<string, Partial<Record<FieldName, string>>> {
  const m = new Map<string, Partial<Record<FieldName, string>>>();
  for (const e of entries) {
    if (e.op.kind !== 'field') continue;
    const cur = m.get(e.op.rowId) ?? {};
    cur[e.op.field] = e.op.value;
    m.set(e.op.rowId, cur);
  }
  return m;
}

export function errorRows(entries: QueueEntry[]): Set<string> {
  const s = new Set<string>();
  for (const e of entries) {
    if (e.state === 'error' && 'rowId' in e.op) s.add(e.op.rowId);
  }
  return s;
}
