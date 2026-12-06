// t282u (Gabe 18 Nov 2026): "Find the booked student" on placeholder booking cards. Ranked suggestions (READ only,
// always on) + the relink of ONLY that row's student_linked (flag MIMA_PLACEHOLDER_RESOLVE; OFF on LIVE). Mock data only.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { bookedNames, contactsIn, nameScore, placeholderResolveEnabled, rankCandidates } from '../server/placeholderResolve.mjs';

const NOW = Date.parse('2026-11-18T22:00:00Z');
const DATE = '2026-11-17';
const PLACEHOLDER = 'recDemoADzdQshCgM';
const ROW = 'recDemocmnPvANDnc';
const CLASS = 'recDemorqqVQtBXko';
const CA = { date: 'fldDemoGnUMhzyagw', student: 'fldDemoNGvSZjUkeG', nameText: 'fldDemoQcwuFVMfVf', classLink: 'fldDemovHFTpZsbKZ', notes: 'fldDemoYfgWSgdrcq', present: 'fldDemoRJZCnyniBR' };
const STU_T = 'tblDemoYbCKcAQWGf';
const GUA_T = 'tblDemoYzEzPfdHry';
const G = { g1: 'fldDemonUmkYYivIQ' };

const stu = (id: string, first: string, last: string, extra: Record<string, unknown> = {}) => ({ id, fields: { fldDemoanOklPBrtX: `${first} ${last}`, fldDemoGBkxrkzESK: first, fldDemoDfDwqWDFou: last, fldDemohdbCjvlnYN: 'yes', fldDemoKTfdDOUabq: 'Yellow Belt, 1 Stripe', fldDemoqgPSAYIuoQ: ['#05_Tue_4pm'], ...extra } });
const JUNE = 'recDemoJGCVFoAZKi';
const SIB = 'recDemoEfVCeITpqy';
const OTHER = 'recDemomtqvASIPIp';
const KAI = 'recDemoWHTMsJvJBc';
const ANTHONY = 'recDemoOlEzLSMRXV';
const JEN = 'recDemocdyUPPHVao';
const STUDENTS = [
  stu(JUNE, 'June', 'Field', { [G.g1]: [ANTHONY] }),
  stu(SIB, 'Robin', 'Field', { [G.g1]: [ANTHONY] }),
  stu(OTHER, 'Aundrea', 'Wong'),
  stu(KAI, 'Ronan', 'Smith', { [G.g1]: [JEN] }),
  stu('recDemoJwkqqmXQKr', 'Luke', 'Lucero'),
  stu('recDemoZKZSHgqWBl', 'Maya', 'Lee'),
];
const GUARDIANS = [
  { id: ANTHONY, fields: { fldDemoGuUXsqqGPT: 'Anthony', fldDemoLGGfDkUdCu: '(808) 555-0101', fldDemoDjmwMfypAq: 'anthony@example.com', fldDemoBCujxVWrJU: [JUNE, SIB] } },
  { id: JEN, fields: { fldDemoGuUXsqqGPT: 'Jen', fldDemoLGGfDkUdCu: '808-555-0199', fldDemoBCujxVWrJU: [KAI] } },
];

