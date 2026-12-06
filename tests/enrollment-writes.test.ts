import { describe, expect, it, vi } from 'vitest';
import { randomInt, randomBytes } from 'node:crypto';
import { ENROLL_ALLOWED_STATUSES, ENROLL_FIELDS as F, ENROLL_STATUS as S, countsEnrollmentSpot, enrollmentFullness, enrollmentWritesEnabled, isEnrollmentWriteBody } from '../server/enrollmentRules.mjs';
import { createEnrollmentWriteRoutes, type EnrollmentDataAdapter } from '../server/enrollmentWrites.mjs';
import { createEnrollmentMockAdapter } from '../src/api/mock/enrollmentWrites';
import type { EnrollmentCommand, EnrollmentRecord } from '../src/api/enrollmentWrites';
import { enrollmentStatusFixture } from './enrollment-status.fixture';
// @ts-expect-error existing plain JavaScript transport
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error existing plain JavaScript handler
import { createSecureHandler, loadSecureConfig, memoryStore, hashPin, signSession } from '../server/secure.mjs';

const STUDENT = 'recDemoSEATCbMNds';
const CLASS = 'recDemoixXtlpeFhy';
const ENROLLMENT = 'recDemoLCVepbUxbz';
const NOW = Date.parse('2026-11-23T20:00:00Z');
const classRecord = { id: CLASS, day: 'Monday', capacity: 1 };
// Ephemeral test confirmation, never a fixture value or a log field.
const confirmation = () => String(randomInt(10 ** 3, 10 ** 4));
const record = (status = S.enrolled): EnrollmentRecord => ({ id: ENROLLMENT, fields: {
  [F.student]: [STUDENT], [F.classLink]: [CLASS], [F.status]: status, [F.firstDay]: '2026-11-02', [F.defaultDetail]: 'Regular',
} });
function setup(status = S.enrolled, extra: { actor?: { r: string; s?: string }; enabled?: boolean; now?: () => number } = {}) {
  const confirmPin = vi.fn(async (pin: string) => pin.length > 0);
  const api = createEnrollmentMockAdapter({ fields: F, records: [record(status)], classes: [classRecord], studentIds: [STUDENT, 'recDemozlAHLGvIOC'], confirmPin, now: () => NOW, ...extra });
  return { api, confirmPin };
}
const commands: EnrollmentCommand[] = [
  { action: 'add', studentId: 'recDemozlAHLGvIOC', classId: CLASS, kind: 'enrolled', firstDay: '2026-11-23' },
  { action: 'remove', enrollmentId: ENROLLMENT, lastDay: '2026-11-23', reason: 'not-continuing' },
  { action: 'status', enrollmentId: ENROLLMENT, status: 'cancelling', lastDay: '2026-11-30' },
  { action: 'pause', enrollmentId: ENROLLMENT, pauseStart: '2026-11-23', pauseEnd: '2026-12-07', holdSpot: true },
  { action: 'enroll', enrollmentId: ENROLLMENT, firstDay: '2026-11-23' },
  { action: 'trial-outcome', enrollmentId: ENROLLMENT, outcome: 'not-continuing' },
  { action: 'undo', logId: 'original_request' },
];

