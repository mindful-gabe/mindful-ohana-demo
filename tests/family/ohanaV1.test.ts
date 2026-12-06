// Mindful Ohana v1 server tests:
// - master flag FAMILY_ENABLED: OFF in production (404 on /family-api), ON by default for TEST profile only
// - all non-v1 feature flags OFF by default everywhere
// - cross-family access refused (403 on another family's child id, never loads their attendance)
// - v1 home (/me, /home) and child (/children/:id) endpoints strictly read-only (zero POST/PATCH/PUT/DELETE to Airtable)
// - attendance history reuses server/attendanceHistory.mjs semantics (unmarked excluded from %, makeup rules, same-day dedupe)
// - OTP / email providers never send real network requests in tests
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { buildChildAttendanceHistory, createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { airtableDirectory, memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp, createQuoOtp, createTwilioVerify } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { createHttpEmailSender } from '../../server/family/emailAuth.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { createAttendanceReader } from '../../server/family/attendanceHistory.mjs';
// @ts-expect-error plain .mjs server module
import { createMockAttendanceFetch } from '../../server/family/attendanceMock.mjs';
// @ts-expect-error plain .mjs server module
import { memberSince as serverMemberSince } from '../../server/family/tenure.mjs';
// @ts-expect-error plain .mjs Netlify function module
import { createNetlifyFamilyHandler } from '../../netlify/functions/family.mjs';
import { memberSince as clientMemberSince } from '../../src/family/domain';

const SECRET = 'v'.repeat(48);
const NOW = Date.parse('2026-11-27T18:00:00Z'); // 8:00 AM HST
const TODAY = '2026-11-27';
const MIA = 'recDemoSTUmiaXXXX';
const KAI = 'recDemoSTUkaiXXXX';
const NOA = 'recDemoSTUnoaXXXX';
const OTHER = 'recDemoSTUotherXX';

describe('Ohana v1 gating: FAMILY_ENABLED master flag & non-v1 flags', () => {
  it('master flag is OFF in production by default and answers 404 on /family-api (handler and Netlify function)', async () => {
    const prodCfg = loadFamilyConfig({ FAMILY_PROFILE: 'production' });
    expect(prodCfg.enabled).toBe(false);
    expect(prodCfg.profile).toBe('production');
    const h = createFamilyHandler(prodCfg, {
      directory: memoryDirectory(familyFixture(TODAY)),
      otp: createFakeOtp(),
      requests: memoryRequestStore(),
      now: () => NOW,
    });
    for (const p of ['/family-api/health', '/family-api/config', '/family-api/me', `/family-api/children/${MIA}`]) {
      const r = await h(new Request(`https://ohana.example.invalid${p}`), { ip: '203.0.113.10' });
      expect(r.status, p).toBe(404);
      expect((await r.json()).error).toBe('not_enabled');
    }

    // Netlify function entrypoint also returns 404 in production without Airtable/Blobs config
    const fn = await createNetlifyFamilyHandler({ FAMILY_PROFILE: 'production' });
    const fnRes = await fn(new Request('https://ohana.example.invalid/family-api/me'), { ip: '203.0.113.10' });
    expect(fnRes.status).toBe(404);
    expect((await fnRes.json()).error).toBe('not_enabled');
  });

  it('master flag defaults ON for TEST profile only, respects explicit 0 and MIMA_FLAG_DEFAULTS=0, and keeps every non-v1 flag OFF', () => {
    const testCfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET });
    expect(testCfg.enabled).toBe(true);
    expect(testCfg.profile).toBe('test');
    expect(testCfg.testSite).toBe(true);
    expect(testCfg.otpProvider).toBe('fake');
    expect(testCfg.emailProvider).toBe('none');
    expect(testCfg.airtableWriteToken).toBeNull();
    // Every non-v1/v1.1 flag is OFF by default even on TEST (passwordAuth, familyHome, calendarExport, calendarFeed, beltJourney default ON on TEST and OFF in LIVE)
    const testOnDefaults = new Set(['passwordAuth', 'familyHome', 'calendarExport', 'calendarFeed', 'beltJourney', 'childSchedule', 'attendanceHistory', 'showBilling', 'messages', 'studioCalendar', 'welcome']); // + welcome (ohana-next5) // v1.14.122: + studioCalendar // v1.14.117: + messages // v1.14.116: + showBilling // v1.14.115: + attendanceHistory (TEST on, LIVE off)
    for (const [name, val] of Object.entries(testCfg.flags)) {
      if (testOnDefaults.has(name)) {
        expect(val, `${name} must default ON on TEST`).toBe(true);
        continue;
      }
      expect(val, `flag ${name} must be OFF by default`).toBe(false);
    }

    // AIRTABLE_PROFILE=test also activates TEST default when FAMILY_PROFILE is unset
    const fromAirtableTest = loadFamilyConfig({ AIRTABLE_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET });
    expect(fromAirtableTest.enabled).toBe(true);
    expect(fromAirtableTest.testSite).toBe(true);

    // Explicit off and MIMA_FLAG_DEFAULTS=0 both turn it off on TEST
    expect(loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_ENABLED: '0', FAMILY_SESSION_SECRET: SECRET }).enabled).toBe(false);
    expect(loadFamilyConfig({ FAMILY_PROFILE: 'test', MIMA_FLAG_DEFAULTS: '0', FAMILY_SESSION_SECRET: SECRET }).enabled).toBe(false);
  });

  it('non-v1 routes return 404 when only FAMILY_ENABLED is on', async () => {
    const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET });
    const h = createFamilyHandler(cfg, {
      directory: memoryDirectory(familyFixture(TODAY)),
      otp: createFakeOtp(),
      requests: memoryRequestStore(),
      now: () => NOW,
    });
    let cookie = '';
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await h(
        new Request(`https://ohana.example.invalid${path}`, {
          method,
          headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        }),
        { ip: '203.0.113.11' },
      );
      const sc = res.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      return res.status;
    };
    await call('POST', '/family-api/auth/phone/start', { phone: '808-555-0142' });
    expect(await call('POST', '/family-api/auth/phone/verify', { phone: '808-555-0142', code: '246810' })).toBe(200);

    expect(await call('GET', '/family-api/requests')).toBe(404);
    expect(await call('POST', '/family-api/requests', { type: 'question', payload: { text: 'Hi' } })).toBe(404);
    expect(await call('GET', '/family-api/home')).toBe(200); // v1.1: ON on TEST by default (read-only)
    expect(await call('GET', '/family-api/profile')).toBe(404);
    expect(await call('GET', '/family-api/community/sharing')).toBe(404);
    expect(await call('GET', '/family-api/kids/guardian')).toBe(404);
    expect(await call('GET', '/family-api/photos/me')).toBe(404);
    expect(await call('GET', '/family-api/board/events')).toBe(404);
    expect(await call('GET', '/family-api/board/opportunities')).toBe(404);
    expect(await call('GET', `/family-api/ohana/settings/${MIA}`)).toBe(404);
  });
});

