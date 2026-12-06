// The mock proxy enforces the rules the real proxy will: TEST-only writes,
// present_yes_no only (never attendance_code), role resolution, PINs, the
// suggestion stub queue, duplicate blocking, and idempotent creates.
import 'fake-indexeddb/auto';
import { get, set } from 'idb-keyval';
import { beforeEach, describe, expect, it } from 'vitest';
import { MockProxyAdapter } from '../src/api/mock/mockAdapter';
import { ApiError, NetworkError } from '../src/api/contract';
import { setTestTool } from '../src/testTools';
import { addDays, todayInStudioTz } from '../src/domain/dates';
import { cardBadge, isVisible, sortedRoster, presentCount, rosterCount } from '../src/domain/roster';
import { displayName } from '../src/domain/roles';
import { gymConfig } from '../src/config/gymConfig';
import { PIN_DEFAULTS_VERSION, TEST_PIN } from '../src/api/mock/fixtures';

const today = todayInStudioTz();
let api: MockProxyAdapter;

beforeEach(async () => {
  setTestTool('latencyMs', 0);
  setTestTool('offline', false);
  setTestTool('failWrites', false);
  api = new MockProxyAdapter('mima');
  await api.reset();
});

async function samurai(date = today) {
  const t = await api.getRoster(date);
  const cls = t.classes.find((c) => c.label === '4:00 Samurai Squad')!;
  return { t, cls, rows: t.rows.filter((r) => r.classId === cls.id) };
}