describe('P2 access and flag boundaries', () => {
  it.each(commands)('refuses non-admin on $action before confirmation or mutation', async (command) => {
    for (const actor of [{ r: 'coach', s: 'gabe' }, { r: 'admin', s: 'milo' }, { r: 'admin' }, { r: 'admin', s: 'renee_impersonator_other' }]) {
      const { api, confirmPin } = setup(S.enrolled, { actor });
      expect((await api.write(command, 'nonadmin_request', confirmation())).status).toBe(403);
      expect(confirmPin).not.toHaveBeenCalled();
      expect(api.records()).toEqual([record()]);
    }
  });
  it.each(commands)('flag off returns 404 on $action', async (command) => {
    const { api, confirmPin } = setup(S.enrolled, { enabled: false });
    expect((await api.write(command, 'disabled_request', confirmation())).status).toBe(404);
    expect((await api.log('disabled_request')).status).toBe(404);
    expect(confirmPin).not.toHaveBeenCalled();
  });
  it('defaults on only for the current TEST base, and cannot be enabled on LIVE or the retired TEST base', () => {
    expect(enrollmentWritesEnabled()).toBe(true);
    expect(enrollmentWritesEnabled({ MIMA_FLAG_DEFAULTS: '0' })).toBe(false);
    for (const flag of ['0', 'off', 'false']) expect(enrollmentWritesEnabled({ MIMA_ENROLL_WRITES: flag })).toBe(false);
    expect(enrollmentWritesEnabled({ MIMA_ENROLL_WRITES: '1' }, 'production', 'appDemohSDeqkOvhL')).toBe(false);
    expect(enrollmentWritesEnabled({ MIMA_ENROLL_WRITES: '1' }, 'test', 'appDemoXfbXttQwuX')).toBe(false);
  });
  it('needs a fresh confirmation for each write and undo', async () => {
    const { api, confirmPin } = setup();
    expect((await api.write(commands[2], 'missing_confirm', '')).status).toBe(403);
    expect((await api.write(commands[2], 'status_request', confirmation())).status).toBe(200);
    expect((await api.write({ action: 'undo', logId: 'status_request' }, 'undo_request', '')).status).toBe(403);
    expect(confirmPin).toHaveBeenCalledTimes(3);
  });
});

