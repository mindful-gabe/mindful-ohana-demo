/** @vitest-environment node */
import { randomBytes, randomInt } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  buildBreakSignals,
  buildPausePreview,
  createPauseStudentHandler,
  pauseStudentEnabled,
  pauseStudentWriteAllowed,
  type PauseStudentReadClient,
  type PauseStudentWriteAdapter,
} from '../netlify/admin/pauseStudent';
import { codeMimaNames } from '../netlify/admin/featureFlagsView';
import { ENROLL_FIELDS } from '../server/enrollmentRules.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { PROFILES } from '../server/config.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, HIDE_DETAIL, SF, fieldsFor } from '../server/mapping.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { OFFICE_STU } from '../server/office.mjs';
// @ts-expect-error existing schema module is plain JavaScript
import { ENROLLMENT_DATA_FIELDS } from '../netlify/admin/dataViewFields.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';

const NOW = Date.parse('2026-11-23T20:00:00Z'); // Monday 2026-11-23 HST
const TODAY = '2026-11-23';
const STUDENT_1 = 'recDemoSEATCbMNds';
const STUDENT_2 = 'recDemozlAHLGvIOC';
const STUDENT_3 = 'recDemoSGxzrICBKE';
const STUDENT_4 = 'recDemoeGsDJJpILC';
const STUDENT_LINK = 'fldDemoTYEQJkdOCx';
const CLASS_MON = 'recDemodrHGPLacsM';
const CLASS_WED = 'recDemoiovjrVuYGy';
const ENR_MON = 'recDemoMHBcFndxpT';
const ENR_WED = 'recDemowGMwaDrzgr';
const ENR_S2 = 'recDemoNybeHgrQqD';
const ENR_S3 = 'recDemoRYNkGBUbmO';
const ENR_S4 = 'recDemoKVSEAvofOi';
const ROW_1 = 'recDemonupldbGYip';
const ROW_2 = 'recDemoRlepuSBcxx';
const ROW_3 = 'recDemotSqyuqyRCW';
const ROW_MARKED = 'recDemoUYCZXQVrWJ';
const ROW_HIDDEN = 'recDemoENPQWChejQ';
const ROW_TAGGED = 'recDemoVhXOOiAogT';
const ROW_PAST = 'recDemoVfRcHHQeDV';
const TAG_FIELD = 'fldDemoZHoykdiCNX';
const ABSENT_FIELD = 'fldTESTabsent0001';
const F = fieldsFor(ABSENT_FIELD);

const ephemeralPin = () => String(randomInt(1000, 9999));

