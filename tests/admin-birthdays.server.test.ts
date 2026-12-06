/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import { buildBirthdays, birthdaysEnabled, createBirthdaysHandler, createBirthdaysReader } from '../netlify/admin/birthdays';
import { createAdminAirtable } from '../netlify/functions/admin-app';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, SF } from '../server/mapping.mjs';
// @ts-expect-error existing schema module is plain JavaScript
import { STUDENT_DATA_FIELDS as S } from '../netlify/admin/dataViewFields.mjs';

const now = Date.parse('2026-11-22T22:00:00Z');
const today = '2026-11-22';
const id = (key: string) => 'rec' + key.repeat(14);
const studentLink = 'fldDemoTYEQJkdOCx';
type Row = { id: string; fields: Record<string, unknown> };
function input() {
  const classes: Row[] = [
    { id: id('c'), fields: { [CLS.name]: 'ID_01 - Mon 4pm - Sample class', [CLS.day]: 'Monday', [CLS.active]: 'Active: Current' } },
    { id: id('d'), fields: { [CLS.name]: 'ID_04 - Tue 3:10pm - Sample class', [CLS.day]: 'Tuesday' } },
  ];
  const enrollments: Row[] = [
    { id: id('e'), fields: { [studentLink]: [id('s')], [ENR.classLink]: [id('c'), id('d')], [ENR.status]: 'Enrolled!' } },
    { id: id('f'), fields: { [studentLink]: [id('u')], [ENR.classLink]: [id('c')], [ENR.status]: 'Enrolled! - Paused' } },
  ];
  const students: Row[] = [
    { id: id('s'), fields: { [SF.name]: 'Sample Alpha', [S.dob]: '2018-11-22', contact: 'private fixture', birthYear: 2018 } },
    { id: id('u'), fields: { [SF.first]: 'Sample', [SF.last]: 'Bravo', [S.dob]: '2016-12-22' } },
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
function setup(overrides: NodeJS.ProcessEnv = {}, at = now) {
  const settings = { ...env, ...overrides }, cfg = loadSecureConfig(settings), fixture = input();
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
    expect(options?.method).toBe('GET');
    const table = new URL(String(url)).pathname.split('/').pop();
    const records = table === 'tblDemoSCRuFZWgTH' ? fixture.classes : table === 'tblDemouxUHCNlnbX' ? fixture.enrollments
      : table === 'tblDemoYbCKcAQWGf' ? fixture.students : [];
    return Response.json({ records });
  });
  const client = createAdminAirtable(cfg, fetchImpl, (run) => run()), store = memoryStore();
  const handle = createBirthdaysHandler({ env: settings, store, client, fetchImpl, now: () => at });
  const token = (role: string, sub?: string, time = at) => signSession({ role, sub, gymId: cfg.gymId, now: time }, cfg.secret).token;
  const headers = { Authorization: `Bearer ${token('device')}`, 'X-Coach-Token': token('coach'), 'X-Reviewer-Token': token('reviewer', 'fixture') };
  const request = (path = 'birthdays', init: RequestInit = {}) => handle(new Request(`https://waitlist.example.test/admin-api/${path}`,
    { ...init, headers: { ...headers, ...init.headers } }));
  return { cfg, fixture, client, store, fetchImpl, request, token };
}

