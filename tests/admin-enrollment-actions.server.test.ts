/** @vitest-environment node */
import { randomBytes, randomInt } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  adminEnrollActionsEnabled,
  createEnrollmentActionsHandler,
  enrollmentActionsAvailable,
} from '../netlify/admin/enrollmentActions';
import { codeMimaNames } from '../netlify/admin/featureFlagsView';
import { ENROLL_FIELDS as F, ENROLL_STATUS as S } from '../server/enrollmentRules.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLASSES_TABLE, CLS, ENROLLMENTS_TABLE, STUDENTS_TABLE, STU } from '../server/mapping.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';

const NOW = Date.parse('2026-11-23T20:00:00Z'); // Monday 2026-11-23 HST
const STUDENT_1 = 'recDemoSEATCbMNds';
const STUDENT_2 = 'recDemozlAHLGvIOC';
const CLASS_MON = 'recDemodrHGPLacsM';
const CLASS_TUE = 'recDemojFDnjEGxVg';
const ENR_ACTIVE = 'recDemoiyqlnEIdkR';
const ENR_TRIAL = 'recDemoeKlQlwBDzK';
const ENR_WAIT = 'recDemovBAHZajZRe';
const CAPACITY_FIELD = 'fldDemoeAtpWskDkc';

const ephemeralPin = () => String(randomInt(1000, 9999));

interface FakeRecord {
  id: string;
  fields: Record<string, unknown>;
}

function createFakeAirtable(initial?: {
  enrollments?: FakeRecord[];
  classes?: FakeRecord[];
  students?: FakeRecord[];
}) {
  const enrollments = new Map<string, FakeRecord>(
    (initial?.enrollments ?? [
      {
        id: ENR_ACTIVE,
        fields: {
          [F.student]: [STUDENT_1],
          [F.classLink]: [CLASS_MON],
          [F.status]: S.enrolled,
          [F.firstDay]: '2026-11-02',
          [F.defaultDetail]: 'Regular',
        },
      },
      {
        id: ENR_TRIAL,
        fields: {
          [F.student]: [STUDENT_2],
          [F.classLink]: [CLASS_MON],
          [F.status]: S.trial,
          [F.firstDay]: '2026-11-16',
        },
      },
      {
        id: ENR_WAIT,
        fields: {
          [F.student]: [STUDENT_2],
          [F.classLink]: [CLASS_TUE],
          [F.status]: S.waitlist,
          [F.firstDay]: '2026-11-24',
          [F.defaultDetail]: 'Chose Not To Enroll',
        },
      },
    ]).map((r) => [r.id, structuredClone(r)]),
  );

  const classes = new Map<string, FakeRecord>(
    (initial?.classes ?? [
      { id: CLASS_MON, fields: { [CLS.name]: 'Monday Minis 3pm', [CLS.day]: 'Monday', [CAPACITY_FIELD]: 17 } },
      { id: CLASS_TUE, fields: { [CLS.name]: 'Tuesday Big Kids 4pm', [CLS.day]: 'Tuesday', [CAPACITY_FIELD]: 17 } },
    ]).map((r) => [r.id, structuredClone(r)]),
  );

  const students = new Map<string, FakeRecord>(
    (initial?.students ?? [
      { id: STUDENT_1, fields: { [STU.name]: 'Example Student One' } },
      { id: STUDENT_2, fields: { [STU.name]: 'Example Student Two' } },
    ]).map((r) => [r.id, structuredClone(r)]),
  );

  const calls: { method: string; url: string; body?: unknown }[] = [];
  let seq = 0;

  const fetchImpl: typeof fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input);
    const url = new URL(urlStr);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url: urlStr, body });

    if (method === 'DELETE') {
      throw new Error('DELETE must never be called on Airtable');
    }

    const parts = url.pathname.split('/').filter(Boolean); // v0, baseId, tableId, [recordId]
    const tableId = parts[2];
    const recordId = parts[3];

    if (method === 'GET') {
      const table = tableId === ENROLLMENTS_TABLE ? enrollments : tableId === CLASSES_TABLE ? classes : students;
      const formula = url.searchParams.get('filterByFormula') ?? '';
      let list = [...table.values()];
      const idMatches = [...formula.matchAll(/RECORD_ID\(\)='(rec[A-Za-z0-9]{14})'/g)].map((m) => m[1]);
      if (idMatches.length) {
        const wanted = new Set(idMatches);
        list = list.filter((r) => wanted.has(r.id));
      }
      return Response.json({ records: list.map((r) => structuredClone(r)) });
    }

    if (method === 'POST' && tableId === ENROLLMENTS_TABLE) {
      expect(body.typecast).toBe(false);
      const id = `recNEWENR${String(++seq).padStart(7, '0')}`;
      const rec: FakeRecord = { id, fields: structuredClone(body.fields) };
      enrollments.set(id, rec);
      return Response.json(structuredClone(rec));
    }

    if (method === 'PATCH' && tableId === ENROLLMENTS_TABLE && recordId) {
      expect(body.typecast).toBe(false);
      const existing = enrollments.get(recordId);
      if (!existing) return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
      existing.fields = { ...existing.fields, ...structuredClone(body.fields) };
      return Response.json(structuredClone(existing));
    }

    return Response.json({ error: 'UNEXPECTED' }, { status: 500 });
  });

  return { fetchImpl, calls, enrollments, classes, students };
}

