import { expect, it } from 'vitest';
import { createAdminData } from '../netlify/functions/admin-app';
import { ARCHIVE_CLASS } from '../netlify/admin/unifiedAttendance';
// @ts-expect-error existing server mappings are plain JavaScript
import { CLS, ENR, HIST, SF } from '../server/mapping.mjs';

const today = '2026-11-21';
const classId = 'recDemoJbKVOSEDDl';
const credit = 'recDemopoYIbDazjt';
const trial = 'recDemoibMZhGPBcD';
const student = 'recDemoYetpzjqhZf';
const records = [
  { id: credit, fields: { [CLS.name]: '#14 - CREDIT - Kids JJ', [CLS.active]: 'Inactive' } },
  { id: trial, fields: { [CLS.name]: 'ID_99 - Trial or Makeup', [CLS.active]: 'Active: Current' } },
  { id: classId, fields: { [CLS.name]: 'Samurai Squad', [CLS.active]: 'Active: Current' } },
];

function adminData() {
  const empty = { records: [], complete: true };
  return createAdminData({
    adminClasses: async () => ({ records, complete: true }),
    adminEnrollments: async () => ({ complete: true, records: [
      { id: 'unlinked', fields: { fldDemoTYEQJkdOCx: [student], [ENR.status]: 'Enrolled!' } },
      { id: 'known', fields: { fldDemoTYEQJkdOCx: [student], [ENR.status]: 'Ended', [ENR.classLink]: [classId] } },
    ] }),
    studentNames: async () => [{ id: student, fields: { [SF.name]: 'Sample Student' } }],
    rowsBetween: async () => empty,
    archiveRowsBetween: async () => ({ complete: true, records: [
      { fields: {
        [HIST.date]: today, [HIST.student]: [student], [ARCHIVE_CLASS]: [classId], [HIST.code]: 'AP - Assisting & Present',
      } },
      { fields: {
        [HIST.date]: '2026-11-19', [HIST.student]: [student], [ARCHIVE_CLASS]: [trial], [HIST.code]: 'AT - Attended Trial',
      } },
    ] }),
  } as unknown as Parameters<typeof createAdminData>[0], '');
}

it('omits administrative buckets from both schedules and keeps them available to label reports', async () => {
  const db = adminData();
  expect((await db.classes(today)).map(({ id }) => id)).toEqual([classId]);
  expect((await db.dayRosters(today)).map(({ id }) => id)).toEqual([classId]);
  const report = await db.attendanceReport('2026-11-19', today);
  expect(report.rows).toEqual([expect.objectContaining({ classId: trial, className: 'Trial or Makeup', present: 1 })]);
});

it('puts unknown enrollment classes after known classes even when the known class has no store code', async () => {
  const rows = await adminData().enrollmentDirectory(today, 'all');
  expect(rows.map(({ id, className }) => [id, className])).toEqual([
    ['known', 'Samurai Squad'], ['unlinked', 'Unknown class'],
  ]);
});
