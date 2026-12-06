// v1.14.3 (Gabe t319u + t320u, 20 Nov 2026): Student details > Attendance history (pills: each enrolled class, Other, All).
// The pure rules, shared by the app (the component and the demo data) and mirrored line for line in
// server/attendanceHistory.mjs (tests/v1143history.test.tsx checks both give the same answer).
import type { AttendanceHistory, AttendanceHistoryRecord, AttendanceHistoryScope, AttendanceRate, HistoryStatus } from '../api/contract';

export const HISTORY_MAX = 400;

export interface HistoryEvent {
  id: string;
  date: string;
  classId: string | null;
  present: boolean;
  absent: boolean;
  detail: string | null;
  enrollmentId: string | null;
  /** Same classification as the % rule: 'excluded' (hidden / paused / staff), 'makeup' (make-up / trial / drop-in / not enrolled), 'regular'. */
  kind: 'regular' | 'makeup' | 'excluded';
}
export interface HistoryClass {
  classId: string;
  label: string;
  /** The current enrollment ids for this class. */
  enrollmentIds: string[];
  rate: AttendanceRate | null;
}

/** "Make-up" / "Trial" / "Drop-in" from attendance_detail; "Not enrolled" for other rows outside a current enrollment. */
export function historyTag(detail: string | null): string | null {
  const d = String(detail ?? '').toLowerCase();
  if (/trial/.test(d)) return 'Trial';
  if (/drop[\s-]?in/.test(d)) return 'Drop-in';
  if (/make[\s-]?up|^\s*mu\b/.test(d)) return 'Make-up';
  return null;
}

export function buildAttendanceHistory(p: {
  events: HistoryEvent[];
  classes: HistoryClass[];
  overall: AttendanceRate | null;
  today: string;
  labelOf: (classId: string | null) => string;
  fullFrom?: string | null;
}): AttendanceHistory {
  const byEnrollment = new Map<string, string>();
  for (const c of p.classes) for (const id of c.enrollmentIds) byEnrollment.set(id, c.classId);
  const all: AttendanceHistoryRecord[] = [];
  for (const e of p.events) {
    if (!e.date || e.date > p.today || e.kind === 'excluded') continue;
    const cls = e.kind === 'regular' && e.enrollmentId ? byEnrollment.get(e.enrollmentId) : undefined;
    const scope = cls && cls === e.classId ? cls : 'other';
    const status: HistoryStatus = e.present ? 'present' : e.absent ? 'absent' : 'unmarked';
    all.push({ id: e.id, date: e.date, classId: e.classId, className: p.labelOf(e.classId), scope, status, tag: scope === 'other' ? historyTag(e.detail) ?? 'Not enrolled' : null });
  }
  all.sort((a, b) => b.date.localeCompare(a.date) || a.className.localeCompare(b.className) || a.id.localeCompare(b.id));
  const scopes: AttendanceHistoryScope[] = [
    ...p.classes.map((c) => ({ key: c.classId, label: c.label, kind: 'class' as const, rate: c.rate })),
    { key: 'other', label: 'Other', kind: 'other', rate: null },
    { key: 'all', label: 'All', kind: 'all', rate: p.overall },
  ];
  return { scopes, records: all.slice(0, HISTORY_MAX), truncated: all.length > HISTORY_MAX, fullFrom: p.fullFrom ?? null };
}

/** The records of one pill, newest first, with the Present / Absent / Unmarked counts. */
export function historyScope(h: AttendanceHistory, key: string): { records: AttendanceHistoryRecord[]; counts: Record<HistoryStatus, number> } {
  const records = key === 'all' ? h.records : h.records.filter((r) => r.scope === key);
  const counts = { present: 0, absent: 0, unmarked: 0 };
  for (const r of records) counts[r.status]++;
  return { records, counts };
}

/** The pill to open first: the class of the row the coach tapped when it is one of the scopes, else All. */
export function defaultHistoryScope(h: AttendanceHistory, classId: string | null): string {
  return classId && h.scopes.some((s) => s.kind === 'class' && s.key === classId) ? classId : 'all';
}
