import { expect, it, vi } from 'vitest';
import { createAdminData } from '../netlify/functions/admin-app';
// @ts-expect-error existing field mappings are plain JavaScript
import { CLS, ENR, SF } from '../server/mapping.mjs';
// @ts-expect-error existing fixture is plain JavaScript
import { adminFixture, classId, otherClassId } from './interaction/admin-fixture.mjs';

it('reads daily rosters from Classes and Enrollments without requesting attendance', async () => {
  const fixture = adminFixture({ fullStudent: true });
  const response = await fixture.request('enrollments-by-day');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(expect.arrayContaining([
    expect.objectContaining({
      id: classId, dayOfWeek: 'Thursday',
      enrollments: [expect.objectContaining({ studentName: 'Sample Kid Alpha', status: 'Enrolled!' })],
    }),
    expect.objectContaining({ id: otherClassId, dayOfWeek: 'Tuesday', enrollments: [] }),
  ]));
  expect(fixture.calls.every(({ method, url }: { method: string; url: string }) =>
    method === 'GET' && !new URL(url).pathname.includes('tblDemoBtlcYXsjdg'))).toBe(true);
});

it('includes documented roster roles and waitlists within their enrollment dates', async () => {
  const ids = Array.from({ length: 5 }, (_, index) => `recDAY${String(index).padStart(11, '0')}`);
  const statusRows = [
    { status: 'Junior Assistant', firstDay: '2026-11-21', lastDay: '2026-11-21' },
    { status: 'Waitlisted' },
    { status: 'Parent Enrollment' },
    { status: 'Enrolled!', firstDay: '2026-11-22' },
    { status: 'Waitlisted', lastDay: '2026-11-20' },
  ];
  const adminEnrollments = vi.fn().mockResolvedValue({ complete: true, records: statusRows.map((row, index) => ({
    id: `recDYE${String(index).padStart(11, '0')}`,
    fields: { fldDemoTYEQJkdOCx: [ids[index]], [ENR.classLink]: [classId],
      [ENR.status]: row.status, [ENR.firstDay]: row.firstDay, [ENR.lastDay]: row.lastDay },
  })) });
  const url = 'https://v5.airtableusercontent.com/sample/portrait.png';
  const studentNames = vi.fn().mockResolvedValue([
    { id: ids[0], fields: { [SF.name]: 'Sample Assistant', [SF.rank]: 'Gray', [SF.photo]: [{ thumbnails: { large: { url } } }] } },
    { id: ids[1], fields: { [SF.name]: 'Sample Waiting Kid', [SF.photo]: [{ url: 'http://external.example.invalid/portrait.png' }] } },
    { id: ids[2], fields: { [SF.name]: 'Sample Parent' } },
  ]);
  const db = createAdminData({
    adminClasses: async () => ({ complete: true, records: [{ id: classId, fields: { [CLS.name]: 'ID_11 - Thu 4pm - Samurai Squad' } }] }),
    adminEnrollments, studentNames,
  } as unknown as Parameters<typeof createAdminData>[0], '');
  expect((await db.dayRosters('2026-11-21'))[0].enrollments).toEqual([
    expect.objectContaining({ studentName: 'Sample Assistant', status: 'Junior Assistant', rank: 'Gray', photo: url }),
    expect.objectContaining({ studentName: 'Sample Waiting Kid', status: 'Waitlisted', rank: null, photo: null }),
    expect.objectContaining({ studentName: 'Sample Parent', status: 'Parent Enrollment', rank: null, photo: null }),
  ]);
  expect(adminEnrollments).toHaveBeenCalledWith(expect.any(Array), 'day');
  expect(studentNames).toHaveBeenCalledExactlyOnceWith(ids.slice(0, 3), [SF.name, SF.first, SF.last, SF.rank, SF.photo]);
});
