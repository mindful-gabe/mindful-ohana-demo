// v1.9.4 server side: Office > Memberships, READ only (admin session, flag MIMA_OFFICE_MEMBERSHIPS).
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { checkLevel, membershipOf, officeMembershipsEnabled, planOf, unbilledEnrollmentOf } from '../server/memberships.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const NOW = Date.parse('2026-11-18T20:00:00Z');
const BM_TABLE = 'tblDemojwblTISjAy';
const MEMBERSHIPS = [
  {
    id: 'recDemoNeENgGzTbP',
    fields: {
      fldDemobxtohplvRJ: 'Flint — Braxton — Minis Jiu-Jitsu, 1x/week (Spark 4460899)',
      fldDemoaHctdBYVVf: 'Active',
      fldDemojpVLRNKqdq: 142,
      fldDemoItXoDpGatK: 'Spark',
      fldDemoioHNqKNerM: '4460899', // billing_id: never requested, never returned
      fldDemoBgdFMaoFvJ: 'private note', // notes: never requested
      fldDemoVChJNQMrKr: ['recDemoGnAnaqzaXu'],
      fldDemoGisNLaSfcS: ['recDemosCZrZvpHIU'],
      fldDemocKvSdbHmqc: ['Pat Flint'],
      fldDemokQANCQutOk: 'OK',
      fldDemoHfuobLRLLj: 0,
      fldDemoxhDeKmJCgW: 142,
      fldDemojqWgxKKaiq: '⚠ enrollment rates missing',
    },
  },
  {
    id: 'recDemoZZYRxXcMGk',
    fields: {
      fldDemobxtohplvRJ: 'Test — Noa — Kids Jiu-Jitsu, 1x/week',
      fldDemoaHctdBYVVf: 'Active',
      fldDemojpVLRNKqdq: 0,
      fldDemozwinBSFryn: 1,
      fldDemohUVQpBxrdz: ['Scholarship'],
      fldDemoItXoDpGatK: 'Other',
      fldDemoVChJNQMrKr: ['recDemoTAoxHuyPqp'],
      fldDemokQANCQutOk: 'OK',
      fldDemojqWgxKKaiq: 'OK – 100% scholarship',
    },
  },
];
const ENROLLMENTS = [
  { id: 'recDemopsPfvZfmPm', fields: { fldDemoTYEQJkdOCx: ['recDemoaqNXTSymAO'], fldDemoeFWHxbNLBq: ['recDemoMrGGgLEIUA'], fldDemoqJSITiVjfF: 'Enrolled!', fldDemojWjRrDfKYu: 1, fldDemojZbMZnquSW: '⚠ no membership', fldDemoatXnxSPspn: 0 } },
  { id: 'recDemoluEcoASkKf', fields: { fldDemoTYEQJkdOCx: ['recDemoGnAnaqzaXu'], fldDemoqJSITiVjfF: 'Enrolled!', fldDemojWjRrDfKYu: 1, fldDemojZbMZnquSW: 'OK', fldDemoatXnxSPspn: 1 } },
  { id: 'recDemoFlpPqayPxy', fields: { fldDemoTYEQJkdOCx: ['recDemoTAoxHuyPqp'], fldDemojWjRrDfKYu: 0, fldDemojZbMZnquSW: '⚠ no membership' } },
];
const STUDENTS = [
  { id: 'recDemoGnAnaqzaXu', fields: { fldDemoanOklPBrtX: 'Miles Flint', fldDemoGBkxrkzESK: 'Braxton', fldDemoDfDwqWDFou: 'Flint' } },
  { id: 'recDemoTAoxHuyPqp', fields: { fldDemoanOklPBrtX: 'Noa Test', fldDemoGBkxrkzESK: 'Noa', fldDemoDfDwqWDFou: 'Test' } },
  { id: 'recDemoaqNXTSymAO', fields: { fldDemoanOklPBrtX: 'Rin Tanaka', fldDemoGBkxrkzESK: 'Rin', fldDemoDfDwqWDFou: 'Tanaka' } },
];
const GUARDIANS = [{ id: 'recDemosCZrZvpHIU', fields: { fldDemoGuUXsqqGPT: 'Pat', fldDemobGQEKwlEMh: 'Flint', fldDemoLGGfDkUdCu: '(808) 555-0199' } }];

