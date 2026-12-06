// Mindful Ohana — Read-only Upcoming Studio Events & Closures Calendar server tests (FAMILY_FLAG_STUDIO_CALENDAR).
// Verifies:
//  - TEST-first flag defaults (TEST on, LIVE/production & dev off, explicit overrides & MIMA_FLAG_DEFAULTS=0)
//  - Flag off -> 404 not_enabled; signed out -> 401; non-GET -> 405 read_only; bad query -> 400
//  - Built-in studio holidays + studio iCal closures + multi-day closure expansion + calendar override of holiday title
//  - Affected own children computed per closure date (respecting paused & inactive enrollments; never leaking other families)
//  - Staff-published studio events filtered by class targeting, omitting draft/cancelled events and stripping all RSVP/attendee/capacity fields
//  - Studio iCal special events parsed (HST conversion, kind inference, routine weekly classes excluded, DESCRIPTION/ATTENDEE never read)
//  - Deduplication (staff-published wins over iCal on same date+title) and chronological sort (closures before events on same day)
//  - Zero PII or student record IDs in server logs; host allowlist enforced for MIMA_CLOSURES_ICS_URL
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
import { createStudioCalendarIcsReader, extractStudioCalendarFromIcs, inferStudioEventKind, studioCalendarIcsFromEnv } from '../../server/family/studioCalendar.mjs';

const SECRET = 'c'.repeat(48);
// Sat Nov 28, 2026 08:00 AM HST
const NOW = Date.parse('2026-11-28T18:00:00Z');
const TODAY = '2026-11-28';
const CLS_MIA = 'recDemoCLSID05XXX'; // Tue 4pm Samurai Squad
const CLS_KAI_WED = 'recDemoCLSID08XXX'; // Wed 4pm Samurai Squad
const CLS_NOA_WED = 'recDemoCLSID09XXX'; // Wed 5pm Teen and Adult Class

const SAMPLE_ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261222',
  'DTEND;VALUE=DATE:20261224',
  'SUMMARY:Winter Break - Studio Closed',
  'DESCRIPTION:Internal staff note: call 202-555-0199',
  'ATTENDEE:mailto:secret.parent@example.invalid',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261225',
  'DTEND;VALUE=DATE:20261226',
  'SUMMARY:Studio Closed - Mele Kalikimaka',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;TZID=Pacific/Honolulu:20261212T100000',
  'DTEND;TZID=Pacific/Honolulu:20261212T113000',
  'SUMMARY:Winter Belt Ceremony',
  'LOCATION:MiMA Studio, Kihei',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART:20261219T190000Z',
  'DTEND:20261219T210000Z',
  'SUMMARY:Ohana Saturday Open Mat',
  'LOCATION:Kihei Dojo',
  'DESCRIPTION:Private organizer note: private@example.invalid',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;TZID=Pacific/Honolulu:20261208T160000',
  'DTEND;TZID=Pacific/Honolulu:20261208T164500',
  'SUMMARY:Regular Samurai Squad Class',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261110',
  'SUMMARY:Past Open Mat',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

