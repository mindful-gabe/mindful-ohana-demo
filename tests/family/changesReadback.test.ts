// Readback through the REAL path (handler -> airtableDirectory -> createChangeApplier) against an in-memory FAKE Airtable
// through HTTP-shaped GET and PATCH requests with fictional records.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs
import { loadFamilyConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs
import { airtableDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs
import { createChangeApplier } from '../../server/family/changes.mjs';
// @ts-expect-error plain .mjs
import { mintStaffHandoff } from '../../server/family/staff.mjs';

const BASE = 'appDemoliCjXAGWVI'.slice(0, 17);
const G = { first: 'fldDemoGuUXsqqGPT', last: 'fldDemobGQEKwlEMh', email: 'fldDemoDjmwMfypAq', phone: 'fldDemoLGGfDkUdCu', notes: 'fldDemousBRXBHnsi', to1: 'fldDemoBCujxVWrJU', promos: 'fldDemogCIEpiDBGI', surveys: 'fldDemoaylARroCjH' };
const S = { first: 'fldDemoGBkxrkzESK', last: 'fldDemoDfDwqWDFou' };
const gA = 'recDemouziDaOVVUJ', gB = 'recDemobJajgiBFep', st = 'recDemoQtMOdLjfTs';
const tables: Record<string, Record<string, any>> = {
  tblDemoYzEzPfdHry: {
    [gA]: { [G.first]: 'Mock', [G.last]: 'Parent', [G.email]: 'mock.parent@example.com', [G.phone]: '(808) 555-0101', [G.notes]: 'Existing note', [G.to1]: [st], [G.promos]: { name: 'no' }, [G.surveys]: { name: 'no' } },
    [gB]: { [G.first]: 'Other', [G.last]: 'Mockerson', [G.email]: 'taken@example.com', [G.phone]: '(808) 555-0102', [G.to1]: [] },
  },
  tblDemoYbCKcAQWGf: { [st]: { [S.first]: 'Mockito', [S.last]: 'Parent' } },
};
const patches: any[] = [];
const fakeFetch = async (url: string, init: any = {}) => {
  const u = new URL(url);
  const [, , , tbl, rec] = u.pathname.split('/');
  const t = tables[tbl];
  if (!t) return { ok: true, status: 200, json: async () => ({ records: [] }) };
  if (init.method === 'PATCH') {
    const b = JSON.parse(init.body);
    if (b.typecast !== false) return { ok: false, status: 422, json: async () => ({}) };
    for (const [k, v] of Object.entries(b.fields)) {
      if (k === G.promos || k === G.surveys) { if (v !== 'yes' && v !== 'no') return { ok: false, status: 422, json: async () => ({}) }; t[rec][k] = { name: v }; } else t[rec][k] = v;
    }
    patches.push({ rec, fields: Object.keys(b.fields) });
    return { ok: true, status: 200, json: async () => ({ id: rec }) };
  }
  const f = u.searchParams.get('filterByFormula') || '';
  let ids = Object.keys(t);
  const idm = [...f.matchAll(/RECORD_ID\(\)='(rec[A-Za-z0-9]+)'/g)].map((m) => m[1]);
  if (idm.length) ids = ids.filter((i) => idm.includes(i));
  const em = /="([^"]+@[^"]+)"/.exec(f);
  if (em) ids = ids.filter((i) => String(t[i][G.email] || '').toLowerCase() === em[1]);
  const pm = /="(\d{10})"$/.exec(f);
  if (pm) ids = ids.filter((i) => String(t[i][G.phone] || '').replace(/\D/g, '').slice(-10) === pm[1]);
  return { ok: true, status: 200, json: async () => ({ records: ids.map((id) => ({ id, fields: structuredClone(t[id]) })) }) };
};

describe('readback against a mock Airtable (mock records only)', () => {
  it('one approve per field type, plus the duplicate-email block', async () => {
    const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: 'f'.repeat(48), FAMILY_STAFF_HANDOFF_SECRET: 'h'.repeat(40), FAMILY_FLAG_PROFILE_CHANGES: '1', FAMILY_FLAG_APPLY_CHANGES: '1', FAMILY_AIRTABLE_WRITE_TOKEN: 'pat-mock', FAMILY_AIRTABLE_BASE_ID: BASE, FAMILY_PROFILE: 'dev' });
    const directory = airtableDirectory({ baseId: BASE, pat: 'pat-read-mock', fetchImpl: fakeFetch as any });
    directory.findGuardiansByPhone = ((o) => async (p: string) => o(p))(directory.findGuardiansByPhone);
    const requests = memoryRequestStore();
    const logs: string[] = [];
    // sign-in for the mock guardian: the real session is issued by the handler, so use a tiny directory wrapper for lookup only
    const signDir = { ...directory, findGuardiansByPhone: async (p: string) => (String(p).endsWith('5550101') ? [gA] : []) };
    const h = createFamilyHandler(cfg, { directory: signDir, otp: createFakeOtp(), requests, now: () => Date.parse('2026-11-18T20:00:00Z'), log: (s: string) => logs.push(s), applier: createChangeApplier({ baseId: BASE, token: 'pat-mock', fetchImpl: fakeFetch as any }) });
    const jar: Record<string, string> = {};
    const call = async (m: string, p: string, b?: unknown, who = '') => {
      const r = await h(new Request('https://f.test' + p, { method: m, headers: { ...(b !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}) }, body: b !== undefined ? JSON.stringify(b) : undefined }));
      const sc = r.headers.get('set-cookie'); if (sc && who) jar[who] = sc.split(';')[0];
      return { status: r.status, body: (await r.json()) as any };
    };
    await call('POST', '/family-api/auth/phone/start', { phone: '8085550101' }, 'p');
    expect((await call('POST', '/family-api/auth/phone/verify', { phone: '8085550101', code: '246810' }, 'p')).status).toBe(200);
    await call('POST', '/family-api/staff/session', { handoff: mintStaffHandoff({ staffName: 'Renee', secret: 'h'.repeat(40), now: Date.parse('2026-11-18T20:00:00Z') }) }, 'k');
    const cases: [string, any][] = [
      ['guardian first name (trimmed)', { target: 'g1', field: 'firstName', value: '  Mocka  ' }],
      ['guardian last name', { target: 'g1', field: 'lastName', value: 'Parent-Test' }],
      ['guardian email (lowercased + notes line)', { target: 'g1', field: 'email', value: 'Mock.New@Example.com' }],
      ['guardian phone (normalized + notes line)', { target: 'g1', field: 'phone', value: '808-555-0199' }],
      ['sms promos yes', { target: 'g1', field: 'smsPromos', value: 'yes' }],
      ['sms surveys yes', { target: 'g1', field: 'smsSurveys', value: 'yes' }],
      ['student first name', { target: st, field: 'firstName', value: 'Mockito Jr' }],
      ['student last name', { target: st, field: 'lastName', value: 'Parent-Test' }],
    ];
    for (const [label, payload] of cases) {
      const r = await call('POST', '/family-api/requests', { type: 'profile_change', payload }, 'p');
      expect(r.status, label).toBe(201);
      const patchesBefore = patches.length;
      const d = await call('POST', `/family-api/staff/requests/${r.body.request.id}/decide`, { decision: 'approve' }, 'k');
      expect(d.body.applied, label).toBe(true);
      expect(patches.length - patchesBefore).toBe(1); // exactly one PATCH
    }
    // duplicate email: block, nothing written
    const dup = await call('POST', '/family-api/requests', { type: 'profile_change', payload: { target: 'g1', field: 'email', value: 'TAKEN@example.com' } }, 'p');
    const n = patches.length;
    const blocked = await call('POST', `/family-api/staff/requests/${dup.body.request.id}/decide`, { decision: 'approve' }, 'k');
    expect(blocked.status).toBe(409);
    expect(patches.length).toBe(n);
    const audit = (await call('GET', '/family-api/staff/audit', undefined, 'k')).body.entries;
    expect(audit).toHaveLength(8);
    expect(tables.tblDemoYzEzPfdHry[gA][G.notes].split('\n')).toHaveLength(3);
  });
});