type Call = { method: string; table: string; path: string; body: any };
function mock(cfgTable: string, opts: { booked: string; notes?: string; dupFor?: string; rowStudent?: string; flipOnRead?: number }) {
  const calls: Call[] = [];
  let reads = 0;
  const rows: Record<string, any> = {
    [ROW]: { id: ROW, fields: { [CA.date]: DATE, [CA.student]: [opts.rowStudent ?? PLACEHOLDER], [CA.nameText]: opts.booked, [CA.notes]: opts.notes ?? '', [CA.classLink]: [CLASS], [CA.present]: true } },
  };
  if (opts.dupFor) rows.recDemoNleOvfKLfN = { id: 'recDemoNleOvfKLfN', fields: { [CA.date]: DATE, [CA.student]: [opts.dupFor], [CA.classLink]: [CLASS] } };
  const fetch = async (url: string, init: any = {}) => {
    const u = new URL(url);
    const parts = decodeURIComponent(u.pathname).split('/').filter(Boolean);
    const table = parts[2];
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, table, path: u.pathname + u.search, body });
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
    const f = u.searchParams.get('filterByFormula') || '';
    const ids = [...f.matchAll(/RECORD_ID\(\)='(rec\w+)'/g)].map((m) => m[1]);
    if (table === cfgTable) {
      if (method === 'PATCH') {
        rows[parts[3]].fields = { ...rows[parts[3]].fields, ...body.fields };
        return json(rows[parts[3]]);
      }
      if (parts[3]) {
        if (opts.flipOnRead && parts[3] === ROW && method === 'GET' && ++reads >= opts.flipOnRead) rows[ROW].fields[CA.student] = [JUNE];
        return json(rows[parts[3]]);
      }
      return json({ records: Object.values(rows) });
    }
    if (table === GUA_T) {
      if (ids.length) return json({ records: GUARDIANS.filter((g) => ids.includes(g.id)) });
      const hit = GUARDIANS.filter((g) => [...f.matchAll(/FIND\("(\d{10})"/g)].some((m) => String(g.fields.fldDemoLGGfDkUdCu).replace(/\D/g, '').endsWith(m[1])) || [...f.matchAll(/="([^"]+@[^"]+)"/g)].some((m) => g.fields.fldDemoDjmwMfypAq === m[1]));
      return json({ records: hit });
    }
    if (table === STU_T) {
      if (ids.length) return json({ records: STUDENTS.filter((s) => ids.includes(s.id)) });
      return json({ records: STUDENTS });
    }
    return json({ records: [] });
  };
  return { fetch, calls, rows };
}