function setup({
  env = {},
  board = memoryBoardStore(),
  closures = null as unknown,
  studioCalendarIcs = null as unknown,
  now = NOW,
  fixture = familyFixture(TODAY),
} = {}) {
  const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET, ...env });
  const logs: string[] = [];
  const h = createFamilyHandler(cfg, {
    directory: memoryDirectory(fixture),
    otp: createFakeOtp(),
    requests: memoryRequestStore(),
    board,
    closures,
    studioCalendarIcs,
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

describe('FAMILY_FLAG_STUDIO_CALENDAR gating & defaults', () => {
  it('defaults ON on TEST profile, OFF in production and dev, and respects explicit overrides', () => {
    const prodBase = {
      FAMILY_PROFILE: 'production',
      FAMILY_ENABLED: '1',
      FAMILY_SESSION_SECRET: SECRET,
      FAMILY_OTP_PROVIDER: 'twilio-verify',
      FAMILY_DIRECTORY: 'airtable',
    };
    expect(loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET }).flags.studioCalendar).toBe(true);
    expect(loadFamilyConfig({ AIRTABLE_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET }).flags.studioCalendar).toBe(true);
    expect(loadFamilyConfig({ FAMILY_PROFILE: 'production' }).flags.studioCalendar).toBe(false);
    expect(loadFamilyConfig(prodBase).flags.studioCalendar).toBe(false);
    expect(loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET }).flags.studioCalendar).toBe(false);
    expect(loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_FLAG_STUDIO_CALENDAR: '0', FAMILY_SESSION_SECRET: SECRET }).flags.studioCalendar).toBe(false);
    expect(loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_ENABLED: '1', MIMA_FLAG_DEFAULTS: '0', FAMILY_SESSION_SECRET: SECRET }).flags.studioCalendar).toBe(false);
    expect(loadFamilyConfig({ ...prodBase, FAMILY_FLAG_STUDIO_CALENDAR: '1' }).flags.studioCalendar).toBe(true);
    expect(publicConfig(loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET })).flags.studioCalendar).toBe(true);
  });

  it('returns 404 when OFF, 401 when signed out, 405 on non-GET, and 400 on invalid query params', async () => {
    const off = setup({ env: { FAMILY_FLAG_STUDIO_CALENDAR: '0' } });
    await off.signInPhone('leilani', '808-555-0142');
    const rOff = await off.call('GET', '/family-api/studio-calendar', undefined, 'leilani');
    expect(rOff.status).toBe(404);
    expect(rOff.body.error).toBe('not_enabled');

    const on = setup();
    expect((await on.call('GET', '/family-api/studio-calendar')).status).toBe(401);

    await on.signInPhone('leilani', '808-555-0142');
    const rPost = await on.call('POST', '/family-api/studio-calendar', {}, 'leilani');
    expect(rPost.status).toBe(405);
    expect(rPost.body.error).toBe('read_only');

    expect((await on.call('GET', '/family-api/studio-calendar?days=abc', undefined, 'leilani')).status).toBe(400);
    expect((await on.call('GET', '/family-api/studio-calendar?days=3', undefined, 'leilani')).status).toBe(400);
    expect((await on.call('GET', '/family-api/studio-calendar?days=365', undefined, 'leilani')).status).toBe(400);
    expect((await on.call('GET', '/family-api/studio-calendar?foo=1', undefined, 'leilani')).status).toBe(400);
  });
});

describe('studio iCal parsing & safety', () => {
  it('extracts multi-day closures and special studio events while excluding routine classes and private iCal fields', () => {
    const out = extractStudioCalendarFromIcs(SAMPLE_ICS, { from: '2026-11-28', to: '2027-02-26' });
    expect(out.closures).toEqual([
      { date: '2026-12-22', title: 'Winter Break - Studio Closed', source: 'calendar' },
      { date: '2026-12-23', title: 'Winter Break - Studio Closed', source: 'calendar' },
      { date: '2026-12-25', title: 'Studio Closed - Mele Kalikimaka', source: 'calendar' },
    ]);
    expect(out.events).toHaveLength(2);
    expect(out.events[0]).toMatchObject({
      kind: 'belt_test',
      date: '2026-12-12',
      time: '10:00',
      endTime: '11:30',
      title: 'Winter Belt Ceremony',
      place: 'MiMA Studio, Kihei',
      source: 'calendar',
    });
    // 19:00Z -> 09:00 HST, 21:00Z -> 11:00 HST
    expect(out.events[1]).toMatchObject({
      kind: 'open_mat',
      date: '2026-12-19',
      time: '09:00',
      endTime: '11:00',
      title: 'Ohana Saturday Open Mat',
      place: 'Kihei Dojo',
      source: 'calendar',
    });
    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain('Regular Samurai Squad Class');
    expect(serialized).not.toContain('Past Open Mat');
    expect(serialized).not.toContain('202-555-0199');
    expect(serialized).not.toContain('secret.parent@example.invalid');
    expect(serialized).not.toContain('private@example.invalid');
  });

  it('infers studio event kinds and enforces the MIMA_CLOSURES_ICS_URL host allowlist', () => {
    expect(inferStudioEventKind('Spring Belt Promotion Ceremony')).toBe('belt_test');
    expect(inferStudioEventKind('Friday Open Mat')).toBe('open_mat');
    expect(inferStudioEventKind('Ohana Potluck')).toBe('potluck');
    expect(inferStudioEventKind('Maui Youth Tournament')).toBe('tournament');
    expect(inferStudioEventKind('Self-Defense Seminar')).toBe('seminar');
    expect(inferStudioEventKind('Family Movie Night')).toBe('other');

    expect(studioCalendarIcsFromEnv({ MIMA_CLOSURES_ICS_URL: 'https://evil.example.invalid/cal.ics' }).configured).toBe(false);
    expect(studioCalendarIcsFromEnv({ MIMA_CLOSURES_ICS_URL: 'http://calendar.google.com/cal.ics' }).configured).toBe(false);
    expect(studioCalendarIcsFromEnv({ MIMA_CLOSURES_ICS_URL: 'https://calendar.google.com/calendar/ical/test/public/basic.ics' }).configured).toBe(true);
  });

  it('caches iCal fetches for 10 minutes and fails gracefully on network error', async () => {
    let calls = 0;
    let t = NOW;
    const reader = createStudioCalendarIcsReader({
      url: 'https://calendar.google.com/calendar/ical/test/public/basic.ics',
      now: () => t,
      fetchImpl: async () => {
        calls++;
        return new Response(SAMPLE_ICS, { status: 200 });
      },
    });
    const r1 = await reader.read('2026-11-28', '2027-02-26');
    const r2 = await reader.read('2026-11-28', '2027-02-26');
    expect(calls).toBe(1);
    expect(r1.events).toHaveLength(2);
    expect(r2.closures).toHaveLength(3);

    t += 11 * 60_000;
    await reader.read('2026-11-28', '2027-02-26');
    expect(calls).toBe(2);

    const broken = createStudioCalendarIcsReader({
      url: 'https://calendar.google.com/calendar/ical/test/public/basic.ics',
      fetchImpl: async () => new Response('boom', { status: 500 }),
    });
    const rBroken = await broken.read('2026-11-28', '2027-02-26');
    expect(rBroken).toEqual({ configured: true, closures: [], events: [] });
  });
});

