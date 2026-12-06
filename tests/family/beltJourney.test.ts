// Mindful Ohana — Belt & Promotion Journey + Upcoming Belt Tests server tests (FAMILY_FLAG_BELT_JOURNEY).
// Verifies:
//  - TEST-first flag defaults (TEST on, LIVE/production & dev off, explicit overrides & MIMA_FLAG_DEFAULTS=0)
//  - Flag off -> 404 not_enabled; signed out -> 401; non-GET -> 405 read_only
//  - Strict per-family ownership check BEFORE reading promotions, attendance, or calendar (other family -> 403)
//  - Zero PII or student record IDs in server logs
//  - SOP Rule 9 & 60-day 50% attendance readiness (unmarked excluded, makeups raise capped at 100%, missed makeup never lowers, same-day dedupe, empty history -> null)
//  - Read-only Airtable Rank_Promotion_Events + Ranks reader (GET only, never attendance_code/admin notes, drops undone/NA/namesakes, keeps Promoted + SOTM)
//  - Upcoming belt tests merged from studio iCal + published belt_test board events (class-filtered, closures excluded, no RSVP/other-student leaks)
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig, publicConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { memoryBoardStore } from '../../server/family/board.mjs';
// @ts-expect-error plain .mjs server module
import { beltTestsFromIcs, computeReadiness, createAirtablePromotionsReader, createBeltTestCalendarReader } from '../../server/family/promotionsView.mjs';

const SECRET = 'b'.repeat(48);
// Fri Nov 27, 2026 08:00 AM HST
const NOW = Date.parse('2026-11-27T18:00:00Z');
const TODAY = '2026-11-27';
const MIA = 'recDemoSTUmiaXXXX';
const KAI = 'recDemoSTUkaiXXXX';
const NOA = 'recDemoSTUnoaXXXX';
const OTHER = 'recDemoSTUotherXX';
const CLS_MIA = 'recDemoCLSID05XXX';
const CLS_KAI = 'recDemoCLSID08XXX';

const SAMPLE_ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'DTSTART;TZID=Pacific/Honolulu:20261212T100000',
  'DTEND;TZID=Pacific/Honolulu:20261212T113000',
  'SUMMARY:Winter Belt Ceremony',
  'LOCATION:MiMA Studio, Kihei',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART:20261219T200000Z',
  'DTEND:20261219T213000Z',
  'SUMMARY:Kids Belt Test',
  'LOCATION:Kihei Dojo',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261225',
  'DTEND;VALUE=DATE:20261226',
  'SUMMARY:Studio Closed - Christmas Day',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261220',
  'SUMMARY:Belt Test Cancelled - Holiday Break',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261110',
  'SUMMARY:Past Belt Test',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261215',
  'SUMMARY:Regular Samurai Squad Class',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

function setup({
  env = {},
  board = memoryBoardStore(),
  beltTestCalendar = null as unknown,
  promotionsReader = null as unknown,
  now = NOW,
} = {}) {
  const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET, ...env });
  const logs: string[] = [];
  const h = createFamilyHandler(cfg, {
    directory: memoryDirectory(familyFixture(TODAY)),
    otp: createFakeOtp(),
    requests: memoryRequestStore(),
    board,
    beltTestCalendar,
    promotionsReader,
    siteUrl: 'https://ohana.example.invalid',
    now: () => now,
    log: (line: string) => logs.push(line),
  });
  const jar: Record<string, string> = {};
  let seq = 1;
  async function call(method: string, path: string, body?: unknown, who = '') {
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
    return { status: res.status, body: await res.json() };
  }
  async function signInPhone(who: string, phone: string) {
    await call('POST', '/family-api/auth/phone/start', { phone }, who);
    return call('POST', '/family-api/auth/phone/verify', { phone, code: '246810' }, who);
  }
  return { cfg, call, signInPhone, logs, board };
}

