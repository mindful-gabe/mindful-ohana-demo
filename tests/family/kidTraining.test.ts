import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig, publicConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { airtableDirectory, memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture, FIXTURE_CLASSES } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { memoryKidsStore } from '../../server/family/kids.mjs';
// @ts-expect-error plain .mjs server module
import { cheerFor, kidTraining } from '../../server/family/kidTraining.mjs';

// Phase 8: the kid's own "My training". Own record only, kind words only, flag off by default.
const SECRET = 't'.repeat(48);
const STAFF = 's'.repeat(40);
const NOW = Date.parse('2026-11-18T18:00:00Z'); // Wed 8:00 AM HST
const rid = (s: string) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);
const cls = (code: string) => FIXTURE_CLASSES.find((c: { code: string }) => c.code === code).id;
const byId = new Map(FIXTURE_CLASSES.map((c: { id: string }) => [c.id, c]));
const H = (date: string, present: boolean, code = 'ID_08') => ({ date, classId: cls(code), present });

describe('Phase 8: kidTraining()', () => {
  const base = { rank: 'Gray-White Belt, 1 White Stripe', firstDay: '2023-01-09', enrollments: [{ id: 'e1', classId: cls('ID_08'), status: 'Enrolled!' }, { id: 'e2', classId: cls('ID_11'), status: 'Enrolled!' }] };
  it('counts the streak from the latest class, this month and the last 60 days; next 3 classes in order', () => {
    const t = kidTraining({ student: { ...base, history: [H('2026-11-12', true), H('2026-11-11', true), H('2026-11-05', false), H('2026-10-29', true), H('2026-11-13', true, 'ID_11')] }, classesById: byId, today: '2026-11-18', nowMinutes: 8 * 60 });
    expect(t).toMatchObject({ historyKnown: true, streak: 3, thisMonth: 3, last60: 4, onBreak: false, since: '2023-01-09' });
    expect(t.recent.map((r: any) => r.present)).toEqual([true, false, true, true, true]);
    expect(t.next.map((n: any) => `${n.date} ${n.time} ${n.title}`)).toEqual(['2026-11-18 4pm Samurai Squad', '2026-11-19 4pm Samurai Squad', '2026-11-25 4pm Samurai Squad']);
    expect(t.next[0].today).toBe(true);
    expect(t.cheer).toBe('3 in a row! Keep that fire going.');
  });
  it("skips today's class once it's over, paused dates and cancelled enrollments", () => {
    const late = kidTraining({ student: { ...base, history: [] }, classesById: byId, today: '2026-11-18', nowMinutes: 17 * 60 + 5 });
    expect(late.next[0].date).toBe('2026-11-19');
    const paused = kidTraining({ student: { ...base, enrollments: [{ id: 'e1', classId: cls('ID_08'), status: 'Enrolled!', pauseStart: '2026-11-01', pauseEnd: '2026-12-31' }], history: [] }, classesById: byId, today: '2026-11-18' });
    expect(paused).toMatchObject({ onBreak: true, next: [] });
    expect(paused.cheer).toMatch(/on a break/);
    const gone = kidTraining({ student: { ...base, enrollments: [{ id: 'e1', classId: cls('ID_08'), status: 'Cancelled' }], history: [] }, classesById: byId, today: '2026-11-18' });
    expect(gone.next).toEqual([]);
  });
  it('without day-by-day history (live Airtable today) hides the streak instead of showing 0, and uses the 60-day count', () => {
    const t = kidTraining({ student: { ...base, classes60: 13, history: [] }, classesById: byId, today: '2026-11-18' });
    expect(t).toMatchObject({ historyKnown: false, streak: null, thisMonth: null, last60: 13, recent: [] });
    expect(t.cheer).toBe('13 classes in the last 2 months. Every class makes you stronger.');
  });
  it('cheers never compare kids or mention money', () => {
    const all = [cheerFor({ streak: 0, thisMonth: 0 }), cheerFor({ streak: 9, thisMonth: 4 }), cheerFor({ streak: 1, thisMonth: 1 }), cheerFor({ streak: null, last60: 0 }), cheerFor({ onBreak: true })];
    for (const c of all) expect(c).not.toMatch(/\b(than|rank(ed|ing)?|top|best|worst|other kids|pay|bill|\$|percent|%)\b/i);
  });
});