describe('GET /family-api/studio-calendar merged view, privacy & filtering', () => {
  it('merges holidays, studio iCal closures/events, and published board events with class targeting and zero RSVP/PII leaks', async () => {
    const board = memoryBoardStore();
    // Published event matching iCal duplicate (staff-published should win with details & forChildren)
    await board.put('sevent', {
      id: 'se_belt000000000001',
      kind: 'belt_test',
      status: 'published',
      title: 'Winter Belt Ceremony',
      date: '2026-12-12',
      time: '10:00',
      endTime: '11:30',
      place: 'MiMA Studio, Kihei',
      ages: 'Samurai Squad',
      details: 'Bring a clean gi and belt.',
      forClassIds: [CLS_MIA, CLS_KAI_WED],
      capacity: 40,
      rsvpBy: '2026-12-10',
      createdBy: 'Coach Gabe',
      rsvps: { recDemoSTUotherXX: { status: 'going', studentName: 'Other Family' } },
    });
    // Published event targeted ONLY at Teen & Adult class (Noa's class) -> must NOT show for Leilani's family
    await board.put('sevent', {
      id: 'se_adult00000000002',
      kind: 'seminar',
      status: 'published',
      title: 'Adult Guard Passing Seminar',
      date: '2026-12-16',
      time: '18:00',
      endTime: '19:30',
      place: 'MiMA Studio, Kihei',
      ages: '12+',
      details: 'For Teen & Adult class.',
      forClassIds: [CLS_NOA_WED],
      rsvps: {},
    });
    // Draft & cancelled events -> must NEVER show
    await board.put('sevent', {
      id: 'se_draft00000000003',
      kind: 'potluck',
      status: 'draft',
      title: 'Secret Draft Potluck',
      date: '2026-12-18',
      time: '17:00',
      forClassIds: [],
      rsvps: {},
    });
    await board.put('sevent', {
      id: 'se_canc000000000004',
      kind: 'open_mat',
      status: 'cancelled',
      title: 'Cancelled Open Mat',
      date: '2026-12-20',
      time: '10:00',
      forClassIds: [],
      rsvps: {},
    });

    const icsReader = createStudioCalendarIcsReader({
      url: 'https://calendar.google.com/calendar/ical/test/public/basic.ics',
      fetchImpl: async () => new Response(SAMPLE_ICS, { status: 200 }),
    });

    const { call, signInPhone, logs } = setup({ board, studioCalendarIcs: icsReader });
    await signInPhone('leilani', '808-555-0142');
    const r = await call('GET', '/family-api/studio-calendar?days=45', undefined, 'leilani');
    expect(r.status).toBe(200);
    expect(r.body.today).toBe('2026-11-28');
    expect(r.body.windowDays).toBe(45);
    expect(r.body.calendarConfigured).toBe(true);

    const items = r.body.items as Array<Record<string, unknown>>;
    const titles = items.map((x) => `${x.date}:${x.category}:${x.title}`);
    expect(titles).toEqual([
      '2026-12-12:event:Winter Belt Ceremony',
      '2026-12-19:event:Ohana Saturday Open Mat',
      '2026-12-22:closure:Winter Break - Studio Closed',
      '2026-12-23:closure:Winter Break - Studio Closed',
      '2026-12-25:closure:Studio Closed - Mele Kalikimaka',
      "2027-01-01:closure:New Year's Day",
    ]);

    // Deduplicated Winter Belt Ceremony came from studio board (with details & own children only)
    const belt = items[0];
    expect(belt.source).toBe('studio');
    expect(belt.details).toBe('Bring a clean gi and belt.');
    expect(belt.forChildren).toEqual(['Kai', 'Mia']);
    expect(belt).not.toHaveProperty('rsvps');
    expect(belt).not.toHaveProperty('capacity');
    expect(belt).not.toHaveProperty('going');
    expect(belt).not.toHaveProperty('createdBy');

    // Dec 22 is Tuesday -> Mia has Tue class; Dec 23 is Wednesday -> Kai has Wed class; Dec 25 is Friday -> neither has Fri class
    expect(items[2].affectedChildren).toEqual(['Mia']);
    expect(items[3].affectedChildren).toEqual(['Kai']);
    expect(items[4].affectedChildren).toEqual([]);
    expect(items[4].source).toBe('calendar'); // iCal title overrode built-in Christmas Day
    expect(items[5].source).toBe('holiday');

    // Summary counts match items
    expect(r.body.summary).toEqual({ total: 6, closures: 4, events: 2 });

    // No other family data, drafts, cancelled events, or adult-only events leaked
    const raw = JSON.stringify(r.body);
    expect(raw).not.toContain('Other Family');
    expect(raw).not.toContain('Adult Guard Passing Seminar');
    expect(raw).not.toContain('Secret Draft Potluck');
    expect(raw).not.toContain('Cancelled Open Mat');

    // Noa DOES see the Teen & Adult class seminar
    await signInPhone('noa', '808-555-0199');
    const rNoa = await call('GET', '/family-api/studio-calendar?days=45', undefined, 'noa');
    expect(rNoa.status).toBe(200);
    const noaAdult = (rNoa.body.items as Array<Record<string, unknown>>).find((x) => x.title === 'Adult Guard Passing Seminar');
    expect(noaAdult).toBeTruthy();
    expect(noaAdult?.forChildren).toEqual(['Noa']);
    // Noa does NOT see Mia/Kai's class-targeted belt ceremony (neither is Noa's class)
    expect((rNoa.body.items as Array<Record<string, unknown>>).some((x) => x.title === 'Winter Belt Ceremony' && x.source === 'studio')).toBe(false);

    // Server logs carry zero PII or student/guardian names
    const logText = logs.join('\n');
    expect(logText).toContain('GET /family-api/studio-calendar 200 f=');
    expect(logText).not.toMatch(/Mia|Kai|Noa|Leilani|Meadow|Silva|recDemoSTU|recDemoGRD|808-555/);
  });

  it('excludes paused children from closure affectedChildren and orders closures before same-day events', async () => {
    const fixture = familyFixture(TODAY);
    // Pause Mia over Dec 20..Dec 27 so Tue Dec 22 closure does not list Mia
    const mia = fixture.students.find((s: { firstName: string }) => s.firstName === 'Mia')!;
    mia.enrollments[0].pauseStart = '2026-12-20';
    mia.enrollments[0].pauseEnd = '2026-12-27';

    const board = memoryBoardStore();
    await board.put('sevent', {
      id: 'se_same000000000005',
      kind: 'other',
      status: 'published',
      title: 'Holiday Beach Meetup',
      date: '2026-12-25',
      time: '09:00',
      place: 'Kamaole Beach Park',
      forClassIds: [],
      rsvps: {},
    });

    const closures = {
      list: async () => [{ date: '2026-12-22', title: 'Winter Break', source: 'calendar' }],
    };

    const { call, signInPhone } = setup({ fixture, board, closures });
    await signInPhone('leilani', '808-555-0142');
    const r = await call('GET', '/family-api/studio-calendar?days=40', undefined, 'leilani');
    expect(r.status).toBe(200);

    const dec22 = (r.body.items as Array<Record<string, unknown>>).find((x) => x.date === '2026-12-22');
    expect(dec22?.affectedChildren).toEqual([]);

    const dec25Items = (r.body.items as Array<Record<string, unknown>>).filter((x) => x.date === '2026-12-25');
    expect(dec25Items.map((x) => x.category)).toEqual(['closure', 'event']);
  });
});