describe('FAMILY_FLAG_BELT_JOURNEY gating & defaults', () => {
  it('defaults ON on TEST profile, OFF in production and dev, and respects explicit overrides', () => {
    const prodBase = {
      FAMILY_PROFILE: 'production',
      FAMILY_ENABLED: '1',
      FAMILY_SESSION_SECRET: SECRET,
      FAMILY_OTP_PROVIDER: 'twilio-verify',
      FAMILY_DIRECTORY: 'airtable',
    };
    expect(loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET }).flags.beltJourney).toBe(true);
    expect(loadFamilyConfig({ AIRTABLE_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET }).flags.beltJourney).toBe(true);
    expect(loadFamilyConfig({ FAMILY_PROFILE: 'production' }).flags.beltJourney).toBe(false);
    expect(loadFamilyConfig(prodBase).flags.beltJourney).toBe(false);
    expect(loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET }).flags.beltJourney).toBe(false);
    expect(loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_FLAG_BELT_JOURNEY: '0', FAMILY_SESSION_SECRET: SECRET }).flags.beltJourney).toBe(false);
    expect(loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_ENABLED: '1', MIMA_FLAG_DEFAULTS: '0', FAMILY_SESSION_SECRET: SECRET }).flags.beltJourney).toBe(false);
    expect(loadFamilyConfig({ ...prodBase, FAMILY_FLAG_BELT_JOURNEY: '1' }).flags.beltJourney).toBe(true);
    expect(publicConfig(loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET })).flags.beltJourney).toBe(true);
  });

  it('returns 404 when flag is OFF, 401 when signed out, and 405 on non-GET writes', async () => {
    const off = setup({ env: { FAMILY_FLAG_BELT_JOURNEY: '0' } });
    await off.signInPhone('leilani', '808-555-0142');
    const rOff = await off.call('GET', `/family-api/children/${MIA}/promotions`, undefined, 'leilani');
    expect(rOff.status).toBe(404);
    expect(rOff.body.error).toBe('not_enabled');

    const on = setup();
    expect((await on.call('GET', `/family-api/children/${MIA}/promotions`)).status).toBe(401);
    await on.signInPhone('leilani', '808-555-0142');
    const rPost = await on.call('POST', `/family-api/children/${MIA}/promotions`, {}, 'leilani');
    expect(rPost.status).toBe(405);
    expect(rPost.body.error).toBe('read_only');
    const rDel = await on.call('DELETE', `/family-api/children/${MIA}/promotions`, undefined, 'leilani');
    expect(rDel.status).toBe(405);
  });
});

describe('Strict per-family authorization & privacy', () => {
  it("refuses another family's child with 403 BEFORE touching promotionsReader or calendar, and logs zero PII", async () => {
    let promoCalls = 0;
    let calCalls = 0;
    const s = setup({
      promotionsReader: {
        async forStudent() {
          promoCalls++;
          return { ok: true, promotions: [], awards: [] };
        },
      },
      beltTestCalendar: {
        async list() {
          calCalls++;
          return [];
        },
      },
    });
    await s.signInPhone('leilani', '808-555-0142');

    const forbidden = await s.call('GET', `/family-api/children/${NOA}/promotions`, undefined, 'leilani');
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('not_your_child');
    expect(promoCalls).toBe(0);
    expect(calCalls).toBe(0);

    const otherForbidden = await s.call('GET', `/family-api/children/${OTHER}/promotions`, undefined, 'leilani');
    expect(otherForbidden.status).toBe(403);
    expect(promoCalls).toBe(0);

    const ok = await s.call('GET', `/family-api/children/${MIA}/promotions`, undefined, 'leilani');
    expect(ok.status).toBe(200);
    expect(promoCalls).toBe(1);
    expect(calCalls).toBe(1);

    const allLogs = s.logs.join('\n');
    expect(allLogs).not.toMatch(/Mia|Meadow|Leilani|Noa|Silva|0142|recSTUmia|recSTUnoa/i);
  });
});

