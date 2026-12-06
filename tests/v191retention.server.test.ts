// v1.9.1 server side: retention reads (READ only) and Office writes (P2, OFF by default).
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { compactEvents, retentionWindow } from '../server/retention.mjs';
// @ts-expect-error plain .mjs server module
import { OFFICE_WRITE_FIELD_IDS, officePatchFields, parseOfficeAction } from '../server/officeWrites.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';
import type { RetentionEnrollment, RetentionStudent } from '../src/api';

const NOW = Date.parse('2026-11-18T20:00:00Z'); // Wed 10 AM HST
const TODAY = '2026-11-18';
const S1 = 'recDemoMXgBIUFiFg';
const S2 = 'recDemoQFxnDGvLvc';
const S3 = 'recDemoRhoknOoBkn';
const CLS = 'recDemoMrGGgLEIUA';
const ENR = 'recDemowfnAFuyaBz';
const row = (id: string, sid: string, date: string, present: boolean, extra: Record<string, unknown> = {}) => ({
  id,
  fields: { fldDemoGnUMhzyagw: date, fldDemoRJZCnyniBR: present, fldDemoNGvSZjUkeG: [sid], fldDemovHFTpZsbKZ: [CLS], fldDemokhjzjzRaPH: [ENR], ...extra },
});
const ROWS = [
  row('recDemoiQCuIQTJTy', S1, '2026-11-16', true),
  row('recDemoEICuQgCfPX', S1, '2026-11-09', false, { fldDemoIDYovaNRnm: true }),
  row('recDemowkLdUxQLVu', S1, '2026-11-09', true, { fldDemokhjzjzRaPH: [] }), // same class + date: counts once, present wins
  row('recDemovRiUPMZKGM', S2, '2026-11-02', false),
  row('recDemoBegcmiraCC', S2, '2026-11-11', true, { fldDemorSfWeITcDx: 'Make Up', fldDemokhjzjzRaPH: [] }),
  row('recDemoYdABIvlwcv', S2, '2026-11-12', false, { fldDemorSfWeITcDx: 'Hidden by Coach' }),
  row('recDemoesuHMsiVbs', S3, '2026-11-16', false, { fldDemorSfWeITcDx: 'Enrolled! - Paused' }),
  row('recDemoxHOusOKsmt', S1, '2026-08-01', true), // outside window 0/1
];
const STUDENTS = [
  { id: S1, fields: { fldDemoanOklPBrtX: 'Lani Test', fldDemoGBkxrkzESK: 'Lani', fldDemoOpchgloHXk: ['active student'], fldDemohdbCjvlnYN: 'yes', fldDemoLJnijOUpbs: 'Female', fldDemovLBRBXUIwJ: '2026-09-01', fldDemoLYmoHsCiGR: ['White Belt, 2 Yellow Stripes'], fldDemoZTYAemPPRA: 'Old note', fldDemonUmkYYivIQ: ['recDemoORsGvYeFMY'] } },
  { id: S2, fields: { fldDemoanOklPBrtX: 'Kai Test', fldDemoGBkxrkzESK: 'Kai', fldDemoOpchgloHXk: ['active student'], fldDemohdbCjvlnYN: 'yes' } },
  { id: S3, fields: { fldDemoanOklPBrtX: 'Noa Test', fldDemoOpchgloHXk: ['active student'], fldDemohdbCjvlnYN: 'yes' } },
  { id: 'recDemoKRLgpddbvO', fields: { fldDemoanOklPBrtX: 'Old Prospect', fldDemoOpchgloHXk: ['active prospect'] } },
];
const ENROLLMENTS = [
  { id: ENR, fields: { fldDemoTYEQJkdOCx: [S1], fldDemoeFWHxbNLBq: [CLS], fldDemoqJSITiVjfF: 'Enrolled!' } },
  { id: 'recDemoDFwNraRkgD', fields: { fldDemoTYEQJkdOCx: [S3], fldDemoeFWHxbNLBq: [CLS], fldDemoqJSITiVjfF: 'Enrolled! - Paused', fldDemotrdkuiZBlE: '2026-11-01', fldDemoZTTxioMuvD: '2026-11-25' } },
  { id: 'recDemoSMgjxpSWEQ', fields: { fldDemoTYEQJkdOCx: [S2], fldDemoeFWHxbNLBq: [CLS], fldDemoqJSITiVjfF: 'Previously Enrolled' } },
];
const GUARDIANS = [{ id: 'recDemoORsGvYeFMY', fields: { fldDemoGuUXsqqGPT: 'Leah', fldDemobGQEKwlEMh: 'Test', fldDemoLGGfDkUdCu: '(808) 555-0181' } }];

