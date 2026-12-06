/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import {
  buildRollingAttendanceReport,
  createRollingAttendanceHandler,
  createRollingAttendanceReader,
  protectedReasonForRow,
  rollingAttendanceEnabled,
  type RollingAttendanceClient,
} from '../netlify/admin/rollingAttendance';
// @ts-expect-error existing server module is plain JavaScript
import { GEN_CA, GEN_CA_READ, GEN_ENR } from '../server/rollingAttendance.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, SF } from '../server/mapping.mjs';
// @ts-expect-error existing schema module is plain JavaScript
import { CLASS_DATA_FIELDS } from '../netlify/admin/dataViewFields.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';

const TODAY = '2026-11-20'; // Friday -> window Mon 2026-11-23 .. Sun 2026-12-13 (Thanksgiving Thu 2026-11-26)
const NOW = Date.parse('2026-11-20T22:00:00Z');
const MON = 'recDemoNOzjgHuPRX';
const THU = 'recDemoBeNAkSbjLJ';
const KID = (n: number) => `recKIDroll${String(n).padStart(7, '0')}`;
const ENR_ID = (n: number) => `recENRroll${String(n).padStart(7, '0')}`;
const ROW_ID = (n: number) => `recROWroll${String(n).padStart(7, '0')}`;
const ABSENT_FIELD = 'fldDemokyOGSvrdpy';

function makeClass(id: string, name: string, simple: string, day: string, capacity: number | null) {
  return {
    id,
    fields: {
      [CLS.name]: name,
      [CLS.simple]: simple,
      [CLS.day]: day,
      [CLS.active]: 'Active: Current',
      ...(capacity !== null ? { [CLASS_DATA_FIELDS.capacity]: capacity } : {}),
    },
  };
}

function makeEnr(id: string, studentId: string, classId: string | string[], over: Record<string, unknown> = {}) {
  return {
    id,
    fields: {
      [GEN_ENR.student]: [studentId],
      [GEN_ENR.classLink]: Array.isArray(classId) ? classId : [classId],
      [GEN_ENR.status]: 'Enrolled!',
      [GEN_ENR.defaultDetail]: 'Regular',
      ...over,
    },
  };
}

function makeStudent(id: string, first: string, last: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    fields: {
      [SF.name]: `${first} ${last}`,
      [SF.first]: first,
      [SF.last]: last,
      ...extra,
    },
  };
}

