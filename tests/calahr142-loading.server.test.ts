import { expect, it, vi } from 'vitest';
import { createAdminData } from '../netlify/functions/admin-app';
import { createTrialsWaitlistReader } from '../netlify/admin/trialsWaitlist';
// @ts-expect-error existing mapping is JavaScript
import { CLS, ENR, PICK_RANK_FIELD, SF } from '../server/mapping.mjs';
// @ts-expect-error existing schema is JavaScript
import { ENROLLMENT_DATA_FIELDS } from '../netlify/admin/dataViewFields.mjs';
const page = (records: object[] = []) => ({ complete: true, records });
const studentLink = 'fldDemoTYEQJkdOCx';
const studentIds = (count: number) => Array.from({ length: count }, (_, i) => `rec${String(i).padStart(14, '0')}`);
function client() {
  return { adminStudents: vi.fn(async () => page([{ id: 'recDemoXeqWcTBIqQ', fields: { [SF.name]: 'Sample' } }])),
    adminClasses: vi.fn(async () => page()), adminEnrollments: vi.fn(async () => page()),
    adminGuardians: vi.fn(async () => page()), rowsBetween: vi.fn(async () => page()),
    studentNames: vi.fn(async (_ids: string[], _fields?: string[]): Promise<object[]> => []),
    adminEnrollmentRecords: vi.fn(async (): Promise<object[]> => []) };
}
it('reuses a complete student directory scan for enrollment people; expires and retries incomplete scans', async () => {
  const c = client(); let now = 0;
  const db = createAdminData(c as unknown as Parameters<typeof createAdminData>[0], '', () => now);
  await Promise.all([db.studentDirectory('2026-11-28'), db.studentDirectory('2026-11-28')]);
  expect(c.adminStudents).toHaveBeenCalledTimes(1);
  c.adminEnrollments.mockResolvedValue(page([{ id: 'recenrollment001', fields: {
    fldDemoTYEQJkdOCx: ['recDemoXeqWcTBIqQ'], [ENR.status]: 'Enrolled!',
  } }]));
  const rows = await db.enrollmentDirectory('2026-11-28', 'all');
  expect(rows[0].studentName).toBe('Sample');
  expect(c.studentNames).not.toHaveBeenCalled();
  now = 60_001;
  c.adminStudents.mockResolvedValueOnce({ complete: false, records: [] });
  await expect(db.studentDirectory('2026-11-28')).rejects.toThrow();
  await expect(db.studentDirectory('2026-11-28')).resolves.toHaveLength(1);
  expect(c.adminStudents).toHaveBeenCalledTimes(3);
});
it('fills a warm Students snapshot’s gaps for both name and person joins', async () => {
  const c = client();
  const [regular, placeholder] = studentIds(2);
  const cachedId = 'recDemoXeqWcTBIqQ';
  const newStudents = [
    { id: regular, fields: { [SF.name]: 'New Student', [PICK_RANK_FIELD]: ['Yellow Belt'] } },
    { id: placeholder, fields: { [SF.name]: 'Enrolled Placeholder', [PICK_RANK_FIELD]: ['Gray Belt'] } },
  ];
  c.studentNames.mockResolvedValue(newStudents);
  const enrollments = [cachedId, regular, placeholder].map((id, i) => ({
    id: `enrollment${i}`, fields: { [studentLink]: [id], [ENR.status]: 'Enrolled!' },
  }));
  const db = createAdminData({
    ...c, missingEnrollmentClasses: async () => page(enrollments),
  } as unknown as Parameters<typeof createAdminData>[0], '', () => 0);
  expect(await db.studentDirectory('2026-11-28')).toHaveLength(1);
  c.adminEnrollments.mockResolvedValue(page(enrollments));

  const health = await db.dataHealth('enrollment-class', 1, '2026-11-28');
  expect(health.items.map(({ title }) => title)).toEqual(['Sample', 'New Student', 'Enrolled Placeholder']);
  const rows = await db.enrollmentDirectory('2026-11-28', 'all');
  expect(rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ studentId: cachedId, studentName: 'Sample' }),
    expect.objectContaining({ studentId: regular, studentName: 'New Student', rank: 'Yellow Belt', countsTowardSpots: true }),
    expect.objectContaining({ studentId: placeholder, studentName: 'Enrolled Placeholder', rank: 'Gray Belt', countsTowardSpots: false }),
  ]));
  expect(c.studentNames.mock.calls).toEqual([
    [[regular, placeholder]],
    [[regular, placeholder], expect.arrayContaining([PICK_RANK_FIELD])],
  ]);
  expect(c.adminStudents).toHaveBeenCalledTimes(1);
});
it('skips the full student scan for an empty trials report', async () => {
  const c = client();
  const read = createTrialsWaitlistReader(c as unknown as Parameters<typeof createTrialsWaitlistReader>[0]);
  expect((await read('2026-11-28')).totals.waitlisted).toBe(0);
  expect(c.adminStudents).not.toHaveBeenCalled();
  expect(c.studentNames).not.toHaveBeenCalled();
});
it('fetches only current trial/waitlist students, deduplicated', async () => {
  const c = client();
  c.adminEnrollments.mockResolvedValue(page(['Waitlisted', 'Onboarding/Trial', 'Enrolled!'].map((status, i) => ({
    id: `enrollment${i}`, fields: { fldDemoTYEQJkdOCx: [i === 2 ? 'recDemoCxVCvBqHot' : 'recDemoXeqWcTBIqQ'], [ENR.status]: status },
  }))));
  await createTrialsWaitlistReader(c as unknown as Parameters<typeof createTrialsWaitlistReader>[0])('2026-11-28');
  expect(c.studentNames).toHaveBeenCalledWith(['recDemoXeqWcTBIqQ'], expect.any(Array));
  expect(c.adminStudents).not.toHaveBeenCalled();
});
it('starts enrollment people and switch references while classes and attendance are still loading', async () => {
  const c = client();
  const referenceId = 'recDemoRVxkzdkbgi';
  const classId = 'recDemoKsLsonNMxG';
  let finishAttendance!: (value: ReturnType<typeof page>) => void;
  let finishClasses!: (value: ReturnType<typeof page>) => void;
  let finishPeople!: (value: object[]) => void;
  c.studentNames.mockReturnValue(new Promise((resolve) => { finishPeople = resolve; }));
  c.rowsBetween.mockReturnValue(new Promise((resolve) => { finishAttendance = resolve; }));
  c.adminClasses.mockReturnValue(new Promise((resolve) => { finishClasses = resolve; }));
  c.adminEnrollments.mockResolvedValue(page([{ id: 'recenrollment001', fields: {
    fldDemoTYEQJkdOCx: ['recDemoXeqWcTBIqQ'], [ENR.status]: 'Enrolled!',
    [ENROLLMENT_DATA_FIELDS.switchedFrom]: [referenceId],
  } }]));
  c.adminEnrollmentRecords.mockResolvedValue([{ id: referenceId, fields: { [ENR.classLink]: [classId] } }]);
  const read = createAdminData(c as unknown as Parameters<typeof createAdminData>[0], '').enrollmentDirectory('2026-11-28', 'all');
  try {
    await vi.waitFor(() => {
      expect(c.studentNames).toHaveBeenCalledTimes(1);
      expect(c.adminEnrollmentRecords).toHaveBeenCalledExactlyOnceWith([ENR.classLink], [referenceId]);
    });
  } finally {
    finishPeople([]);
    finishAttendance(page());
    finishClasses(page([{ id: classId, fields: { [CLS.name]: 'Monday Sample', [CLS.simpleName]: 'Monday Sample' } }]));
  }
  await expect(read).resolves.toMatchObject([{ switchedFrom: ['Monday Sample'] }]);
});
it('filters historical, future and no-spot enrollments before deciding to scan Students', async () => {
  const c = client();
  const [current, ...otherStudents] = studentIds(501);
  c.adminEnrollments.mockResolvedValue(page([
    { id: 'current', fields: { [studentLink]: [current], [ENR.status]: 'Enrolled!' } },
    { id: 'historical', fields: { [studentLink]: otherStudents.slice(2), [ENR.status]: 'Enrolled!', [ENR.lastDay]: '2026-11-27' } },
    { id: 'future', fields: { [studentLink]: [otherStudents[0]], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2026-11-29' } },
    { id: 'no-spot', fields: { [studentLink]: [otherStudents[1]], [ENR.status]: 'Enrolled! - Low/No Attendance (Spot Not Held)' } },
  ]));
  const db = createAdminData(c as unknown as Parameters<typeof createAdminData>[0], '');
  const rows = await db.enrollmentDirectory('2026-11-28', 'current');
  expect(rows.map(({ studentId }) => studentId)).toEqual([current]);
  expect(c.studentNames).toHaveBeenCalledExactlyOnceWith([current], expect.any(Array));
  expect(c.adminStudents).not.toHaveBeenCalled();
  await expect(db.enrollmentDirectory('2026-11-28', 'all')).resolves.toHaveLength(501);
  expect(c.adminStudents).toHaveBeenCalledTimes(1);
  expect(c.studentNames).toHaveBeenCalledTimes(1);
});
it.each([500, 501])('chooses the cheaper waitlist student lookup at %i distinct IDs', async (count) => {
  const c = client();
  const ids = studentIds(count);
  const classId = 'recDemoKsLsonNMxG';
  c.adminClasses.mockResolvedValue(page([{ id: classId, fields: { [CLS.name]: 'Monday 4pm Sample class' } }]));
  c.adminEnrollments.mockResolvedValue(page([{ id: 'waitlist', fields: {
    [studentLink]: ids, [ENR.status]: 'Waitlisted', [ENR.classLink]: [classId],
  } }]));
  const read = createTrialsWaitlistReader(c as unknown as Parameters<typeof createTrialsWaitlistReader>[0]);
  if (count === 500) {
    await read('2026-11-28');
    expect(c.studentNames).toHaveBeenCalledExactlyOnceWith(ids, expect.any(Array));
    expect(c.adminStudents).not.toHaveBeenCalled();
  } else {
    c.adminStudents.mockResolvedValueOnce({ complete: false, records: [] })
      .mockResolvedValueOnce(page([{ id: ids[0], fields: { [SF.name]: 'Sample Student' } }]));
    await expect(read('2026-11-28')).rejects.toThrow('Incomplete trials and waitlist read');
    const report = await read('2026-11-28');
    expect(report.totals.waitlisted).toBe(count);
    expect(report.classes[0].enrollments).toContainEqual(expect.objectContaining({
      studentId: ids[0], studentName: 'Sample Student',
    }));
    expect(c.adminStudents).toHaveBeenCalledTimes(2);
    expect(c.studentNames).not.toHaveBeenCalled();
  }
});
