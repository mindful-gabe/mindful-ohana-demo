import { expect, it, vi } from 'vitest';
import { createAdminData } from '../netlify/functions/admin-app';
// @ts-expect-error existing field mappings are plain JavaScript
import { CLS, ENR, PICK_RANK_FIELD, PICK_START_FIELDS, SF } from '../server/mapping.mjs';

const classId = 'recDemoYuqOGUEeeY';
const date = '2026-11-21';
const students = Array.from({ length: 501 }, (_, index) => ({
  id: `rec${String(index).padStart(14, '0')}`,
  fields: { [SF.first]: 'Sample Student', [SF.last]: String(index + 1) },
}));
const enrollments = students.map(({ id }, index) => ({
  id: `recENR${String(index).padStart(11, '0')}`,
  fields: { fldDemoTYEQJkdOCx: [id], [ENR.classLink]: [classId], [ENR.status]: 'Enrolled!' },
}));
const empty = { complete: true, records: [] };

function makeData() {
  let now = 0;
  const adminStudents = vi.fn().mockResolvedValue({ complete: true, records: students });
  const studentNames = vi.fn().mockResolvedValue(students.slice(0, 1));
  const adminEnrollments = vi.fn().mockResolvedValue({ complete: true, records: enrollments });
  const adminClasses = vi.fn().mockResolvedValue({ complete: true, records: [
    { id: classId, fields: { [CLS.name]: 'ID_01 - Monday - Minis' } },
  ] });
  const data = createAdminData({
    adminStudents, studentNames, adminEnrollments, adminClasses,
    rowsBetween: async () => empty,
    archiveRowsBetween: async () => empty,
  } as unknown as Parameters<typeof createAdminData>[0], '', () => now);
  return { data, adminStudents, studentNames, adminEnrollments, adminClasses, advance: (minutes: number) => { now += minutes * 60_000; } };
}

it('resolves large enrollment joins through the same names-only index used by Admin search', async () => {
  const { data, adminStudents, studentNames, advance } = makeData();
  const [rows, names] = await Promise.all([data.enrollmentDirectory(date, 'all'), data.studentNames()]);
  expect(rows).toHaveLength(students.length);
  expect(names).toContainEqual({ id: students[500].id, name: 'Sample Student 501' });
  expect(rows).toContainEqual(expect.objectContaining({ studentId: students[500].id, studentName: 'Sample Student 501' }));
  expect(studentNames).not.toHaveBeenCalled();
  expect(adminStudents).toHaveBeenCalledExactlyOnceWith([SF.name, SF.first, SF.last, PICK_RANK_FIELD, SF.rank, SF.photo, ...PICK_START_FIELDS]);

  advance(6);
  await data.studentNames();
  expect(adminStudents).toHaveBeenCalledTimes(2);
});

it('clears an incomplete names index and asks for only linked IDs on small reads', async () => {
  const { data, adminStudents, studentNames, adminEnrollments, adminClasses } = makeData();
  adminStudents.mockResolvedValueOnce({ complete: false, records: students.slice(0, 1) });
  await expect(data.enrollmentDirectory(date, 'all')).rejects.toThrow('Incomplete');
  expect(await data.studentNames()).toHaveLength(students.length);
  expect(adminStudents).toHaveBeenCalledTimes(2);

  adminEnrollments.mockResolvedValue({ complete: true, records: enrollments.slice(0, 1) });
  expect(await data.dayRosters(date)).toEqual([expect.objectContaining({
    enrollments: [expect.objectContaining({ studentName: 'Sample Student 1' })],
  })]);
  expect(studentNames).toHaveBeenCalledExactlyOnceWith([students[0].id], [SF.name, SF.first, SF.last, SF.rank, SF.photo]);
  await data.attendanceReport(date, date);
  expect(adminClasses).toHaveBeenCalledTimes(1);
});