describe('P2 writes, logging and undo', () => {
  it.each(['gabe', 'renee', 'renee_v'])('logs before/after under verified actor %s and restores within ten minutes', async (s) => {
    const { api } = setup(S.enrolled, { actor: { r: 'admin', s } });
    const changed = await api.write(commands[2], 'status_request', confirmation());
    expect(changed.status).toBe(200);
    expect(changed.body.entry).toMatchObject({ actor: s, before: { [F.status]: S.enrolled, [F.lastDay]: null }, after: { [F.status]: S.cancelling, [F.lastDay]: '2026-11-30' }, result: 'applied' });
    expect(changed.body.fullness?.count).toBe(0);
    expect(JSON.stringify((await api.log('status_request')).body)).not.toContain('"pin"');
    const undo = await api.write({ action: 'undo', logId: 'status_request' }, 'undo_request', confirmation());
    expect(undo.status).toBe(200);
    expect(api.records()[0].fields).toMatchObject({ [F.status]: S.enrolled, [F.lastDay]: null });
    expect(undo.body.entry).toMatchObject({ action: 'undo', undoOf: 'status_request', result: 'applied' });
  });
  it('undo restores the documented legacy Enrolled option without allowing it as a new status', async () => {
    const { api } = setup('Enrolled');
    expect((await api.write(commands[2], 'legacy_status', confirmation())).status).toBe(200);
    expect((await api.write({ action: 'undo', logId: 'legacy_status' }, 'legacy_undo', confirmation())).status).toBe(200);
    expect(api.records()[0].fields[F.status]).toBe('Enrolled');
    expect(isEnrollmentWriteBody({ fields: { [F.status]: 'Enrolled' }, typecast: false })).toBe(false);
  });
  it('allows overcapacity and undoes a create without deleting the record', async () => {
    const { api } = setup();
    const result = await api.write(commands[0], 'add_request', confirmation());
    expect(result.status).toBe(200);
    expect(result.body.fullness).toMatchObject({ count: 2, capacity: 1, overCapacity: true, available: -1, label: '2/1' });
    expect((await api.write(commands[0], 'add_request', confirmation())).body.duplicate).toBe(true);
    const undo = await api.write({ action: 'undo', logId: 'add_request' }, 'undo_add_request', confirmation());
    expect(undo.status).toBe(200);
    expect(api.records()).toHaveLength(2);
    expect(api.records().find((r) => r.id === result.body.entry?.enrollmentId)?.fields[F.status]).toBe(S.previous);
  });
  it('waitlists with no held spot, then promotes to enrolled', async () => {
    const { api } = setup(S.waitlist);
    expect((await api.write(commands[4], 'promote_request', confirmation())).status).toBe(200);
    expect(api.records()[0].fields[F.status]).toBe(S.enrolled);
    const added = await api.write({ action: 'add', studentId: 'recDemozlAHLGvIOC', classId: CLASS, kind: 'waitlist', firstDay: '2026-11-23' }, 'waitlist_request', confirmation());
    expect(added.status).toBe(200);
    expect(added.body.fullness?.count).toBe(1);
  });
  it('pause dates are the last class before and first class back; held/released affect fullness', async () => {
    for (const holdSpot of [true, false]) {
      const { api } = setup();
      const result = await api.write({ action: 'pause', enrollmentId: ENROLLMENT, pauseStart: '2026-11-23', pauseEnd: '2026-12-07', holdSpot }, 'pause_request', confirmation());
      expect(result.status).toBe(200);
      expect(result.body.fullness?.count).toBe(holdSpot ? 1 : 0);
    }
  });
  it('sets the exact removal automation option and keeps the enrollment', async () => {
    const { api } = setup();
    expect((await api.write(commands[1], 'remove_request', confirmation())).status).toBe(200);
    expect(api.records()).toHaveLength(1);
    expect(api.records()[0].fields[F.status]).toBe(S.remove);
  });
  it('clears only a trial, retaining the record and suppressing future generation', async () => {
    const { api } = setup(S.trial);
    expect((await api.write(commands[5], 'trial_request', confirmation())).status).toBe(200);
    expect(api.records()[0].fields).toMatchObject({ [F.status]: S.previous, [F.defaultDetail]: 'Chose Not To Enroll' });
    expect((await setup().api.write(commands[5], 'not_trial_request', confirmation())).status).toBe(400);
  });
  it('rejects duplicate enrollment, wrong weekdays, impossible dates and future immediate removal', async () => {
    const { api } = setup();
    expect((await api.write({ action: 'add', studentId: STUDENT, classId: CLASS, kind: 'enrolled', firstDay: '2026-11-23' }, 'duplicate_request', confirmation())).status).toBe(409);
    for (const lastDay of ['2026-11-24', '2026-02-30']) expect((await api.write({ action: 'remove', enrollmentId: ENROLLMENT, lastDay, reason: 'other' }, `invalid_${lastDay}`, confirmation())).status).toBe(400);
    expect((await api.write({ action: 'remove', enrollmentId: ENROLLMENT, lastDay: '2026-11-30', reason: 'other' }, 'future_request', confirmation())).body.error).toBe('use_soon_status');
  });
  it('undo refuses a later edit or expired window', async () => {
    let time = NOW;
    const { api } = setup(S.enrolled, { now: () => time });
    await api.write(commands[2], 'first_status', confirmation());
    await api.write({ action: 'status', enrollmentId: ENROLLMENT, status: 'switching', lastDay: '2026-12-07' }, 'later_status', confirmation());
    expect((await api.write({ action: 'undo', logId: 'first_status' }, 'undo_conflict', confirmation())).body.error).toBe('changed_since');
    time += 600_001;
    expect((await api.write({ action: 'undo', logId: 'later_status' }, 'undo_expired', confirmation())).body.error).toBe('undo_expired');
  });
});

