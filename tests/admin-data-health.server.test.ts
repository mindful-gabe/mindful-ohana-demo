import { expect, it, vi } from 'vitest';
import { classHealth, healthParams } from '../netlify/admin/dataHealth';
import { createAdminData } from '../netlify/functions/admin-app';
// @ts-expect-error existing server module is plain JavaScript
import { ENR, F, SF } from '../server/mapping.mjs';
// @ts-expect-error existing interaction fixture is plain JavaScript
import { adminFixture, classId, sampleId } from './interaction/admin-fixture.mjs';

it('compares verified sellable spots and reports unchecked classes separately', () => {
  const classes = [
    { id: 'one', name: 'Overbooked', code: 'ID_01', available: -2 },
    { id: 'two', name: 'Mismatch', code: 'ID_02', available: 3 },
    { id: 'three', name: 'Unchecked', code: 'ID_03', available: 1 },
  ];
  expect(classHealth(classes, 'negative-spots', 1)).toMatchObject({
    total: 1, items: [{ classId: 'one', detail: '-2 spots available' }],
  });
  expect(classHealth(classes, 'square-mismatch', 1, {
    ID_01: { status: 'checked', available: 0 }, ID_02: { status: 'checked', available: 1 }, ID_03: { status: 'untracked' },
  })).toMatchObject({ total: 1, unchecked: 1, items: [{ classId: 'two', detail: 'Square: 1 · Airtable: 3' }] });
});

it('paginates missing links, skips linked rows and limits attendance to the label in the report', async () => {
  const enrollments = Array.from({ length: 28 }, (_, index) => ({
    id: String(index).padStart(2, '0'),
    fields: { fldDemoTYEQJkdOCx: [sampleId], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2026-11-01',
      ...(index === 27 ? { [ENR.classLink]: [classId] } : {}) },
  }));
  const missingEnrollmentClasses = vi.fn(async () => ({ complete: true, records: enrollments }));
  const client = createAdminData({
    missingEnrollmentClasses,
    missingAttendanceEnrollments: async () => ({ complete: true, records: [
      { id: 'missing', fields: { [F.student]: [sampleId], [F.date]: '2026-10-01', [F.detail]: 'Make Up' } },
      { id: 'old', fields: { [F.student]: [sampleId], [F.date]: '2026-05-01' } },
      { id: 'future', fields: { [F.student]: [sampleId], [F.date]: '2026-12-01' } },
      { id: 'linked', fields: { [F.student]: [sampleId], [F.date]: '2026-11-10', [F.enrollment]: ['recDemoXuIvWSRFSy'] } },
    ] }),
    adminClasses: async () => ({ records: [], complete: true }),
    studentNames: async () => [{ id: sampleId, fields: { [SF.name]: 'Sample Kid' } }],
  } as unknown as Parameters<typeof createAdminData>[0], '');
  const first = await client.dataHealth('enrollment-class', 1, '2026-11-19');
  const second = await client.dataHealth('enrollment-class', 2, '2026-11-19');
  expect(first.items).toHaveLength(25);
  expect(second).toMatchObject({ total: 27, items: [{ id: '25' }, { id: '26' }] });
  expect(missingEnrollmentClasses).toHaveBeenCalledTimes(1);
  expect(await client.dataHealth('attendance-link', 1, '2026-11-19')).toMatchObject({
    period: { from: '2026-09-21', to: '2026-11-19' }, total: 1,
    items: [{ id: 'missing', title: 'Sample Kid', detail: 'Unknown class · Make Up' }],
  });
});

it('validates parameters and serves only focused GET projections behind the existing gate', async () => {
  expect(healthParams(new URLSearchParams('issue=student-dob&page=02'))).toBeNull();
  const fixture = adminFixture({ fullStudent: true, mockSquare: true });
  expect((await fixture.request('data-health?issue=student-dob', { personal: false })).status).toBe(403);
  expect((await fixture.request('data-health?issue=student-dob&issue=attendance-link')).status).toBe(400);
  expect(fixture.calls).toHaveLength(0);

  const dob = await fixture.request('data-health?issue=student-dob');
  expect(dob.status).toBe(200);
  expect(await dob.json()).toMatchObject({ total: 1, items: [{ title: 'Sample Kid Bravo' }] });
  const attendance = await fixture.request('data-health?issue=attendance-link');
  expect(attendance.status).toBe(200);
  expect(fixture.calls.every(({ method, url }: { method: string; url: string }) =>
    method === 'GET' && !url.includes('fldDemoDlyHcBZZkA') && !url.includes('fldDemoRJZCnyniBR'))).toBe(true);
  expect(fixture.calls.some(({ url }: { url: string }) =>
    new URL(url).searchParams.get('filterByFormula')?.includes('NOT({enrollment_linked})'))).toBe(true);
});
