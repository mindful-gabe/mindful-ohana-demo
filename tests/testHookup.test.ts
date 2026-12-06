// v1.5.2-dev TEST-base hookup: live-base guard, payload mapping, rate limit, proxy routes,
// and the client-side routing. No network: Airtable is a fake fetch in every test.
const CUSTOM_BASE = 'appDemongrGftEXyb';
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
// @ts-expect-error plain .mjs server modules (no type declarations)
import { ALLOWED_TEST_BASES, GuardError, LIVE_BASE_ID, assertNotLiveBase, loadConfig, redact } from '../server/config.mjs';
// @ts-expect-error plain .mjs server modules
import { F, PayloadError, READ_FIELDS, WRITE_FIELDS, dateFormula, patchToFields, recordToRow, recordsToRoster } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs server modules
import { createRateLimiter, createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server modules
import { createHandler } from '../server/proxy.mjs';
import { markPatch } from '../src/domain/attendanceMark';
import { createTestHookupApi } from '../src/api/http/testHookupAdapter';
import { ApiError, type ProxyApi } from '../src/api/contract';
import type { HttpProxyAdapter } from '../src/api/http/httpAdapter';

const TEST_BASE = 'appDemoQQnVtsJJwI'; // the approved MiMA TEST base
const FAKE_PAT = 'patFAKEFAKEFAKE12.' + 'a'.repeat(64);
const env = (over: Record<string, string | undefined> = {}) => ({ AIRTABLE_BASE_ID: TEST_BASE, AIRTABLE_PAT: FAKE_PAT, STUDIO_PIN: '2468', ...over });
const REC = 'recDemoRWluMXfUsr';

describe('live-base guard', () => {
  it('refuses the live MiMA base in any form', () => {
    for (const v of [LIVE_BASE_ID, ` ${LIVE_BASE_ID} `, LIVE_BASE_ID.toLowerCase(), `${LIVE_BASE_ID}/tblDemoBtlcYXsjdg`]) {
      expect(() => assertNotLiveBase(v)).toThrow(GuardError);
    }
    expect(LIVE_BASE_ID).toBe('appDemohSDeqkOvhL');
  });
  it('refuses a missing or malformed base id, accepts a TEST id', () => {
    expect(() => assertNotLiveBase(undefined)).toThrow(/not set/);
    expect(() => assertNotLiveBase('')).toThrow(/not set/);
    expect(() => assertNotLiveBase('tblDemoBtlcYXsjdg')).toThrow(/does not look like/);
    expect(assertNotLiveBase(` ${TEST_BASE} `)).toBe(TEST_BASE);
  });
  it('allowlist: only the MiMA TEST base (appDemoQQnVtsJJwI); any other base is refused', () => {
    expect(ALLOWED_TEST_BASES).toEqual(['appDemoQQnVtsJJwI']);
    expect(() => assertNotLiveBase('appDemongrGftEXyb')).toThrow(/not the approved MiMA TEST base/);
    expect(() => loadConfig(env({ AIRTABLE_BASE_ID: CUSTOM_BASE }))).toThrow(GuardError);
  });
  it('loadConfig refuses to start on the live base, a missing PAT, or a missing studio PIN', () => {
    expect(() => loadConfig(env({ AIRTABLE_BASE_ID: LIVE_BASE_ID }))).toThrow(/LIVE MiMA base/);
    expect(() => loadConfig(env({ AIRTABLE_PAT: undefined }))).toThrow(/AIRTABLE_PAT/);
    expect(() => loadConfig(env({ STUDIO_PIN: undefined }))).toThrow(/STUDIO_PIN/);
    expect(() => loadConfig(env({ STUDIO_PIN: '12ab' }))).toThrow(/digits/);
  });
  it('the PAT never shows up when the config is printed, and redact() scrubs it', () => {
    const cfg = loadConfig(env());
    expect(cfg.pat).toBe(FAKE_PAT);
    expect(JSON.stringify(cfg)).not.toContain(FAKE_PAT);
    expect(Object.keys(cfg)).not.toContain('pat');
    expect(redact(`oops ${FAKE_PAT} and Bearer ${FAKE_PAT}`, cfg)).not.toContain(FAKE_PAT);
  });
  it('rate limit is capped under 5 req/s', () => {
    expect(loadConfig(env()).rps).toBe(4);
    expect(loadConfig(env({ AIRTABLE_MAX_RPS: '50' })).rps).toBe(4.5);
    expect(loadConfig(env({ AIRTABLE_MAX_RPS: 'x' })).rps).toBe(4);
  });
});

describe('payload mapping: the app mark -> Airtable fields', () => {
  it('writes only present_yes_no / absent_yes_no for each mark', () => {
    expect(WRITE_FIELDS).toEqual(['fldDemoRJZCnyniBR', 'fldDemokyOGSvrdpy']); // present_yes_no, absent_yes_no (field IDs)
    expect(patchToFields(markPatch('present'))).toEqual({ fldDemoRJZCnyniBR: true, fldDemokyOGSvrdpy: false });
    expect(patchToFields(markPatch('absent'))).toEqual({ fldDemoRJZCnyniBR: false, fldDemokyOGSvrdpy: true });
    expect(patchToFields(markPatch('blank'))).toEqual({ fldDemoRJZCnyniBR: false, fldDemokyOGSvrdpy: false });
    // Older single-field patches keep the two checkboxes exclusive.
    expect(patchToFields({ present: true })).toEqual({ fldDemoRJZCnyniBR: true, fldDemokyOGSvrdpy: false });
    expect(patchToFields({ present: false })).toEqual({ fldDemoRJZCnyniBR: false });
    expect(patchToFields({ absent: true })).toEqual({ fldDemokyOGSvrdpy: true, fldDemoRJZCnyniBR: false });
  });
  it('rejects any other field, both true, non-booleans, and empty bodies', () => {
    for (const bad of [{ attendance_code: 'Present' }, { fldDemoDlyHcBZZkA: 'Present' }, { present: true, coachNote: 'x' }, { attendanceDetail: 'Regular' }, { fldDemoRJZCnyniBR: true }]) {
      expect(() => patchToFields(bad)).toThrow(PayloadError);
    }
    expect(() => patchToFields({ present: true, absent: true })).toThrow(/both/);
    expect(() => patchToFields({ present: 'yes' })).toThrow(/true or false/);
    expect(() => patchToFields({})).toThrow(/Nothing/);
    expect(() => patchToFields(null)).toThrow(PayloadError);
  });
  it('the roster read returns absent_yes_no and never attendance_code', () => {
    expect(READ_FIELDS).toContain('fldDemokyOGSvrdpy');
    expect(READ_FIELDS).toContain('fldDemoRJZCnyniBR');
    expect(READ_FIELDS).not.toContain('fldDemoDlyHcBZZkA'); // attendance_code
    const rec = {
      id: REC,
      fields: {
        [F.date]: '2026-11-16',
        [F.present]: false,
        [F.absent]: true,
        fldDemoDlyHcBZZkA: 'Absent',
        [F.studentName]: ['Lani Cruz'],
        [F.classLink]: ['recCLASSAAAAAAAA01'],
        [F.className]: ['4:00 Samurai Squad'],
        [F.photo]: [{ id: 'att1', url: 'https://example.test/p.jpg', filename: 'p.jpg' }],
        [F.detail]: 'Regular',
        [F.presents60]: [7],
      },
    };
    const row = recordToRow(rec, { gymId: 'g', date: '2026-11-16', isTestBase: true });
    expect(row).toMatchObject({ id: REC, isTest: true, present: false, absent: true, studentName: 'Lani Cruz', classId: 'recCLASSAAAAAAAA01', role: 'student', presents60ThisEnrollment: 7 });
    expect(JSON.stringify(row)).not.toContain('fldDemoDlyHcBZZkA');
    // Present wins if both boxes were ever ticked by hand in Airtable.
    expect(recordToRow({ id: REC, fields: { [F.present]: true, [F.absent]: true } }, { gymId: 'g', date: 'd', isTestBase: true })).toMatchObject({ present: true, absent: false });
    const roster = recordsToRoster([rec, { id: 'recB', fields: { [F.classLink]: ['recCLASSAAAAAAAA00'], [F.className]: ['3:10 Mini Ninjas'], [F.detail]: 'Coach' } }], { gymId: 'g', date: '2026-11-16', isTestBase: true });
    expect(roster.classes.map((c: { label: string }) => c.label)).toEqual(['3:10 Mini Ninjas', '4:00 Samurai Squad']);
    expect(roster.rows[1].role).toBe('coach');
  });
  it('v1.5.3: TEST-base class names ("#01_Mon_3pm") sort and time correctly', async () => {
    const { classTimeMinutes } = await import('../src/domain/roster');
    expect(classTimeMinutes('#01_Mon_3pm')).toBe(15 * 60);
    expect(classTimeMinutes('#03_Mon_5pm')).toBe(17 * 60);
    expect(classTimeMinutes('#12_Sat_10am')).toBe(10 * 60);
    expect(classTimeMinutes('Mon 4:30pm')).toBe(16 * 60 + 30);
    expect(classTimeMinutes('4:00 Samurai Squad')).toBe(16 * 60);
    const mk = (id: string, name: string) => ({ id, fields: { [F.classLink]: [id], [F.className]: [name] } });
    const ro = recordsToRoster([mk('recC', '#03_Mon_5pm'), mk('recA', '#01_Mon_3pm'), mk('recB', '#02_Mon_4pm')], { gymId: 'g', date: 'd', isTestBase: true });
    expect(ro.classes.map((c: { label: string }) => c.label)).toEqual(['#01_Mon_3pm', '#02_Mon_4pm', '#03_Mon_5pm']);
  });

  it('the date filter only takes YYYY-MM-DD', () => {
    expect(dateFormula('2026-11-16')).toBe("DATETIME_FORMAT({attendance_date}, 'YYYY-MM-DD') = '2026-11-16'");
    expect(() => dateFormula("2026-11-16' OR TRUE()")).toThrow(PayloadError);
  });
});

function fakeFetch(reply: (url: string, init: RequestInit) => { status?: number; body: unknown }) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = reply(url, init);
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.body } as Response;
  };
  return { fn, calls };
}
const noWait = (fn: () => Promise<unknown>) => fn();