describe('Birthdays calendar and projection', () => {
  it('includes today and day 30, groups by date, deduplicates students and derives class schedules', () => {
    const fixture = input(); fixture.enrollments.push(fixture.enrollments[0]);
    fixture.enrollments[0].fields[studentLink] = [id('s'), id('s'), 'invalid'];
    const report = buildBirthdays(fixture);
    expect(report.week).toEqual({ from: '2026-11-16', to: today });
    expect(report.window).toEqual({ from: today, to: '2026-12-22' });
    expect(report.totals).toEqual({ today: 1, thisWeek: 1, upcoming: 2, noBirthdayOnFile: 0 });
    expect(report.dates.map((group) => group.date)).toEqual([today, '2026-12-22']);
    expect(report.dates[0]).toMatchObject({ today: true, thisWeek: true, students: [
      { birthdayMonthDay: '11-22', turningAge: 8, daysUntil: 0, studentName: 'Sample Alpha' },
    ] });
    expect(report.dates[0].students[0].classes).toMatchObject([{ day: 'Monday', time: '4:00 PM' }, { day: 'Tuesday', time: '3:10 PM' }]);
    fixture.students[1].fields[S.dob] = '2016-12-23';
    expect(buildBirthdays(fixture).totals.upcoming).toBe(1);
  });
  it('sorts names inside a date without mutating input', () => {
    const fixture = input(); fixture.students[1].fields[S.dob] = '2016-11-22';
    fixture.students.reverse(); const original = JSON.stringify(fixture);
    expect(buildBirthdays(fixture).dates[0].students.map((row) => row.studentName)).toEqual(['Sample Alpha', 'Sample Bravo']);
    expect(JSON.stringify(fixture)).toBe(original);
  });
  it('wraps December into January with the age at the upcoming birthday', () => {
    const fixture = input(); fixture.today = '2026-12-20'; fixture.students[0].fields[S.dob] = '2018-01-01';
    const row = buildBirthdays(fixture).dates.find((group) => group.date === '2027-01-01')!.students[0];
    expect(row).toMatchObject({ birthdayMonthDay: '01-01', daysUntil: 12, turningAge: 9 });
  });
  it.each([
    ['2027-02-27', '2027-02-28', 1, 7], ['2027-02-28', '2027-02-28', 0, 7],
    ['2028-02-28', '2028-02-29', 1, 8], ['2028-02-29', '2028-02-29', 0, 8],
    ['2100-02-27', '2100-02-28', 1, 80], ['2400-02-28', '2400-02-29', 1, 380],
  ])('observes leap birthdays from %s on %s', (asOf, observed, days, age) => {
    const fixture = input(); fixture.today = asOf as string; fixture.students[0].fields[S.dob] = '2020-02-29';
    expect(buildBirthdays(fixture).dates[0]).toMatchObject({ date: observed, students: [
      { birthdayMonthDay: String(observed).slice(5), daysUntil: days, turningAge: age },
    ] });
  });
  it('does not repeat a passed February 28 observation on March 1', () => {
    const fixture = input(); fixture.today = '2027-03-01'; fixture.students[0].fields[S.dob] = '2020-02-29';
    expect(buildBirthdays(fixture).dates).toEqual([]);
  });
  it('badges this week through Sunday only; excludes past birthdays in the same week', () => {
    const fixture = input(); fixture.today = '2026-11-18';
    for (const [dob, expected] of [['2018-11-18', true], ['2018-11-22', true], ['2018-11-23', false]] as const) {
      fixture.students[0].fields[S.dob] = dob;
      expect(buildBirthdays(fixture).dates[0].thisWeek).toBe(expected);
    }
    fixture.students[0].fields[S.dob] = '2018-11-17';
    expect(buildBirthdays(fixture).totals.thisWeek).toBe(0);
  });
  it.each(['', 'bad', '2018-02-30', '2019-02-29', '2027-01-01', '0000-01-01', '2018-11-22T00:00:00Z', null, 5, { error: 'fake' }])(
    'counts missing/invalid/future DOB %s once among current students', (dob) => {
      const fixture = input(); fixture.students[0].fields[S.dob] = dob;
      fixture.enrollments.push(fixture.enrollments[0]);
      expect(buildBirthdays(fixture).totals).toMatchObject({ noBirthdayOnFile: 1, upcoming: 1 });
    });
  it.each(['Enrolled!', 'Enrolled', 'Enrolled-B2S', 'Enrolled! - Paused', 'Enrolled! - Paused for Summer',
    'Enrolled! - Cancelling Soon', 'Enrolled! - Switching Soon', 'Enrolled! - Reducing Soon'])('includes shared current group %s', (status) => {
    const fixture = input(); fixture.enrollments[0].fields[ENR.status] = status;
    expect(buildBirthdays(fixture).totals.today).toBe(1);
  });
  it.each(['Previously Enrolled', 'Waitlisted', 'Onboarding/Trial', 'Coaching Staff', 'Assisting', 'Hidden by Coach',
    'Enrolled! - Low/No Attendance (Spot Not Held)', 'Paused - Spot Not Held'])('excludes non-current %s from birthdays and missing count', (status) => {
    const fixture = input(); fixture.enrollments[0].fields[ENR.status] = status;
    fixture.students[0].fields[S.dob] = '';
    expect(buildBirthdays(fixture).totals).toMatchObject({ upcoming: 1, noBirthdayOnFile: 0 });
  });
  it('honors first/last days inclusively; handles missing students and class metadata', () => {
    const fixture = input(); const row = fixture.enrollments[0].fields;
    row[ENR.firstDay] = '2026-11-23'; expect(buildBirthdays(fixture).totals.today).toBe(0);
    row[ENR.firstDay] = today; row[ENR.lastDay] = '2026-11-21'; expect(buildBirthdays(fixture).totals.today).toBe(0);
    row[ENR.lastDay] = today; expect(buildBirthdays(fixture).totals.today).toBe(1);
    fixture.classes = []; expect(buildBirthdays(fixture).dates[0].students[0].classes).toEqual([]);
    fixture.students = []; expect(buildBirthdays(fixture).totals.noBirthdayOnFile).toBe(2);
  });
  it('projects an explicit allowlist with no birth year, DOB, contacts or source fields', () => {
    const report = buildBirthdays(input()); const serialized = JSON.stringify(report);
    for (const forbidden of ['2018', '2016', 'private fixture', 'birthYear', 'birthdate', 'contact', S.dob, 'fields']) expect(serialized).not.toContain(forbidden);
    expect(Object.keys(report.dates[0].students[0]).sort()).toEqual([
      'birthdayMonthDay', 'classes', 'daysUntil', 'studentId', 'studentName', 'turningAge',
    ].sort());
  });
});

