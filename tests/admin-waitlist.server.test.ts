/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import { buildTrialsWaitlist, createTrialsWaitlistHandler, createTrialsWaitlistReader, trialsWaitlistEnabled } from '../netlify/admin/trialsWaitlist';
import { createAdminAirtable, createAdminData } from '../netlify/functions/admin-app';
import { countsTowardSpots, enrollmentStatusGroup } from '../src/admin/enrollmentStatus';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, SF, STU } from '../server/mapping.mjs';
// @ts-expect-error existing schema module is plain JavaScript
import { CLASS_DATA_FIELDS as C, STUDENT_DATA_FIELDS as S } from '../netlify/admin/dataViewFields.mjs';

const now = Date.parse('2026-11-22T22:00:00Z');
const today = '2026-11-22';
const id = (key: string) => 'rec' + key.repeat(14);
const studentLink = 'fldDemoTYEQJkdOCx';
type Row = { id: string; createdTime?: string; fields: Record<string, unknown> };
function input() {
  const classes: Row[] = [
    { id: id('c'), fields: { [CLS.name]: 'ID_01 - Mon 4pm - Sample class', [CLS.day]: 'Monday', [CLS.active]: 'Active: Current', [C.capacity]: 8, [C.filled]: 6, [C.available]: 2 } },
    { id: id('d'), fields: { [CLS.name]: 'ID_04 - Tue 3:10pm - Sample class', [CLS.day]: 'Tuesday', [C.capacity]: 8, [C.filled]: 9 } },
    { id: id('f'), fields: { [CLS.name]: 'Thursday 5pm Open class', [CLS.day]: 'Thursday', [C.capacity]: 10, [C.filled]: 0 } },
  ];
  const enrollments: Row[] = [
    { id: id('w'), createdTime: '2026-10-02T05:00:00Z', fields: { [studentLink]: [id('s')], [ENR.classLink]: [id('c')], [ENR.status]: 'Waitlisted' } },
    { id: id('t'), fields: { [studentLink]: [id('u')], [ENR.classLink]: [id('c')], [ENR.status]: 'Onboarding/Trial', [ENR.firstDay]: '2026-11-16' } },
    { id: id('v'), createdTime: '2026-11-19T22:00:00Z', fields: { [studentLink]: [id('u')], [ENR.classLink]: [id('d')], [ENR.status]: 'Waitlisted' } },
  ];
  const students: Row[] = [
    { id: id('s'), fields: { [SF.name]: 'Sample Alpha', [S.dob]: '2018-02-03', contact: 'must not leak' } },
    { id: id('u'), fields: { [SF.first]: 'Sample', [SF.last]: 'Bravo' } },
  ];
  return { today, classes, enrollments, students };
}
// Synthetic signing material only, generated at test runtime. Fixture passcode is 7 characters.
const pinHash = hashPin('fxw4821');
const env = { MIMA_ADMIN_APP: '1', AIRTABLE_PROFILE: 'test', SESSION_SECRET: 'fixture'.repeat(8), AIRTABLE_PAT: 'patFAKEfixture.fake',
  MIMA_STUDIO_PIN_HASH: pinHash, MIMA_COACH_PIN_HASH: pinHash,
  MIMA_REVIEWERS: 'fixture:Coach:Fixture,renee:Office:Fixture Office,other:Coach:Fixture Other,office:Office:Sample',
  MIMA_ADMIN_PEOPLE: 'fixture,renee', // v1.14.35 (Gabe item 9): Admin readers are named; this fixture coach stands in for one
  MIMA_REVIEWER_FIXTURE_PIN_HASH: pinHash, MIMA_REVIEWER_RENEE_PIN_HASH: pinHash,
  MIMA_REVIEWER_OTHER_PIN_HASH: pinHash, MIMA_REVIEWER_OFFICE_PIN_HASH: pinHash };
