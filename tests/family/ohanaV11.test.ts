// Mindful Ohana v1.1 server tests:
// - FAMILY_FLAG_FAMILY_HOME and FAMILY_FLAG_CALENDAR_EXPORT default ON for TEST profile only, OFF in production/dev
// - Signed, per-guardian, unguessable, revocable .ics export:
//     * only signed-in guardian's kids' upcoming classes (no other families, no coach names, no PII/rec ids)
//     * HST times (Pacific/Honolulu VTIMEZONE) + RFC 5545 folding
//     * closure days excluded (built-in holidays + existing studio calendar closures source)
//     * token tamper & trailing base64url bit flip rejected
//     * token rotation and revocation immediately invalidate old links
//     * never cacheable by shared caches (private, no-store, CDN-Cache-Control, Netlify-CDN-Cache-Control, Surrogate-Control)
// - Masked contact info in "How we reach you" (phones last 4 digits only, no area code)
// - Strictly read-only: zero Airtable writes, no guardian requests or send paths reachable
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { airtableDirectory, memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { buildGuardianIcs, memoryCalendarStore, signCalendarToken, verifyCalendarToken } from '../../server/family/calendar.mjs';
// @ts-expect-error plain .mjs server module
import { maskPhoneLast4 } from '../../server/family/home.mjs';
// @ts-expect-error plain .mjs server module
import { createClosureRoutes } from '../../server/closures.mjs';

const SECRET = 'c'.repeat(48);
// Wed Nov 25, 2026 08:30 AM HST (Thanksgiving is Thu Nov 26, 2026 — built-in holiday!)
const NOW = Date.parse('2026-11-25T18:30:00Z');
const TODAY = '2026-11-25';

function makeClosures(icsText: string) {
  return createClosureRoutes({}, {
    url: 'https://calendar.google.com/calendar/ical/example/public/basic.ics',
    now: () => NOW,
    fetchImpl: async () => new Response(icsText, { status: 200 }),
  });
}

function setup({ env = {}, closures = null as unknown, now = NOW } = {}) {
  const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET, ...env });
  const logs: string[] = [];
  const calendar = memoryCalendarStore();
  const requests = memoryRequestStore();
  const otp = createFakeOtp();
  const h = createFamilyHandler(cfg, {
    directory: memoryDirectory(familyFixture(TODAY)),
    otp,
    requests,
    calendar,
    closures,
    siteUrl: 'https://ohana.example.invalid',
    now: () => now,
    log: (line: string) => logs.push(line),
  });
  const jar: Record<string, string> = {};
  let seq = 1;
  async function callRaw(method: string, path: string, body?: unknown, who = '') {
    const res = await h(
      new Request(`https://ohana.example.invalid${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(who && jar[who] ? { cookie: jar[who] } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      { ip: `203.0.113.${(seq++ % 240) + 1}` },
    );
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return res;
  }
  async function call(method: string, path: string, body?: unknown, who = '') {
    const res = await callRaw(method, path, body, who);
    const ct = res.headers.get('content-type') || '';
    const parsed = ct.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, body: parsed };
  }
  async function signInPhone(who: string, phone: string) {
    await call('POST', '/family-api/auth/phone/start', { phone }, who);
    return call('POST', '/family-api/auth/phone/verify', { phone, code: '246810' }, who);
  }
  return { cfg, call, callRaw, signInPhone, logs, calendar, requests, otp };
}

describe('Ohana v1.1 flags: TEST-first defaults', () => {
  it('FAMILY_FLAG_FAMILY_HOME and FAMILY_FLAG_CALENDAR_EXPORT default ON on TEST profile and OFF in production/dev', () => {
    const testCfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET });
    expect(testCfg.flags.familyHome).toBe(true);
    expect(testCfg.flags.calendarExport).toBe(true);
    expect(testCfg.flags.requests).toBe(false);

    const fromAirtableTest = loadFamilyConfig({ AIRTABLE_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET });
    expect(fromAirtableTest.flags.familyHome).toBe(true);
    expect(fromAirtableTest.flags.calendarExport).toBe(true);

    const prodCfg = loadFamilyConfig({ FAMILY_PROFILE: 'production' });
    expect(prodCfg.flags.familyHome).toBe(false);
    expect(prodCfg.flags.calendarExport).toBe(false);

    const prodEnabled = loadFamilyConfig({
      FAMILY_PROFILE: 'production',
      FAMILY_ENABLED: '1',
      FAMILY_SESSION_SECRET: SECRET,
      FAMILY_OTP_PROVIDER: 'twilio-verify',
      FAMILY_DIRECTORY: 'airtable',
    });
    expect(prodEnabled.flags.familyHome).toBe(false);
    expect(prodEnabled.flags.calendarExport).toBe(false);

    const devCfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET });
    expect(devCfg.profile).toBe('dev');
    expect(devCfg.flags.familyHome).toBe(false);
    expect(devCfg.flags.calendarExport).toBe(false);

    // Explicit overrides and MIMA_FLAG_DEFAULTS=0 always win
    const offOnTest = loadFamilyConfig({
      FAMILY_PROFILE: 'test',
      FAMILY_SESSION_SECRET: SECRET,
      FAMILY_FLAG_FAMILY_HOME: '0',
      FAMILY_FLAG_CALENDAR_EXPORT: 'off',
    });
    expect(offOnTest.flags.familyHome).toBe(false);
    expect(offOnTest.flags.calendarExport).toBe(false);

    const noDefaults = loadFamilyConfig({
      FAMILY_PROFILE: 'test',
      FAMILY_ENABLED: '1',
      MIMA_FLAG_DEFAULTS: '0',
      FAMILY_SESSION_SECRET: SECRET,
    });
    expect(noDefaults.flags.familyHome).toBe(false);
    expect(noDefaults.flags.calendarExport).toBe(false);

    const explicitProdOn = loadFamilyConfig({
      FAMILY_PROFILE: 'production',
      FAMILY_ENABLED: '1',
      FAMILY_SESSION_SECRET: SECRET,
      FAMILY_OTP_PROVIDER: 'twilio-verify',
      FAMILY_DIRECTORY: 'airtable',
      FAMILY_FLAG_FAMILY_HOME: '1',
      FAMILY_FLAG_CALENDAR_EXPORT: 'true',
    });
    expect(explicitProdOn.flags.familyHome).toBe(true);
    expect(explicitProdOn.flags.calendarExport).toBe(true);
  });
});

describe('Ohana v1.1 .ics calendar export: per-guardian isolation, closures, rotation, tamper, and cache headers', () => {
  it('serves only the signed-in guardian kids upcoming classes in HST and excludes built-in + studio calendar closures', async () => {
    // Custom studio closure on Tue Dec 1, 2026 (Mia has Tue 4pm Samurai Squad) + built-in Thanksgiving Thu Nov 26, 2026 (Kai has Thu 4pm Samurai Squad)
    const studioIcs = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART;VALUE=DATE:20261201',
      'DTEND;VALUE=DATE:20261202',
      'SUMMARY:Studio Closed - Coach Seminar',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const s = setup({ closures: makeClosures(studioIcs) });
    await s.signInPhone('leilani', '808-555-0142');
    await s.signInPhone('noa', '808-555-0199');

    // GET /calendar/link is read-only before creation
    const before = await s.call('GET', '/family-api/calendar/link', undefined, 'leilani');
    expect(before.status).toBe(200);
    expect(before.body.active).toBe(false);
    expect(before.body.url).toBeNull();

    // Create private calendar link for Leilani
    const created = await s.call('POST', '/family-api/calendar/link', {}, 'leilani');
    expect(created.status).toBe(200);
    expect(created.body.active).toBe(true);
    expect(created.body.url).toMatch(/^https:\/\/ohana\.example\.invalid\/family-api\/calendar\/cal1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.ics$/);
    // URL must never contain PII or Airtable record IDs
    expect(created.body.url).not.toMatch(/leilani|meadow|recDemoGRD|recDemoSTU|555|example\.com/i);

    // Fetch .ics WITHOUT any session cookie (like Apple Calendar / Google Calendar does)
    const feed = await s.call('GET', created.body.path);
    expect(feed.status).toBe(200);
    expect(feed.headers.get('content-type')).toBe('text/calendar; charset=utf-8');

    // Never cacheable by shared caches
    const cc = feed.headers.get('cache-control') || '';
    expect(cc).toContain('private');
    expect(cc).toContain('no-store');
    expect(cc).not.toContain('public');
    expect(feed.headers.get('cdn-cache-control')).toBe('no-store');
    expect(feed.headers.get('netlify-cdn-cache-control')).toBe('no-store');
    expect(feed.headers.get('surrogate-control')).toBe('no-store');
    expect(feed.headers.get('pragma')).toBe('no-cache');
    expect(feed.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const ics = feed.body as string;
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('TZID:Pacific/Honolulu');
    expect(ics).toContain('TZOFFSETTO:-1000');
    expect(ics).toContain('TZNAME:HST');
    // RFC 5545 75-octet line limit
    expect(ics.split('\r\n').every((line) => Buffer.byteLength(line, 'utf8') <= 75)).toBe(true);

    // Only Leilani's kids (Mia & Kai); never other families, never coach names, never PII or Airtable IDs
    expect(ics).toContain('SUMMARY:Kai: Samurai Squad');
    expect(ics).toContain('SUMMARY:Mia: Samurai Squad');
    expect(ics).not.toMatch(/Noa|Ema|Pualani|Other Family|Gabe|Renee|Milo|recDemoSTU|recDemoGRD|recDemoCLS|example\.com|555/i);

    // Built-in holiday Thanksgiving (Thu 2026-11-26) is excluded, while next Thu (2026-12-03) IS included!
    expect(ics).not.toContain('DTSTART;TZID=Pacific/Honolulu:20261126T');
    expect(ics).toContain('DTSTART;TZID=Pacific/Honolulu:20261203T160000');

    // Studio calendar closure (Tue 2026-12-01) is excluded, while next Tue (2026-12-08) IS included!
    expect(ics).not.toContain('DTSTART;TZID=Pacific/Honolulu:20261201T');
    expect(ics).toContain('DTSTART;TZID=Pacific/Honolulu:20261208T160000');

    // Noa's feed has only Noa's classes and never Leilani's kids
    const noaLink = await s.call('POST', '/family-api/calendar/link', {}, 'noa');
    const noaFeed = await s.call('GET', noaLink.body.path);
    expect(noaFeed.status).toBe(200);
    expect(noaFeed.body).toContain('SUMMARY:Noa: Teen and Adult Class');
    expect(noaFeed.body).not.toMatch(/Mia|Kai|Meadow/);

    // Logs never contain the raw token or student/guardian names
    const allLogs = s.logs.join('\n');
    expect(allLogs).not.toContain('cal1.');
    expect(allLogs).not.toMatch(/Leilani|Mia|Kai|Noa/);
  });

  it('rejects tampered tokens (payload, signature, trailing base64url bit, wrong gym/aud) and invalidates old links on rotate/revoke', async () => {
    const s = setup();
    await s.signInPhone('leilani', '808-555-0142');
    const created = await s.call('POST', '/family-api/calendar/link', {}, 'leilani');
    const oldPath: string = created.body.path;
    const token = oldPath.replace(/^\/family-api\/calendar\//, '').replace(/\.ics$/, '');
    const parts = token.split('.');

    // 1. Tampered signature (last char flipped — including canonical base64url trailing bit check)
    const last = parts[2].slice(-1);
    const altChar = last === 'A' ? 'B' : 'A';
    const flippedSig = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -1)}${altChar}`;
    expect(verifyCalendarToken(flippedSig, SECRET, { gym: 'mima' })).toBeNull();
    const rTamperSig = await s.call('GET', `/family-api/calendar/${flippedSig}.ics`);
    expect(rTamperSig.status).toBe(404);
    expect(rTamperSig.headers.get('cache-control')).toContain('no-store');
    expect(rTamperSig.headers.get('cdn-cache-control')).toBe('no-store');

    // 2. Tampered payload
    const payloadObj = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    payloadObj.ver = 99;
    const tamperedPayload = `${parts[0]}.${Buffer.from(JSON.stringify(payloadObj)).toString('base64url')}.${parts[2]}`;
    expect((await s.call('GET', `/family-api/calendar/${tamperedPayload}.ics`)).status).toBe(404);

    // 3. Validly signed token for wrong gym
    const wrongGym = signCalendarToken({ fam: payloadObj.fam, gym: 'other', tid: payloadObj.tid, ver: 1 }, SECRET);
    expect((await s.call('GET', `/family-api/calendar/${wrongGym}.ics`)).status).toBe(404);

    // 4. Random unguessable token -> 404
    expect((await s.call('GET', '/family-api/calendar/cal1.abc.def.ics')).status).toBe(404);

    // 5. Rotating immediately invalidates old link while new link works
    const rotated = await s.call('POST', '/family-api/calendar/link/rotate', {}, 'leilani');
    expect(rotated.status).toBe(200);
    expect(rotated.body.path).not.toBe(oldPath);
    expect((await s.call('GET', oldPath)).status).toBe(404);
    expect((await s.call('GET', rotated.body.path)).status).toBe(200);

    // 6. Revoking immediately invalidates the rotated link too
    const revoked = await s.call('POST', '/family-api/calendar/link/revoke', {}, 'leilani');
    expect(revoked.status).toBe(200);
    expect(revoked.body.active).toBe(false);
    expect((await s.call('GET', rotated.body.path)).status).toBe(404);
  });

  it('returns 404 for calendar routes when FAMILY_FLAG_CALENDAR_FEED is off and 401 for unauthenticated /link', async () => {
    // v1.14.98: the private link / feed has its own flag; FAMILY_FLAG_CALENDAR_EXPORT (the in-browser week file) does not open it.
    const off = setup({ env: { FAMILY_FLAG_CALENDAR_FEED: '0', FAMILY_FLAG_CALENDAR_EXPORT: '1' } });
    await off.signInPhone('leilani', '808-555-0142');
    expect((await off.call('GET', '/family-api/calendar/link', undefined, 'leilani')).status).toBe(404);
    expect((await off.call('POST', '/family-api/calendar/link', {}, 'leilani')).status).toBe(404);
    expect((await off.call('GET', '/family-api/calendar/cal1.a.b.ics')).status).toBe(404);

    const on = setup();
    expect((await on.call('GET', '/family-api/calendar/link')).status).toBe(401);
    expect((await on.call('POST', '/family-api/calendar/link', {})).status).toBe(401);
  });

  it('buildGuardianIcs excludes paused, cancelled, and out-of-range enrollments', () => {
    // DTSTAMP is the real UTC time: freeze the clock (it used to fail all day whenever UTC's date was one of the checked days)
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-25T12:00:00Z'));
    try {
      const classesById = new Map([
        ['c1', { id: 'c1', code: 'ID_05', name: 'Tue 4pm Samurai Squad', title: 'Samurai Squad', day: 'Tue', time: '4pm' }],
        ['c2', { id: 'c2', code: 'ID_08', name: 'Wed 4pm Samurai Squad', title: 'Samurai Squad', day: 'Wed', time: '4pm' }],
        ['c3', { id: 'c3', code: 'ID_11', name: 'Thu 4pm Samurai Squad', title: 'Samurai Squad', day: 'Thu', time: '4pm' }],
      ]);
      const { text, count } = buildGuardianIcs({
        children: [{
          id: 'recDemoaajYCgleeM',
          firstName: 'Example',
          enrollments: [
            { id: 'e1', classId: 'c1', status: 'Enrolled!', pauseStart: '2026-12-01', pauseEnd: '2026-12-08' },
            { id: 'e2', classId: 'c2', status: 'Cancelled' },
            { id: 'e3', classId: 'c3', status: 'Enrolled!', firstDay: '2026-12-03', lastDay: '2026-12-10' },
          ],
        }],
        classesById,
        today: '2026-11-25',
        days: 21,
        secret: SECRET,
      });
      // c1 (Tue): 12-01 & 12-08 paused -> only 12-15 included (1)
      // c2 (Wed): cancelled -> 0
      // c3 (Thu): 11-26 before firstDay -> 12-03 and 12-10 included (2)
      expect(count).toBe(3);
      // the date checks look only at the event start lines (not DTSTAMP)
      const starts = text.split(/\r\n/).filter((l: string) => l.startsWith('DTSTART')).join('\n');
      expect(starts).not.toContain('20261201T');
      expect(starts).not.toContain('20261208T');
      expect(starts).not.toContain('20261126T');
      expect(starts).toContain('20261203T160000');
      expect(starts).toContain('20261210T160000');
      expect(starts).toContain('20261215T160000');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Ohana v1.1 read-only guarantee, closures in /home, and phone last-4 masking', () => {
  it('masks phones to last 4 digits only (never exposes area code), excludes closures in /home, and keeps all write/send paths unreachable', async () => {
    expect(maskPhoneLast4('(202) 555-0142')).toBe('(•••) •••-0142');
    expect(maskPhoneLast4('+12025550199')).toBe('(•••) •••-0199');
    expect(maskPhoneLast4('12')).toBe('•••');

    const methods: string[] = [];
    const airtableFetch = async (url: string, init: { method?: string } = {}) => {
      methods.push((init.method || 'GET').toUpperCase());
      const table = new URL(url).pathname.split('/').pop();
      const rec = (id: string, fields: Record<string, unknown>) => ({ id, fields });
      const data: Record<string, unknown[]> = {
        tblDemoYzEzPfdHry: [rec('recDemoyZRGOzrBeI', {
          fldDemoGuUXsqqGPT: 'Example',
          fldDemoBCujxVWrJU: ['recDemoLMSTZTbKnG'],
          fldDemogCIEpiDBGI: { name: 'No' },
          fldDemoDjmwMfypAq: 'parent@example.invalid',
          fldDemoLGGfDkUdCu: '(202) 555-0142',
        })],
        tblDemoYbCKcAQWGf: [rec('recDemoLMSTZTbKnG', {
          fldDemoGBkxrkzESK: 'ExampleKid',
          fldDemoDfDwqWDFou: 'Test',
          fldDemoKTfdDOUabq: 'White Belt, 1 Yellow Stripe',
          fldDemoXHhJxXOYZf: '2025-01-10',
          fldDemoofxtKcmxeY: ['recDemorsxKInMkAc'],
        })],
        tblDemouxUHCNlnbX: [rec('recDemorsxKInMkAc', {
          fldDemoqJSITiVjfF: { name: 'Enrolled!' },
          fldDemoeFWHxbNLBq: ['recDemoQzLVPsLSoN'],
          fldDemomgEDiquecf: '2025-01-10',
          fldDemonnbtCOfEkO: 6,
        })],
        tblDemoSCRuFZWgTH: [rec('recDemoQzLVPsLSoN', {
          fldDemoTlTjehkjWX: 'ID_11 - Thu 4pm - Samurai Squad',
          fldDemoewNvrcSVQW: 3,
        })],
      };
      return new Response(JSON.stringify({ records: data[table!] || [] }), { status: 200 });
    };

    const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET });
    const h = createFamilyHandler(cfg, {
      directory: airtableDirectory({ baseId: 'appDemoQQnVtsJJwI', pat: 'patFAKE.' + 'a'.repeat(40), fetchImpl: airtableFetch, today: () => TODAY }),
      otp: createFakeOtp(),
      requests: memoryRequestStore(),
      siteUrl: 'https://ohana.example.invalid',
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
        { ip: '203.0.113.55' },
      );
      const sc = res.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      const ct = res.headers.get('content-type') || '';
      return { status: res.status, body: ct.includes('application/json') ? await res.json() : await res.text() };
    };

    await call('POST', '/family-api/auth/phone/start', { phone: '202-555-0142' });
    expect((await call('POST', '/family-api/auth/phone/verify', { phone: '202-555-0142', code: '246810' })).status).toBe(200);

    // GET /family-api/home masks phone to last 4 digits only (no 202, no 555) and skips Thanksgiving Thu 2026-11-26
    const home = await call('GET', '/family-api/home');
    expect(home.status).toBe(200);
    expect(home.body.reach).toEqual({ channel: 'text', phone: '(•••) •••-0142', email: 'p•••@example.invalid' });
    expect(home.body.reach.phone).not.toMatch(/202|555/);
    expect(JSON.stringify(home.body)).not.toMatch(/\(202\)|202-?555|555|parent@example/);
    const thu = home.body.week.days.find((d: { date: string }) => d.date === '2026-11-26');
    expect(thu.closure).toBe('Thanksgiving');
    expect(thu.items).toEqual([]);

    // Calendar link & feed work read-only over Airtable
    const link = await call('POST', '/family-api/calendar/link', {});
    expect(link.status).toBe(200);
    const feed = await call('GET', link.body.path);
    expect(feed.status).toBe(200);
    expect(feed.body).not.toContain('20261126T'); // Thanksgiving skipped
    expect(feed.body).toContain('20261203T160000'); // Next Thu included

    // Guardian request and profile-write endpoints are unreachable (404)
    expect((await call('GET', '/family-api/requests')).status).toBe(404);
    expect((await call('POST', '/family-api/requests', { type: 'absence', payload: {} })).status).toBe(404);
    expect((await call('POST', '/family-api/requests', { type: 'question', payload: { text: 'Hi' } })).status).toBe(404);
    expect((await call('GET', '/family-api/profile')).status).toBe(404);

    // Mutating HTTP verbs on /home and /calendar/:token.ics are refused with 405
    for (const verb of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      expect((await call(verb, '/family-api/home', verb === 'POST' || verb === 'PUT' ? {} : undefined)).status).toBe(405);
      expect((await call(verb, link.body.path, verb === 'POST' || verb === 'PUT' ? {} : undefined)).status).toBe(405);
    }

    // Every Airtable call was strictly GET (zero writes)
    expect(methods.length).toBeGreaterThan(0);
    expect(new Set(methods)).toEqual(new Set(['GET']));
  });
});

describe('v1.14.98: the private calendar feed has its own flag (FAMILY_FLAG_CALENDAR_FEED)', () => {
  const base = { FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: 'x'.repeat(40) };
  it('unset = on for the TEST profile only; explicit values win; MIMA_FLAG_DEFAULTS=0 turns the TEST default off', () => {
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test' }).flags.calendarFeed).toBe(true);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'production' }).flags.calendarFeed).toBe(false);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'production', FAMILY_FLAG_CALENDAR_EXPORT: '1' }).flags.calendarFeed).toBe(false); // the week-file flag never opens the feed on LIVE
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test', FAMILY_FLAG_CALENDAR_FEED: 'off' }).flags.calendarFeed).toBe(false);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test', MIMA_FLAG_DEFAULTS: '0' }).flags.calendarFeed).toBe(false);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'production', FAMILY_FLAG_CALENDAR_FEED: '1' }).flags.calendarFeed).toBe(true);
  });
});
