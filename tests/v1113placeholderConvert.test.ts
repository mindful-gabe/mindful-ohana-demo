// v1.11.3 (self-initiated): "New student from this booking" on placeholder-linked cards. Mock Airtable (records every call).
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { convertToParts, guardianMatchFormula, parseBooking, placeholderConvertEnabled, stripPhonesEmails, PLACEHOLDER_STUDENT_ID } from '../server/placeholderConvert.mjs';

const NOW = Date.parse('2026-11-18T22:00:00Z');
const TODAY = '2026-11-18';
const ROW = 'recDemoqCRNpGnipb';
const OTHER_ROW = 'recDemojBbhQOOhMn';
const CARLA = 'recDemoWFFUWCGzBC';
const CA = { date: 'fldDemoGnUMhzyagw', student: 'fldDemoNGvSZjUkeG', nameText: 'fldDemoQcwuFVMfVf', present: 'fldDemoRJZCnyniBR', classLink: 'fldDemovHFTpZsbKZ' };
const STU_T = 'tblDemoYbCKcAQWGf';
const GUA_T = 'tblDemoYzEzPfdHry';
const BOOKED = 'Nico Ashby (Mom is Carla Fernandez, 808-555-0104, carla@example.com)';

type Call = { method: string; table: string; path: string; body: any };
function mockAirtable(cfg: { table: string }, opts: { students?: any[]; guardians?: any[]; rowStudent?: string } = {}) {
  const calls: Call[] = [];
  const rows: Record<string, any> = {
    [ROW]: { id: ROW, fields: { [CA.date]: TODAY, [CA.student]: [opts.rowStudent ?? PLACEHOLDER_STUDENT_ID], [CA.nameText]: BOOKED, [CA.present]: true, [CA.classLink]: ['recDemoGdXhWnfJFF'] } },
    [OTHER_ROW]: { id: OTHER_ROW, fields: { [CA.date]: TODAY, [CA.student]: ['recDemowDhoeXagIw'], [CA.nameText]: 'Real Kid' } },
  };
  const fetch = async (url: string, init: any = {}) => {
    const u = new URL(url);
    const parts = decodeURIComponent(u.pathname).split('/').filter(Boolean); // v0, base, table, [rec]
    const table = parts[2];
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, table, path: u.pathname + u.search, body });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    if (table === STU_T && method === 'POST') return json({ id: 'recDemogmOFnokzuc', fields: body.fields });
    if (table === cfg.table && method === 'PATCH') {
      const id = parts[3];
      rows[id].fields = { ...rows[id].fields, ...body.fields };
      return json(rows[id]);
    }
    if (table === cfg.table && method === 'GET' && parts[3]) return json(rows[parts[3]]);
    if (table === GUA_T && method === 'GET' && parts[3]) return json({ id: parts[3], fields: {} });
    const f = u.searchParams.get('filterByFormula') || '';
    if (table === GUA_T) {
      const ids = [...f.matchAll(/RECORD_ID\(\)='(rec\w+)'/g)].map((m) => m[1]);
      if (ids.length) return json({ records: (opts.guardians ?? []).filter((g) => ids.includes(g.id)) });
      return json({ records: opts.guardians ?? [] });
    }
    if (table === STU_T) {
      const ids = [...f.matchAll(/RECORD_ID\(\)='(rec\w+)'/g)].map((m) => m[1]);
      if (ids.length) return json({ records: (opts.students ?? []).filter((s) => ids.includes(s.id)) });
      if (f.startsWith('REGEX_REPLACE')) {
        const want = /="([^"]*)"$/.exec(f)?.[1] ?? '';
        return json({ records: (opts.students ?? []).filter((s) => String(s.fields.fldDemoanOklPBrtX).toLowerCase() === want) });
      }
      return json({ records: opts.students ?? [] });
    }
    return json({ records: [] });
  };
  return { fetch, calls, rows };
}