function setup(env: Record<string, string> = { FAMILY_FLAG_KID_TRAINING: '1' }) {
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_TOKEN: STAFF, FAMILY_FLAG_KIDS: '1', ...env });
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests: memoryRequestStore(), kids: memoryKidsStore(), now: () => NOW });
  const jar: Record<string, string> = {};
  let n = 1;
  async function call(method: string, path: string, body?: unknown, who = '', headers: Record<string, string> = {}) {
    const res = await h(new Request(`https://family.test${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined }), { ip: `192.0.2.${n++ % 250}` });
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }
  async function kidFor(student: string, username: string) {
    await call('POST', '/family-api/auth/phone/start', { phone: '8085550142' }, 'g');
    await call('POST', '/family-api/auth/phone/verify', { phone: '8085550142', code: '246810' }, 'g');
    const c = await call('POST', '/family-api/kids/guardian/consent', { studentId: rid('STU' + student), agree: true, version: 'kids-v1' }, 'g');
    await call('POST', `/family-api/kids/staff/consents/${c.body.id}/verify`, { staffName: 'Renee', minorConfirmed: true, guardianIdChecked: true }, '', { authorization: `Bearer ${STAFF}` });
    const k = await call('POST', '/family-api/kids/guardian/kids', { studentId: rid('STU' + student), username, pin: '480913' }, 'g');
    expect(k.status).toBe(201);
    const s = await call('POST', '/family-api/kids/auth/pin', { username, pin: '480913' }, username);
    expect(s.status).toBe(200);
  }
  return { cfg, call, kidFor };
}

describe('Phase 8: GET /family-api/kids/me/training', () => {
  it('is off by default (404) and listed in the public flags', async () => {
    const s = setup({});
    expect(publicConfig(s.cfg).flags.kidTraining).toBe(false);
    await s.kidFor('kai', 'kaisurf');
    expect((await s.call('GET', '/family-api/kids/me/training', undefined, 'kaisurf')).status).toBe(404);
  });
  it('needs a kid session (a grown-up session is not enough)', async () => {
    const s = setup();
    expect((await s.call('GET', '/family-api/kids/me/training')).status).toBe(401);
    await s.kidFor('kai', 'kaisurf');
    expect((await s.call('GET', '/family-api/kids/me/training', undefined, 'g')).status).toBe(401);
  });
  it("returns only the kid's own training, with no names, notes or billing", async () => {
    const s = setup();
    await s.kidFor('kai', 'kaisurf');
    const r = await s.call('GET', '/family-api/kids/me/training', undefined, 'kaisurf');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ rank: 'Gray-White Belt, 1 White Stripe', since: '2023-01-09', historyKnown: true, onBreak: false });
    expect(r.body.next[0]).toMatchObject({ date: '2026-11-18', time: '4pm', title: 'Samurai Squad', today: true });
    expect(Object.keys(r.body).sort()).toEqual(['assistingCredits', 'cheer', 'historyKnown', 'last60', 'next', 'onBreak', 'rank', 'recent', 'since', 'streak', 'thisMonth']);
    expect(JSON.stringify(r.body)).not.toMatch(/Meadow|Mia|Leilani|rec[A-Za-z0-9]{14}|Enrolled|\$/);
  });
});

describe('Phase 8: Airtable directory loadStudentFull (read-only)', () => {
  it('reads one student + enrollments with GET only', async () => {
    const methods: string[] = [];
    const fetchImpl = async (url: string, init: { method: string }) => {
      methods.push(init.method);
      const table = new URL(url).pathname.split('/').pop();
      const rec = (id: string, fields: Record<string, unknown>) => ({ id, fields });
      const data: Record<string, unknown[]> = {
        tblDemoYbCKcAQWGf: [rec('recDemoLMSTZTbKnG', { fldDemoGBkxrkzESK: 'Mia', fldDemoKTfdDOUabq: 'White Belt, 1 Yellow Stripe', fldDemoofxtKcmxeY: ['recDemorsxKInMkAc'] })],
        tblDemouxUHCNlnbX: [rec('recDemorsxKInMkAc', { fldDemoqJSITiVjfF: { name: 'Enrolled!' }, fldDemoeFWHxbNLBq: ['recDemoQzLVPsLSoN'], fldDemomgEDiquecf: '2024-08-12', fldDemonnbtCOfEkO: 14 })],
      };
      return new Response(JSON.stringify({ records: data[table!] || [] }), { status: 200 });
    };
    const d = airtableDirectory({ baseId: 'appDemohSDeqkOvhL', pat: 'patFAKE.' + 'a'.repeat(40), fetchImpl, today: () => '2026-11-18' });
    const st = await d.loadStudentFull('recDemoLMSTZTbKnG');
    expect(st).toMatchObject({ firstName: 'Mia', classes60: 14, history: [], enrollments: [{ classId: 'recDemoQzLVPsLSoN', status: 'Enrolled!' }] });
    expect(await d.loadStudentFull('not-a-record')).toBeNull();
    expect(new Set(methods)).toEqual(new Set(['GET']));
  });
});
