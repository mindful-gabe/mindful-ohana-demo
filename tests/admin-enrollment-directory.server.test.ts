import { enrollmentStatusGroup } from '../src/admin/enrollmentStatus';
import { expect, it, vi } from 'vitest';
import { createAdminData } from '../netlify/functions/admin-app';
// @ts-expect-error existing fixture is plain JavaScript
import { adminFixture, classId, sampleId } from './interaction/admin-fixture.mjs';
// @ts-expect-error existing field mappings are plain JavaScript
import { CLS, ENR, PICK_RANK_FIELD, PICK_START_FIELDS, SF, STU } from '../server/mapping.mjs';

it('serves all enrollments through the existing Admin-only GET gate', async () => {
  const fixture = adminFixture();
  expect((await fixture.request('enrollments', { device: false })).status).toBe(401);
  expect((await fixture.request('enrollments', { coach: false })).status).toBe(403);
  expect((await fixture.request('enrollments', { personal: false })).status).toBe(403);
  expect((await fixture.request('enrollments', { method: 'PATCH' })).status).toBe(405);
  expect(fixture.calls).toHaveLength(0);
  expect((await fixture.request('enrollments?scope=unknown')).status).toBe(400);
  expect((await fixture.request('enrollments?class=Minis')).status).toBe(400);
  const result = await fixture.request('enrollments?scope=all');
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('no-store');
  expect(await result.json()).toMatchObject([{ studentId: sampleId, classId, status: 'Enrolled!' }]);
  expect(fixture.calls).toHaveLength(4);
  expect(fixture.calls.every(({ method }: { method: string }) => method === 'GET')).toBe(true);
  const enrollmentRead = fixture.calls.find(({ url }: { url: string }) => url.includes('/tblDemouxUHCNlnbX'));
  expect(new URL(enrollmentRead.url).searchParams.has('filterByFormula')).toBe(false);
});

it('keeps ended and future enrollment rows, skips rows without a student and rejects incomplete reads', async () => {
  const ended = { id: 'ended', fields: {
    fldDemoTYEQJkdOCx: [sampleId], [ENR.classLink]: [classId],
    [ENR.status]: { name: 'Ended' }, [ENR.firstDay]: '2025-01-02', [ENR.lastDay]: '2026-03-04T12:00:00Z',
  } };
  const future = { id: 'future', fields: {
    fldDemoTYEQJkdOCx: [sampleId], [ENR.classLink]: [classId], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2027-01-01',
  } };
  const adminEnrollments = vi.fn().mockResolvedValue({ complete: true, records: [ended, future, { id: 'unlinked' }] });
  let clock = 0;
  const db = createAdminData({
    adminEnrollments,
    adminClasses: async () => ({ complete: true, records: [{ id: classId, fields: { [CLS.name]: 'ID_01 - Monday - Minis' } }] }),
    studentNames: async () => [{ id: sampleId, fields: { [SF.name]: 'Sample Student' } }],
    rowsBetween: async () => ({ complete: true, records: [] }),
  } as unknown as Parameters<typeof createAdminData>[0], '', () => clock);
  expect(await db.enrollmentDirectory('2026-11-21', 'all')).toMatchObject([
    { id: 'future', studentName: 'Sample Student', classId, statusGroup: 'Active', firstDay: '2027-01-01', lastDay: null },
    { id: 'ended', studentName: 'Sample Student', status: 'Ended', firstDay: '2025-01-02', lastDay: '2026-03-04' },
  ]);
  expect(adminEnrollments).toHaveBeenCalledWith(expect.any(Array), 'all');
  expect(await db.enrollmentDirectory('2026-11-21', 'current')).toEqual([]);
  clock += 60_001;
  adminEnrollments.mockResolvedValue({ complete: false, records: [ended] });
  await expect(db.enrollmentDirectory('2026-11-21', 'all')).rejects.toThrow('Incomplete');
});

it.each([
  ['Enrolled!', 'Active'], ['Enrolled! - For Summer', 'Active'], ['Enrolled-B2S', 'Active'], ['Enrolled! BTS_26', 'Active'],
  ['Enrolled! - Paused', 'Paused (spot held)'], ['Enrolled! - Paused For Summer', 'Paused (spot held)'],
  ['Enrolled! - Cancelling Soon Dec', 'Leaving'], ['Enrolled! - Switching Soon', 'Leaving'], ['Enrolled! - Reducing Soon', 'Leaving'],
  ['Paused - Spot Not Held', 'Not held'], ['Enrolled! - Low/No Attendance (Spot Not Held)', 'Not held'],
  ['Onboarding/Trial', 'Trial / waitlist'], ['Waitlisted', 'Trial / waitlist'],
  ['Coaching Staff', 'Staff'], ['Assisting - Paused', 'Staff'], ['Junior Assistant', 'Staff'],
  ['Parent Enrollment', 'Ended / other'], ['Remove from Class', 'Ended / other'], ['DEPRECATED', 'Ended / other'],
])('groups %s as %s', (raw, expected) => expect(enrollmentStatusGroup(raw)).toBe(expected));

it('enriches enrollment directory rows with allowlisted photos, rank, and earliest startedOn', async () => {
  const validPhoto = 'https://v5.airtableusercontent.com/sample/enrollment-portrait.jpg';
  const studentB = 'recDemoFLKrYmWsnI';
  const studentNames = vi.fn().mockResolvedValue([
    {
      id: sampleId,
      fields: {
        [SF.name]: 'Sample Student',
        [SF.rank]: 'White Belt 2 Stripes',
        [SF.photo]: [
          { id: 'attReject', url: 'https://untrusted.example.invalid/pic.jpg' },
          { id: 'attOk', url: 'https://v5.airtableusercontent.com/sample/raw.jpg', thumbnails: { large: { url: validPhoto } } },
        ],
        [STU.firstDayCurrent]: ['2025-09-01'],
        [STU.firstDayLegacy]: '2023-10-12',
      },
    },
    {
      id: studentB,
      fields: { [SF.name]: 'Calm Missing' },
    },
  ]);
  const db = createAdminData({
    adminEnrollments: async () => ({ complete: true, records: [
      { id: 'recENRp1', fields: { fldDemoTYEQJkdOCx: [sampleId], [ENR.classLink]: [classId], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2025-09-01' } },
      { id: 'recENRp2', fields: { fldDemoTYEQJkdOCx: [studentB], [ENR.classLink]: [classId], [ENR.status]: 'Enrolled!' } },
    ] }),
    adminClasses: async () => ({ complete: true, records: [{ id: classId, fields: { [CLS.name]: 'ID_01 - Monday - Minis' } }] }),
    studentNames,
    rowsBetween: async () => ({ complete: true, records: [] }),
  } as unknown as Parameters<typeof createAdminData>[0], '');

  const rows = await db.enrollmentDirectory('2026-11-28', 'all');
  expect(studentNames).toHaveBeenCalledWith([sampleId, studentB].sort(), [SF.name, SF.first, SF.last, PICK_RANK_FIELD, SF.rank, SF.photo, ...PICK_START_FIELDS]);
  const enriched = rows.find((r) => r.studentId === sampleId)!;
  const missing = rows.find((r) => r.studentId === studentB)!;
  expect(enriched.rank).toBe('White Belt 2 Stripes');
  expect(enriched.startedOn).toBe('2023-10-12');
  expect(enriched.photos).toEqual([{ id: 'attOk', url: validPhoto }]);
  expect(missing.rank).toBeNull();
  expect(missing.startedOn).toBeNull();
  expect(missing.photos).toEqual([]);
});