describe('P2 durable boundary', () => {
  function boundary() {
    const data = new Map<string, unknown>();
    let current = record();
    const adapter: EnrollmentDataAdapter = {
      listEnrollments: async () => ({ records: [current], complete: true }), getEnrollment: async () => structuredClone(current),
      classRecord: async () => classRecord, studentExists: async () => true,
      createEnrollment: vi.fn(async () => record()),
      patchEnrollment: vi.fn(async (_id, fields) => {
        expect([...data.values()]).toEqual(expect.arrayContaining([expect.objectContaining({ result: 'pending', before: expect.any(Object), after: fields })]));
        current = { ...current, fields: { ...current.fields, ...fields } };
        return structuredClone(current);
      }),
    };
    const store = { get: vi.fn(async (k: string) => structuredClone(data.get(k))), set: vi.fn(async (k: string, v: unknown) => { data.set(k, structuredClone(v)); }) };
    const route = createEnrollmentWriteRoutes({ enrollWrites: true, profile: 'test', baseId: 'appDemoQQnVtsJJwI' }, { adapter, store, now: () => NOW, confirmPin: async () => true });
    const request = (body: object) => route({ method: 'POST', path: `/api/enrollments/${ENROLLMENT}/status`, actor: { r: 'admin', s: 'gabe' }, body: { requestId: 'boundary_request', pin: confirmation(), status: 'cancelling', lastDay: '2026-11-30', ...body } });
    return { adapter, store, data, request };
  }
  it('persists pending before writing, then applied after, and serializes duplicate requests', async () => {
    const b = boundary();
    const results = await Promise.all([b.request({}), b.request({})]);
    expect(results.map(([status]) => status)).toEqual([200, 200]);
    expect(b.adapter.patchEnrollment).toHaveBeenCalledTimes(1);
    expect([...b.data.values()][0]).toMatchObject({ result: 'applied' });
  });
  it('a log failure prevents mutation', async () => {
    const b = boundary();
    b.store.set.mockRejectedValueOnce(new Error('storage_unavailable'));
    expect((await b.request({}))[0]).toBe(503);
    expect(b.adapter.patchEnrollment).not.toHaveBeenCalled();
  });
  it('uncertain upstream writes cannot be replayed', async () => {
    const b = boundary();
    vi.mocked(b.adapter.patchEnrollment).mockRejectedValueOnce(new Error('timeout'));
    expect((await b.request({}))[0]).toBe(502);
    expect((await b.request({}))[0]).toBe(409);
    expect(b.adapter.patchEnrollment).toHaveBeenCalledTimes(1);
  });
  it('rejects arbitrary status values and extra fields', async () => {
    const b = boundary();
    expect((await b.request({ status: 'invented_option' }))[0]).toBe(400);
    expect((await b.request({ typecast: true }))[0]).toBe(400);
    expect(b.adapter.patchEnrollment).not.toHaveBeenCalled();
  });
});