function setup(env: Record<string, string> = {}, profile = 'test') {
  const e = { AIRTABLE_PAT: 'patFAKEunitTest191r.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...env };
  const cfg = loadSecureConfig(e);
  const fake = createFakeAirtable(cfg, { records: structuredClone(ROWS), tables: { tblDemoYbCKcAQWGf: structuredClone(STUDENTS), tblDemouxUHCNlnbX: structuredClone(ENROLLMENTS), tblDemoYzEzPfdHry: GUARDIANS } });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch });
  const store = memoryStore();
  const h = createSecureHandler(cfg, { client, store, now: () => NOW });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  const call = (path: string, coach?: string, method = 'GET', body?: unknown) =>
    h(
      new Request(`http://x.test${path}`, {
        method,
        headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(coach ? { 'X-Coach-Token': coach } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }),
      { ip: '4.4.4.4' },
    );
  return { call, tok, fake, store, cfg, client };
}

describe('§35 server: retention reads (READ only, coach or admin session)', () => {
  it('on for TEST, off for production unless MIMA_RETENTION=1; needs a coach/admin session; GET only', async () => {
    const s = setup();
    expect((await (await s.call('/api/office/status')).json()).retention).toBe(true);
    expect((await s.call('/api/retention/students')).status).toBe(403);
    expect((await s.call('/api/retention/students', s.tok('coach'))).status).toBe(200);
    expect((await s.call('/api/retention/students', s.tok('admin'))).status).toBe(200);
    expect((await s.call('/api/retention/students', s.tok('coach'), 'POST')).status).toBe(405);
    expect((await s.call('/api/retention/attendance?w=9', s.tok('coach'))).status).toBe(400);
    expect((await s.call('/api/retention/attendance', s.tok('coach'))).status).toBe(400);
    const p = setup({ MIMA_RETENTION: '0' }, 'production'); // v1.14.18: on by default, =0 turns it off
    expect((await p.call('/api/retention/students', p.tok('coach'))).status).toBe(404);
    const p1 = setup({ MIMA_RETENTION: '1' }, 'production');
    expect((await p1.call('/api/retention/students', p1.tok('coach'))).status).toBe(200);
    expect((await setup({ MIMA_RETENTION: '0' }).call('/api/retention/students', s.tok('coach'))).status).toBe(404);
  });
  it('active students + their current enrollments (pause dates); no phones; never attendance_code; only GETs', async () => {
    const s = setup();
    const j = await (await s.call('/api/retention/students', s.tok('coach'))).json();
    expect(j.students.map((x: RetentionStudent) => x.id).sort()).toEqual([S1, S2, S3]);
    expect(j.students.find((x: RetentionStudent) => x.id === S1)).toMatchObject({ firstName: 'Lani', lastPromotion: '2026-09-01', rank: 'White Belt, 2 Yellow Stripes' });
    expect(j.enrollments.map((x: RetentionEnrollment) => x.id).sort()).toEqual([ENR, 'recDemoDFwNraRkgD'].sort());
    expect(j.enrollments.find((x: RetentionEnrollment) => x.id === 'recDemoDFwNraRkgD')).toMatchObject({ paused: true, pauseEnd: '2026-11-25' });
    expect(JSON.stringify(j)).not.toContain('555-0181');
    const w0 = await (await s.call('/api/retention/attendance?w=0', s.tok('coach'))).json();
    expect(w0).toMatchObject({ w: 0, from: '2026-10-20', to: TODAY, presentOnly: false, complete: true });
    expect(w0.events[S1]).toEqual([
      ['2026-11-09', 'r', 1, 0, CLS],
      ['2026-11-16', 'r', 1, 0, CLS],
    ]);
    expect(w0.events[S2]).toEqual([
      ['2026-11-02', 'r', 0, 0, CLS],
      ['2026-11-11', 'm', 1, 0, CLS],
    ]); // hidden row left out
    expect(w0.events[S3]).toEqual([['2026-11-16', 'p', 0, 0, CLS]]);
    const calls = s.fake.calls as { method: string; url: string }[];
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(calls.some((c) => c.url.includes('fldDemoDlyHcBZZkA'))).toBe(false);
    const g = await (await s.call(`/api/retention/students/${S1}/guardians`, s.tok('coach'))).json();
    expect(g.guardians[0]).toMatchObject({ name: 'Leah Test', phone: '(808) 555-0181' });
  });
  it('windows: 0-1 every row, 2-5 Present rows only (for belt counts)', () => {
    expect(retentionWindow(TODAY, 1)).toMatchObject({ from: '2026-09-20', to: '2026-10-19', presentOnly: false });
    const w2 = retentionWindow(TODAY, 2);
    expect(w2).toMatchObject({ from: '2026-08-21', to: '2026-09-19', presentOnly: true });
    expect(w2.formula).toContain('{present_yes_no}');
    const F = { date: 'fldDemoGnUMhzyagw', present: 'fldDemoRJZCnyniBR', absent: 'fldDemoIDYovaNRnm', student: 'fldDemoNGvSZjUkeG', detail: 'fldDemorSfWeITcDx', classLink: 'fldDemovHFTpZsbKZ', enrollment: 'fldDemokhjzjzRaPH' };
    const ev = compactEvents([row('recDemoSrXiUDZLQp', S1, '2026-09-01', true), row('recDemoFmcvpcNhMU', S1, '2026-09-02', false)], F, w2);
    expect(ev[S1]).toEqual([['2026-09-01', 'r', 1, 0, CLS]]);
  });
});