function setup(overrides: NodeJS.ProcessEnv = {}) {
  const settings = { ...env, ...overrides }, cfg = loadSecureConfig(settings), fixture = input();
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
    expect(options?.method).toBe('GET');
    const table = new URL(String(url)).pathname.split('/').pop();
    const records = table === 'tblDemoSCRuFZWgTH' ? fixture.classes : table === 'tblDemouxUHCNlnbX' ? fixture.enrollments
      : table === 'tblDemoYbCKcAQWGf' ? fixture.students : [];
    return Response.json({ records });
  });
  const client = createAdminAirtable(cfg, fetchImpl, (run) => run()), store = memoryStore();
  const handle = createTrialsWaitlistHandler({ env: settings, store, client, fetchImpl, now: () => now });
  const token = (role: string, sub?: string, time = now) => signSession({ role, sub, gymId: cfg.gymId, now: time }, cfg.secret).token;
  const headers = { Authorization: `Bearer ${token('device')}`, 'X-Coach-Token': token('coach'), 'X-Reviewer-Token': token('reviewer', 'fixture') };
  const request = (path = 'trials-waitlist', init: RequestInit = {}) => handle(new Request(`https://waitlist.example.test/admin-api/${path}`,
    { ...init, headers: { ...headers, ...init.headers } }));
  return { cfg, fixture, client, store, fetchImpl, request, token };
}

