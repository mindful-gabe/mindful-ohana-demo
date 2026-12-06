import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as shared from '../src/shared/enrollmentRules.mjs';
import * as server from '../server/enrollmentRules.mjs';
import { createEnrollmentWriteRoutes, type EnrollmentDataAdapter } from '../server/enrollmentWrites.mjs';
import { countsTowardSpots } from '../src/admin/enrollmentStatus';
import { createEnrollmentMockAdapter } from '../src/api/mock/enrollmentWrites';
import { enrollmentCommandRequest, type EnrollmentCommand, type EnrollmentRecord } from '../src/api/enrollmentWrites';
import { enrollmentStatusFixture } from './enrollment-status.fixture';

const F = server.ENROLL_FIELDS;
const S = shared.ENROLL_STATUS;
const STUDENT = 'recDemoSEATCbMNds';
const CLASS = 'recDemoixXtlpeFhy';
const ENROLLMENT = 'recDemoLCVepbUxbz';
const NOW = Date.parse('2026-11-23T20:00:00Z');
const cls = { id: CLASS, day: 'Monday', capacity: 0 };
const actor = { r: 'admin', s: 'renee' };
// No credential is required: this unit boundary injects a confirmation stub.
const confirmPin = async () => true;
const toServer = (fields: Record<string, unknown>) => Object.fromEntries(
  Object.entries(fields).map(([key, value]) => [F[key as keyof typeof F], value]),
);
function semantic(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(semantic);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [
    Object.entries(F).find(([, field]) => field === key)?.[0] ?? key, semantic(child),
  ]));
}
function pair(status: string) {
  const fields = { student: [STUDENT], classLink: [CLASS], status, firstDay: '2026-11-02', defaultDetail: 'Regular' };
  const mock = createEnrollmentMockAdapter({ records: [{ id: ENROLLMENT, fields }], classes: [cls], studentIds: [STUDENT], now: () => NOW, confirmPin });
  const records = new Map<string, EnrollmentRecord>([[ENROLLMENT, { id: ENROLLMENT, fields: toServer(fields) }]]);
  const logs = new Map<string, unknown>();
  let sequence = 0;
  const adapter: EnrollmentDataAdapter = {
    async listEnrollments() { return { records: structuredClone([...records.values()]), complete: true }; },
    async getEnrollment(id) { return structuredClone(records.get(id) ?? null); },
    async classRecord(id) { return id === CLASS ? cls : null; },
    async studentExists(id) { return id === STUDENT; },
    async createEnrollment(fields) {
      expect(server.isEnrollmentWriteBody({ fields, typecast: false }, { create: true })).toBe(true);
      const row = { id: `recMOCK${String(++sequence).padStart(10, '0')}`, fields: structuredClone(fields) };
      records.set(row.id, row);
      return structuredClone(row);
    },
    async patchEnrollment(id, fields, options) {
      expect(server.isEnrollmentWriteBody({ fields, typecast: false }, options)).toBe(true);
      const row = records.get(id);
      if (!row) throw new Error('not_found');
      row.fields = { ...row.fields, ...structuredClone(fields) };
      return structuredClone(row);
    },
  };
  const route = createEnrollmentWriteRoutes({ enrollWrites: true, profile: 'test', baseId: serverTestBase() }, {
    adapter, now: () => NOW, confirmPin,
    store: { async get(key) { return structuredClone(logs.get(key)); }, async set(key, value) { logs.set(key, structuredClone(value)); } },
  });
  return {
    mock, records,
    async write(command: EnrollmentCommand, requestId: string) {
      const request = enrollmentCommandRequest(command, requestId, '');
      const [status, body] = await route({ method: 'POST', ...request, actor });
      const result = await mock.write(command, requestId, '');
      expect(result).toEqual(semantic({ status, body }));
      expect(mock.records()).toEqual(semantic([...records.values()]));
      return result;
    },
    async log(requestId: string) {
      const [status, body] = await route({ method: 'GET', path: '/api/enrollments/log', query: new URLSearchParams({ requestId }), actor });
      expect(await mock.log(requestId)).toEqual(semantic({ status, body }));
    },
  };
}
// Keep server configuration in tests; the client dependency graph must never contain it.
function serverTestBase() { return 'appDemoQQnVtsJJwI'; }