describe('§34.1 Office writes (P2): OFF by default; five Students fields; logged; undo', () => {
  const body = { requestId: 'oa_test_000001', recordAction: 'Talked To By Phone', note: 'Mom says Monday works', actionNeeded: 'Confirm Monday trial', actionNeededBy: '2026-11-23', by: 'Renee' };
  it('v1.14.18: ON by default (Gabe t387u); off with MIMA_OFFICE_WRITES=0 or MIMA_FLAG_DEFAULTS=0: 403 office_writes_off and no PATCH reaches Airtable', async () => {
    expect((await (await setup().call('/api/office/status')).json()).writes).toBe(true);
    expect((await (await setup({}, 'production').call('/api/office/status')).json()).writes).toBe(true);
    for (const s of [setup({ MIMA_OFFICE_WRITES: '0' }), setup({ MIMA_OFFICE: '1', MIMA_OFFICE_WRITES: '0' }, 'production'), setup({ MIMA_OFFICE: '1', MIMA_FLAG_DEFAULTS: '0' }, 'production')]) {
      expect((await (await s.call('/api/office/status')).json()).writes).toBe(false);
      const r = await s.call(`/api/office/students/${S1}/action`, s.tok('admin'), 'POST', body);
      expect(r.status).toBe(403);
      expect((s.fake.calls as { method: string }[]).some((c) => c.method !== 'GET')).toBe(false);
    }
  });
  it('the Airtable client refuses any Students PATCH unless writes are on, and any field outside the five', async () => {
    const off = setup({ MIMA_OFFICE_WRITES: '0' });
    await expect(off.client.patchOfficeStudent(S1, { [OFFICE_WRITE_FIELD_IDS[0]]: 'x' })).rejects.toMatchObject({ code: 'table_not_allowed' });
    const on = setup({ MIMA_OFFICE_WRITES: '1' });
    await expect(on.client.patchOfficeStudent(S1, { fldDemoDlyHcBZZkA: 'Present' })).rejects.toMatchObject({ code: 'table_not_allowed' });
    await expect(on.client.patchOfficeStudent(S1, { fldDemoanOklPBrtX: 'New name' })).rejects.toMatchObject({ code: 'table_not_allowed' });
    expect(OFFICE_WRITE_FIELD_IDS).not.toContain('fldDemoDlyHcBZZkA');
    expect(OFFICE_WRITE_FIELD_IDS).toHaveLength(5);
  });
  it('with MIMA_OFFICE_WRITES=1: admin only; writes the five fields (note appended), logs before/after, is idempotent, undo puts it back', async () => {
    const s = setup({ MIMA_OFFICE_WRITES: '1' });
    expect((await s.call(`/api/office/students/${S1}/action`, s.tok('coach'), 'POST', body)).status).toBe(403);
    expect((await s.call(`/api/office/students/${S1}/action`, s.tok('admin'), 'POST', { ...body, recordAction: 'Send Now' })).status).toBe(400);
    expect((await s.call(`/api/office/students/${S1}/action`, s.tok('admin'), 'POST', { ...body, extra: 1 })).status).toBe(400);
    const r = await s.call(`/api/office/students/${S1}/action`, s.tok('admin'), 'POST', body);
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.entry.result).toBe('applied');
    const patches = (s.fake.calls as { method: string; url: string; body: { fields: Record<string, unknown>; typecast: boolean } }[]).filter((c) => c.method === 'PATCH');
    expect(patches).toHaveLength(1);
    expect(patches[0].url).toContain(`/tblDemoYbCKcAQWGf/${S1}`);
    expect(patches[0].body.typecast).toBe(false);
    expect(Object.keys(patches[0].body.fields).sort()).toEqual([...OFFICE_WRITE_FIELD_IDS].sort());
    expect(patches[0].body.fields.fldDemoZTYAemPPRA).toBe('Old note\n11/18/2026 Renee (Admin): Talked To By Phone. Mom says Monday works');
    expect(patches[0].body.fields.fldDemoUmAcuYZJPr).toBe('Talked To By Phone');
    expect(j.entry.before.fldDemoZTYAemPPRA).toBe('Old note');
    const log = await (await s.call('/api/office/log', s.tok('admin'))).json();
    expect(log.entries).toHaveLength(1);
    // same requestId again: no second write
    const again = await (await s.call(`/api/office/students/${S1}/action`, s.tok('admin'), 'POST', body)).json();
    expect(again.duplicate).toBe(true);
    expect((s.fake.calls as { method: string }[]).filter((c) => c.method === 'PATCH')).toHaveLength(1);
    // undo
    const u = await s.call('/api/office/undo', s.tok('admin'), 'POST', { logId: j.entry.id });
    expect(u.status).toBe(200);
    const stu = await s.client.officeStudentFields(S1);
    expect(stu.fields.fldDemoZTYAemPPRA).toBe('Old note');
    expect(stu.fields.fldDemoUmAcuYZJPr).toBeUndefined();
  });
  it('undo is refused (409) when someone changed those fields in Airtable since', async () => {
    const s = setup({ MIMA_OFFICE_WRITES: '1' });
    const j = await (await s.call(`/api/office/students/${S1}/action`, s.tok('admin'), 'POST', body)).json();
    await s.client.patchOfficeStudent(S1, { fldDemoKUIYiYQvKm: 'Changed by Gabe' });
    expect((await s.call('/api/office/undo', s.tok('admin'), 'POST', { logId: j.entry.id })).status).toBe(409);
  });
  it('parse + patch rules', () => {
    expect(parseOfficeAction({ requestId: 'short' })).toBeNull();
    expect(parseOfficeAction({ requestId: 'oa_000001' })).toBeNull(); // needs an action or a note
    expect(parseOfficeAction({ requestId: 'oa_000001', note: 'x', actionNeededBy: 'Friday' })).toBeNull();
    const a = parseOfficeAction({ requestId: 'oa_000001', note: '  called  ', actionNeeded: '' });
    expect(officePatchFields({}, a, { nowIso: '2026-11-18T20:00:00.000Z', todayHst: TODAY })).toEqual({ fldDemoegAMLchREo: '2026-11-18T20:00:00.000Z', fldDemoZTYAemPPRA: '11/18/2026 Admin: called', fldDemoKUIYiYQvKm: null });
  });
});