function baseWorld() {
  const classes = [
    { id: CLASS_MON, fields: { [CLS.name]: 'Mon 4:00 PM Samurai Squad', [CLS.day]: 'Monday', [CLS.active]: 'Active: Current' } },
    { id: CLASS_WED, fields: { [CLS.name]: 'Wed 4:00 PM Samurai Squad', [CLS.day]: 'Wednesday', [CLS.active]: 'Active: Current' } },
  ];
  const enrollments: { id: string; fields: Record<string, unknown> }[] = [
    {
      id: ENR_MON,
      fields: {
        [STUDENT_LINK]: [STUDENT_1],
        [ENR.classLink]: [CLASS_MON],
        [ENR.status]: 'Enrolled!',
        [ENR.firstDay]: '2026-09-01',
        [ENROLLMENT_DATA_FIELDS.pauseStart]: null,
        [ENROLLMENT_DATA_FIELDS.pauseEnd]: null,
      },
    },
    {
      id: ENR_WED,
      fields: {
        [STUDENT_LINK]: [STUDENT_1],
        [ENR.classLink]: [CLASS_WED],
        [ENR.status]: 'Enrolled!',
        [ENR.firstDay]: '2026-09-01',
        [ENROLLMENT_DATA_FIELDS.pauseStart]: null,
        [ENROLLMENT_DATA_FIELDS.pauseEnd]: null,
      },
    },
    {
      id: ENR_S2,
      fields: {
        [STUDENT_LINK]: [STUDENT_2],
        [ENR.classLink]: [CLASS_MON],
        [ENR.status]: 'Enrolled!',
        [ENR.firstDay]: '2026-09-01',
      },
    },
    {
      id: ENR_S3,
      fields: {
        [STUDENT_LINK]: [STUDENT_3],
        [ENR.classLink]: [CLASS_MON],
        [ENR.status]: 'Enrolled! - Paused',
        [ENR.firstDay]: '2026-09-01',
        [ENROLLMENT_DATA_FIELDS.pauseStart]: '2026-11-18',
        [ENROLLMENT_DATA_FIELDS.pauseEnd]: '2026-12-02',
      },
    },
    {
      id: ENR_S4,
      fields: {
        [STUDENT_LINK]: [STUDENT_4],
        [ENR.classLink]: [CLASS_MON],
        [ENR.status]: 'Enrolled!',
        [ENR.firstDay]: '2026-09-01',
      },
    },
  ];
  const students = [
    {
      id: STUDENT_1,
      fields: {
        [SF.name]: 'Example Student One',
        [OFFICE_STU.actionNeeded]: 'Mom asked for a break starting 11/18; call 202-555-0144 or test@example.invalid',
        [OFFICE_STU.actionNeededBy]: '2026-11-23',
      },
    },
    {
      id: STUDENT_2,
      fields: {
        [SF.name]: 'Example Student Two',
        [OFFICE_STU.actionNeeded]: 'Check uniform size',
        [OFFICE_STU.commNote]: 'Family taking a vacation in late November',
      },
    },
    {
      id: STUDENT_3,
      fields: {
        [SF.name]: 'Example Already Paused',
        [OFFICE_STU.actionNeeded]: 'On break until Dec 2',
      },
    },
    {
      id: STUDENT_4,
      fields: {
        [SF.name]: 'Example Untaken Only',
        [OFFICE_STU.commNote]: 'Mentioned a trip next month',
      },
    },
  ];
  const attendanceRows: { id: string; fields: Record<string, unknown> }[] = [
    {
      id: ROW_1,
      fields: {
        [F.date]: '2026-11-23',
        [F.student]: [STUDENT_1],
        [F.classLink]: [CLASS_MON],
        [F.enrollment]: [ENR_MON],
        [F.detail]: 'Regular',
        [F.present]: false,
        [F.absent]: false,
      },
    },
    {
      id: ROW_2,
      fields: {
        [F.date]: '2026-11-25',
        [F.student]: [STUDENT_1],
        [F.classLink]: [CLASS_WED],
        [F.enrollment]: [ENR_WED],
        [F.detail]: 'Regular',
        [F.present]: false,
        [F.absent]: false,
      },
    },
    {
      id: ROW_3,
      fields: {
        [F.date]: '2026-11-30',
        [F.student]: [STUDENT_1],
        [F.classLink]: [CLASS_MON],
        [F.enrollment]: [ENR_MON],
        [F.detail]: 'Regular',
        [F.present]: false,
        [F.absent]: false,
      },
    },
    {
      id: ROW_MARKED,
      fields: {
        [F.date]: '2026-11-20',
        [F.student]: [STUDENT_1],
        [F.classLink]: [CLASS_WED],
        [F.enrollment]: [ENR_WED],
        [F.detail]: 'Regular',
        [F.present]: true,
        [F.absent]: false,
      },
    },
    {
      id: ROW_HIDDEN,
      fields: {
        [F.date]: '2026-11-27',
        [F.student]: [STUDENT_1],
        [F.classLink]: [CLASS_WED],
        [F.enrollment]: [ENR_WED],
        [F.detail]: HIDE_DETAIL,
        [F.present]: false,
        [F.absent]: false,
      },
    },
    {
      id: ROW_TAGGED,
      fields: {
        [F.date]: '2026-11-24',
        [F.student]: [STUDENT_1],
        [F.classLink]: [CLASS_MON],
        [F.enrollment]: [ENR_MON],
        [F.detail]: 'Regular',
        [TAG_FIELD]: true,
      },
    },
    {
      id: ROW_PAST,
      fields: {
        [F.date]: '2026-11-19',
        [F.student]: [STUDENT_1],
        [F.classLink]: [CLASS_MON],
        [F.enrollment]: [ENR_MON],
        [F.detail]: 'Regular',
        [F.present]: false,
        [F.absent]: false,
      },
    },
    // Student 2: 2 marked Absent rows in a row (for Signal A2)
    {
      id: 'recDemoMcqcoklyWA',
      fields: {
        [F.date]: '2026-11-16',
        [F.student]: [STUDENT_2],
        [F.classLink]: [CLASS_MON],
        [F.enrollment]: [ENR_S2],
        [F.detail]: 'Regular',
        [F.present]: false,
        [F.absent]: true,
      },
    },
    {
      id: 'recDemoaOALWfIMdH',
      fields: {
        [F.date]: '2026-11-23',
        [F.student]: [STUDENT_2],
        [F.classLink]: [CLASS_MON],
        [F.enrollment]: [ENR_S2],
        [F.detail]: 'Regular',
        [F.present]: false,
        [F.absent]: true,
      },
    },
    // Student 4: 2 UNTAKEN sessions (neither present nor absent) — must NOT count as misses!
    {
      id: 'recDemopdVMDfbmiF',
      fields: {
        [F.date]: '2026-11-16',
        [F.student]: [STUDENT_4],
        [F.classLink]: [CLASS_MON],
        [F.enrollment]: [ENR_S4],
        [F.detail]: 'Regular',
        [F.present]: false,
        [F.absent]: false,
      },
    },
    {
      id: 'recDemoBYqAYDbfFf',
      fields: {
        [F.date]: '2026-11-23',
        [F.student]: [STUDENT_4],
        [F.classLink]: [CLASS_MON],
        [F.enrollment]: [ENR_S4],
        [F.detail]: 'Regular',
        [F.present]: false,
        [F.absent]: false,
      },
    },
  ];
  return { classes, enrollments, students, attendanceRows };
}