describe('enrollment shared rules and client boundary', () => {
  it('server and Admin fullness use the same rules for every documented status', () => {
    expect(server.ENROLL_STATUS).toBe(shared.ENROLL_STATUS);
    expect(server.ENROLL_ALLOWED_STATUSES).toBe(shared.ENROLL_ALLOWED_STATUSES);
    expect(server.ENROLL_RESTORE_STATUSES).toBe(shared.ENROLL_RESTORE_STATUSES);
    expect(server.countsEnrollmentSpot).toBe(shared.countsEnrollmentSpot);
    expect(server.enrollmentFullness).toBe(shared.enrollmentFullness);
    expect(server.validEnrollmentDate).toBe(shared.validEnrollmentDate);
    for (const { status, counts } of enrollmentStatusFixture) {
      expect(countsTowardSpots(status)).toBe(counts);
    }
    for (const capacity of [null, -1, 0, 1, NaN, Infinity]) {
      const rows = [{ status: S.enrolled }, { status: S.enrolled, lastDay: '2026-11-22' }, { status: S.cancelling }];
      expect(server.enrollmentFullness(rows, capacity, '2026-11-23')).toEqual(shared.enrollmentFullness(rows, capacity, '2026-11-23'));
    }
  });

  it('validates mapped transport bodies identically, including legacy undo and unknown fields', () => {
    const cases = [
      { fields: { status: S.enrolled }, typecast: false, expected: true },
      { fields: { status: S.enrolled }, typecast: true, expected: false },
      { fields: { status: 'invented' }, typecast: false, expected: false },
      { fields: { status: 'Enrolled' }, typecast: false, expected: false },
      { fields: {}, typecast: false, expected: false },
    ];
    for (const { fields, typecast, expected } of cases) {
      expect(shared.isEnrollmentWriteBody({ fields, typecast })).toBe(expected);
      expect(server.isEnrollmentWriteBody({ fields: toServer(fields), typecast })).toBe(expected);
    }
    for (const options of [{ restore: true }, { create: true }, {}]) {
      const fields = { student: [STUDENT], classLink: [CLASS], status: 'Enrolled' };
      expect(server.isEnrollmentWriteBody({ fields: toServer(fields), typecast: false }, options))
        .toBe(shared.isEnrollmentWriteBody({ fields, typecast: false }, options));
    }
    expect(shared.isEnrollmentWriteBody({ fields: { unknown: true }, typecast: false })).toBe(false);
    expect(server.isEnrollmentWriteBody({ fields: { unknown: true }, typecast: false })).toBe(false);
    // Neither boundary accepts the other boundary's field names by accident.
    expect(shared.isEnrollmentWriteBody({ fields: { [F.status]: S.enrolled }, typecast: false })).toBe(false);
    expect(server.isEnrollmentWriteBody({ fields: { status: S.enrolled }, typecast: false })).toBe(false);
  });

  it('the mock and Admin status runtime graph stays inside src and contains no server configuration or Airtable IDs', () => {
    const visited = new Set<string>();
    function visit(file: string) {
      if (visited.has(file)) return;
      visited.add(file);
      expect(file.startsWith(path.resolve('src') + path.sep)).toBe(true);
      const source = fs.readFileSync(file, 'utf8');
      expect(source).not.toMatch(/\b(?:app|tbl|fld)[A-Za-z0-9]{14}\b|process\.env|import\.meta\.env|AIRTABLE_|SESSION_SECRET/);
      const imports = [...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
      for (const specifier of imports) {
        expect(specifier.startsWith('.')).toBe(true);
        const target = path.resolve(path.dirname(file), specifier);
        const resolved = [target, `${target}.ts`, `${target}.mjs`].find((candidate) => fs.existsSync(candidate));
        expect(resolved).toBeDefined();
        if (resolved) visit(resolved);
      }
    }
    visit(path.resolve('src/api/mock/enrollmentWrites.ts'));
    visit(path.resolve('src/admin/enrollmentStatus.ts'));
    expect(visited.has(path.resolve('src/shared/enrollmentRules.mjs'))).toBe(true);
    expect(visited.has(path.resolve('src/shared/enrollmentWrites.mjs'))).toBe(true);
  });
});

const scenarios: { status: string; command: EnrollmentCommand }[] = [
  { status: S.previous, command: { action: 'add', studentId: STUDENT, classId: CLASS, kind: 'enrolled', firstDay: '2026-11-23' } },
  { status: S.previous, command: { action: 'add', studentId: STUDENT, classId: CLASS, kind: 'waitlist', firstDay: '2026-11-23' } },
  { status: S.enrolled, command: { action: 'remove', enrollmentId: ENROLLMENT, lastDay: '2026-11-23', reason: 'other' } },
  ...(['cancelling', 'switching', 'reducing'] as const).map((status) => ({ status: S.enrolled, command: { action: 'status' as const, enrollmentId: ENROLLMENT, status, lastDay: '2026-11-30' } })),
  ...[true, false].map((holdSpot) => ({ status: S.enrolled, command: { action: 'pause' as const, enrollmentId: ENROLLMENT, pauseStart: '2026-11-23', pauseEnd: '2026-12-07', holdSpot } })),
  { status: S.waitlist, command: { action: 'enroll', enrollmentId: ENROLLMENT, firstDay: '2026-11-23' } },
  { status: S.trial, command: { action: 'trial-outcome', enrollmentId: ENROLLMENT, outcome: 'not-continuing' } },
];

describe('semantic mock and server route parity', () => {
  it.each(scenarios)('matches $command.action, retries, logs and undo from $status', async ({ status, command }) => {
    const p = pair(status);
    expect((await p.write(command, 'parity_request')).status).toBe(200);
    expect((await p.write(command, 'parity_request')).body.duplicate).toBe(true);
    await p.log('parity_request');
    expect((await p.write({ action: 'undo', logId: 'parity_request' }, 'parity_undo')).status).toBe(200);
    await p.log('parity_request');
    await p.log('parity_undo');
  });
  it('matches command validation and makes no changes on invalid input', async () => {
    for (const command of [
      { action: 'status', enrollmentId: ENROLLMENT, status: 'invented', lastDay: '2026-11-30' },
      { action: 'status', enrollmentId: ENROLLMENT, status: 'cancelling', lastDay: '2026-02-30' },
      { action: 'status', enrollmentId: ENROLLMENT, status: 'cancelling', lastDay: '2026-11-30', extra: true },
    ]) {
      const p = pair(S.enrolled);
      expect((await p.write(command as EnrollmentCommand, 'invalid_request')).status).toBe(400);
      expect(p.mock.records()[0].fields.status).toBe(S.enrolled);
    }
  });
});