function setup(env: Record<string, string> = {}, profile = 'test') {
  const e = { AIRTABLE_PAT: 'patFAKEunitTest194m.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...env };
  const cfg = loadSecureConfig(e);
  const fake = createFakeAirtable(cfg, { tables: { [BM_TABLE]: structuredClone(MEMBERSHIPS), tblDemoYbCKcAQWGf: structuredClone(STUDENTS), tblDemouxUHCNlnbX: structuredClone(ENROLLMENTS), tblDemoYzEzPfdHry: GUARDIANS } });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch });
  const store = memoryStore();
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { client, store, now: () => NOW, log: (l: string) => logs.push(l) });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  const call = (path: string, coach?: string, method = 'GET') =>
    h(new Request(`http://x.test${path}`, { method, headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(coach ? { 'X-Coach-Token': coach } : {}) } }), { ip: '4.4.4.4' });
  return { call, tok, fake, store, logs };
}

describe('§37 server: Office > Memberships (READ only)', () => {
  it('flag: TEST on unless MIMA_OFFICE_MEMBERSHIPS=0; production only with =1', async () => {
    expect(officeMembershipsEnabled({}, 'test')).toBe(true);
    expect(officeMembershipsEnabled({ MIMA_OFFICE_MEMBERSHIPS: '0' }, 'test')).toBe(false);
    expect(officeMembershipsEnabled({}, 'production')).toBe(true); // v1.14.18: on in LIVE too
    expect(officeMembershipsEnabled({ MIMA_OFFICE_MEMBERSHIPS: '0' }, 'production')).toBe(false);
    expect(officeMembershipsEnabled({ MIMA_OFFICE_MEMBERSHIPS: '1' }, 'production')).toBe(true);
    const s = setup();
    expect((await (await s.call('/api/office/status')).json()).memberships).toBe(true);
    const off = setup({ MIMA_OFFICE_MEMBERSHIPS: '0' });
    expect((await (await off.call('/api/office/status')).json()).memberships).toBe(false);
    expect((await off.call('/api/office/memberships', off.tok('admin'))).status).toBe(404);
    const p = setup({ MIMA_OFFICE: '1', MIMA_OFFICE_MEMBERSHIPS: '0' }, 'production'); // v1.14.18: on by default, =0 off
    expect((await (await p.call('/api/office/status')).json()).memberships).toBe(false);
    expect((await p.call('/api/office/memberships', p.tok('admin'))).status).toBe(404);
  });
  it('needs the Admin PIN session (coach is not enough); GET only; no query', async () => {
    const s = setup();
    expect((await s.call('/api/office/memberships')).status).toBe(403);
    expect((await s.call('/api/office/memberships', s.tok('coach'))).status).toBe(403);
    expect((await s.call('/api/office/memberships', s.tok('admin'), 'POST')).status).toBe(405);
    expect((await s.call('/api/office/memberships?x=1', s.tok('admin'))).status).toBe(400);
    expect((await s.call('/api/office/memberships', s.tok('admin'))).status).toBe(200);
  });
  it('returns memberships + names + billable enrollments with no membership; only GETs; no billing_id / notes / phones', async () => {
    const s = setup();
    const j = await (await s.call('/api/office/memberships', s.tok('admin'))).json();
    expect(j.memberships).toHaveLength(2);
    expect(j.memberships[0]).toMatchObject({ id: 'recDemoNeENgGzTbP', name: 'Flint — Braxton — Minis Jiu-Jitsu, 1x/week', plan: 'Minis Jiu-Jitsu, 1x/week', active: true, monthlyRate: 142, billingSystem: 'Spark', rateLevel: 'warn', membersLevel: 'ok', payerId: 'recDemosCZrZvpHIU', payerName: 'Pat Flint', studentIds: ['recDemoGnAnaqzaXu'] });
    expect(j.memberships[1]).toMatchObject({ scholarshipPercent: 1, discounts: ['Scholarship'], rateLevel: 'ok', listRate: null });
    expect(j.unbilledEnrollments.map((x: { id: string }) => x.id)).toEqual(['recDemopsPfvZfmPm']);
    expect(j.unbilledEnrollments[0]).toMatchObject({ studentId: 'recDemoaqNXTSymAO', membershipCheck: '⚠ no membership' });
    expect(j.students.map((x: { last: string }) => x.last).sort()).toEqual(['Flint', 'Tanaka', 'Test']);
    expect(j.payers).toEqual([{ id: 'recDemosCZrZvpHIU', name: 'Pat Flint', first: 'Pat', last: 'Flint' }]);
    const text = JSON.stringify(j);
    expect(text).not.toContain('4460899');
    expect(text).not.toContain('private note');
    expect(text).not.toContain('555-0199');
    const calls = s.fake.calls as { method: string; url: string }[];
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(calls.some((c) => c.url.includes('fldDemoioHNqKNerM') || c.url.includes('fldDemoBgdFMaoFvJ') || c.url.includes('fldDemoDlyHcBZZkA'))).toBe(false);
    expect(calls.some((c) => c.url.includes(BM_TABLE))).toBe(true);
  });
  it('cached 5 minutes; writes one line to the function log and the Office server log', async () => {
    const s = setup();
    await s.call('/api/office/memberships', s.tok('admin'));
    const n = s.fake.calls.length;
    const again = await (await s.call('/api/office/memberships', s.tok('admin'))).json();
    expect(s.fake.calls.length).toBe(n);
    expect(again.cachedForMs).toBe(0);
    expect(s.logs.some((l) => /200 GET \/api\/office\/memberships 2 memberships 1 unbilled/.test(l))).toBe(true);
    const day = await s.store.get('platformlog:2026-11-18');
    expect(day.some((x: { line: string }) => x.line.includes('/api/office/memberships'))).toBe(true);
  });
  it('mapping helpers', () => {
    expect(checkLevel('OK')).toBe('ok');
    expect(checkLevel('OK – 100% scholarship')).toBe('ok');
    expect(checkLevel('n/a – teen/adult (prices not confirmed)')).toBe('info');
    expect(checkLevel('⚠ enrollment rates missing')).toBe('warn');
    expect(checkLevel('')).toBe('unknown');
    expect(planOf('Flint — Braxton — Minis Jiu-Jitsu, 1x/week (Spark 4460899)')).toBe('Minis Jiu-Jitsu, 1x/week');
    // MCP-style shapes ({id,name} links and selects) map the same as REST shapes.
    const m = membershipOf({ id: 'recX', fields: { fldDemoItXoDpGatK: { id: 'sel1', name: 'Spark' }, fldDemoVChJNQMrKr: [{ id: 'recDemoGnAnaqzaXu', name: 'Braxton' }], fldDemohUVQpBxrdz: [{ id: 'sel2', name: 'Sibling' }], fldDemojpVLRNKqdq: '$95.14' } });
    expect(m).toMatchObject({ billingSystem: 'Spark', studentIds: ['recDemoGnAnaqzaXu'], discounts: ['Sibling'], monthlyRate: 95.14, active: false });
    expect(unbilledEnrollmentOf({ id: 'r', fields: { fldDemojWjRrDfKYu: 1 } })).toMatchObject({ membershipCheck: null });
    expect(unbilledEnrollmentOf({ id: 'r', fields: { fldDemojWjRrDfKYu: 1, fldDemojZbMZnquSW: 'OK' } })).toBeNull();
  });
});