function setup(overrides: NodeJS.ProcessEnv = {}, nowRef: { current: number } = { current: NOW }) {
  const gabePin = ephemeralPin();
  const reneePin = ephemeralPin();
  const miloPin = ephemeralPin();
  const secret = randomBytes(48).toString('hex');
  const env: NodeJS.ProcessEnv = {
    MIMA_ADMIN_APP: '1',
    AIRTABLE_PROFILE: 'test',
    MIMA_ENROLL_WRITES: '1',
    MIMA_PAUSE_STUDENT: '1',
    MIMA_ADMIN_PEOPLE: 'gabe,renee',
    SESSION_SECRET: secret,
    AIRTABLE_PAT: `pat${randomBytes(40).toString('hex')}`,
    MIMA_STUDIO_PIN_HASH: hashPin(ephemeralPin()),
    MIMA_COACH_PIN_HASH: hashPin(ephemeralPin()),
    MIMA_ADMIN_PIN_HASH: hashPin(ephemeralPin()),
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee:Office:Renee,milo:Coach:Milo',
    MIMA_REVIEWER_GABE_PIN_HASH: hashPin(gabePin),
    MIMA_REVIEWER_RENEE_PIN_HASH: hashPin(reneePin),
    MIMA_REVIEWER_MILO_PIN_HASH: hashPin(miloPin),
    ...overrides,
  };
  const cfg = loadSecureConfig(env);
  const world = baseWorld();
  const cfgFields = fieldsFor(cfg.fields.absent);
  // Align absent field key in world rows to cfg.fields.absent
  for (const row of world.attendanceRows) {
    if (ABSENT_FIELD in row.fields && cfg.fields.absent !== ABSENT_FIELD) {
      row.fields[cfgFields.absent] = row.fields[ABSENT_FIELD];
      delete row.fields[ABSENT_FIELD];
    }
  }

  const readClient: PauseStudentReadClient = {
    adminClasses: vi.fn(async () => ({ complete: true, records: world.classes })),
    adminEnrollments: vi.fn(async () => ({ complete: true, records: world.enrollments })),
    adminStudents: vi.fn(async () => ({ complete: true, records: world.students })),
    studentRecord: vi.fn(async (id: string) => world.students.find((s) => s.id === id) ?? null),
    rowsBetween: vi.fn(async (from: string, to: string) => ({
      complete: true,
      records: world.attendanceRows.filter((r) => {
        const d = String(r.fields[cfgFields.date] ?? '');
        return d >= from && d <= to && r.fields[TAG_FIELD] !== true;
      }),
    })),
  };

  const enrollmentPatches: { id: string; fields: Record<string, unknown>; restore?: boolean }[] = [];
  const hiddenIds: string[] = [];
  const restoredDetails: { id: string; detail: string }[] = [];

  const writeAdapter: PauseStudentWriteAdapter = {
    patchEnrollment: vi.fn(async (id, fields, opts) => {
      enrollmentPatches.push({ id, fields, restore: opts?.restore });
      const rec = world.enrollments.find((e) => e.id === id);
      if (rec) Object.assign(rec.fields, fields);
      return rec;
    }),
    hideAttendance: vi.fn(async (id) => {
      hiddenIds.push(id);
      const rec = world.attendanceRows.find((r) => r.id === id);
      if (rec) rec.fields[cfgFields.detail] = HIDE_DETAIL;
      return rec;
    }),
    restoreAttendanceDetail: vi.fn(async (id, detail) => {
      restoredDetails.push({ id, detail });
      const rec = world.attendanceRows.find((r) => r.id === id);
      if (rec) rec.fields[cfgFields.detail] = detail;
      return rec;
    }),
  };

  const store = memoryStore();
  const onMutated = vi.fn();
  const handle = createPauseStudentHandler({
    env,
    store,
    readClient,
    writeAdapter,
    now: () => nowRef.current,
    onMutated,
  });

  const token = (role: string, sub?: string, at = nowRef.current) =>
    signSession({ role, sub, gymId: cfg.gymId, now: at, tz: cfg.timezone }, cfg.secret).token;

  const call = (
    path: string,
    {
      method = 'GET',
      person = 'renee',
      body,
      headers = {},
    }: {
      method?: string;
      person?: 'gabe' | 'renee' | 'milo';
      body?: Record<string, unknown>;
      headers?: Record<string, string>;
    } = {},
  ) =>
    handle(
      new Request(`https://mima.example/admin-api/pause-student${path}`, {
        method,
        headers: {
          Origin: 'https://mima.example',
          Authorization: `Bearer ${token('device')}`,
          'X-Coach-Token': token('coach', person),
          'X-Reviewer-Token': token('reviewer', person),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  return {
    cfg,
    world,
    readClient,
    writeAdapter,
    enrollmentPatches,
    hiddenIds,
    restoredDetails,
    onMutated,
    call,
    gabePin,
    reneePin,
    miloPin,
  };
}

describe('MIMA_PAUSE_STUDENT flag & TEST-only write scope', () => {
  it('defaults ON in TEST, OFF in LIVE, respects explicit overrides and MIMA_FLAG_DEFAULTS=0', () => {
    expect(codeMimaNames).toContain('MIMA_PAUSE_STUDENT');
    expect(pauseStudentEnabled({}, 'test')).toBe(true);
    for (const profile of ['production', '', 'unknown']) {
      expect(pauseStudentEnabled({}, profile)).toBe(false);
    }
    for (const val of ['0', 'off', 'false', ' OFF ']) {
      expect(pauseStudentEnabled({ MIMA_PAUSE_STUDENT: val }, 'test')).toBe(false);
    }
    for (const val of ['1', 'on', 'true']) {
      expect(pauseStudentEnabled({ MIMA_PAUSE_STUDENT: val, MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(true);
    }
    expect(pauseStudentEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
  });

  it('refuses production and retired TEST bases for writes even when flags are explicitly ON', () => {
    expect(
      pauseStudentWriteAllowed({ MIMA_PAUSE_STUDENT: '1' }, { enrollWrites: true, profile: 'test', baseId: PROFILES.test.baseId }),
    ).toBe(true);
    expect(
      pauseStudentWriteAllowed({ MIMA_PAUSE_STUDENT: '1' }, { enrollWrites: true, profile: 'production', baseId: PROFILES.production.baseId }),
    ).toBe(false);
    expect(
      pauseStudentWriteAllowed({ MIMA_PAUSE_STUDENT: '1' }, { enrollWrites: true, profile: 'test', baseId: 'appDemoXfbXttQwuX' }),
    ).toBe(false);
  });
});

describe('Auth, flag-off behavior, and production write refusal', () => {
  it('returns { enabled: false, canWrite: false } on status and 404 on data/writes when flag is OFF', async () => {
    const s = setup({ MIMA_PAUSE_STUDENT: '0' });
    const statusRes = await s.call('/status');
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({ enabled: false, canWrite: false });
    expect((await s.call('/signals')).status).toBe(404);
    expect((await s.call(`/preview?student=${STUDENT_1}`)).status).toBe(404);
    expect((await s.call('', { method: 'POST', body: {} })).status).toBe(404);
    expect(s.readClient.adminStudents).not.toHaveBeenCalled();
  });

  it('rejects non-admin coaches (Milo), missing sessions, cross-site requests, and wrong methods', async () => {
    const s = setup();
    expect((await s.call('/status', { person: 'milo' })).status).toBe(403);
    expect((await s.call('/signals', { person: 'milo' })).status).toBe(403);
    expect((await s.call('/status', { headers: { Authorization: '' } })).status).toBe(401);
    expect((await s.call('/status', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(403);
    expect((await s.call('/signals', { method: 'POST' })).status).toBe(405);
    expect((await s.call('/preview?student=' + STUDENT_1 + '&extra=1')).status).toBe(400);
  });

  it('refuses POST apply and undo on production profile even if MIMA_PAUSE_STUDENT=1', async () => {
    const s = setup({ AIRTABLE_PROFILE: 'production', MIMA_PAUSE_STUDENT: '1', MIMA_ENROLL_WRITES: '1' });
    const statusRes = await s.call('/status');
    expect(await statusRes.json()).toEqual({ enabled: true, canWrite: false });

    const applyRes = await s.call('', {
      method: 'POST',
      body: {
        studentId: STUDENT_1,
        enrollmentIds: [ENR_MON],
        pauseStartsAfter: '2026-11-18',
        pauseEnds: '2026-12-02',
        pin: s.reneePin,
        requestId: 'req-prod-refused-1',
      },
    });
    expect(applyRes.status).toBe(403);
    expect((await applyRes.json()).error).toBe('pause_writes_test_only');
    expect(s.enrollmentPatches).toHaveLength(0);
    expect(s.hiddenIds).toHaveLength(0);

    const undoRes = await s.call('/undo', {
      method: 'POST',
      body: { requestId: 'req-prod-refused-1', pin: s.reneePin },
    });
    expect(undoRes.status).toBe(403);
  });
});

describe('Part 1: Pause preview, TEST-only write, over-cap check, idempotency, and Undo', () => {
  it('preview lists ONLY future unmarked rows in range, leaves marked/past/tagged rows alone, and includes billing reminder + draft text', async () => {
    const s = setup();
    const res = await s.call(`/preview?student=${STUDENT_1}&after=2026-11-18&until=2026-12-02`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.rowsToHide.map((r: { id: string }) => r.id)).toEqual([ROW_1, ROW_2, ROW_3]);
    expect(data.alreadyHiddenRows.map((r: { id: string }) => r.id)).toEqual([ROW_HIDDEN]);
    expect(data.markedRowsUntouched.map((r: { id: string }) => r.id)).toEqual([ROW_MARKED]);
    // Past unmarked ROW_PAST and CLEANUP-tagged ROW_TAGGED must not appear in rowsToHide
    expect(data.rowsToHide.some((r: { id: string }) => r.id === ROW_PAST || r.id === ROW_TAGGED)).toBe(false);
    expect(data.overCap).toBe(false);
    expect(data.summary).toContain('Example Student One');
    expect(data.summary).toContain('Hides 3 rows');
    expect(data.billingReminder).toContain('Spark');
    expect(data.draftText).toContain('Example');
  });

  it('refuses inverted dates and pauses ending in the past', async () => {
    const s = setup();
    const inverted = await s.call(`/preview?student=${STUDENT_1}&after=2026-12-05&until=2026-12-02`);
    expect(inverted.status).toBe(400);
    expect((await inverted.json()).error).toBe('bad_dates');

    const past = await s.call(`/preview?student=${STUDENT_1}&after=2026-11-01&until=2026-11-20`);
    expect(past.status).toBe(400);
    expect((await past.json()).error).toBe('pause_in_past');
  });

  it('flags over-cap when >12 rows OR >8 weeks, refuses save without confirmOverCap, and allows save with confirmOverCap', async () => {
    const world = baseWorld();
    const manyRows = Array.from({ length: 13 }, (_, idx) => ({
      id: `recMANYROW00000${String(idx + 1).padStart(2, '0')}`,
      fields: {
        [F.date]: `2026-12-${String(idx + 1).padStart(2, '0')}`,
        [F.student]: [STUDENT_1],
        [F.classLink]: [CLASS_MON],
        [F.enrollment]: [ENR_MON],
        [F.detail]: 'Regular',
        [F.present]: false,
        [F.absent]: false,
      },
    }));
    const built = buildPausePreview({
      today: TODAY,
      student: world.students[0],
      enrollments: world.enrollments,
      classes: world.classes,
      attendanceRows: manyRows,
      after: '2026-11-23',
      until: '2027-02-15',
      canWrite: true,
      absentField: ABSENT_FIELD,
      taggedField: TAG_FIELD,
    });
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.preview.overCap).toBe(true);
      expect(built.preview.capReasons).toHaveLength(2);
    }

    const s = setup();
    const refused = await s.call('', {
      method: 'POST',
      body: {
        studentId: STUDENT_1,
        enrollmentIds: [ENR_MON, ENR_WED],
        pauseStartsAfter: '2026-11-23',
        pauseEnds: '2027-02-15',
        pin: s.reneePin,
        requestId: 'req-overcap-1',
      },
    });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe('over_cap_confirm_required');
    expect(s.enrollmentPatches).toHaveLength(0);

    const confirmed = await s.call('', {
      method: 'POST',
      body: {
        studentId: STUDENT_1,
        enrollmentIds: [ENR_MON, ENR_WED],
        pauseStartsAfter: '2026-11-23',
        pauseEnds: '2027-02-15',
        pin: s.reneePin,
        requestId: 'req-overcap-2',
        confirmOverCap: true,
      },
    });
    expect(confirmed.status).toBe(200);
    expect(s.enrollmentPatches).toHaveLength(2);
  });

  it('applies pause on TEST base with fresh PIN, is idempotent on repeat save, and Undo restores enrollment dates and attendance_detail', async () => {
    const nowRef = { current: NOW };
    const s = setup({}, nowRef);

    // Wrong PIN refused
    const badPin = await s.call('', {
      method: 'POST',
      body: {
        studentId: STUDENT_1,
        enrollmentIds: [ENR_MON, ENR_WED],
        pauseStartsAfter: '2026-11-18',
        pauseEnds: '2026-12-02',
        pin: '0000',
        requestId: 'req-pause-1',
      },
    });
    expect(badPin.status).toBe(403);
    expect(s.enrollmentPatches).toHaveLength(0);

    // Valid save
    const res = await s.call('', {
      method: 'POST',
      body: {
        studentId: STUDENT_1,
        enrollmentIds: [ENR_MON, ENR_WED],
        pauseStartsAfter: '2026-11-18',
        pauseEnds: '2026-12-02',
        pin: s.reneePin,
        requestId: 'req-pause-1',
      },
    });
    expect(res.status).toBe(200);
    const saved = await res.json();
    expect(saved.updatedEnrollments).toBe(2);
    expect(saved.hiddenRows).toBe(3);
    expect(saved.markedRowsUntouched).toBe(1);
    expect(s.hiddenIds).toEqual([ROW_1, ROW_2, ROW_3]);
    expect(s.enrollmentPatches[0].fields).toEqual({
      [ENROLL_FIELDS.pauseStart]: '2026-11-18',
      [ENROLL_FIELDS.pauseEnd]: '2026-12-02',
    });
    expect(s.onMutated).toHaveBeenCalledTimes(1);

    // Second save with same dates & new requestId is a clean no-op (idempotent)
    const repeat = await s.call('', {
      method: 'POST',
      body: {
        studentId: STUDENT_1,
        enrollmentIds: [ENR_MON, ENR_WED],
        pauseStartsAfter: '2026-11-18',
        pauseEnds: '2026-12-02',
        pin: s.reneePin,
        requestId: 'req-pause-2',
      },
    });
    expect(repeat.status).toBe(200);
    const repeatJson = await repeat.json();
    expect(repeatJson.updatedEnrollments).toBe(0);
    expect(repeatJson.skippedEnrollments).toBe(2);
    expect(repeatJson.hiddenRows).toBe(0);
    expect(s.hiddenIds).toEqual([ROW_1, ROW_2, ROW_3]);

    // Undo restores enrollment pause dates to null and attendance_detail back to Regular
    const undo = await s.call('/undo', {
      method: 'POST',
      body: { requestId: 'req-pause-1', pin: s.reneePin },
    });
    expect(undo.status).toBe(200);
    const undone = await undo.json();
    expect(undone.restoredEnrollments).toBe(2);
    expect(undone.restoredRows).toBe(3);
    expect(s.restoredDetails).toEqual([
      { id: ROW_1, detail: 'Regular' },
      { id: ROW_2, detail: 'Regular' },
      { id: ROW_3, detail: 'Regular' },
    ]);

    // Double undo is refused
    const undoAgain = await s.call('/undo', {
      method: 'POST',
      body: { requestId: 'req-pause-1', pin: s.reneePin },
    });
    expect(undoAgain.status).toBe(409);
    expect((await undoAgain.json()).error).toBe('already_undone');
  });
});

describe('Part 2 Signal A: Break asked for, no pause set', () => {
  it.each(['targeted', 'over limit', 'scan only'])('starts the %s student read before attendance resolves', async (strategy) => {
    const { readClient, call, world } = setup();
    const extraStudentIds = Array.from({ length: 501 }, (_, i) => `rec${String(i).padStart(14, '0')}`);
    const enrollments = [...world.enrollments, {
      id: 'ended',
      fields: {
        [STUDENT_LINK]: extraStudentIds,
        [ENR.status]: 'Enrolled!',
        [ENR.lastDay]: '2026-11-22',
      },
    }];
    if (strategy === 'over limit') {
      enrollments.push({
        id: 'active',
        fields: { [STUDENT_LINK]: extraStudentIds, [ENR.status]: 'Enrolled!' },
      });
    }
    const readByIds = vi.fn(async (ids: string[]) => world.students.filter(({ id }) => ids.includes(id)));
    if (strategy !== 'scan only') readClient.studentNames = readByIds;
    type Page = Awaited<ReturnType<PauseStudentReadClient['adminEnrollments']>>;
    let finishEnrollments!: (page: Page) => void;
    let finishAttendance!: (page: Page) => void;
    vi.mocked(readClient.adminEnrollments).mockReturnValue(new Promise((resolve) => { finishEnrollments = resolve; }));
    vi.mocked(readClient.rowsBetween).mockReturnValue(new Promise((resolve) => { finishAttendance = resolve; }));

    const response = call('/signals');
    try {
      if (strategy === 'scan only') {
        await vi.waitFor(() => expect(readClient.adminStudents).toHaveBeenCalledTimes(1));
      }
      finishEnrollments({ complete: true, records: enrollments });
      await vi.waitFor(() => {
        if (strategy === 'targeted') {
          expect(readByIds).toHaveBeenCalledExactlyOnceWith([STUDENT_1, STUDENT_2, STUDENT_4], expect.any(Array));
          expect(readClient.adminStudents).not.toHaveBeenCalled();
        } else {
          expect(readClient.adminStudents).toHaveBeenCalledTimes(1);
          expect(readByIds).not.toHaveBeenCalled();
        }
      });
    } finally {
      finishEnrollments({ complete: true, records: enrollments });
      finishAttendance({ complete: true, records: world.attendanceRows });
    }
    const result = await response;
    expect(result.status).toBe(200);
    expect((await result.json()).counts.total).toBe(2);
  });

  it('flags action_needed break keywords (redacting phones/emails) and 2+ marked absences + break note, excluding paused and untaken-only students', async () => {
    const world = baseWorld();
    const report = buildBreakSignals({
      today: TODAY,
      classes: world.classes,
      enrollments: world.enrollments,
      students: world.students,
      currentRows: world.attendanceRows,
      absentField: ABSENT_FIELD,
      taggedField: TAG_FIELD,
    });

    expect(report.counts).toEqual({ total: 2, actionNeeded: 1, missedAndNote: 1 });
    expect(report.items.map((item) => [item.studentId, item.reason])).toEqual([
      [STUDENT_1, 'action_needed'],
      [STUDENT_2, 'missed_and_note'],
    ]);
    // Phone and email redacted from snippet
    expect(report.items[0].snippet).toContain('[phone]');
    expect(report.items[0].snippet).toContain('[email]');
    expect(report.items[0].snippet).not.toContain('202-555-0144');
    expect(report.items[0].snippet).not.toContain('example.invalid');
    // Already-paused STUDENT_3 and untaken-only STUDENT_4 are excluded
    expect(report.items.some((item) => item.studentId === STUDENT_3 || item.studentId === STUDENT_4)).toBe(false);

    // Also verify HTTP route returns the same signal structure
    const s = setup();
    const res = await s.call('/signals');
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.counts.total).toBe(2);
  });
});