describe('Trials and waitlist data', () => {
  it('groups exact statuses, derives day/time, sorts longest waiting, counts inclusive studio week and offers', () => {
    const report = buildTrialsWaitlist(input());
    expect(report.week).toEqual({ from: '2026-11-16', to: today });
    expect(report.totals).toEqual({ trialsThisWeek: 1, waitlisted: 2, classesWithOpenSpots: 2 });
    expect(report.classes[0]).toMatchObject({ day: 'Monday', time: '4:00 PM', capacity: 8, filled: 6, available: 2, readyToOffer: true });
    expect(report.classes[0].enrollments.map((row) => row.status)).toEqual(['Waitlisted', 'Trial']);
    expect(report.classes[0].enrollments[0]).toMatchObject({ createdDate: '2026-10-01', daysWaiting: 52, age: 8, birthMonth: '2018-02' });
    expect(report.classes[1]).toMatchObject({ time: '3:10 PM', available: -1, readyToOffer: false });
    expect(report.classes[2]).toMatchObject({ filled: 0, available: 10, readyToOffer: false, enrollments: [] });
    expect(JSON.stringify(report)).not.toContain('2018-02-03');
    expect(JSON.stringify(report)).not.toContain('must not leak');
  });
  it('pins private classOverview math to the existing class summary on the same fixture', async () => {
    const { cfg, fixture, client } = setup();
    fixture.classes.push({ id: id('g'), fields: { [CLS.name]: 'Friday class', [C.capacity]: 10, [C.filled]: 2, [C.available]: 0 } },
      { id: id('h'), fields: { [CLS.name]: 'Saturday class', [C.capacity]: '8', [C.filled]: 2.5 } });
    const summary = await createAdminData(client, cfg.fields.absent, () => now).classSummary();
    const report = buildTrialsWaitlist(fixture);
    for (const cls of report.classes) {
      const shared = summary.find((row) => row.id === cls.id)!;
      expect([cls.capacity, cls.filled, cls.available]).toEqual([shared.capacity, shared.filled, shared.available]);
    }
    expect(report.classes.find((cls) => cls.id === id('g'))?.available).toBe(0);
    expect(report.classes.find((cls) => cls.id === id('h'))?.available).toBeNull();
  });
  it.each(['Enrolled!', 'Enrolled! - Paused', 'Enrolled! - Paused for Summer', 'Previously Enrolled', 'Hidden by Coach', 'Coach',
    'Coaching Staff', 'Assisting', 'Enrolled! - Low/No Attendance (Spot Not Held)', 'Trial', 'Waitlisted - Ended'])('excludes %s using shared grouping and spot rules', (status) => {
    const fixture = input(); fixture.enrollments = [fixture.enrollments[0]]; fixture.enrollments[0].fields[ENR.status] = status;
    expect(enrollmentStatusGroup(status)).not.toBe('Trial / waitlist');
    expect(buildTrialsWaitlist(fixture).classes.every((cls) => cls.enrollments.length === 0)).toBe(true);
    if (/^enrolled! - paused|^enrolled!$/i.test(status)) expect(countsTowardSpots(status)).toBe(true);
  });
  it('keeps future starts, clamps future waits, handles invalid/missing dates and excludes ended enrollments', () => {
    const fixture = input(); fixture.enrollments = [fixture.enrollments[0]];
    const row = fixture.enrollments[0];
    row.createdTime = 'invalid'; row.fields[ENR.firstDay] = '2026-12-01';
    expect(buildTrialsWaitlist(fixture).classes[0].enrollments[0]).toMatchObject({ startDate: '2026-12-01', createdDate: null, daysWaiting: 0 });
    row.fields[ENR.firstDay] = '2026-02-30';
    expect(buildTrialsWaitlist(fixture).classes[0].enrollments[0]).toMatchObject({ waitingSince: null, daysWaiting: null });
    row.fields[ENR.lastDay] = '2026-11-21';
    expect(buildTrialsWaitlist(fixture).totals.waitlisted).toBe(0);
  });
  it('de-duplicates links/records, keeps unknown students, and skips invalid/missing class links and credit classes', () => {
    const fixture = input(); fixture.enrollments = [fixture.enrollments[0], fixture.enrollments[0]];
    fixture.enrollments[0].fields[studentLink] = [id('s'), id('s'), 'invalid'];
    fixture.enrollments[0].fields[ENR.classLink] = [id('c'), id('c'), id('z')];
    expect(buildTrialsWaitlist(fixture).totals.waitlisted).toBe(1);
    fixture.students = [];
    expect(buildTrialsWaitlist(fixture).classes[0].enrollments[0]).toMatchObject({ studentName: 'Unnamed student', age: null, birthMonth: null });
    fixture.classes[0].fields[CLS.name] = 'ID_99 - Credit';
    expect(buildTrialsWaitlist(fixture).totals.waitlisted).toBe(0);
  });
  it('uses enrollment start dates only for this week, including Monday/Sunday and excluding next Monday', () => {
    const fixture = input(); fixture.enrollments = [fixture.enrollments[1]];
    for (const [start, expected] of [['2026-11-15', 0], ['2026-11-16', 1], ['2026-11-22', 1], ['2026-11-23', 0], ['', 0]] as const) {
      fixture.enrollments[0].fields[ENR.firstDay] = start;
      expect(buildTrialsWaitlist(fixture).totals.trialsThisWeek).toBe(expected);
    }
  });
  it('attaches allowlisted photos, rank, and earliest startedOn to waitlist rows without inventing dates', () => {
    const fixture = input();
    const okPhoto = 'https://v5.airtableusercontent.com/sample/waitlist-kid.jpg';
    fixture.students[0].fields[SF.rank] = 'White Belt 1 Stripe';
    fixture.students[0].fields[SF.photo] = [
      { id: 'attReject', url: 'https://blocked.example.invalid/pic.jpg' },
      { id: 'attKeep', url: 'https://v5.airtableusercontent.com/sample/raw.jpg', thumbnails: { large: { url: okPhoto } } },
    ];
    fixture.students[0].fields[STU.firstDayPrevious] = ['2025-02-01'];
    const report = buildTrialsWaitlist(fixture);
    const alpha = report.classes[0].enrollments.find((row) => row.studentId === id('s'))!;
    const bravo = report.classes[0].enrollments.find((row) => row.studentId === id('u'))!;
    expect(alpha.rank).toBe('White Belt 1 Stripe');
    expect(alpha.startedOn).toBe('2025-02-01');
    expect(alpha.photos).toEqual([{ id: 'attKeep', url: okPhoto }]);
    expect(bravo.rank).toBeNull();
    expect(bravo.startedOn).toBeNull();
    expect(bravo.photos).toEqual([]);
  });
});

