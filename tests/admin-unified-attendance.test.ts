import { expect, it } from 'vitest';
import {
  ARCHIVE_CLASS, ARCHIVE_CREDIT, ARCHIVE_DETAIL, ARCHIVE_ENROLLMENT, ARCHIVE_ROLE,
  buildStudentHistory, inferEnrollment, rowDate, studentAttendanceCandidates,
} from '../netlify/admin/unifiedAttendance';
import type { AdminEnrollment } from '../src/admin/types';
// @ts-expect-error existing server module is plain JavaScript
import { fieldsFor, HIST, ROW_TAG_FIELDS } from '../server/mapping.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { PROFILES } from '../server/config.mjs';

const studentId = 'recDemoYetpzjqhZf';
const classId = 'recDemoJbKVOSEDDl';
const firstId = 'recDemoXuIvWSRFSy';
const nextId = 'recDemorYDiprzeEh';
const label = (id: string | null) => id === classId ? 'Minis' : 'Unknown class';
const today = '2026-11-21';
const enrollment = (id: string, firstDay: string | null, lastDay: string | null): AdminEnrollment =>
  ({ id, studentId, classId, className: 'Minis', status: 'Enrolled!', firstDay, lastDay });

it('merges by student, class and day, prefers current links and kind, and drops tagged or staff sessions', () => {
  const fields = fieldsFor(PROFILES.production.absentField);
  const current = (date: string, additions: Record<string, unknown>) => ({ fields: {
    [fields.date]: date, [fields.student]: [studentId], [fields.classLink]: [classId], ...additions,
  } });
  const historical = (date: string, code: string, additions: Record<string, unknown> = {}) => ({ fields: {
    [HIST.date]: date, [HIST.student]: [studentId], [ARCHIVE_CLASS]: [classId], [HIST.code]: code, ...additions,
  } });
  const { rows, credits } = studentAttendanceCandidates({ studentId, fields, today, current: [
    current('2026-05-28', { [fields.present]: true, [fields.enrollment]: [firstId], [fields.detail]: 'Regular' }),
    current('2026-05-28', { [fields.absent]: true }),
    current('2026-05-29', { [fields.present]: true, [ROW_TAG_FIELDS[PROFILES.production.baseId].flag]: true }),
    current('2026-05-30', { [fields.present]: true, [fields.detail]: 'Assistant' }),
    current('2026-11-22', { [fields.present]: true }),
  ], archive: [
    historical('2026-05-28', "Absent (or Class Hasn't Happened Yet)", { [ARCHIVE_ENROLLMENT]: [nextId], [ARCHIVE_DETAIL]: 'Trial' }),
    historical('2026-04-20', 'CREDIT', { [ARCHIVE_CREDIT]: 6 }),
    historical('2026-05-27', 'Present', { [ARCHIVE_ROLE]: 'coach' }),
    historical('2026-05-26', 'AP - Assisting & Present'),
    historical('2026-04-12', 'pp - presumed present'),
    historical('2026-03-01', 'AT - Attended Trial'),
  ] });
  const history = buildStudentHistory(rows, credits, [
    enrollment(firstId, '2026-04-10', '2026-05-29'), enrollment(nextId, '2026-05-01', '2026-06-12'),
  ], label);
  expect(history.totals).toMatchObject({ attended: 3, absent: 0, trials: 1, classesEver: 1, lastAttended: '2026-05-28' });
  expect(history.credits).toEqual([{ date: '2026-04-20', credits: 6 }]);
  expect(history.byEnrollment.find(({ enrollmentId }) => enrollmentId === firstId)?.sessions).toEqual([
    { date: '2026-05-28', kind: 'regular', mark: 'present', source: 'both' },
    { date: '2026-04-12', kind: 'regular', mark: 'present', source: 'historical', inferred: true },
  ]);
  expect(history.byEnrollment.find(({ enrollmentId }) => enrollmentId === nextId)?.sessions).toHaveLength(0);
  expect(history.unassigned[0].sessions[0]).toMatchObject({ date: '2026-03-01', kind: 'trial' });
});

it('assigns one match or the latest overlapping enrollment, with a 31-day regular-session fallback', () => {
  const regular = { classId, kind: 'regular' as const, date: '2026-05-20' };
  expect(inferEnrollment(regular, [enrollment(firstId, null, null)])).toMatchObject({ enrollmentId: firstId, inferred: true });
  expect(inferEnrollment(regular, [
    enrollment(firstId, '2026-04-01', null), enrollment(nextId, '2026-05-15', null),
  ])).toMatchObject({ enrollmentId: nextId, ambiguous: true });
  expect(inferEnrollment(regular, [enrollment(firstId, '2026-04-01', '2026-05-01')])).toMatchObject({ enrollmentId: firstId, fuzzy: true });
  expect(inferEnrollment({ ...regular, kind: 'makeup' }, [enrollment(firstId, '2026-04-01', '2026-05-01')])).toEqual({ enrollmentId: null });
});

it.each(['test', 'production'])('uses the configured absence field on %s', (profile) => {
  const fields = fieldsFor(PROFILES[profile].absentField);
  const { rows, credits } = studentAttendanceCandidates({ studentId, fields, today, archive: [], current: [
    { fields: { [fields.date]: today, [fields.student]: [studentId], [fields.classLink]: [classId],
      [fields.enrollment]: [firstId], [fields.absent]: true } },
  ] });
  const history = buildStudentHistory(rows, credits, [enrollment(firstId, null, null)], label);
  expect(history.totals).toMatchObject({ attended: 0, absent: 1, classesEver: 0 });
  expect(history.byEnrollment[0].sessions[0]).toMatchObject({ mark: 'absent' });
});


it('rejects impossible dates before using legacy attendance links', () => {
  expect(rowDate('2026-02-29')).toBeNull();
  expect(rowDate('2024-02-29')).toBe('2024-02-29');
});