describe('60-day 50% attendance readiness (SOP Rule 9 & Gabe Nov 23 rule)', () => {
  it('excludes unmarked rows, counts attended makeups (capped at 100%), ignores missed makeups, and dedupes same-day Present', () => {
    const r = computeReadiness({
      today: TODAY,
      classes60: 5,
      lastPromotionDate: '2026-10-06',
      history: [
        // 4 regular classes in window: 2 present (plus same-day duplicate!), 1 absent, 1 unmarked (ignored)
        { date: '2026-11-24', classId: CLS_MIA, present: true },
        { date: '2026-11-24', classId: CLS_KAI, present: true }, // same-day duplicate: counts once!
        { date: '2026-11-17', classId: CLS_MIA, present: true },
        { date: '2026-11-10', classId: CLS_MIA, present: false },
        { date: '2026-11-03', classId: CLS_MIA, present: false, unmarked: true }, // unmarked: never counts
        // 1 attended makeup (raises %), 1 missed makeup (never lowers %), 1 trial (excluded)
        { date: '2026-11-12', classId: CLS_KAI, present: true, kind: 'makeup' },
        { date: '2026-11-05', classId: CLS_KAI, present: false, kind: 'makeup' },
        { date: '2026-10-20', classId: CLS_KAI, present: false, kind: 'trial' },
        // Outside 60-day window (ignored)
        { date: '2026-08-01', classId: CLS_MIA, present: false },
      ],
    });
    // Regular marked = 4 rows? Wait: 2 on 11-24 + 1 on 11-17 + 1 on 11-10 = 4 rows; unique regular present days = 2, + 1 makeup = 3 -> 75%
    expect(r.thresholdPercent).toBe(50);
    expect(r.windowDays).toBe(60);
    expect(r.attended60).toBe(3);
    expect(r.percent60).toBe(75);
    expect(r.meetsAttendanceRule).toBe(true);
    expect(r.lastPromotionDate).toBe('2026-10-06');

    // Cap at 100% when attended makeups push above regular possible
    const capped = computeReadiness({
      today: TODAY,
      classes60: 4,
      history: [
        { date: '2026-11-24', classId: CLS_MIA, present: true },
        { date: '2026-11-17', classId: CLS_KAI, present: true, kind: 'makeup' },
      ],
    });
    expect(capped.percent60).toBe(100);
    expect(capped.meetsAttendanceRule).toBe(true);

    // Below 50% -> encouraging make-up note
    const low = computeReadiness({
      today: TODAY,
      classes60: 1,
      history: [
        { date: '2026-11-24', classId: CLS_MIA, present: true },
        { date: '2026-11-17', classId: CLS_MIA, present: false },
        { date: '2026-11-10', classId: CLS_MIA, present: false },
      ],
    });
    expect(low.percent60).toBe(33);
    expect(low.meetsAttendanceRule).toBe(false);
    expect(low.note).toMatch(/Make-up classes/i);

    // Empty / unmarked-only history -> null (never falsely 0%)
    const empty = computeReadiness({
      today: TODAY,
      classes60: 9,
      history: [{ date: '2026-11-24', classId: CLS_MIA, present: false, unmarked: true }],
    });
    expect(empty.percent60).toBeNull();
    expect(empty.meetsAttendanceRule).toBeNull();
    expect(empty.classes60).toBe(9);
  });
});