function setup(profile: 'test' | 'production', opts: Parameters<typeof mock>[1], extraEnv: Record<string, string> = {}) {
  const env: Record<string, string> = { AIRTABLE_PAT: 'patFAKEresolve.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...extraEnv };
  if (profile === 'production') env.AIRTABLE_BASE_ID = LIVE_BASE_ID;
  const cfg = loadSecureConfig(env);
  const m = mock(cfg.table, opts);
  const client = createAirtableClient(cfg, { fetchImpl: m.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const store = memoryStore();
  const h = createSecureHandler(cfg, { client, store, now: () => NOW });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const req = (method: string, p: string, body?: unknown, withCoach = true) =>
    h(new Request('http://x.test' + p, { method, headers: { Origin: 'http://x.test', Authorization: `Bearer ${device}`, 'Content-Type': 'application/json', ...(withCoach ? { 'X-Coach-Token': coach } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), { ip: '1.1.1.1' });
  return { cfg, m, req, store };
}
const writes = (c: Call[]) => c.filter((x) => x.method !== 'GET');

describe('t282u pure ranking', () => {
  it('flag (v1.14.18): on unless =0 on TEST and LIVE; MIMA_FLAG_DEFAULTS=0 = old default (production off unless =1)', () => {
    expect(placeholderResolveEnabled({}, 'test')).toBe(true);
    expect(placeholderResolveEnabled({ MIMA_PLACEHOLDER_RESOLVE: '0' }, 'test')).toBe(false);
    expect(placeholderResolveEnabled({}, 'production')).toBe(true);
    expect(placeholderResolveEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(false);
    expect(placeholderResolveEnabled({ MIMA_PLACEHOLDER_RESOLVE: '1' }, 'production')).toBe(true);
  });
  it('reads the booked names (several kids, notes in brackets, the placeholder text itself)', () => {
    expect(bookedNames('Junette Field')).toEqual([{ first: 'junette', last: 'field', display: 'junette field' }]);
    expect(bookedNames('Iko (gi), Rose (gi), Zephyr (gi)').map((n: { first: string }) => n.first)).toEqual(['iko', 'rose', 'zephyr']);
    expect(bookedNames('Ω.PLACEHOLDER STUDENT')).toEqual([]);
    expect(bookedNames('Meadow Kaʻanapali')[0].last).toBe('kaanapali'); // ʻokina folded (fictional name)
    expect(contactsIn('Kai (Mom 808-555-0199)', 'x anthony@example.com')).toEqual({ phones: ['8085550199'], emails: ['anthony@example.com'] });
  });
  it('Junette vs June: a 4+ letter first-name prefix with the same last name ranks right under an exact match', () => {
    expect(nameScore({ first: 'junette', last: 'field' }, 'june', 'field').score).toBeGreaterThanOrEqual(70);
    expect(nameScore({ first: 'junette', last: 'field' }, 'jun', 'field').score).toBeLessThan(70); // only 3 letters
    expect(nameScore({ first: 'junette', last: 'field' }, 'junette', 'field').score).toBeGreaterThan(nameScore({ first: 'junette', last: 'field' }, 'june', 'field').score);
    expect(nameScore({ first: 'william', last: 'ng' }, 'liam', 'ng').reason).toMatch(/nickname/);
  });
  it('a guardian phone match outranks every name match; siblings of a strong match are listed', () => {
    const s = (id: string, first: string, last: string, g: string[] = []) => ({ id, first, last, name: `${first} ${last}`, rank: '', klass: '', guardianIds: g, active: true });
    const out = rankCandidates([{ first: 'junette', last: 'field', display: 'junette field' }], [s('a', 'June', 'Field', ['g']), s('b', 'Robin', 'Field', ['g']), s('c', 'Zed', 'Other', ['h'])], { byStudent: new Map([['c', { kind: 'phone', ends: '0101' }]]) });
    expect(out.map((x: { id: string }) => x.id)).toEqual(['c', 'a', 'b']);
    expect(out[0].strength).toBe('strong');
    expect(out[2].reasons.join(' ')).toMatch(/Sibling of June Field/);
  });
});

describe('t282u GET suggestions (read only, always on, even on LIVE with the flag off)', () => {
  it('Junette Field -> June Field first (phone + prefix), her sibling listed, "already on this class" flagged; nothing written', async () => {
    const { req, m } = setup('production', { booked: 'Junette Field', notes: 'Booking Processor: no student found … Dad 808-555-0101', dupFor: JUNE }, { MIMA_PLACEHOLDER_RESOLVE: '0' });
    const r = await req('GET', `/api/placeholder-resolve?rowId=${ROW}`);
    expect(r.status).toBe(200);
    const text = await r.text();
    const v = JSON.parse(text);
    expect(v.enabled).toBe(false); // the WRITE is off on LIVE
    expect(v.booked).toBe('Junette Field');
    expect(v.candidates[0]).toMatchObject({ id: JUNE, name: 'June Field', belt: 'Yellow Belt, 1 Stripe', guardianFirst: 'Anthony', strength: 'strong', alreadyOnClassRowId: 'recDemoNleOvfKLfN' });
    expect(v.candidates[0].reasons.join(' | ')).toMatch(/Guardian phone matches the booking \(…0101\).*start of “Junette”/);
    expect(v.candidates.map((c: { id: string }) => c.id)).toContain(SIB);
    expect(v.candidates.find((c: { id: string }) => c.id === SIB).reasons.join(' ')).toMatch(/Guardian phone|Sibling/);
    expect(v.candidates.length).toBeLessThanOrEqual(8);
    expect(text).not.toMatch(/555-0101|8085550101|anthony@example/); // no phone or email leaves the server
    expect(text).not.toMatch(/guardianIds|score/);
    expect(writes(m.calls)).toEqual([]);
  });
  it('phone-only match: booked "Kai" + a phone in the notes -> Ronan Smith first, by guardian phone', async () => {
    const { req } = setup('test', { booked: 'Kai', notes: 'Mom called from 808 555 0199' });
    const v = await (await req('GET', `/api/placeholder-resolve?rowId=${ROW}`)).json();
    expect(v.enabled).toBe(true);
    expect(v.candidates[0]).toMatchObject({ id: KAI, name: 'Ronan Smith', guardianFirst: 'Jen', strength: 'strong' });
    expect(v.candidates[0].reasons[0]).toBe('Guardian phone matches the booking (…0199)');
    expect(v.guardianPhoneEnds).toEqual(['0199']);
  });
  it('needs the coach session; refuses a card that is not on the placeholder', async () => {
    const a = setup('test', { booked: 'Junette Field' });
    expect((await a.req('GET', `/api/placeholder-resolve?rowId=${ROW}`, undefined, false)).status).toBe(403);
    const b = setup('test', { booked: 'Junette Field', rowStudent: JUNE });
    expect((await b.req('GET', `/api/placeholder-resolve?rowId=${ROW}`)).status).toBe(409);
  });
});

describe('t282u POST relink', () => {
  it('flag OFF (MIMA_PLACEHOLDER_RESOLVE=0): refused, nothing written', async () => {
    const { req, m } = setup('production', { booked: 'Junette Field' }, { MIMA_PLACEHOLDER_RESOLVE: '0' });
    const r = await req('POST', '/api/placeholder-resolve', { rowId: ROW, studentId: JUNE });
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe('placeholder_resolve_off');
    expect(writes(m.calls)).toEqual([]);
  });
  it('flag ON: ONE PATCH of that row with student_linked only (typecast off); never attendance_code', async () => {
    const { req, m } = setup('test', { booked: 'Junette Field' });
    const r = await req('POST', '/api/placeholder-resolve', { rowId: ROW, studentId: JUNE });
    expect(r.status).toBe(200);
    const w = writes(m.calls);
    expect(w.length).toBe(1);
    expect(w[0].method).toBe('PATCH');
    expect(w[0].path).toMatch(new RegExp(`/${ROW}$`));
    expect(w[0].body).toEqual({ fields: { fldDemoNGvSZjUkeG: [JUNE] }, typecast: false, returnFieldsByFieldId: true });
    expect(JSON.stringify(w)).not.toMatch(/attendance_code|fldDemoDlyHcBZZkA|fldDemoRJZCnyniBR/);
  });
  it('the June duplicate case: hard 409 "Duplicate. Tell Renee (Admin)."; confirmDuplicate is refused; no write ever', async () => {
    const { req, m } = setup('test', { booked: 'Junette Field', dupFor: JUNE });
    const r = await req('POST', '/api/placeholder-resolve', { rowId: ROW, studentId: JUNE });
    expect(r.status).toBe(409);
    const j = await r.json();
    expect(j.error).toBe('duplicate');
    expect(j.message).toBe('Duplicate. Tell Renee (Admin).');
    const again = await req('POST', '/api/placeholder-resolve', { rowId: ROW, studentId: JUNE, confirmDuplicate: true });
    expect(again.status).toBe(403);
    expect(writes(m.calls)).toEqual([]);
  });
  it('re-reads the row right before the PATCH: if it changed after the first read, refuse and write nothing', async () => {
    const { req, m } = setup('test', { booked: 'Junette Field', flipOnRead: 2 });
    const r = await req('POST', '/api/placeholder-resolve', { rowId: ROW, studentId: SIB });
    expect(r.status).toBe(409);
    expect((await r.json()).error).toBe('not_placeholder');
    expect(writes(m.calls)).toEqual([]);
  });
  it('writes ONE audit line per relink: rowId, old value, new student id, coach, time', async () => {
    const { req, store } = setup('test', { booked: 'Junette Field' });
    expect((await req('POST', '/api/placeholder-resolve', { rowId: ROW, studentId: JUNE })).status).toBe(200);
    const log = await store.get('resolvelog:2026-11-18');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ rowId: ROW, old: [PLACEHOLDER], newStudentId: JUNE });
    expect(typeof log[0].coach).toBe('string');
    expect(typeof log[0].at).toBe('string');
  });
  it('refuses extra fields, the placeholder itself, a non-placeholder card, and no coach session', async () => {
    const { req, m } = setup('test', { booked: 'Junette Field' });
    expect((await req('POST', '/api/placeholder-resolve', { rowId: ROW, studentId: JUNE, attendance_code: 'Present' })).status).toBe(403);
    expect((await req('POST', '/api/placeholder-resolve', { rowId: ROW, studentId: PLACEHOLDER })).status).toBe(400);
    expect((await req('POST', '/api/placeholder-resolve', { rowId: ROW, studentId: JUNE }, false)).status).toBe(403);
    expect(writes(m.calls)).toEqual([]);
    const b = setup('test', { booked: 'x', rowStudent: JUNE });
    expect((await b.req('POST', '/api/placeholder-resolve', { rowId: ROW, studentId: SIB })).status).toBe(409);
    expect(writes(b.m.calls)).toEqual([]);
  });
});
