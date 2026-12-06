// v1.14.3 (Gabe t319u + t320u, 20 Nov 2026): Student details > Attendance history. READ ONLY: built from the
// Current_Attendances rows buildStudentView already read (no extra Airtable request). Mirrors src/domain/attendanceHistory.ts
// line for line (tests/v1143history.test.tsx runs both on the same input). For the parent app ("Mindful Ohana") later:
// call buildAttendanceHistory only after checking the child belongs to the signed-in family.
export const HISTORY_MAX = 400;

export function historyTag(detail) {
  const d = String(detail ?? '').toLowerCase();
  if (/trial/.test(d)) return 'Trial';
  if (/drop[\s-]?in/.test(d)) return 'Drop-in';
  if (/make[\s-]?up|^\s*mu\b/.test(d)) return 'Make-up';
  return null;
}

/**
 * events: [{ id, date, classId, present, absent, detail, enrollmentId, kind: 'regular' | 'makeup' | 'excluded' }]
 * classes: [{ classId, label, enrollmentIds: [], rate }] (current enrollments), overall: the all-classes rate.
 */
export function buildAttendanceHistory({ events, classes, overall, today, labelOf, fullFrom = null }) {
  const byEnrollment = new Map();
  for (const c of classes) for (const id of c.enrollmentIds) byEnrollment.set(id, c.classId);
  const all = [];
  for (const e of events || []) {
    if (!e.date || e.date > today || e.kind === 'excluded') continue;
    const cls = e.kind === 'regular' && e.enrollmentId ? byEnrollment.get(e.enrollmentId) : undefined;
    const scope = cls && cls === e.classId ? cls : 'other';
    const status = e.present ? 'present' : e.absent ? 'absent' : 'unmarked';
    all.push({ id: e.id, date: e.date, classId: e.classId ?? null, className: labelOf(e.classId), scope, status, tag: scope === 'other' ? historyTag(e.detail) ?? 'Not enrolled' : null });
  }
  all.sort((a, b) => b.date.localeCompare(a.date) || a.className.localeCompare(b.className) || a.id.localeCompare(b.id));
  const scopes = [
    ...classes.map((c) => ({ key: c.classId, label: c.label, kind: 'class', rate: c.rate })),
    { key: 'other', label: 'Other', kind: 'other', rate: null },
    { key: 'all', label: 'All', kind: 'all', rate: overall },
  ];
  return { scopes, records: all.slice(0, HISTORY_MAX), truncated: all.length > HISTORY_MAX, fullFrom: fullFrom ?? null };
}