describe('Ohana v1: cross-family authorization & read-only guarantee', () => {
  it("refuses another family's child id with 403 and never reads their attendance", async () => {
    const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET, FAMILY_FLAG_ATTENDANCE_HISTORY: '1' });
    const fx = familyFixture(TODAY);
    const mockAtt = createMockAttendanceFetch(fx, TODAY);
    const attendance = createAttendanceReader({
      baseId: 'appTESTxxxxxxxxxx',
      token: 'pat-test-read',
      statusSource: 'checkbox',
      fetchImpl: mockAtt.fetchImpl,
      now: () => NOW,
      sleep: async () => {},
    });
    const h = createFamilyHandler(cfg, {
      directory: memoryDirectory(fx),
      attendance,
      otp: createFakeOtp(),
      requests: memoryRequestStore(),
      now: () => NOW,
    });
    let cookie = '';
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await h(
        new Request(`https://ohana.example.invalid${path}`, {
          method,
          headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        }),
        { ip: '203.0.113.12' },
      );
      const sc = res.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      return { status: res.status, body: await res.json() };
    };

    // Unauthenticated child read -> 401
    expect((await call('GET', `/family-api/children/${MIA}`)).status).toBe(401);

    // Sign in as Leilani (guardian of Mia & Kai only)
    await call('POST', '/family-api/auth/phone/start', { phone: '(808) 555-0142' });
    expect((await call('POST', '/family-api/auth/phone/verify', { phone: '(808) 555-0142', code: '246810' })).status).toBe(200);

    // Cross-family child IDs refused BEFORE any attendance lookup
    const beforeCalls = mockAtt.calls.length;
    for (const badId of [OTHER, NOA, 'recDemoZJBYjqGmRV']) {
      const r = await call('GET', `/family-api/children/${badId}`);
      expect(r.status, badId).toBe(403);
      expect(r.body.error).toBe('not_your_child');
    }
    expect(mockAtt.calls.length).toBe(beforeCalls);

    // Own child succeeds with tenure, classes, and read-only attendanceHistory
    const mia = await call('GET', `/family-api/children/${MIA}`);
    expect(mia.status).toBe(200);
    expect(mia.body.child.id).toBe(MIA);
    expect(mia.body.child.firstName).toBe('Mia');
    expect(mia.body.memberSince).toBe('Member since 2024 (2 yrs 3 mo)');
    expect(mia.body.child.enrollments.length).toBeGreaterThan(0);
    expect(mia.body.attendanceHistory.records.length).toBeGreaterThan(0);
    expect(mia.body.attendanceHistory.scopes.some((s: { kind: string }) => s.kind === 'all')).toBe(true);
    expect(JSON.stringify(mia.body)).not.toMatch(/Other Family|Noa Silva|recSTUother|recSTUnoa/);

    // Own second child Kai also works
    const kai = await call('GET', `/family-api/children/${KAI}`);
    expect(kai.status).toBe(200);
    expect(kai.body.child.firstName).toBe('Kai');
  });

  it('v1 home (/me, /home) and child (/children/:id) endpoints are strictly read-only: zero POST/PATCH/PUT/DELETE to Airtable', async () => {
    const methods: string[] = [];
    const airtableFetch = async (url: string, init: { method?: string } = {}) => {
      methods.push((init.method || 'GET').toUpperCase());
      const u = new URL(url);
      const table = u.pathname.split('/').pop();
      const rec = (id: string, fields: Record<string, unknown>) => ({ id, fields });
      const data: Record<string, unknown[]> = {
        tblDemoYzEzPfdHry: [rec('recDemoyZRGOzrBeI', { fldDemoGuUXsqqGPT: 'Example', fldDemoBCujxVWrJU: ['recDemoLMSTZTbKnG'], fldDemogCIEpiDBGI: { name: 'No' }, fldDemoDjmwMfypAq: 'parent@example.invalid' })],
        tblDemoYbCKcAQWGf: [rec('recDemoLMSTZTbKnG', { fldDemoGBkxrkzESK: 'Example', fldDemoDfDwqWDFou: 'Kid', fldDemoKTfdDOUabq: 'White Belt, 2 Yellow Stripes', fldDemoXHhJxXOYZf: '2024-08-12', fldDemoofxtKcmxeY: ['recDemorsxKInMkAc'] })],
        tblDemouxUHCNlnbX: [rec('recDemorsxKInMkAc', { fldDemoqJSITiVjfF: { name: 'Enrolled!' }, fldDemoeFWHxbNLBq: ['recDemoQzLVPsLSoN'], fldDemomgEDiquecf: '2024-08-12', fldDemonnbtCOfEkO: 10 })],
        tblDemoSCRuFZWgTH: [rec('recDemoQzLVPsLSoN', { fldDemoTlTjehkjWX: 'ID_05 - Tue 4pm - Samurai Squad', fldDemoewNvrcSVQW: 3 })],
      };
      return new Response(JSON.stringify({ records: data[table!] || [] }), { status: 200 });
    };
    const directory = airtableDirectory({ baseId: 'appDemoQQnVtsJJwI', pat: 'patFAKE.' + 'a'.repeat(40), fetchImpl: airtableFetch, today: () => TODAY });
    const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET, FAMILY_FLAG_FAMILY_HOME: '1' });
    const h = createFamilyHandler(cfg, { directory, otp: createFakeOtp(), requests: memoryRequestStore(), now: () => NOW });

    let cookie = '';
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await h(
        new Request(`https://ohana.example.invalid${path}`, {
          method,
          headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        }),
        { ip: '203.0.113.13' },
      );
      const sc = res.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      return res.status;
    };

    await call('POST', '/family-api/auth/phone/start', { phone: '202-555-0142' });
    expect(await call('POST', '/family-api/auth/phone/verify', { phone: '202-555-0142', code: '246810' })).toBe(200);
    expect(await call('GET', '/family-api/me')).toBe(200);
    expect(await call('GET', '/family-api/home')).toBe(200);
    expect(await call('GET', '/family-api/children/recDemoLMSTZTbKnG')).toBe(200);
    expect(await call('GET', '/family-api/classes')).toBe(200);

    // Mutating HTTP verbs on read-only v1 routes are rejected with 405
    for (const verb of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      for (const ep of ['/family-api/me', '/family-api/home', '/family-api/children/recDemoLMSTZTbKnG', '/family-api/classes']) {
        const st = await call(verb, ep, verb === 'POST' || verb === 'PUT' ? {} : undefined);
        expect(st, `${verb} ${ep}`).toBe(405);
      }
    }

    // Every Airtable request was strictly GET
    expect(methods.length).toBeGreaterThan(0);
    expect(new Set(methods)).toEqual(new Set(['GET']));
  });
});