const mkStudent = (id: string, name: string, enrolled = 'yes') => ({ id, fields: { fldDemoanOklPBrtX: name, fldDemoGBkxrkzESK: name.split(' ')[0], fldDemoDfDwqWDFou: name.split(' ').slice(1).join(' '), fldDemohdbCjvlnYN: enrolled } });
const mkGuardian = (id: string, first: string, last: string, phone: string, email = '') => ({ id, fields: { fldDemoGuUXsqqGPT: first, fldDemobGQEKwlEMh: last, fldDemoLGGfDkUdCu: phone, ...(email ? { fldDemoDjmwMfypAq: email } : {}) } });

function setup(profile: 'test' | 'production', extraEnv: Record<string, string> = {}, data: Parameters<typeof mockAirtable>[1] = {}) {
  const env: Record<string, string> = { AIRTABLE_PAT: 'patFAKEconvert.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...extraEnv };
  if (profile === 'production') env.AIRTABLE_BASE_ID = LIVE_BASE_ID;
  const cfg = loadSecureConfig(env);
  const mock = mockAirtable(cfg, data);
  const client = createAirtableClient(cfg, { fetchImpl: mock.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const req = (method: string, p: string, body?: unknown, withCoach = true) =>
    h(new Request('http://x.test' + p, { method, headers: { Origin: 'http://x.test', Authorization: `Bearer ${device}`, 'Content-Type': 'application/json', ...(withCoach ? { 'X-Coach-Token': coach } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), { ip: '1.1.1.1' });
  return { cfg, mock, req };
}
const writes = (c: Call[]) => c.filter((x) => x.method !== 'GET');

describe('v1.11.3 flag and pure helpers', () => {
  it('v1.14.18: on unless =0 on TEST and LIVE; MIMA_FLAG_DEFAULTS=0 = old default (production off unless =1)', () => {
    expect(placeholderConvertEnabled({}, 'test')).toBe(true);
    expect(placeholderConvertEnabled({ MIMA_PLACEHOLDER_CONVERT: '0' }, 'test')).toBe(false);
    expect(placeholderConvertEnabled({}, 'production')).toBe(true);
    expect(placeholderConvertEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(false);
    expect(placeholderConvertEnabled({ MIMA_PLACEHOLDER_CONVERT: '1' }, 'production')).toBe(true);
  });
  it('parses the booked-as text (names, guardian, phone, email); the card text never shows a phone or email', () => {
    expect(parseBooking(BOOKED)).toEqual({ firstName: 'Nico', lastName: 'Ashby', guardianName: 'Carla Fernandez', guardianPhone: '(808) 555-0104', guardianEmail: 'carla@example.com' });
    expect(parseBooking('Trial Kid')).toMatchObject({ firstName: 'Trial', lastName: 'Kid', guardianName: '', guardianPhone: '' });
    expect(parseBooking('maya')).toMatchObject({ firstName: 'Maya', lastName: '' });
    expect(stripPhonesEmails(BOOKED)).toBe('Nico Ashby (Mom is Carla Fernandez)');
  });
  it('the guardian formula uses digits only, a safe email, and a safe last name', () => {
    const f = guardianMatchFormula({ phone: '(808) 555-0104', email: 'carla@example.com', lastName: 'Fernandez' });
    expect(f).toContain('"8085550104"');
    expect(f).toContain('LOWER({fldDemoDjmwMfypAq}&"")="carla@example.com"');
    expect(guardianMatchFormula({ phone: '', email: 'a"b@example.com', lastName: 'x"y' })).toBeNull();
  });
  it('the POST body is exactly rowId, firstName, lastName, guardianId?, confirmNew?; nothing else', () => {
    const p = convertToParts({ rowId: ROW, firstName: 'nico', lastName: 'Ashby', guardianId: CARLA }, TODAY);
    expect(Object.keys(p.student).sort()).toEqual(['fldDemonUmkYYivIQ', 'fldDemoLlvEhlIoaE', 'fldDemoGBkxrkzESK', 'fldDemoDfDwqWDFou'].sort());
    expect(p.student.fldDemoGBkxrkzESK).toBe('Nico');
    expect(p.student.fldDemonUmkYYivIQ).toEqual([CARLA]);
    expect(() => convertToParts({ rowId: ROW, firstName: 'A', lastName: 'B', attendance_code: 'x' }, TODAY)).toThrow();
    expect(() => convertToParts({ rowId: ROW, firstName: 'A', lastName: 'B', present: true }, TODAY)).toThrow();
    expect(() => convertToParts({ rowId: ROW, firstName: 'A', lastName: '' }, TODAY)).toThrow();
    expect(() => convertToParts({ rowId: 'nope', firstName: 'A', lastName: 'B' }, TODAY)).toThrow();
  });
});

describe('v1.11.3 server: flag OFF (MIMA_PLACEHOLDER_CONVERT=0; the LIVE default before v1.14.18)', () => {
  it('GET says enabled:false and reads nothing; POST is refused and nothing is written', async () => {
    const { req, mock } = setup('production', { MIMA_PLACEHOLDER_CONVERT: '0' });
    const g = await req('GET', `/api/placeholder-convert?rowId=${ROW}`);
    expect(await g.json()).toEqual({ enabled: false });
    expect(mock.calls.length).toBe(0);
    const p = await req('POST', '/api/placeholder-convert', { rowId: ROW, firstName: 'Nico', lastName: 'Ashby' });
    expect(p.status).toBe(403);
    expect(writes(mock.calls)).toEqual([]);
  });
  it('needs a coach session either way', async () => {
    const { req } = setup('test');
    expect((await req('GET', `/api/placeholder-convert?rowId=${ROW}`, undefined, false)).status).toBe(403);
    expect((await req('POST', '/api/placeholder-convert', { rowId: ROW, firstName: 'A', lastName: 'B' }, false)).status).toBe(403);
  });
});

describe('v1.11.3 server: flag ON', () => {
  const data = { students: [mkStudent('recDemoBugzYQCGIz', 'Nicolas de Rosewood'), mkStudent('recDemokUxduyEcij', 'Nicolet Dale', 'no')], guardians: [mkGuardian(CARLA, 'Carla', 'Fernandez', '(808) 555-0104', 'carla@example.com')] };
  it('GET pre-fills from the booking and lists possible duplicate students and matching guardians (read only, no phone shown)', async () => {
    const { req, mock } = setup('production', { MIMA_PLACEHOLDER_CONVERT: '1' }, data);
    const r = await req('GET', `/api/placeholder-convert?rowId=${ROW}`);
    expect(r.status).toBe(200);
    const text = await r.text();
    const v = JSON.parse(text);
    expect(v.enabled).toBe(true);
    expect(v.prefill).toMatchObject({ firstName: 'Nico', lastName: 'Ashby', guardianName: 'Carla Fernandez', guardianPhoneEnds: '0104', guardianEmail: true, booked: 'Nico Ashby (Mom is Carla Fernandez)' });
    expect(v.studentMatches.map((s: { name: string }) => s.name)).toEqual(expect.arrayContaining(['Nicolas de Rosewood', 'Nicolet Dale']));
    expect(v.guardianMatches[0]).toMatchObject({ id: CARLA, name: 'Carla Fernandez', match: 'phone', phoneEnds: '0104' });
    expect(text).not.toContain('555-0104');
    expect(text).not.toContain('carla@example.com');
    expect(writes(mock.calls)).toEqual([]);
  });
  it('GET refuses a card that is not on the placeholder student', async () => {
    const { req } = setup('test', {}, data);
    expect((await req('GET', `/api/placeholder-convert?rowId=${OTHER_ROW}`)).status).toBe(409);
  });
  it('POST creates ONE student (first, last, notes, guardian_1) and relinks ONLY student_linked on that row', async () => {
    const { req, mock } = setup('test', {}, data);
    const r = await req('POST', '/api/placeholder-convert', { rowId: ROW, firstName: 'Nico', lastName: 'Ashby', guardianId: CARLA });
    expect(r.status).toBe(201);
    const v = await r.json();
    expect(v.studentId).toBe('recDemogmOFnokzuc');
    const w = writes(mock.calls);
    expect(w.map((c) => `${c.method} ${c.table}`)).toEqual([`POST ${STU_T}`, `PATCH ${mock.calls.find((c) => c.method === 'PATCH')!.table}`]);
    expect(Object.keys(w[0].body.fields).sort()).toEqual(['fldDemonUmkYYivIQ', 'fldDemoLlvEhlIoaE', 'fldDemoGBkxrkzESK', 'fldDemoDfDwqWDFou'].sort());
    expect(w[0].body.fields.fldDemonUmkYYivIQ).toEqual([CARLA]);
    expect(w[0].body.typecast).toBe(false);
    expect(w[1].path).toContain(`/${ROW}`);
    expect(w[1].body.fields).toEqual({ [CA.student]: ['recDemogmOFnokzuc'] });
    expect(JSON.stringify(w)).not.toMatch(/attendance_code|fldDemoDlyHcBZZkA|fldDemoRJZCnyniBR/);
    expect(mock.rows[ROW].fields[CA.present]).toBe(true);
    expect(mock.rows[OTHER_ROW].fields[CA.student]).toEqual(['recDemowDhoeXagIw']);
  });
  it('POST without a guardian leaves guardian_1 out; no Guardians write ever happens', async () => {
    const { req, mock } = setup('test', {}, data);
    const r = await req('POST', '/api/placeholder-convert', { rowId: ROW, firstName: 'Nico', lastName: 'Ashby' });
    expect(r.status).toBe(201);
    expect(writes(mock.calls).some((c) => c.table === GUA_T)).toBe(false);
    expect(Object.keys(writes(mock.calls)[0].body.fields)).not.toContain('fldDemonUmkYYivIQ');
  });
  it('POST refuses a card that is not on the placeholder, a bad guardian, and extra keys (no writes)', async () => {
    const { req, mock } = setup('test', {}, data);
    expect((await req('POST', '/api/placeholder-convert', { rowId: OTHER_ROW, firstName: 'A', lastName: 'B' })).status).toBe(409);
    expect((await req('POST', '/api/placeholder-convert', { rowId: ROW, firstName: 'A', lastName: 'B', guardianId: 'recDemoePmkCkXCai' })).status).toBe(400);
    expect((await req('POST', '/api/placeholder-convert', { rowId: ROW, firstName: 'A', lastName: 'B', attendance_code: 'x' })).status).toBe(403);
    expect(writes(mock.calls)).toEqual([]);
  });
  it('POST with the exact name of an active student is refused (relink instead); an inactive same name needs confirmNew', async () => {
    const dup = { students: [mkStudent('recDemoRwnImdPZtM', 'Nico Ashby')], guardians: data.guardians };
    const a = setup('test', {}, dup);
    const r1 = await a.req('POST', '/api/placeholder-convert', { rowId: ROW, firstName: 'Nico', lastName: 'Ashby' });
    expect(r1.status).toBe(409);
    expect((await r1.json()).error).toBe('existing_student');
    expect(writes(a.mock.calls)).toEqual([]);
    const inactive = { students: [mkStudent('recDemoRwnImdPZtM', 'Nico Ashby', 'no')], guardians: data.guardians };
    const b = setup('test', {}, inactive);
    const r2 = await b.req('POST', '/api/placeholder-convert', { rowId: ROW, firstName: 'Nico', lastName: 'Ashby' });
    expect((await r2.json()).error).toBe('possible_match');
    expect(writes(b.mock.calls)).toEqual([]);
    const r3 = await b.req('POST', '/api/placeholder-convert', { rowId: ROW, firstName: 'Nico', lastName: 'Ashby', confirmNew: true });
    expect(r3.status).toBe(201);
  });
});