function sampleDataset() {
  const classes = [
    makeClass(MON, 'ID_01 - Mon 3:10pm - Mini Ninjas', '#01_Mon_3pm', 'Monday', 2), // capacity 2 -> will be over capacity with 3 active!
    makeClass(THU, 'ID_21 - Thu 4:00pm - Samurai Squad', '#21_Thu_4pm', 'Thursday', 6),
  ];
  const students = [
    makeStudent(KID(1), 'Example', 'Koa'),
    makeStudent(KID(2), 'Example', 'Malia'),
    makeStudent(KID(3), 'Example', 'Noa'),
    makeStudent(KID(4), 'Example', 'Leilani'),
    makeStudent(KID(5), 'Example', 'Kai'),
    makeStudent(KID(6), 'Example', 'Hana'),
    makeStudent(KID(7), 'Example', 'CoachPat'),
    makeStudent(KID(8), 'Example', 'Withdrawn'),
  ];
  const enrollments = [
    // Mon class (cap 2): 3 Active (over by 1), 1 Leaving Soon (not counted!), 1 Paused (held spot ->Wait: Paused counts toward spot!), 1 Staff (not counted!)
    makeEnr(ENR_ID(1), KID(1), MON),
    makeEnr(ENR_ID(2), KID(2), MON),
    makeEnr(ENR_ID(3), KID(3), MON, { [GEN_ENR.status]: 'Enrolled! - Cancelling Soon (ending membership)', [GEN_ENR.defaultDetail]: 'Enrolled! - Cancelling Soon (ending membership)' }),
    makeEnr(ENR_ID(4), KID(4), MON, { [GEN_ENR.status]: 'Enrolled! - Paused', [GEN_ENR.defaultDetail]: 'Enrolled! - Paused', [GEN_ENR.pauseStarts]: '2026-11-16', [GEN_ENR.pauseEnds]: '2026-12-07' }),
    makeEnr(ENR_ID(7), KID(7), MON, { [GEN_ENR.status]: 'Coaching Staff', [GEN_ENR.defaultDetail]: 'Coach' }),
    // Thu class (cap 6): 2 Active (Thanksgiving 11-26 closed -> only 12-03 & 12-10 created)
    makeEnr(ENR_ID(5), KID(5), THU),
    makeEnr(ENR_ID(6), KID(6), THU, { [GEN_ENR.firstDay]: '2026-12-05' }), // beforeFirstDay skips 12-03, creates 12-10
    // Problem enrollment: 2 classes linked
    makeEnr(ENR_ID(9), KID(8), [MON, THU]),
  ];
  const existingRows = [
    // Matching untouched row (KEEP_UNCHANGED -> kept, not tagged, not recreated)
    { id: ROW_ID(1), fields: { [GEN_CA.student]: [KID(1)], [GEN_CA.classLink]: [MON], [GEN_CA.enrollment]: [ENR_ID(1)], [GEN_CA.date]: '2026-11-23', [GEN_CA.detail]: 'Regular' } },
    // Protected row: Make Up detail
    { id: ROW_ID(2), fields: { [GEN_CA.student]: [KID(1)], [GEN_CA.classLink]: [MON], [GEN_CA.enrollment]: [ENR_ID(1)], [GEN_CA.date]: '2026-11-30', [GEN_CA.detail]: 'Make Up' } },
    // Protected row: coach note
    { id: ROW_ID(3), fields: { [GEN_CA.student]: [KID(2)], [GEN_CA.classLink]: [MON], [GEN_CA.enrollment]: [ENR_ID(2)], [GEN_CA.date]: '2026-11-23', [GEN_CA.detail]: 'Regular', [GEN_CA_READ.inClassNotes]: 'Parent texted: arriving late' } },
    // Stale unprotected row: Recently Withdrawn (not in plan -> wouldTag)
    { id: ROW_ID(4), fields: { [GEN_CA.student]: [KID(8)], [GEN_CA.classLink]: [MON], [GEN_CA.date]: '2026-11-23', [GEN_CA.detail]: 'Recently Withdrawn (Switched/Cancelled)' } },
    // Stale unprotected row: changed detail (plan says Regular, row says Enrolled! - Paused -> wouldTag)
    { id: ROW_ID(5), fields: { [GEN_CA.student]: [KID(5)], [GEN_CA.classLink]: [THU], [GEN_CA.enrollment]: [ENR_ID(5)], [GEN_CA.date]: '2026-12-03', [GEN_CA.detail]: 'Enrolled! - Paused' } },
    // Row dated today (must be excluded from the future 3-week window)
    { id: ROW_ID(6), fields: { [GEN_CA.student]: [KID(1)], [GEN_CA.classLink]: [MON], [GEN_CA.enrollment]: [ENR_ID(1)], [GEN_CA.date]: TODAY, [GEN_CA.detail]: 'Regular' } },
  ];
  return { classes, students, enrollments, existingRows };
}