describe('Trials and waitlist HTTP', () => {
  it('mirrors trends defaults and respects explicit overrides before the global defaults switch', () => {
    expect(trialsWaitlistEnabled({}, 'test')).toBe(true);
    for (const profile of ['production', '', 'unknown']) expect(trialsWaitlistEnabled({}, profile)).toBe(false);
    for (const value of ['0', 'off', 'false', ' OFF ']) expect(trialsWaitlistEnabled({ MIMA_ADMIN_WAITLIST: value }, 'test')).toBe(false);
    for (const value of ['1', 'on', 'true']) expect(trialsWaitlistEnabled({ MIMA_ADMIN_WAITLIST: value, MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(true);
    expect(trialsWaitlistEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
  });
  it('returns authenticated no-store status with zero record reads, and flag off returns 404 with zero reads', async () => {
    const on = setup(); const response = await on.request('trials-waitlist/status');
    expect(response.headers.get('cache-control')).toBe('no-store'); expect(await response.json()).toEqual({ enabled: true });
    expect(on.fetchImpl).not.toHaveBeenCalled();
    const off = setup({ MIMA_ADMIN_WAITLIST: '0' });
    expect((await off.request()).status).toBe(404);
    expect(await (await off.request('trials-waitlist/status')).json()).toEqual({ enabled: false });
    expect((await off.request('trials-waitlist/status', { headers: { Authorization: '' } })).status).toBe(401);
    expect(off.fetchImpl).not.toHaveBeenCalled();
    expect((await setup({ MIMA_ADMIN_APP: '0' }).request()).status).toBe(404);
  });
  it('allows GET only, rejects query/origin/cross-site, and validates every session/identity with zero reads', async () => {
    const { request, fetchImpl, token, store } = setup();
    for (const path of ['trials-waitlist', 'trials-waitlist/status']) {
      for (const method of ['POST', 'PATCH', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) expect((await request(path, { method })).status).toBe(405);
      expect((await request(`${path}?class=anything`)).status).toBe(400);
      for (const [headers, expected] of [
        [{ Authorization: '' }, 401], [{ Authorization: 'Bearer fake' }, 401], [{ 'X-Coach-Token': '' }, 403],
        [{ 'X-Reviewer-Token': '' }, 403], [{ 'X-Reviewer-Token': token('reviewer', 'office') }, 403],
        [{ 'X-Coach-Token': token('coach', 'other') }, 403],
        [{ 'X-Reviewer-Token': token('reviewer', 'fixture', now - 31 * 60000) }, 403],
        [{ Origin: 'https://outside.example' }, 403], [{ 'Sec-Fetch-Site': 'cross-site' }, 403],
      ] as [Record<string, string>, number][]) {
        const response = await request(path, { headers });
        expect(response.status).toBe(expected); expect(response.headers.get('cache-control')).toBe('no-store');
      }
    }
    expect((await request('trials-waitlist/unknown')).status).toBe(404);
    await store.set('coach-pins-v1', { coaches: { fixture: { disabled: true } } });
    expect((await request()).status).toBe(403); expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('rechecks auth even for a cached report; supports eligible Renee and admin coach sessions', async () => {
    const { request, fetchImpl, token } = setup();
    const response = await request(); expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const report = await response.json(); expect(report).toMatchObject({ asOf: today, totals: { waitlisted: 2 } });
    const calls = fetchImpl.mock.calls.length;
    expect((await request()).status).toBe(200); expect(fetchImpl).toHaveBeenCalledTimes(calls);
    expect((await request(undefined, { headers: { 'X-Reviewer-Token': '' } })).status).toBe(403);
    expect((await request(undefined, { headers: { 'X-Coach-Token': token('admin'), 'X-Reviewer-Token': token('reviewer', 'renee') } })).status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(calls);
    expect(JSON.stringify(report)).not.toContain(pinHash);
    const tables = fetchImpl.mock.calls.map(([url]) => new URL(String(url)).pathname.split('/').pop());
    expect(tables.sort()).toEqual(['tblDemoSCRuFZWgTH', 'tblDemouxUHCNlnbX', 'tblDemoYbCKcAQWGf'].sort());
  });
  it('rejects incomplete reads, retries failures and expires its cache after completion', async () => {
    const { client } = setup(); let clock = now;
    const spy = vi.spyOn(client, 'adminClasses').mockResolvedValueOnce({ complete: false, records: [] });
    const read = createTrialsWaitlistReader(client, () => clock);
    await expect(read(today)).rejects.toThrow('Incomplete');
    await expect(read(today)).resolves.toMatchObject({ asOf: today });
    await read(today); expect(spy).toHaveBeenCalledTimes(2);
    clock += 60_001; await read(today); expect(spy).toHaveBeenCalledTimes(3);
  });
  it('returns a generic retryable 503 without upstream content', async () => {
    const { request, client } = setup(); vi.spyOn(client, 'adminClasses').mockRejectedValueOnce(new Error('private upstream fixture'));
    const response = await request(); expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store'); expect(await response.json()).toEqual({ error: 'admin_request_failed' });
    expect((await request()).status).toBe(200);
  });
});