describe('Airtable client (fake fetch, nothing leaves the box)', () => {
  it('PATCH targets the TEST base and sends only the two checkboxes', async () => {
    const cfg = loadConfig(env());
    const f = fakeFetch(() => ({ body: { id: REC, fields: { [F.present]: false, [F.absent]: true } } }));
    const c = createAirtableClient(cfg, { fetchImpl: f.fn, limiter: noWait });
    await c.patchAttendance(REC, markPatch('absent'));
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe(`https://api.airtable.com/v0/${TEST_BASE}/tblDemoBtlcYXsjdg/${REC}`);
    expect(f.calls[0].url).not.toContain(LIVE_BASE_ID);
    expect(f.calls[0].init.method).toBe('PATCH');
    expect(JSON.parse(String(f.calls[0].init.body))).toEqual({ fields: { fldDemoRJZCnyniBR: false, fldDemokyOGSvrdpy: true }, typecast: false, returnFieldsByFieldId: true });
  });
  it('re-checks the guard on every call: a live base id never reaches fetch', async () => {
    const live = { baseId: LIVE_BASE_ID, table: 'tblDemoBtlcYXsjdg', rps: 4, pat: FAKE_PAT };
    const f = fakeFetch(() => ({ body: {} }));
    const c = createAirtableClient(live, { fetchImpl: f.fn, limiter: noWait });
    await expect(c.patchAttendance(REC, markPatch('present'))).rejects.toThrow(GuardError);
    await expect(c.listByDate('2026-11-16')).rejects.toThrow(GuardError);
    expect(f.calls).toHaveLength(0);
  });
  it('refuses a non-record id and a forbidden field before any request', async () => {
    const f = fakeFetch(() => ({ body: {} }));
    const c = createAirtableClient(loadConfig(env()), { fetchImpl: f.fn, limiter: noWait });
    await expect(c.patchAttendance('../tblOther', markPatch('present'))).rejects.toThrow(/record id/);
    await expect(c.patchAttendance(REC, { attendance_code: 'Present' })).rejects.toThrow(PayloadError);
    expect(f.calls).toHaveLength(0);
  });
  it('roster read asks for the date + read fields (absent_yes_no included) and follows pages', async () => {
    let n = 0;
    const f = fakeFetch(() => (n++ === 0 ? { body: { records: [{ id: 'r1', fields: {} }], offset: 'o1' } } : { body: { records: [{ id: 'r2', fields: {} }] } }));
    const c = createAirtableClient(loadConfig(env()), { fetchImpl: f.fn, limiter: noWait });
    const recs = await c.listByDate('2026-11-16');
    expect(recs.map((r: { id: string }) => r.id)).toEqual(['r1', 'r2']);
    const u = new URL(f.calls[0].url);
    expect(u.searchParams.getAll('fields[]')).toContain('fldDemokyOGSvrdpy');
    expect(u.searchParams.getAll('fields[]')).not.toContain('fldDemoDlyHcBZZkA');
    expect(u.searchParams.get('returnFieldsByFieldId')).toBe('true');
    expect(u.searchParams.get('filterByFormula')).toContain("'2026-11-16'");
    expect(new URL(f.calls[1].url).searchParams.get('offset')).toBe('o1');
  });
  it('maps a 429 to a retryable 503 and never puts the PAT in the error', async () => {
    const f = fakeFetch(() => ({ status: 429, body: {} }));
    const c = createAirtableClient(loadConfig(env()), { fetchImpl: f.fn, limiter: noWait });
    const err = await c.patchAttendance(REC, markPatch('present')).catch((e: Error) => e);
    expect(err).toMatchObject({ status: 503, code: 'rate_limited' });
    expect(String(err.message)).not.toContain(FAKE_PAT);
  });
  it('rate limiter: request starts are spaced 250 ms apart at 4 req/s (under 5/s)', async () => {
    let t = 0;
    const starts: number[] = [];
    const schedule = createRateLimiter(4, { now: () => t, sleep: async (ms: number) => void (t += ms) });
    await Promise.all(Array.from({ length: 6 }, () => schedule(async () => starts.push(t))));
    expect(starts).toEqual([0, 250, 500, 750, 1000, 1250]);
    const inAnySecond = Math.max(...starts.map((s) => starts.filter((x) => x >= s && x < s + 1000).length));
    expect(inAnySecond).toBeLessThan(5);
  });
});