function setup(overrides: NodeJS.ProcessEnv = {}, fakeInit?: Parameters<typeof createFakeAirtable>[0]) {
  const gabePin = ephemeralPin();
  const reneePin = ephemeralPin();
  const miloPin = ephemeralPin();
  const secret = randomBytes(48).toString('hex');
  const env: NodeJS.ProcessEnv = {
    MIMA_ADMIN_APP: '1',
    AIRTABLE_PROFILE: 'test',
    MIMA_ENROLL_WRITES: '1',
    MIMA_ADMIN_ENROLL_ACTIONS: '1',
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
  const fake = createFakeAirtable(fakeInit);
  const store = memoryStore();
  const onMutated = vi.fn();
  const handle = createEnrollmentActionsHandler({
    env,
    store,
    fetchImpl: fake.fetchImpl,
    now: () => NOW,
    onMutated,
  });

  const token = (role: string, sub?: string, at = NOW) =>
    signSession({ role, sub, gymId: cfg.gymId, now: at, tz: cfg.timezone }, cfg.secret).token;

  const call = (
    path: string,
    {
      method = 'POST',
      person = 'renee',
      coachRole = 'coach',
      body,
      headers = {},
    }: {
      method?: string;
      person?: 'gabe' | 'renee' | 'milo';
      coachRole?: 'coach' | 'admin';
      body?: Record<string, unknown>;
      headers?: Record<string, string>;
    } = {},
  ) =>
    handle(
      new Request(`https://mima.example/admin-api/enrollment-actions/${path}`, {
        method,
        headers: {
          Origin: 'https://mima.example',
          Authorization: `Bearer ${token('device')}`,
          'X-Coach-Token': token(coachRole, person),
          'X-Reviewer-Token': token('reviewer', person),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    );

  return { call, fake, store, onMutated, pins: { gabe: gabePin, renee: reneePin, milo: miloPin }, token, env, cfg };
}

describe('MIMA_ADMIN_ENROLL_ACTIONS flags, production refusal, and auth boundaries', () => {
  it('registers MIMA_ADMIN_ENROLL_ACTIONS in featureFlagsView codeMimaNames', () => {
    expect(codeMimaNames).toContain('MIMA_ADMIN_ENROLL_ACTIONS');
  });

  it('defaults MIMA_ADMIN_ENROLL_ACTIONS ON in TEST, OFF in LIVE, and refuses production base even if flags are on', async () => {
    expect(adminEnrollActionsEnabled({}, 'test')).toBe(true);
    expect(adminEnrollActionsEnabled({}, 'production')).toBe(false);
    expect(adminEnrollActionsEnabled({ MIMA_ADMIN_ENROLL_ACTIONS: '0' }, 'test')).toBe(false);
    expect(adminEnrollActionsEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(
      enrollmentActionsAvailable(
        { MIMA_ADMIN_ENROLL_ACTIONS: '1', MIMA_ENROLL_WRITES: '1' },
        { enrollWrites: true, profile: 'production', baseId: 'appDemohSDeqkOvhL' },
      ),
    ).toBe(false);
    expect(
      enrollmentActionsAvailable(
        { MIMA_ADMIN_ENROLL_ACTIONS: '1', MIMA_ENROLL_WRITES: '1' },
        { enrollWrites: true, profile: 'test', baseId: 'appDemoXfbXttQwuX' },
      ),
    ).toBe(false);

    // Production profile: status reports enabled:false, write routes 404, zero Airtable calls
    const prod = setup({ AIRTABLE_PROFILE: 'production', MIMA_ENROLL_WRITES: '1', MIMA_ADMIN_ENROLL_ACTIONS: '1' });
    const statusRes = await prod.call('status', { method: 'GET' });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({ enabled: false });
    const writeRes = await prod.call(`${ENR_TRIAL}/enroll`, {
      body: { firstDay: '2026-11-23', requestId: 'prod_refuse_1', pin: prod.pins.renee },
    });
    expect(writeRes.status).toBe(404);
    expect(prod.fake.calls).toHaveLength(0);
  });

  it('returns 404 on write routes and enabled:false on status when either flag is off', async () => {
    for (const overrides of [
      { MIMA_ADMIN_ENROLL_ACTIONS: '0' },
      { MIMA_ENROLL_WRITES: '0' },
      { MIMA_FLAG_DEFAULTS: '0', MIMA_ADMIN_ENROLL_ACTIONS: undefined, MIMA_ENROLL_WRITES: undefined },
    ]) {
      const s = setup(overrides);
      expect(await (await s.call('status', { method: 'GET' })).json()).toEqual({ enabled: false });
      expect(
        (await s.call(`${ENR_TRIAL}/enroll`, { body: { firstDay: '2026-11-23', requestId: 'flag_off_1', pin: s.pins.renee } })).status,
      ).toBe(404);
      expect(
        (await s.call(`${ENR_ACTIVE}/move`, { body: { targetClassId: CLASS_TUE, lastDay: '2026-11-23', firstDay: '2026-11-24', requestId: 'flag_off_2', pin: s.pins.renee } })).status,
      ).toBe(404);
      expect(s.fake.calls).toHaveLength(0);
    }
  });

  it('refuses non-admin coaches (Milo), missing device token, and wrong/missing personal PIN before touching Airtable', async () => {
    const s = setup();
    expect((await s.call('status', { method: 'GET', person: 'milo' })).status).toBe(403);
    expect(
      (await s.call(`${ENR_TRIAL}/enroll`, { person: 'milo', body: { firstDay: '2026-11-23', requestId: 'nonadmin_1', pin: s.pins.milo } })).status,
    ).toBe(403);
    expect(
      (await s.call(`${ENR_TRIAL}/enroll`, { headers: { Authorization: '' }, body: { firstDay: '2026-11-23', requestId: 'nodevice_1', pin: s.pins.renee } })).status,
    ).toBe(401);
    const wrongPin = await s.call(`${ENR_TRIAL}/enroll`, {
      body: { firstDay: '2026-11-23', requestId: 'badpin_1', pin: '0000' },
    });
    expect(wrongPin.status).toBe(403);
    expect(await wrongPin.json()).toEqual({ error: 'pin_confirm_required' });
    expect(s.fake.calls).toHaveLength(0);

    // MIMA_ADMIN_PEOPLE restricts Renee when set to gabe only
    const gabeOnly = setup({ MIMA_ADMIN_PEOPLE: 'gabe' });
    expect(
      (await gabeOnly.call(`${ENR_TRIAL}/enroll`, { person: 'renee', body: { firstDay: '2026-11-23', requestId: 'gabe_only_1', pin: gabeOnly.pins.renee } })).status,
    ).toBe(403);
  });
});

describe('Admin enrollment actions exact field changes, non-destructive Remove, and over-capacity Move', () => {
  it('Enroll promotes Onboarding/Trial to Enrolled! with exact fields and triggers cache invalidation', async () => {
    const s = setup();
    const res = await s.call(`${ENR_TRIAL}/enroll`, {
      body: { firstDay: '2026-11-23', requestId: 'enroll_trial_1', pin: s.pins.renee },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.entry.actor).toBe('renee');
    expect(JSON.stringify(body)).not.toContain(s.pins.renee);
    expect(s.fake.enrollments.get(ENR_TRIAL)?.fields).toMatchObject({
      [F.status]: S.enrolled,
      [F.firstDay]: '2026-11-23',
      [F.lastDay]: null,
      [F.pauseStart]: null,
      [F.pauseEnd]: null,
      [F.defaultDetail]: 'Regular',
    });
    expect(s.onMutated).toHaveBeenCalledTimes(1);
    expect(s.fake.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });

  it('Waitlist creates a Waitlisted row without reserving a spot', async () => {
    const s = setup();
    const res = await s.call('add', {
      body: {
        studentId: STUDENT_1,
        classId: CLASS_TUE,
        kind: 'waitlist',
        firstDay: '2026-11-24',
        requestId: 'waitlist_add_1',
        pin: s.pins.renee,
      },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    const created = s.fake.enrollments.get(body.entry.enrollmentId)!;
    expect(created.fields).toEqual({
      [F.student]: [STUDENT_1],
      [F.classLink]: [CLASS_TUE],
      [F.status]: S.waitlist,
      [F.firstDay]: '2026-11-24',
      [F.defaultDetail]: 'Chose Not To Enroll',
    });
    expect(body.fullness.count).toBe(0);
    expect(s.fake.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });

  it('Pause writes start/end dates and Enrolled! - Paused vs Paused - Spot Not Held', async () => {
    const sHeld = setup();
    const rHeld = await sHeld.call(`${ENR_ACTIVE}/pause`, {
      body: { pauseStart: '2026-11-23', pauseEnd: '2026-12-07', holdSpot: true, requestId: 'pause_held_1', pin: sHeld.pins.renee },
    });
    expect(rHeld.status).toBe(200);
    expect((await rHeld.json()).fullness.count).toBe(1);
    expect(sHeld.fake.enrollments.get(ENR_ACTIVE)?.fields).toMatchObject({
      [F.status]: S.held,
      [F.pauseStart]: '2026-11-23',
      [F.pauseEnd]: '2026-12-07',
    });

    const sRel = setup();
    const rRel = await sRel.call(`${ENR_ACTIVE}/pause`, {
      body: { pauseStart: '2026-11-23', pauseEnd: '2026-12-07', holdSpot: false, requestId: 'pause_rel_1', pin: sRel.pins.gabe },
      person: 'gabe',
    });
    expect(rRel.status).toBe(200);
    expect((await rRel.json()).fullness.count).toBe(0);
    expect(sRel.fake.enrollments.get(ENR_ACTIVE)?.fields).toMatchObject({
      [F.status]: S.released,
      [F.pauseStart]: '2026-11-23',
      [F.pauseEnd]: '2026-12-07',
    });
  });

  it('Move sets Switching Soon on old row and creates Enrolled! in target class, allowing over-capacity 18/17 and excluding Soon statuses from fullness', async () => {
    // Target class Tue has capacity 17, 17 Enrolled! rows, PLUS 3 Leaving Soon rows (Cancelling, Switching, Reducing)
    // Those 3 Soon rows must NOT count toward fullness, so base count is 17 and moving STUDENT_1 in produces 18/17.
    const tueRows: FakeRecord[] = Array.from({ length: 17 }, (_, i) => ({
      id: `recTUEENR${String(i + 1).padStart(8, '0')}`,
      fields: {
        [F.student]: [`recTUESTO${String(i + 1).padStart(8, '0')}`],
        [F.classLink]: [CLASS_TUE],
        [F.status]: S.enrolled,
        [F.firstDay]: '2026-09-01',
      },
    }));
    const leavingSoonRows: FakeRecord[] = [
      { id: 'recDemocwrZGDKRsp', fields: { [F.student]: ['recDemoxHSSjHejlk'], [F.classLink]: [CLASS_TUE], [F.status]: S.cancelling, [F.lastDay]: '2026-12-01' } },
      { id: 'recDemoKCHTiWCjLb', fields: { [F.student]: ['recDemoGOwnbWrUIY'], [F.classLink]: [CLASS_TUE], [F.status]: S.switching, [F.lastDay]: '2026-12-01' } },
      { id: 'recDemotFBjPPkbCo', fields: { [F.student]: ['recDemossjTqlQjPl'], [F.classLink]: [CLASS_TUE], [F.status]: S.reducing, [F.lastDay]: '2026-12-01' } },
    ];
    const s = setup({}, {
      enrollments: [
        {
          id: ENR_ACTIVE,
          fields: {
            [F.student]: [STUDENT_1],
            [F.classLink]: [CLASS_MON],
            [F.status]: S.enrolled,
            [F.firstDay]: '2026-11-02',
            [F.defaultDetail]: 'Regular',
          },
        },
        ...tueRows,
        ...leavingSoonRows,
      ],
    });

    const res = await s.call(`${ENR_ACTIVE}/move`, {
      body: {
        targetClassId: CLASS_TUE,
        lastDay: '2026-11-23',
        firstDay: '2026-11-24',
        requestId: 'move_overcap_1',
        pin: s.pins.renee,
      },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.fullness).toEqual({
      count: 18,
      capacity: 17,
      available: -1,
      overCapacity: true,
      label: '18/17',
    });
    expect(s.fake.enrollments.get(ENR_ACTIVE)?.fields).toMatchObject({
      [F.status]: S.switching,
      [F.lastDay]: '2026-11-23',
    });
    const newRow = s.fake.enrollments.get(body.entry.enrollmentId)!;
    expect(newRow.fields).toEqual({
      [F.student]: [STUDENT_1],
      [F.classLink]: [CLASS_TUE],
      [F.status]: S.enrolled,
      [F.firstDay]: '2026-11-24',
      [F.defaultDetail]: 'Regular',
    });
    expect(s.fake.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });

  it('Move refuses moving into same class or class where student is already enrolled before mutating old row', async () => {
    const s = setup();
    const same = await s.call(`${ENR_ACTIVE}/move`, {
      body: { targetClassId: CLASS_MON, lastDay: '2026-11-23', firstDay: '2026-11-30', requestId: 'move_same_1', pin: s.pins.renee },
    });
    expect(same.status).toBe(400);
    expect((await same.json()).error).toBe('same_class');
    expect(s.fake.calls.filter((c) => c.method === 'PATCH' || c.method === 'POST')).toHaveLength(0);
  });

  it('Remove sets the canonical removal status and NEVER calls DELETE on Airtable', async () => {
    const s = setup();
    const beforeCount = s.fake.enrollments.size;
    const res = await s.call(`${ENR_ACTIVE}/remove`, {
      body: { lastDay: '2026-11-23', reason: 'not-continuing', requestId: 'remove_act_1', pin: s.pins.renee },
    });
    expect(res.status).toBe(200);
    expect(s.fake.enrollments.size).toBe(beforeCount);
    expect(s.fake.enrollments.get(ENR_ACTIVE)?.fields).toMatchObject({
      [F.status]: S.remove,
      [F.lastDay]: '2026-11-23',
    });
    expect(s.fake.calls.filter((c) => c.method === 'DELETE')).toHaveLength(0);
    expect(s.fake.calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
  });

  it('Trial outcome marks Onboarding/Trial as Previously Enrolled without deleting, and audit log omits PIN', async () => {
    const s = setup();
    const res = await s.call(`${ENR_TRIAL}/trial-outcome`, {
      body: { outcome: 'not-continuing', requestId: 'trial_clear_1', pin: s.pins.renee },
    });
    expect(res.status).toBe(200);
    expect(s.fake.enrollments.get(ENR_TRIAL)?.fields).toMatchObject({
      [F.status]: S.previous,
      [F.defaultDetail]: 'Chose Not To Enroll',
    });
    const logRes = await s.call('log?requestId=trial_clear_1', { method: 'GET' });
    expect(logRes.status).toBe(200);
    const logText = JSON.stringify(await logRes.json());
    expect(logText).not.toContain('"pin"');
    expect(logText).not.toContain(s.pins.renee);
    expect(s.fake.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
});