describe('Birthdays read-only HTTP', () => {
  it('mirrors waitlist flag precedence, TEST on and production off', () => {
    expect(birthdaysEnabled({}, 'test')).toBe(true);
    for (const profile of ['production', '', 'unknown']) expect(birthdaysEnabled({}, profile)).toBe(false);
    for (const value of ['0', 'off', 'false', ' OFF ']) expect(birthdaysEnabled({ MIMA_ADMIN_BIRTHDAYS: value }, 'test')).toBe(false);
    for (const value of ['1', 'on', 'true']) expect(birthdaysEnabled({ MIMA_ADMIN_BIRTHDAYS: value, MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(true);
    expect(birthdaysEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
  });
  it('authenticates status with no record reads and returns 404 with zero reads when disabled', async () => {
    const on = setup(); const response = await on.request('birthdays/status');
    expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ enabled: true }); expect(on.fetchImpl).not.toHaveBeenCalled();
    for (const overrides of [{ MIMA_ADMIN_BIRTHDAYS: '0' }, { MIMA_FLAG_DEFAULTS: '0' }, { AIRTABLE_PROFILE: 'production' }]) {
      const off = setup(overrides); const result = await off.request();
      expect(result.status).toBe(404); expect(result.headers.get('cache-control')).toBe('no-store');
      expect(await (await off.request('birthdays/status')).json()).toEqual({ enabled: false });
      expect((await off.request('birthdays/status', { headers: { Authorization: '' } })).status).toBe(401);
      expect(off.fetchImpl).not.toHaveBeenCalled();
    }
    expect((await setup({ MIMA_ADMIN_APP: '0' }).request()).status).toBe(404);
  });
  it('allows GET only and rejects bad paths, queries, origins and every invalid session before reading', async () => {
    const { request, fetchImpl, token, store } = setup();
    for (const path of ['birthdays', 'birthdays/status']) {
      for (const method of ['POST', 'PATCH', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
        const response = await request(path, { method });
        expect(response.status).toBe(405); expect(response.headers.get('cache-control')).toBe('no-store');
      }
      expect((await request(`${path}?class=anything`)).status).toBe(400);
      for (const [headers, expected] of [
        [{ Authorization: '' }, 401], [{ Authorization: 'Bearer fake' }, 401], [{ 'X-Coach-Token': '' }, 403],
        [{ 'X-Reviewer-Token': '' }, 403], [{ 'X-Reviewer-Token': token('reviewer', 'other') }, 403],
        [{ 'X-Reviewer-Token': token('reviewer', 'office') }, 403], [{ 'X-Coach-Token': token('coach', 'other') }, 403],
        [{ 'X-Reviewer-Token': token('reviewer', 'fixture', now - 31 * 60000) }, 403],
        [{ 'X-Reviewer-Token': token('reviewer', 'renee'), 'X-Coach-Token': token('coach', 'fixture') }, 403],
        [{ Origin: 'https://outside.example' }, 403], [{ 'Sec-Fetch-Site': 'cross-site' }, 403],
      ] as [Record<string, string>, number][]) {
        const response = await request(path, { headers }); expect(response.status).toBe(expected);
        expect(response.headers.get('cache-control')).toBe('no-store');
      }
    }
    expect((await request('birthdays/unknown')).status).toBe(404);
    await store.set('coach-pins-v1', { coaches: { fixture: { disabled: true } } });
    expect((await request()).status).toBe(403); expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each(['2026-11-23T09:59:59Z', '2026-11-23T10:00:00Z'])('uses the Honolulu day boundary at %s', async (at) => {
    const { request } = setup({}, Date.parse(at));
    const response = await request(); expect(response.status).toBe(200);
    const report = await response.json();
    expect(report.asOf).toBe(at.includes('09:59') ? today : '2026-11-23');
    expect(report.totals.today).toBe(at.includes('09:59') ? 1 : 0);
  });
  it('rechecks authorization on cached reads; permits named fixture Admin and Renee only', async () => {
    const { request, fetchImpl, token } = setup();
    const response = await request(); expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ totals: { upcoming: 2 } });
    const calls = fetchImpl.mock.calls.length;
    expect((await request()).status).toBe(200);
    expect((await request(undefined, { headers: { 'X-Reviewer-Token': '' } })).status).toBe(403);
    expect((await request(undefined, { headers: { 'X-Coach-Token': token('admin'), 'X-Reviewer-Token': token('reviewer', 'renee') } })).status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(calls);
    expect(fetchImpl.mock.calls.map(([url]) => new URL(String(url)).pathname.split('/').pop()).sort()).toEqual([
      'tblDemoSCRuFZWgTH', 'tblDemouxUHCNlnbX', 'tblDemoYbCKcAQWGf',
    ].sort());
    const studentUrl = fetchImpl.mock.calls.find(([url]) => String(url).includes('tblDemoYbCKcAQWGf'))![0];
    expect(new URL(String(studentUrl)).searchParams.getAll('fields[]').sort()).toEqual([SF.name, SF.first, SF.last, S.dob].sort());
  });
  it('rejects incomplete reads, retries failures and expires cache after one minute', async () => {
    const { client } = setup(); let clock = now;
    const spy = vi.spyOn(client, 'adminClasses').mockResolvedValueOnce({ complete: false, records: [] });
    const read = createBirthdaysReader(client, () => clock);
    await expect(read(today)).rejects.toThrow('Incomplete');
    await expect(read(today)).resolves.toMatchObject({ asOf: today });
    await read(today); expect(spy).toHaveBeenCalledTimes(2);
    clock += 60_001; await read(today); expect(spy).toHaveBeenCalledTimes(3);
    await read('2026-11-23'); expect(spy).toHaveBeenCalledTimes(4);
  });
  it('never logs names or upstream errors and returns generic retryable failures', async () => {
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'debug'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];
    try {
      const { request, client } = setup();
      vi.spyOn(client, 'adminClasses').mockRejectedValueOnce(new Error('Sample Alpha private upstream fixture'));
      const response = await request(); expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({ error: 'admin_request_failed' });
      expect((await request()).status).toBe(200);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally { spies.forEach((spy) => spy.mockRestore()); }
  });
});