// Minimal req/res fakes for the proxy handler.
function call(handler: (req: unknown, res: unknown) => Promise<void>, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; json: any }>((resolve) => {
    const req = Object.assign(new EventEmitter(), { method, url, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) }) as any;
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
    req[Symbol.asyncIterator] = async function* () {
      yield* chunks;
    };
    let status = 0;
    const res = {
      writeHead: (s: number) => void (status = s),
      end: (d: string) => resolve({ status, json: JSON.parse(d) }),
    };
    void handler(req, res);
  });
}

describe('proxy routes', () => {
  function setup() {
    const cfg = loadConfig(env());
    const writes: { id: string; patch: unknown }[] = [];
    const logs: string[] = [];
    const client = {
      listByDate: async () => [{ id: REC, fields: { [F.present]: false, [F.absent]: true, [F.className]: ['4:00 Samurai Squad'], [F.classLink]: ['recCLASSAAAAAAAA01'] } }],
      patchAttendance: async (id: string, patch: Record<string, boolean>) => {
        writes.push({ id, patch });
        const fields = patchToFields(patch);
        return { id, fields };
      },
    };
    const handler = createHandler(cfg, { client, log: (s: string) => logs.push(s) });
    return { handler, writes, logs };
  }
  async function signIn(handler: any) {
    const r = await call(handler, 'POST', '/api/auth', { pin: '2468', role: 'studio' });
    return { Authorization: `Bearer ${r.json.token}` };
  }

  it('studio PIN from env signs in; wrong PIN and no token are refused', async () => {
    const { handler } = setup();
    expect((await call(handler, 'POST', '/api/auth', { pin: '0000', role: 'studio' })).status).toBe(401);
    expect((await call(handler, 'POST', '/api/auth', { pin: '2468', role: 'coach' })).status).toBe(501);
    expect((await call(handler, 'GET', '/api/roster?date=2026-11-16')).status).toBe(401);
    const ok = await call(handler, 'POST', '/api/auth', { pin: '2468', role: 'studio' });
    expect(ok.status).toBe(200);
    expect(ok.json.role).toBe('device');
  });
  it('GET /api/roster returns absent from absent_yes_no', async () => {
    const { handler } = setup();
    const h = await signIn(handler);
    const r = await call(handler, 'GET', '/api/roster?date=2026-11-16', undefined, h);
    expect(r.status).toBe(200);
    expect(r.json.rows[0]).toMatchObject({ id: REC, absent: true, present: false, isTest: true });
    expect((await call(handler, 'GET', '/api/roster?date=today', undefined, h)).status).toBe(400);
  });
  it('PATCH /api/attendance/:id accepts present/absent only', async () => {
    const { handler, writes, logs } = setup();
    const h = await signIn(handler);
    const r = await call(handler, 'PATCH', `/api/attendance/${REC}`, markPatch('absent'), h);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ id: REC, present: false, absent: true });
    expect(writes).toEqual([{ id: REC, patch: { present: false, absent: true } }]);
    const bad = await call(handler, 'PATCH', `/api/attendance/${REC}`, { present: true, attendanceDetail: 'Trial' }, h);
    expect(bad.status).toBe(400);
    expect(bad.json.code).toBe('field_not_allowed');
    expect(logs.join('\n')).not.toContain(FAKE_PAT);
  });
  it('other routes are 501 in the TEST hookup; health never shows the base id', async () => {
    const { handler } = setup();
    const h = await signIn(handler);
    expect((await call(handler, 'POST', '/api/attendance', { classId: 'x' }, h)).status).toBe(501);
    expect((await call(handler, 'POST', '/api/students', {}, h)).status).toBe(501);
    const health = await call(handler, 'GET', '/api/health');
    expect(health.json).toMatchObject({ ok: true, testBase: true });
    expect(JSON.stringify(health.json)).not.toContain(TEST_BASE);
  });
});