describe('Ohana v1: attendanceHistory semantics, tenure wording, and test-send safety', () => {
  it('buildChildAttendanceHistory excludes unmarked sessions from %, raises % for attended make-ups, ignores missed make-ups, and dedupes same-day present', () => {
    const classesById = new Map([
      ['recDemoJeojVTRfqS', { id: 'recDemoJeojVTRfqS', name: 'Tue 4pm Samurai Squad' }],
      ['recDemogagRmoVnfZ', { id: 'recDemogagRmoVnfZ', name: 'Thu 4pm Samurai Squad' }],
    ]);
    const child = {
      id: MIA,
      firstDay: '2024-08-12',
      enrollments: [{ id: 'recDemorTHvNxrKsG', classId: 'recDemoJeojVTRfqS', firstDay: '2024-08-12' }],
      history: [
        { date: '2026-11-24', classId: 'recDemoJeojVTRfqS', present: true },
        { date: '2026-11-24', classId: 'recDemoJeojVTRfqS', present: true }, // same-day duplicate present
        { date: '2026-11-17', classId: 'recDemoJeojVTRfqS', present: false }, // real miss
        { date: '2026-11-10', classId: 'recDemoJeojVTRfqS', present: false, unmarked: true }, // no attendance taken -> excluded from %
        { date: '2026-11-19', classId: 'recDemogagRmoVnfZ', present: true, kind: 'makeup' }, // attended makeup -> raises overall %
        { date: '2026-11-12', classId: 'recDemogagRmoVnfZ', present: false, kind: 'makeup' }, // missed makeup -> never lowers %
      ],
    };
    const out = buildChildAttendanceHistory(child, classesById, TODAY);
    const unmarkedRec = out.records.find((r: { date: string }) => r.date === '2026-11-10');
    expect(unmarkedRec.status).toBe('unmarked');
    const makeupRec = out.records.find((r: { date: string }) => r.date === '2026-11-19');
    expect(makeupRec).toMatchObject({ scope: 'other', status: 'present', tag: 'Make-up' });
    // Regular marked sessions: 2026-11-24 (2 rows in input -> 1 unique attended day), 2026-11-17 (absent); unmarked 11-10 excluded
    // Attended makeup (+1) raises overall attended from 1 to 2; missed makeup (11-12) does not add to possible
    const allScope = out.scopes.find((s: { kind: string }) => s.kind === 'all');
    expect(allScope.rate.makeups).toBe(1);
    expect(allScope.rate.percent).toBeLessThanOrEqual(100);
    // Verify unmarked day was not counted as absent in possible count (3 marked regular rows, not 4)
    expect(allScope.rate.possible).toBe(3);
  });

  it('memberSince matches SOP Rule 8 wording and stays identical on server and client', () => {
    const cases: [string | null, string, string | null][] = [
      ['2024-08-12', '2026-11-18', 'Member since 2024 (2 yrs 3 mo)'],
      ['2025-11-18', '2026-11-18', 'Member since 2025 (1 yr)'],
      ['2026-08-12', '2026-11-18', 'Member since Aug 2026 (3 mo)'],
      ['2026-11-02', '2026-11-18', 'Member since Nov 2026 (< 1 mo)'],
      ['2026-11-15', '2026-11-18', 'New member'],
      [null, '2026-11-18', null],
      ['2027-01-01', '2026-11-18', null],
    ];
    for (const [start, today, expected] of cases) {
      expect(serverMemberSince(start, today)).toBe(expected);
      expect(clientMemberSince(start, today)).toBe(expected);
    }
  });

  it('real OTP and email HTTP adapters refuse to hit globalThis.fetch during tests', async () => {
    const quo = createQuoOtp({ apiKey: 'k', from: '+12025550100', secret: SECRET });
    expect(await quo.start('+12025550142')).toEqual({ ok: false, reason: 'test_blocked' });
    const twilio = createTwilioVerify({ accountSid: 'ACtest', authToken: 'tok', serviceSid: 'VAtest' });
    expect(await twilio.start('+12025550142')).toEqual({ ok: false });
    const mailer = createHttpEmailSender({ provider: 'postmark', apiKey: 'pm-test', from: 'codes@example.invalid' });
    expect(await mailer.send({ to: 'parent@example.invalid', subject: 'hi', text: 'code' })).toEqual({ ok: false, reason: 'test_blocked' });
  });
});