describe('P2 fullness and transport allowlist', () => {
  it.each(enrollmentStatusFixture)('counts $status = $counts', ({ status, counts }) => expect(countsEnrollmentSpot(status)).toBe(counts));
  it('fixture includes every allowed write status; leaving statuses never count even before their last day', () => {
    for (const status of ENROLL_ALLOWED_STATUSES) expect(enrollmentStatusFixture.some((r) => r.status === status)).toBe(true);
    expect(enrollmentFullness(enrollmentStatusFixture.map((r) => ({ status: r.status, lastDay: '2027-01-04' })), 1, '2026-11-23').count).toBe(enrollmentStatusFixture.filter((r) => r.counts).length);
    expect(enrollmentFullness([{ status: S.enrolled, lastDay: '2026-11-16' }], 17, '2026-11-23').count).toBe(0);
    expect(enrollmentFullness(Array.from({ length: 18 }, () => ({ status: S.enrolled })), 17, '2026-11-23')).toMatchObject({ label: '18/17', overCapacity: true, available: -1 });
  });
  it('never permits typecast or arbitrary field/status writes', () => {
    expect(isEnrollmentWriteBody({ fields: { [F.status]: S.enrolled }, typecast: true })).toBe(false);
    expect(isEnrollmentWriteBody({ fields: { invented: true }, typecast: false })).toBe(false);
    expect(isEnrollmentWriteBody({ fields: { [F.status]: 'invented' }, typecast: false })).toBe(false);
  });
  it('transport refuses LIVE even if cfg is constructed with the flag on, without fetching', async () => {
    const fetchImpl = vi.fn();
    const client = createAirtableClient({ enrollWrites: true, profile: 'production', baseId: 'appDemohSDeqkOvhL', rps: 4 }, { fetchImpl });
    await expect(client.createEnrollment({ [F.status]: S.enrolled, [F.student]: [STUDENT], [F.classLink]: [CLASS] })).rejects.toMatchObject({ status: 403 });
    await expect(client.patchEnrollment(ENROLLMENT, { [F.status]: S.previous })).rejects.toMatchObject({ status: 403 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});


it('secure handler dispatch requires both the device session and a named, active admin session', async () => {
  const pin = confirmation();
  const secret = randomBytes(48).toString('hex');
  const cfg = loadSecureConfig({
    AIRTABLE_PAT: `pat${randomBytes(48).toString('hex')}`, SESSION_SECRET: secret,
    MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', MIMA_ENROLL_WRITES: '1',
    MIMA_STUDIO_PIN_HASH: hashPin(confirmation()), MIMA_COACH_PIN_HASH: hashPin(confirmation()), MIMA_ADMIN_PIN_HASH: hashPin(confirmation()),
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,milo:Coach:Milo',
    MIMA_REVIEWER_GABE_PIN_HASH: hashPin(pin), MIMA_REVIEWER_MILO_PIN_HASH: hashPin(pin),
  });
  let current = record();
  const client = {
    fields: {}, getEnrollment: async () => structuredClone(current),
    classRecord: async () => classRecord, listEnrollments: async () => ({ records: [current], complete: true }),
    patchEnrollment: vi.fn(async (_id: string, fields: Record<string, unknown>) => {
      current = { ...current, fields: { ...current.fields, ...fields } };
      return structuredClone(current);
    }),
  };
  const handle = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
  const signed = (role: string, sub?: string) => signSession({ role, sub, gymId: cfg.gymId, now: NOW, tz: cfg.timezone }, secret).token;
  const request = (coach?: string, device = true, value = pin) => handle(new Request(`http://x.test/api/enrollments/${ENROLLMENT}/status`, {
    method: 'POST', headers: { Origin: 'http://x.test', 'Content-Type': 'application/json',
      ...(device ? { Authorization: `Bearer ${signed('device')}` } : {}), ...(coach ? { 'X-Coach-Token': coach } : {}) },
    body: JSON.stringify({ requestId: 'handler_status', status: 'cancelling', lastDay: '2026-11-30', pin: value }),
  }));
  expect((await request(signed('admin', 'gabe'), false)).status).toBe(401);
  expect((await request()).status).toBe(403);
  expect((await request(signed('admin'))).status).toBe(403);
  expect((await request(signed('admin', 'milo'))).status).toBe(403);
  expect((await request(signed('coach', 'gabe'))).status).toBe(403);
  expect((await request(signed('admin', 'gabe'), true, '')).status).toBe(403);
  expect(client.patchEnrollment).not.toHaveBeenCalled();
  expect((await request(signed('admin', 'gabe'))).status).toBe(200);
  expect(client.patchEnrollment).toHaveBeenCalledTimes(1);
  const off = createSecureHandler(Object.create(cfg, { enrollWrites: { value: false } }), { client, store: memoryStore(), now: () => NOW });
  expect((await off(new Request(`http://x.test/api/enrollments/${ENROLLMENT}/status`, {
    method: 'POST', headers: { Origin: 'http://x.test', 'Content-Type': 'application/json' }, body: '{}',
  }))).status).toBe(404);
});

it('TEST transport emits only guarded POST/PATCH enrollment requests, with typecast off', async () => {
  const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    expect(body.typecast).toBe(false);
    expect(Object.keys(body.fields).every((key) => Object.values(F).includes(key))).toBe(true);
    return new Response(JSON.stringify({ id: ENROLLMENT, fields: body.fields }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const client = createAirtableClient({ enrollWrites: true, profile: 'test', baseId: 'appDemoQQnVtsJJwI', rps: 4, pat: randomBytes(48).toString('hex') }, { fetchImpl, limiter: async (fn: () => Promise<unknown>) => fn() });
  await client.createEnrollment({ [F.status]: S.enrolled, [F.student]: [STUDENT], [F.classLink]: [CLASS] });
  await client.patchEnrollment(ENROLLMENT, { [F.status]: S.remove });
  expect(fetchImpl.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'PATCH']);
  await expect(client.patchEnrollment(ENROLLMENT, { [F.status]: 'invented' })).rejects.toMatchObject({ status: 403 });
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