describe('client: TEST hookup routing', () => {
  it('attendance goes to the proxy, record-creating calls are refused, the rest stays on the mock', async () => {
    const hits: string[] = [];
    const http = {
      auth: async () => (hits.push('http.auth'), { token: 't', role: 'device', gymId: 'g', expiresAt: 0 }),
      getRoster: async () => (hits.push('http.getRoster'), { gymId: 'g', date: 'd', classes: [], rows: [] }),
      patchAttendance: async (_id: string, p: unknown) => (hits.push(`http.patch ${JSON.stringify(p)}`), {}),
    } as unknown as HttpProxyAdapter;
    const mock = {
      mode: 'mock',
      gymId: 'g',
      auth: async (_p: string, role: string) => (hits.push(`mock.auth ${role}`), {}),
      getCoachSchedule: async function (this: { gymId: string }) {
        hits.push(`mock.schedule ${this.gymId}`);
        return {};
      },
    } as unknown as ProxyApi;
    const api = createTestHookupApi(mock, http);
    expect(api.mode).toBe('http');
    await api.auth('2468', 'studio');
    await api.auth('1234', 'coach');
    await api.getRoster('2026-11-16');
    await api.patchAttendance(REC, markPatch('blank'));
    await api.getCoachSchedule('2026-11-16');
    expect(hits).toEqual(['http.auth', 'mock.auth coach', 'http.getRoster', 'http.patch {"present":false,"absent":false}', 'mock.schedule g']);
    await expect(api.addToRoster({} as never)).rejects.toBeInstanceOf(ApiError);
    await expect(api.createStudent({} as never)).rejects.toMatchObject({ status: 501 });
  });
  it('the default build stays mock-only, and the client never imports server/ or holds a base id', () => {
    const idx = fs.readFileSync(path.resolve('src/api/impl.ts'), 'utf8');
    expect(idx).toMatch(/VITE_API_MODE === 'test-proxy' \? 'test-proxy' : 'mock'/);
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const f of walk(path.resolve('src'))) {
      const t = fs.readFileSync(f, 'utf8');
      expect(t, f).not.toMatch(/from ['"][./]*server\//);
      expect(t, f).not.toMatch(/AIRTABLE_BASE_ID|AIRTABLE_PAT/);
    }
  });
  it('.env.example holds placeholders only', () => {
    const ex = fs.readFileSync(path.resolve('.env.example'), 'utf8');
    expect(ex).toMatch(/AIRTABLE_BASE_ID=/);
    expect(ex).not.toMatch(/\bpat[A-Za-z0-9]{14}\./);
    expect(ex).not.toMatch(/AIRTABLE_BASE_ID=appDemohSDeqkOvhL/);
    const gi = fs.readFileSync(path.resolve('.gitignore'), 'utf8');
    expect(gi).toMatch(/^\.env\.proxy$/m);
  });
});

describe('v1.5.3 go-live: two pinned profiles', () => {
  it('test profile: ONLY appDemoQQnVtsJJwI; production: ONLY appDemohSDeqkOvhL and only when asked for', async () => {
    // @ts-expect-error plain .mjs server module
    const { assertBaseForProfile, PROFILES } = await import('../server/config.mjs');
    expect(PROFILES.test.baseId).toBe('appDemoQQnVtsJJwI');
    expect(PROFILES.production.baseId).toBe('appDemohSDeqkOvhL');
    expect(PROFILES.test.absentField).toBe('fldDemokyOGSvrdpy');
    expect(PROFILES.production.absentField).toBe('fldDemokyOGSvrdpy');
    expect(() => assertBaseForProfile(LIVE_BASE_ID, 'test')).toThrow(/LIVE/);
    expect(() => assertBaseForProfile('appDemoQQnVtsJJwI', 'production')).toThrow(/only talks to the live/);
    expect(() => assertBaseForProfile('appDemongrGftEXyb', 'production')).toThrow(GuardError);
    expect(assertBaseForProfile(LIVE_BASE_ID, 'production')).toBe(LIVE_BASE_ID);
    expect(() => assertBaseForProfile(LIVE_BASE_ID, 'prod')).toThrow(/Unknown/);
    // No profile = test, so the live base is refused unless AIRTABLE_PROFILE=production is set.
    expect(() => loadConfig(env({ AIRTABLE_BASE_ID: LIVE_BASE_ID }))).toThrow(GuardError);
    const live = loadConfig(env({ AIRTABLE_BASE_ID: LIVE_BASE_ID, AIRTABLE_PROFILE: 'production' }));
    expect(live).toMatchObject({ profile: 'production', isTestBase: false, fields: { present: 'fldDemoRJZCnyniBR', absent: 'fldDemokyOGSvrdpy' } });
    expect(() => loadConfig(env({ AIRTABLE_PROFILE: 'production' }))).toThrow(GuardError); // TEST base id under production
  });

  it('production writes ONLY present_yes_no + the LIVE absent_yes_no (fldDemokyOGSvrdpy); attendance_code never', async () => {
    const live = loadConfig(env({ AIRTABLE_BASE_ID: LIVE_BASE_ID, AIRTABLE_PROFILE: 'production' }));
    const f = fakeFetch(() => ({ body: { id: REC, fields: { fldDemoRJZCnyniBR: false, fldDemokyOGSvrdpy: true } } }));
    const c = createAirtableClient(live, { fetchImpl: f.fn, limiter: noWait });
    const rec = await c.patchAttendance(REC, markPatch('absent'));
    expect(f.calls[0].url).toBe(`https://api.airtable.com/v0/${LIVE_BASE_ID}/tblDemoBtlcYXsjdg/${REC}`);
    expect(JSON.parse(String(f.calls[0].init.body)).fields).toEqual({ fldDemoRJZCnyniBR: false, fldDemokyOGSvrdpy: true });
    expect(recordToRow(rec, { gymId: 'g', date: 'd', isTestBase: false, fields: c.fields })).toMatchObject({ present: false, absent: true, isTest: false });
    await expect(c.patchAttendance(REC, { fldDemoDlyHcBZZkA: 'Present' } as never)).rejects.toThrow(PayloadError);
    expect(() => patchToFields({ absent: true }, c.fields)).not.toThrow();
    const g = fakeFetch(() => ({ body: { records: [] } }));
    await createAirtableClient(live, { fetchImpl: g.fn, limiter: noWait }).listByDate('2026-11-16');
    const qs = new URL(g.calls[0].url).searchParams.getAll('fields[]');
    expect(qs).toContain('fldDemokyOGSvrdpy');
    expect(qs).not.toContain('fldDemoDlyHcBZZkA');
  });
});