// v1.9.5: the Office "Today" home flag (the home itself only re-uses existing read routes).
// @ts-expect-error plain .mjs server module
import { officeTodayEnabled } from '../server/officeHome.mjs';
describe('v1.9.5 server: MIMA_OFFICE_TODAY', () => {
  it('TEST on unless =0; production only with =1; shown as office/status.home', async () => {
    expect(officeTodayEnabled({}, 'test')).toBe(true);
    expect(officeTodayEnabled({ MIMA_OFFICE_TODAY: '0' }, 'test')).toBe(false);
    expect(officeTodayEnabled({}, 'production')).toBe(true); // v1.14.18: on in LIVE too
    expect(officeTodayEnabled({ MIMA_OFFICE_TODAY: '0' }, 'production')).toBe(false);
    expect(officeTodayEnabled({ MIMA_OFFICE_TODAY: '1' }, 'production')).toBe(true);
    expect((await (await setup().call('/api/office/status')).json()).home).toBe(true);
    expect((await (await setup({ MIMA_OFFICE_TODAY: '0' }).call('/api/office/status')).json()).home).toBe(false);
    expect((await (await setup({ MIMA_OFFICE: '1' }, 'production').call('/api/office/status')).json()).home).toBe(true); // v1.14.18
    expect((await (await setup({ MIMA_OFFICE: '1', MIMA_OFFICE_TODAY: '0' }, 'production').call('/api/office/status')).json()).home).toBe(false);
    expect((await (await setup({ MIMA_OFFICE: '1', MIMA_OFFICE_TODAY: '1' }, 'production').call('/api/office/status')).json()).home).toBe(true);
  });
});