describe('MockProxyAdapter', () => {
  it('all TEST codes are 1234: studio, coach and admin (admin also works for coach)', async () => {
    expect((await api.auth('1234', 'studio')).role).toBe('device');
    expect((await api.auth('1234', 'coach')).role).toBe('coach');
    expect((await api.auth('1234', 'admin')).role).toBe('admin');
    expect((await api.auth('1234', 'coach')).role).toBe('coach');
    await expect(api.auth('9999', 'admin')).rejects.toBeInstanceOf(ApiError);
    await expect(api.auth('0000', 'coach')).rejects.toBeInstanceOf(ApiError);
  });

  it('admin can change the Coach PIN (stub settings); coach token cannot; uniqueness is off so 1234 is allowed', async () => {
    expect(gymConfig.pinPolicy.requireUniquePins).toBe(false);
    const coach = await api.auth('1234', 'coach');
    await expect(api.updatePin('coach', '1111', coach.token)).rejects.toMatchObject({ status: 403 });
    const admin = await api.auth('1234', 'admin');
    await expect(api.updatePin('coach', '12', admin.token)).rejects.toMatchObject({ code: 'bad_pin_format' });
    // Uniqueness off: Coach PIN may match Admin / personal PINs (all 1234).
    const same = await api.updatePin('coach', '1234', admin.token);
    expect(same.coach.updatedAt).not.toBeNull();
    const s = await api.updatePin('coach', '4321', admin.token);
    expect(s.coach.updatedAt).not.toBeNull();
    expect((await api.auth('4321', 'coach')).role).toBe('coach');
    await expect(api.auth('0000', 'coach')).rejects.toBeInstanceOf(ApiError);
    // Admin PIN is still 1234; admin unlocks coach prompts.
    expect((await api.auth('1234', 'coach')).role).toBe('admin');
  });

  it('requireUniquePins can be turned back on to forbid matching codes', async () => {
    const prev = gymConfig.pinPolicy.requireUniquePins;
    gymConfig.pinPolicy.requireUniquePins = true;
    try {
      const admin = await api.auth('1234', 'admin');
      await expect(api.updatePin('coach', '1234', admin.token)).rejects.toMatchObject({ code: 'pin_in_use' });
      await expect(api.updatePin('studio', '1234', admin.token)).rejects.toMatchObject({ code: 'pin_in_use' });
    } finally {
      gymConfig.pinPolicy.requireUniquePins = prev;
    }
  });

  it('admin can change the studio passcode; coach token cannot; uniqueness off allows 1234', async () => {
    const coach = await api.auth('1234', 'coach');
    await expect(api.updatePin('studio', '1111', coach.token)).rejects.toMatchObject({ status: 403 });
    const admin = await api.auth('1234', 'admin');
    await expect(api.updatePin('studio', '12', admin.token)).rejects.toMatchObject({ code: 'bad_pin_format' });
    const same = await api.updatePin('studio', '1234', admin.token);
    expect(same.studio.set).toBe(true);
    expect(same.studio.updatedAt).not.toBeNull();
    const s = await api.updatePin('studio', '5678', admin.token);
    expect(s.studio.updatedAt).not.toBeNull();
    expect((await api.auth('5678', 'studio')).role).toBe('device');
    await expect(api.auth('1234', 'studio')).rejects.toBeInstanceOf(ApiError);
    // Coach and Admin stay 1234
    expect((await api.auth('1234', 'coach')).role).toBe('coach');
    expect((await api.auth('1234', 'admin')).role).toBe('admin');
  });

  it('reseeds stored PIN settings when pinDefaultsVersion changes, without needing a full fixture rebuild day', async () => {
    const key = 'mockdb:mima:state';
    const st = await get<any>(key);
    expect(st.pinDefaultsVersion ?? st.settings.pinDefaultsVersion).toBe(PIN_DEFAULTS_VERSION);
    st.settings.pinDefaultsVersion = 0;
    st.settings.coachPinHash = 'deadbeef';
    st.settings.adminPinHash = 'deadbeef';
    st.settings.studioPinHash = 'deadbeef';
    for (const id of Object.keys(st.settings.staffPinHashes)) st.settings.staffPinHashes[id] = 'deadbeef';
    await set(key, st);
    const fresh = new MockProxyAdapter('mima');
    expect((await fresh.auth(TEST_PIN, 'studio')).role).toBe('device');
    expect((await fresh.auth(TEST_PIN, 'coach')).role).toBe('coach');
    expect((await fresh.auth(TEST_PIN, 'admin')).role).toBe('admin');
  });

  it("today's 4:00 roster mirrors the mockup: roles, order, 8 of 18, no attendance_code", async () => {
    const { t, cls, rows } = await samurai();
    expect(t.gymId).toBe('mima');
    expect(cls.rosterChangeCount).toBe(3);
    const sorted = sortedRoster(rows);
    expect(sorted.slice(0, 3).map((r) => [displayName(r.studentName, r.role), r.role])).toEqual([
      ['Gabe', 'head_coach'],
      ['Milo Hartwell', 'coach'],
      ['Thea Brook', 'assistant'],
    ]);
    expect(sorted).toHaveLength(21);
    expect(presentCount(rows)).toEqual({ present: 8, total: 18 });
    expect(JSON.stringify(t)).not.toMatch(/attendance_?code/i);
  });

  it('60-day counts: Regular = this enrollment, Make-up/Drop-in/Trial = all classes', async () => {
    const { rows } = await samurai();
    const by = (n: string) => rows.find((r) => r.studentName.includes(n))!;
    expect(rosterCount(by('Hana Stonebridge'))).toEqual({ value: 14, scope: 'thisEnrollment' });
    expect(rosterCount(by('Akoni Reyes'))).toEqual({ value: 4, scope: 'anyClass' });
    expect(rosterCount(by('Maya Okamura')).scope).toBe('anyClass');
    expect(rosterCount(by('Gabe')).value).toBe(66);
  });

  it('past dates are generated from enrollments and keep edits; future dates are planned (unmarked)', async () => {
    const past = addDays(today, -7);
    const p1 = await samurai(past);
    expect(p1.rows.length).toBeGreaterThan(10);
    expect(p1.rows.some((r) => r.present)).toBe(true);
    const target = p1.rows.find((r) => r.role === 'student')!;
    await api.patchAttendance(target.id, { present: !target.present });
    const p2 = await samurai(past);
    expect(p2.rows.find((r) => r.id === target.id)!.present).toBe(!target.present);
    const future = await samurai(addDays(today, 7));
    expect(future.rows.length).toBeGreaterThan(10);
    expect(future.rows.every((r) => !r.present)).toBe(true);
    // Leaving / switching students drop off after their last day
    const later = await samurai(addDays(today, 21));
    expect(later.rows.some((r) => r.studentName.startsWith('Pua'))).toBe(false);
  });

  it('Tuesday 5:05 Mini Ninjas has two Junior Assistants; Wednesday 3:10 has a Junior Assistant and Mary (Parent Enrollment, a student)', async () => {
    const tue = Array.from({ length: 7 }, (_, i) => addDays(today, i + 1)).find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 2)!;
    const t = await api.getRoster(tue);
    const mini505 = t.classes.find((c) => c.label === '5:05 Mini Ninjas')!;
    const staff = t.rows.filter((r) => r.classId === mini505.id && r.role === 'junior_assistant');
    expect(staff.map((r) => r.studentName).sort()).toEqual(['Ana Lee Ortiz', 'Olin Lee Ortiz']);
    const sorted505 = sortedRoster(t.rows.filter((r) => r.classId === mini505.id));
    expect(sorted505.slice(0, 3).map((r) => r.role)).toEqual(['coach', 'junior_assistant', 'junior_assistant']);
    expect(cardBadge(sorted505[1])!.label).toBe('JR ASSISTANT');
    const wed = Array.from({ length: 7 }, (_, i) => addDays(today, i + 1)).find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 3)!;
    const w = await api.getRoster(wed);
    const mini310 = w.classes.find((c) => c.label === '3:10 Mini Ninjas')!;
    const wrows = w.rows.filter((r) => r.classId === mini310.id);
    expect(wrows.find((r) => r.studentName === 'Keola Fong')!.role).toBe('junior_assistant');
    const mary = wrows.find((r) => r.studentName === 'Hazel Quill')!;
    expect(mary.role).toBe('student');
    expect(cardBadge(mary)).toBeNull();
    const pc = presentCount(wrows);
    expect(pc.total).toBe(wrows.filter((r) => r.role === 'student' && isVisible(r)).length);
    expect(wrows.filter((r) => r.role === 'student').map((r) => r.studentName)).toContain('Hazel Quill');
  });

  it('roster changes need a coach token', async () => {
    const { cls } = await samurai();
    await expect(api.getRosterChanges(cls.id, today, 'nope')).rejects.toMatchObject({ status: 401 });
    const { token } = await api.auth('1234', 'coach');
    const list = await api.getRosterChanges(cls.id, today, token);
    expect(list.map((l) => l.kind).sort()).toEqual(['dropping', 'leaving', 'switching']);
  });

  it('present_yes_no only; forbidden fields refused; live rows refused', async () => {
    const { rows, t } = await samurai();
    const r = rows.find((x) => x.studentName === 'Emi Sato')!;
    expect((await api.patchAttendance(r.id, { present: true })).present).toBe(true);
    await expect(api.patchAttendance(r.id, { attendance_code: 'Present' } as never)).rejects.toMatchObject({ code: 'forbidden_field' });
    const live = t.rows.find((x) => !x.isTest)!;
    await expect(api.patchAttendance(live.id, { present: true })).rejects.toMatchObject({ status: 403 });
  });

  it('coach-note automation prepends and flags Admin To Review; Coach view has this-class numbers', async () => {
    const { rows } = await samurai();
    const r = rows.find((x) => x.studentName === 'Pua Yamada')!;
    await expect(api.patchAttendance(r.id, { recordCoachNote: 'Check in on student' })).rejects.toMatchObject({ code: 'unknown_option' });
    await api.patchAttendance(r.id, { recordCoachNote: 'Why Present?' });
    await new Promise((res) => setTimeout(res, 2700));
    const d = await api.getCoachDetail(r.id);
    expect(d.inClassCoachNotes.startsWith('Why Present?\n---\n')).toBe(true);
    expect(d.adminReviewStatus).toBe('Admin To Review');
    expect(d.thisClass).toEqual({ label: '4:00 Samurai Squad', presents60: 5, startedOn: '2025-03-03' });
    expect(d.presents60AnyClass).toBe(5);
  });

  it('search: known assistant defaults to Assisting; enrolled-here to Regular; inactive to Drop In', async () => {
    const { cls } = await samurai();
    const [rina] = await api.searchStudents('rina', cls.id, today);
    expect(rina).toMatchObject({ active: false, knownRole: 'assistant', defaultDetail: 'Assisting' });
    expect(rina.sub).toMatch(/class for assisting is unknown/);
    const [tai] = await api.searchStudents('tai', cls.id, today);
    expect(tai.defaultDetail).toBe('Regular');
    const sarahs = await api.searchStudents('sarah', cls.id, today);
    expect(sarahs.map((s) => [s.displayName, s.active, s.defaultDetail])).toEqual([
      ['Sarah M.', true, 'Make Up'],
      ['Sarah T.', true, 'Make Up'],
      ['Sarah L.', false, 'Drop In'],
    ]);
  });

  it('add to roster: any live type, marks Present, blocks duplicates, idempotent', async () => {
    const { cls } = await samurai();
    const [rina] = await api.searchStudents('rina', cls.id, today);
    const req = { classId: cls.id, date: today, studentId: rina.studentId, attendanceDetail: 'Assisting', flagForAdminReview: false, clientRequestId: 'r1' };
    const row = await api.addToRoster(req);
    expect(row).toMatchObject({ present: true, role: 'assistant', attendanceDetail: 'Assisting', enrollmentId: null });
    expect((await api.addToRoster(req)).id).toBe(row.id);
    await expect(api.addToRoster({ ...req, clientRequestId: 'r2' })).rejects.toMatchObject({ code: 'duplicate' });
  });

  it('new student needs a guardian phone; never creates an Enrollment', async () => {
    const { cls } = await samurai();
    const base = { firstName: 'Mia', lastName: 'Kekumu', fullName: 'Mia Kekumu', provisionalLastName: true, guardianName: 'Dana Kekumu', classId: cls.id, date: today };
    await expect(api.createStudent({ ...base, guardianPhone: '', clientRequestId: 'n0' })).rejects.toMatchObject({ code: 'guardian_phone_required' });
    const s = await api.createStudent({ ...base, guardianPhone: '+18085550111', clientRequestId: 'n1' });
    const row = await api.addToRoster({ classId: cls.id, date: today, studentId: s.studentId, attendanceDetail: 'Trial', flagForAdminReview: true, clientRequestId: 'n2' });
    const d = await api.getCoachDetail(row.id);
    expect(d.adminReviewStatus).toBe('Admin To Review');
    expect(d.enrollment).toBeNull();
    expect(d.thisClass).toBeNull();
  });

  it('Suggest as enrollment queues for admin only (no Enrollment created)', async () => {
    const { cls, rows } = await samurai();
    const akoni = rows.find((r) => r.studentName === 'Akoni Reyes')!;
    const before = (await api.getCoachDetail(akoni.id)).enrollment;
    const res = await api.suggestEnrollment({
      classId: cls.id, date: today, proposedDetail: 'Make Up', studentId: akoni.studentId, newStudent: null, source: 'coach-view', notes: '', clientRequestId: 's1',
    });
    expect(res.status).toBe('queued');
    expect((await api.suggestEnrollment({ classId: cls.id, date: today, proposedDetail: 'Make Up', studentId: akoni.studentId, newStudent: null, source: 'coach-view', notes: '', clientRequestId: 's1' })).id).toBe(res.id);
    expect((await api.getCoachDetail(akoni.id)).enrollment).toEqual(before);
    const coach = await api.auth('1234', 'coach');
    await expect(api.listSuggestions(coach.token)).rejects.toMatchObject({ status: 403 });
    const admin = await api.auth('1234', 'admin');
    const list = await api.listSuggestions(admin.token);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ studentName: 'Akoni Reyes', proposedDetail: 'Make Up', status: 'queued', gymId: 'mima' });
  });

  it('gym scoping: another gym id starts from its own store', async () => {
    const other = new MockProxyAdapter('other-gym');
    const t = await other.getRoster(today);
    expect(t.gymId).toBe('other-gym');
  });

  it('offline and simulated errors', async () => {
    setTestTool('offline', true);
    await expect(api.getRoster(today)).rejects.toBeInstanceOf(NetworkError);
    setTestTool('offline', false);
    setTestTool('failWrites', true);
    const { rows } = await samurai();
    await expect(api.patchAttendance(rows[5].id, { present: true })).rejects.toMatchObject({ status: 503 });
  });

  it('Student view payload has no phones or coach-only fields; big number is all classes', async () => {
    const { rows } = await samurai();
    const r = rows.find((x) => x.studentName === 'Pua Yamada')!;
    const sf = await api.getStudentFacing(r.id);
    const json = JSON.stringify(sf);
    expect(json).not.toContain('555');
    expect(json).not.toContain('gi fit');
    expect(sf.startedAttending).toBe('2025-03-03');
    expect(sf.totalClassesApprox).toBe(40);
    expect(sf.presents60AnyClass).toBe(5);
  });

  it('re-adding someone who has a hidden row (Recently Withdrawn) reuses that row: one row per student, class and date', async () => {
    const r = await api.getRoster(today);
    const hidden = r.rows.find((x) => x.studentName === 'Theo Lindgren')!;
    expect(isVisible(hidden)).toBe(false);
    const found = (await api.searchStudents('Theo', hidden.classId, today))[0];
    expect(found.fullName).toBe('Theo Lindgren');
    const added = await api.addToRoster({
      clientRequestId: 'req-theo',
      date: today,
      classId: hidden.classId,
      studentId: found.studentId,
      attendanceDetail: 'Drop-in',
      flagForAdminReview: true,
    });
    expect(added.id).toBe(hidden.id);
    expect(added.attendanceDetail).toBe('Drop-in');
    expect(added.present).toBe(true);
    expect(isVisible(added)).toBe(true);
    const after = await api.getRoster(today);
    expect(after.rows.filter((x) => x.studentName === 'Theo Lindgren' && x.classId === hidden.classId)).toHaveLength(1);
    // Retrying the same request is idempotent.
    const again = await api.addToRoster({ clientRequestId: 'req-theo', date: today, classId: hidden.classId, studentId: found.studentId, attendanceDetail: 'Drop-in', flagForAdminReview: true });
    expect(again.id).toBe(hidden.id);
  });
});