describe('MIMA_ROLLING_ATTENDANCE flag defaults', () => {
  it('defaults ON in TEST and OFF in LIVE/unknown; explicit overrides win; MIMA_FLAG_DEFAULTS=0 disables TEST default', () => {
    expect(rollingAttendanceEnabled({}, 'test')).toBe(true);
    for (const profile of ['production', '', 'unknown']) {
      expect(rollingAttendanceEnabled({}, profile)).toBe(false);
    }
    for (const v of ['0', 'off', 'false', ' OFF ']) {
      expect(rollingAttendanceEnabled({ MIMA_ROLLING_ATTENDANCE: v }, 'test')).toBe(false);
    }
    for (const v of ['1', 'on', 'true', ' TRUE ']) {
      expect(rollingAttendanceEnabled({ MIMA_ROLLING_ATTENDANCE: v, MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(true);
    }
    expect(rollingAttendanceEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(rollingAttendanceEnabled({ MIMA_ROLLING_ATTENDANCE: 'invalid' }, 'test')).toBe(true);
  });
});

describe('protectedReasonForRow', () => {
  it('protects marks, special details, notes, reviews, promotions, automation, creation notes, unlinked rows, problems, and formula', () => {
    expect(protectedReasonForRow({ [GEN_CA_READ.present]: true }, ABSENT_FIELD)).toBe('present mark');
    expect(protectedReasonForRow({ [ABSENT_FIELD]: true }, ABSENT_FIELD)).toBe('absent mark');
    expect(protectedReasonForRow({ [GEN_CA_READ.detail]: 'Trial', [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('detail Trial');
    expect(protectedReasonForRow({ [GEN_CA_READ.detail]: 'New To Class', [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('detail New To Class');
    expect(protectedReasonForRow({ [GEN_CA_READ.inClassNotes]: 'Note', [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('coach note');
    expect(protectedReasonForRow({ [GEN_CA_READ.recordCoachNote]: 'Quick', [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('record coach note');
    expect(protectedReasonForRow({ [GEN_CA_READ.adminReviewStatus]: 'Semi-Concerning Absence', [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('reported absence');
    expect(protectedReasonForRow({ [GEN_CA_READ.adminReviewStatus]: 'Checked', [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('admin review');
    expect(protectedReasonForRow({ [GEN_CA_READ.adminReviewNotes]: 'Follow up', [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('admin note');
    expect(protectedReasonForRow({ [GEN_CA_READ.promotionEvent]: 'Fall', [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('promotion');
    expect(protectedReasonForRow({ fldDemoMMSFXEFtED: true, [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('promotion');
    expect(protectedReasonForRow({ [GEN_CA_READ.copyAutomation]: 'NA - No Classes Today', [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('copy automation');
    expect(protectedReasonForRow({ fldDemovhGHaPsylq: 'Created by Zapier Booking Processor', [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('creation note');
    expect(protectedReasonForRow({ [GEN_CA_READ.detail]: 'Regular' }, ABSENT_FIELD)).toBe('no enrollment link');
    expect(protectedReasonForRow({ [GEN_CA_READ.detail]: 'Recently Withdrawn (Switched/Cancelled)' }, ABSENT_FIELD)).toBe('');
    expect(protectedReasonForRow({ [GEN_CA_READ.detail]: 'Regular', [GEN_CA_READ.enrollment]: [ENR_ID(9)] }, ABSENT_FIELD, new Set([ENR_ID(9)]))).toBe('enrollment has a planning problem');
    expect(protectedReasonForRow({ [GEN_CA_READ.detail]: 'Regular', [GEN_CA_READ.enrollment]: [ENR_ID(1)], fldDemoLNqCAbFPfl: 1 }, ABSENT_FIELD)).toBe('protected formula');
    expect(protectedReasonForRow({ [GEN_CA_READ.detail]: 'Regular', [GEN_CA_READ.enrollment]: [ENR_ID(1)] }, ABSENT_FIELD)).toBe('');
  });
});

describe('buildRollingAttendanceReport', () => {
  it('computes 3-week creates, closures, pauses, protected rows, Revision 2 cleanup candidates, and per-class spots (SOP #8)', () => {
    const data = sampleDataset();
    const report = buildRollingAttendanceReport({
      today: TODAY,
      ...data,
      absentField: ABSENT_FIELD,
      calendarConfigured: false,
      generateFlagOn: false,
      taggedIgnored: 2,
    });

    expect(report.readOnly).toBe(true);
    expect(report.window).toEqual({ from: '2026-11-23', to: '2026-12-13', weeks: 3 });
    expect(report.counts.existingInWindow).toBe(5); // today's row excluded
    expect(report.counts.taggedIgnored).toBe(2);
    expect(report.counts.keptProtected).toBe(2); // ROW_ID(2) Make Up + ROW_ID(3) coach note
    expect(report.counts.keptUnchanged).toBe(1); // ROW_ID(1) exact match kept unchanged
    expect(report.counts.wouldTag).toBe(2); // ROW_ID(4) not in plan + ROW_ID(5) changed detail
    expect(report.keptSummary).toEqual({ 'detail Make Up': 1, 'coach note': 1 });
    expect(report.tagReasonSummary).toEqual({ 'not in plan': 1, 'changed: detail': 1 });

    // Warnings include unconfigured ICS calendar
    expect(report.warnings.some((w) => /MIMA_CLOSURES_ICS_URL/.test(w))).toBe(true);

    // Closures include Thanksgiving
    expect(report.closed).toEqual([{ date: '2026-11-26', title: 'Thanksgiving', scope: 'studio' }]);

    // Per-class spots: Monday has cap 2; activeSpotCount = 3 (KID 1 Active, KID 2 Active, KID 4 Paused spot held).
    // KID 3 (Cancelling Soon) and KID 7 (Coaching Staff) do NOT count toward fullness!
    const mon = report.classes.find((c) => c.id === MON)!;
    expect(mon.capacity).toBe(2);
    expect(mon.activeSpotCount).toBe(3);
    expect(mon.leavingCount).toBe(1);
    expect(mon.pausedCount).toBe(1);
    expect(mon.staffCount).toBe(1);
    expect(mon.openSpots).toBe(-1);
    expect(mon.overCapacityBy).toBe(1); // shown clearly, not an error
    expect(mon.pausedSkipCount).toBe(2); // KID 4 skipped 11-23 and 11-30; returns 12-07

    const thu = report.classes.find((c) => c.id === THU)!;
    expect(thu.capacity).toBe(6);
    expect(thu.activeSpotCount).toBe(2);
    expect(thu.openSpots).toBe(4);
    expect(thu.overCapacityBy).toBe(0);
    expect(thu.closedSkipCount).toBe(1); // Thanksgiving 11-26

    // Paused item for KID 4: skips 11-23 & 11-30, creates 12-07
    expect(report.paused).toHaveLength(1);
    expect(report.paused[0]).toMatchObject({
      studentName: 'Example Leilani',
      skippedDates: ['2026-11-23', '2026-11-30'],
      pauseEnds: '2026-12-07',
    });
    expect(report.creates.filter((c) => c.studentId === KID(4)).map((c) => c.date)).toEqual(['2026-12-07']);

    // Problem enrollment reported with resolved student name
    expect(report.problems).toEqual([
      expect.objectContaining({
        enrollmentId: ENR_ID(9),
        studentName: 'Example Withdrawn',
        why: 'needs exactly one student and one class',
      }),
    ]);

    // Session on Thanksgiving Thursday is present with closedTitle
    const thanksgivingSession = report.sessions.find((s) => s.date === '2026-11-26' && s.classId === THU);
    expect(thanksgivingSession?.closedTitle).toBe('Thanksgiving');

    // Session on Dec 7 Monday has KID 1, KID 2, KID 3 (Cancelling Soon - excluded from spotCount), KID 4 (returns from pause), KID 7 (Coach - excluded)
    const dec7Mon = report.sessions.find((s) => s.date === '2026-12-07' && s.classId === MON)!;
    expect(dec7Mon.expectedCount).toBe(5);
    expect(dec7Mon.spotCount).toBe(3); // KID 1, KID 2, KID 4 -> 3 / 2 = Over by 1
    expect(dec7Mon.leavingCount).toBe(1);
    expect(dec7Mon.staffCount).toBe(1);
    expect(dec7Mon.overCapacityBy).toBe(1);
  });

  it('warns when cleanup candidates exceed tag cap or plan problems exceed safety limit', () => {
    const data = sampleDataset();
    // Add 12 stale Recently Withdrawn rows to exceed MIN_TAG_CAP (10)
    for (let i = 10; i < 22; i++) {
      data.existingRows.push({
        id: ROW_ID(i),
        fields: { [GEN_CA.student]: [KID(8)], [GEN_CA.classLink]: [MON], [GEN_CA.date]: '2026-12-07', [GEN_CA.detail]: 'Recently Withdrawn (Switched/Cancelled)' },
      });
    }
    const report = buildRollingAttendanceReport({
      today: TODAY,
      ...data,
      absentField: ABSENT_FIELD,
      calendarConfigured: true,
    });
    expect(report.warnings.some((w) => /MIMA_CLOSURES_ICS_URL/.test(w))).toBe(false);
    expect(report.counts.overTagCap).toBe(true);
    expect(report.warnings.some((w) => /tag cap/.test(w))).toBe(true);
  });
});

const pinHash = hashPin('fx7284');
const fixtureEnv = {
  MIMA_ADMIN_APP: '1',
  AIRTABLE_PROFILE: 'test',
  SESSION_SECRET: 'FAKE_SESSION_SECRET_'.repeat(3),
  AIRTABLE_PAT: 'patFAKEfixture.fake',
  MIMA_STUDIO_PIN_HASH: pinHash,
  MIMA_COACH_PIN_HASH: pinHash,
  MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee:Admin:Renee,milo:Coach:Milo,office:Office:Sample',
  MIMA_REVIEWER_GABE_PIN_HASH: pinHash,
  MIMA_REVIEWER_RENEE_PIN_HASH: pinHash,
  MIMA_REVIEWER_MILO_PIN_HASH: pinHash,
  MIMA_REVIEWER_OFFICE_PIN_HASH: pinHash,
};

function setupHandler(overrides: NodeJS.ProcessEnv = {}, clientOverrides: Partial<RollingAttendanceClient> = {}) {
  const env = { ...fixtureEnv, ...overrides };
  const cfg = loadSecureConfig(env);
  const data = sampleDataset();
  const client: RollingAttendanceClient = {
    adminClasses: vi.fn(async () => ({ complete: true, records: data.classes })),
    generatorEnrollments: vi.fn(async () => ({ complete: true, records: data.enrollments })),
    rowsBetween: vi.fn(async () => ({ complete: true, records: data.existingRows, tagged: 1 })),
    studentNames: vi.fn(async () => data.students),
    ...clientOverrides,
  };
  const fetchImpl = vi.fn(async () => { throw new Error('No outbound network calls allowed in test'); });
  const store = memoryStore();
  const handle = createRollingAttendanceHandler({ env, store, fetchImpl, now: () => NOW, client });
  const token = (role: string, sub?: string, at = NOW) => signSession({ role, sub, gymId: cfg.gymId, now: at }, cfg.secret).token;
  const headers = {
    Authorization: `Bearer ${token('device')}`,
    'X-Coach-Token': token('coach'),
    'X-Reviewer-Token': token('reviewer', 'gabe'),
  };
  const request = (path = 'rolling-attendance', init: RequestInit = {}) => handle(
    new Request(`https://mima.example/admin-api/${path}`, { ...init, headers: { ...headers, ...init.headers } }),
  );
  return { request, token, client, fetchImpl, store };
}

describe('Admin rolling attendance handler (/admin-api/rolling-attendance)', () => {
  it('enforces auth, GET-only, no query string, HTTPS/origin, and returns no-store', async () => {
    const { request, token, client, fetchImpl, store } = setupHandler();
    for (const path of ['rolling-attendance', 'rolling-attendance/status']) {
      for (const [headers, expected] of [
        [{ Authorization: '' }, 401],
        [{ 'X-Coach-Token': '' }, 403],
        [{ 'X-Reviewer-Token': '' }, 403],
        [{ 'X-Reviewer-Token': token('reviewer', 'office') }, 403],
        [{ 'X-Reviewer-Token': token('reviewer', 'gabe', NOW - 31 * 60_000) }, 403],
      ] as [Record<string, string>, number][]) {
        expect((await request(path, { headers })).status).toBe(expected);
      }
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await request(path, { method });
        expect(res.status).toBe(405);
        expect(res.headers.get('cache-control')).toBe('no-store');
      }
      expect((await request(`${path}?week=1`)).status).toBe(400);
      expect((await request(path, { headers: { Origin: 'https://outside.example' } })).status).toBe(403);
      expect((await request(path, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(403);
    }
    expect((await request('rolling-attendance/unknown')).status).toBe(404);
    await store.set('coach-pins-v1', { coaches: { gabe: { disabled: true } } });
    expect((await request()).status).toBe(403);
    expect(client.generatorEnrollments).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('returns 404 and skips Airtable reads when MIMA_ROLLING_ATTENDANCE is off or profile is production (LIVE)', async () => {
    for (const env of [{ MIMA_ROLLING_ATTENDANCE: '0' }, { AIRTABLE_PROFILE: 'production' }]) {
      const { request, client } = setupHandler(env);
      const status = await request('rolling-attendance/status');
      expect(status.status).toBe(200);
      expect(await status.json()).toEqual({ enabled: false });
      const dataRes = await request('rolling-attendance');
      expect(dataRes.status).toBe(404);
      expect(client.generatorEnrollments).not.toHaveBeenCalled();
    }
  });

  it('reads report once (cached 60s), never requests attendance_code, and never leaks secrets or contact info', async () => {
    const { request, client } = setupHandler();
    const first = await request();
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    const bodyText = await first.text();
    expect(bodyText).not.toContain('patFAKEfixture');
    expect(bodyText).not.toContain('FAKE_SESSION_SECRET');
    expect(bodyText).not.toContain(pinHash);
    const parsed = JSON.parse(bodyText);
    expect(parsed.readOnly).toBe(true);
    expect(parsed.window).toEqual({ from: '2026-11-23', to: '2026-12-13', weeks: 3 });

    // Second call uses cache (no duplicate Airtable reads)
    const second = await request();
    expect(second.status).toBe(200);
    expect(client.generatorEnrollments).toHaveBeenCalledTimes(1);
    expect(client.rowsBetween).toHaveBeenCalledTimes(1);
    const requestedFields = vi.mocked(client.rowsBetween).mock.calls[0][2];
    expect(requestedFields).not.toContain('fldDemoDlyHcBZZkA'); // never attendance_code
  });

  it('returns 503 with generic error when Airtable read is incomplete', async () => {
    const { request } = setupHandler({}, {
      rowsBetween: vi.fn(async () => ({ complete: false, records: [] })),
    });
    const res = await request();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'admin_request_failed' });
  });

  it('createRollingAttendanceReader skips studentNames when no student ids exist', async () => {
    const client: RollingAttendanceClient = {
      adminClasses: vi.fn(async () => ({ complete: true, records: [] })),
      generatorEnrollments: vi.fn(async () => ({ complete: true, records: [] })),
      rowsBetween: vi.fn(async () => ({ complete: true, records: [] })),
      studentNames: vi.fn(async () => []),
    };
    const read = createRollingAttendanceReader(client, { absentField: ABSENT_FIELD });
    const report = await read(TODAY);
    expect(client.studentNames).not.toHaveBeenCalled();
    expect(report.warnings.some((w) => /No planned rows/.test(w))).toBe(true);
  });
});