describe('Read-only Airtable Rank_Promotion_Events reader', () => {
  it('uses GET only, never requests attendance_code or admin notes, filters namesakes/undone/NA, and caches', async () => {
    const calls: { method: string; url: string }[] = [];
    const fetchImpl = async (url: string, init: RequestInit = {}) => {
      calls.push({ method: init.method || 'GET', url });
      if (url.includes('tblDemooymDxDUFWC')) {
        return new Response(
          JSON.stringify({
            records: [
              { id: 'recDemovNslSoLxoj', fields: { fldDemoVoIYXhahov: 'White Belt, 3 Red Stripes' } },
              { id: 'recDemoSwFUlNsiUH', fields: { fldDemoZmTSttMKQT: 'White Belt, 4 Yellow Stripes' } },
              { id: 'recDemoPSsEhbYwCR', fields: { fldDemoVoIYXhahov: 'NA' } },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('tblDemoffthqwnhEe')) {
        return new Response(
          JSON.stringify({
            records: [
              // Valid promotion
              { id: 'recDemoCUWKtZButK', fields: { fldDemobpJdvXokPV: [MIA], fldDemooFaESUbWHQ: 'Promoted', fldDemoNIpdalRHky: '2026-10-06', fldDemoivcdZcVacF: ['recDemoSwFUlNsiUH'], fldDemoDLITcdxVwT: ['recDemovNslSoLxoj'] } },
              // Duplicate same date + rank (deduped)
              { id: 'recDemosKaXAzumtz', fields: { fldDemobpJdvXokPV: [MIA], fldDemooFaESUbWHQ: 'Promotion Recorded', fldDemoNIpdalRHky: '2026-10-06', fldDemoDLITcdxVwT: ['recDemovNslSoLxoj'] } },
              // Undone promotion (excluded)
              { id: 'recDemorTvpendHdg', fields: { fldDemobpJdvXokPV: [MIA], fldDemooFaESUbWHQ: 'Promotion Undone', fldDemoNIpdalRHky: '2026-11-01', fldDemoDLITcdxVwT: ['recDemovNslSoLxoj'], fldDemoXOXkLuufCo: 'Undone' } },
              // NA rank (excluded)
              { id: 'recDemoWCCBbLQJIj', fields: { fldDemobpJdvXokPV: [MIA], fldDemooFaESUbWHQ: 'Promoted', fldDemoNIpdalRHky: '2026-09-01', fldDemoDLITcdxVwT: ['recDemoPSsEhbYwCR'] } },
              // Student of the Month award
              { id: 'recDemoquuSiDPVLr', fields: { fldDemobpJdvXokPV: [MIA], fldDemooFaESUbWHQ: 'Awarded Student Of Month', fldDemoNIpdalRHky: '2026-03-15' } },
              // Namesake: DIFFERENT student record ID (must be excluded!)
              { id: 'recDemovbkrIxgomf', fields: { fldDemobpJdvXokPV: [OTHER], fldDemooFaESUbWHQ: 'Promoted', fldDemoNIpdalRHky: '2026-11-20', fldDemoDLITcdxVwT: ['recDemoSwFUlNsiUH'] } },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    };

    const reader = createAirtablePromotionsReader({
      baseId: 'appTESTxxxxxxxxxx',
      pat: 'pat-test-readonly',
      fetchImpl: fetchImpl as typeof fetch,
      now: () => NOW,
    });

    const res = await reader.forStudent({ id: MIA, firstName: 'Mia', lastName: 'Meadow' });
    expect(res.ok).toBe(true);
    expect(res.promotions).toEqual([
      { date: '2026-10-06', rank: 'White Belt, 3 Red Stripes', fromRank: 'White Belt, 4 Yellow Stripes' },
    ]);
    expect(res.awards).toEqual([{ date: '2026-03-15', title: 'Student of the Month' }]);

    // Strictly GET only, returnFieldsByFieldId=true, never attendance_code or admin notes
    expect(calls.length).toBe(2);
    for (const c of calls) {
      expect(c.method).toBe('GET');
      expect(c.url).toContain('returnFieldsByFieldId=true');
      expect(c.url).not.toContain('fldDemoDlyHcBZZkA'); // attendance_code
      expect(c.url).not.toContain('fldDemoWuWOuvTeLD'); // admin_promotion_notes
    }

    // Second call uses cache (no additional Airtable requests)
    await reader.forStudent({ id: MIA, firstName: 'Mia', lastName: 'Meadow' });
    expect(calls.length).toBe(2);

    // Graceful failure on Airtable error
    const failing = createAirtablePromotionsReader({
      baseId: 'appTESTxxxxxxxxxx',
      pat: 'pat-test-readonly',
      fetchImpl: (async () => new Response('err', { status: 500 })) as typeof fetch,
      now: () => NOW,
    });
    expect(await failing.forStudent({ id: MIA, firstName: 'Mia', lastName: 'Meadow' })).toEqual({ ok: false, promotions: [], awards: [] });
  });
});

describe('Upcoming belt tests (iCal + studio events merge, strictly read-only)', () => {
  it('parses belt-test events from studio iCal, ignores closures/past/regular classes, and merges with eligible published studio events', async () => {
    const parsed = beltTestsFromIcs(SAMPLE_ICS, { from: TODAY, to: '2027-02-25' });
    expect(parsed.map((e: { date: string; time: string | null; title: string }) => [e.date, e.time, e.title])).toEqual([
      ['2026-12-12', '10:00', 'Winter Belt Ceremony'],
      ['2026-12-19', '10:00', 'Kids Belt Test'], // 20:00Z = 10:00 HST!
    ]);

    const board = memoryBoardStore();
    // Published belt test matching Mia (same date+title as iCal -> studio wins & dedupes; RSVP info must NOT leak!)
    await board.put('sevent', {
      id: 'se_test000000000001',
      kind: 'belt_test',
      status: 'published',
      title: 'Winter Belt Ceremony',
      date: '2026-12-12',
      time: '10:00',
      endTime: '11:30',
      place: 'MiMA Studio, Kihei',
      ages: 'All ages',
      details: 'Bring your clean gi and water bottle.',
      forClassIds: [],
      rsvps: { [OTHER]: { status: 'going', byTag: 'other', at: '2026-11-26T00:00:00Z' } },
    });
    // Published belt test restricted ONLY to Kai's class (should appear for Kai, NOT Mia)
    await board.put('sevent', {
      id: 'se_test000000000002',
      kind: 'belt_test',
      status: 'published',
      title: 'Samurai Squad Stripe Day',
      date: '2026-12-05',
      time: '16:00',
      endTime: null,
      place: 'MiMA Studio, Kihei',
      ages: 'Ages 7-12',
      details: '',
      forClassIds: [CLS_KAI],
      rsvps: {},
    });
    // Draft belt test & non-belt-test open mat (both must be excluded!)
    await board.put('sevent', {
      id: 'se_test000000000003',
      kind: 'belt_test',
      status: 'draft',
      title: 'Secret Draft Belt Test',
      date: '2026-12-08',
      time: '10:00',
      place: 'MiMA Studio',
      forClassIds: [],
      rsvps: {},
    });
    await board.put('sevent', {
      id: 'se_test000000000004',
      kind: 'open_mat',
      status: 'published',
      title: 'Saturday Open Mat',
      date: '2026-12-06',
      time: '09:00',
      place: 'MiMA Studio',
      forClassIds: [],
      rsvps: {},
    });

    const calReader = createBeltTestCalendarReader({
      url: 'https://calendar.google.com/calendar/ical/example/public/basic.ics',
      fetchImpl: (async () => new Response(SAMPLE_ICS, { status: 200 })) as typeof fetch,
      now: () => NOW,
    });

    const s = setup({ board, beltTestCalendar: calReader });
    await s.signInPhone('leilani', '808-555-0142');

    const miaRes = await s.call('GET', `/family-api/children/${MIA}/promotions`, undefined, 'leilani');
    expect(miaRes.status).toBe(200);
    expect(miaRes.body.historySource).toBe('fixture');
    expect(miaRes.body.promotions.length).toBe(3);
    expect(miaRes.body.promotions[0]).toEqual({ date: '2026-10-06', rank: 'White Belt, 3 Red Stripes', fromRank: null });
    expect(miaRes.body.awards).toEqual([{ date: null, title: 'Mindful Warrior of the Month (Mar 2026)' }]);
    expect(miaRes.body.upcomingBeltTests.map((e: { date: string; title: string; source: string }) => [e.date, e.title, e.source])).toEqual([
      ['2026-12-12', 'Winter Belt Ceremony', 'studio'],
      ['2026-12-19', 'Kids Belt Test', 'calendar'],
    ]);
    // Zero RSVP counts or other-student info leaked in payload
    const miaText = JSON.stringify(miaRes.body);
    expect(miaText).not.toContain('rsvps');
    expect(miaText).not.toContain(OTHER);
    expect(miaText).not.toContain('Secret Draft');
    expect(miaText).not.toContain('Open Mat');
    expect(miaText).not.toContain('Samurai Squad Stripe Day');

    const kaiRes = await s.call('GET', `/family-api/children/${KAI}/promotions`, undefined, 'leilani');
    expect(kaiRes.status).toBe(200);
    expect(kaiRes.body.upcomingBeltTests.map((e: { title: string }) => e.title)).toEqual([
      'Samurai Squad Stripe Day',
      'Winter Belt Ceremony',
      'Kids Belt Test',
    ]);
  });
});
