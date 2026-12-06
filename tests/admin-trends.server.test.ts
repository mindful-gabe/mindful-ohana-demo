/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import { buildAttendanceTrends, attendanceTrendsEnabled, createAttendanceTrendsHandler, createAttendanceTrendsReader } from '../netlify/admin/attendanceTrends';
import { createAdminAirtable } from '../netlify/functions/admin-app';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { ENR, F, HIST, SF } from '../server/mapping.mjs';
import { ARCHIVE_CLASS, ARCHIVE_DETAIL, ARCHIVE_ENROLLMENT, ARCHIVE_ROLE } from '../netlify/admin/unifiedAttendance';
// @ts-expect-error existing schema module is plain JavaScript
import { ENROLLMENT_DATA_FIELDS } from '../netlify/admin/dataViewFields.mjs';
import { trendAttendance, trendIds, trendInput, trendReport, trendToday } from './admin-trends.fixture';

const now = Date.parse('2026-11-22T22:00:00Z');
const pinHash = hashPin('fx7284');
const env = {
  MIMA_ADMIN_APP: '1', AIRTABLE_PROFILE: 'test', SESSION_SECRET: 't'.repeat(48),
  AIRTABLE_PAT: 'patFAKEfixture.fake', MIMA_STUDIO_PIN_HASH: pinHash, MIMA_COACH_PIN_HASH: pinHash,
  MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,milo:Coach:Milo,office:Office:Sample',
  MIMA_REVIEWER_GABE_PIN_HASH: pinHash, MIMA_REVIEWER_MILO_PIN_HASH: pinHash, MIMA_REVIEWER_OFFICE_PIN_HASH: pinHash,
};
function setup(overrides: NodeJS.ProcessEnv = {}) {
  const settings = { ...env, ...overrides };
  const cfg = loadSecureConfig(settings);
  const input = trendInput();
  const fetchImpl = vi.fn(async (inputUrl: RequestInfo | URL, options?: RequestInit) => {
    expect(options?.method).toBe('GET');
    const table = new URL(String(inputUrl)).pathname.split('/').pop();
    const records = table === 'tblDemoSCRuFZWgTH' ? input.classes : table === 'tblDemouxUHCNlnbX' ? input.enrollments
      : table === 'tblDemoYbCKcAQWGf' ? input.students : table === 'tblDemoBtlcYXsjdg' ? input.current : [];
    return Response.json({ records });
  });
  const store = memoryStore();
  const client = createAdminAirtable(cfg, fetchImpl, (run) => run());
  const handle = createAttendanceTrendsHandler({ env: settings, store, fetchImpl, client, now: () => now });
  const token = (role: string, sub?: string, at = now) => signSession({ role, sub, gymId: cfg.gymId, now: at }, cfg.secret).token;
  const headers = { Authorization: `Bearer ${token('device')}`, 'X-Coach-Token': token('coach'), 'X-Reviewer-Token': token('reviewer', 'gabe') };
  const request = (path = 'attendance-trends', init: RequestInit = {}) => handle(new Request(`https://mima.example/admin-api/${path}`, { ...init, headers: { ...headers, ...init.headers } }));
  return { request, token, fetchImpl, store, cfg, client };
}

describe('Admin attendance trends', () => {
  it('compares two adjacent inclusive 28-day windows and counts past blanks', () => {
    const row = trendReport().enrollments[0];
    expect(row.previous).toEqual({ from: '2026-09-28', to: '2026-10-25', scheduled: 4, attended: 4, rate: 100 });
    expect(row.recent).toEqual({ from: '2026-10-26', to: trendToday, scheduled: 4, attended: 1, rate: 25 });
    expect(row).toMatchObject({ drop: 75, absenceStreak: 3, lastAttended: '2026-10-26', daysSinceLastAttended: 27 });
    expect(trendReport().students[0]).toMatchObject({ drop: 75, fallingClasses: [{ classId: trendIds.classId, drop: 75 }] });
  });
  it('deduplicates class/date, keeps present evidence, and scopes exact student, class and enrollment', () => {
    const input = trendInput();
    input.current.push(trendAttendance('2026-11-16'), trendAttendance('2026-11-16', true),
      trendAttendance('2026-11-17', true, 'Regular', { [F.student]: ['rec' + 'x'.repeat(14)] }),
      trendAttendance('2026-11-18', true, 'Regular', { [F.enrollment]: ['rec' + 'x'.repeat(14)] }),
      trendAttendance('2026-11-19', true, 'Regular', { [F.classLink]: ['rec' + 'x'.repeat(14)] }));
    expect(buildAttendanceTrends(input).enrollments[0]).toMatchObject({ recent: { scheduled: 4, attended: 2, rate: 50 }, absenceStreak: 0 });
  });
  it.each(['Make Up', 'MU - make-up', 'Trial', 'Drop In', 'Makeup or trial?', 'Unknown (Makeup, Trial, Supposed To Be Their Regular?)',
    'Enrolled! - Paused', 'Hidden by Coach', 'Recently Withdrawn (Switched/Cancelled)', 'Coach', 'Assistant', 'Junior Assistant', 'Assisting'])('excludes %s from enrollment AND own student totals', (detail) => {
    const input = trendInput();
    input.current.push(trendAttendance('2026-11-17', true, detail));
    const report = buildAttendanceTrends(input);
    expect(report.enrollments[0].recent).toEqual(trendReport().enrollments[0].recent);
    expect(report.students[0].recent).toEqual(trendReport().students[0].recent);
  });
  it('excludes tagged, unlinked, invalid and future rows; today counts only once marked', () => {
    const input = trendInput();
    input.current.push(trendAttendance(trendToday), trendAttendance('2026-11-23', true),
      trendAttendance('2026-11-17', true, 'Regular', { tagged: true }),
      trendAttendance('2026-11-18', true, 'Regular', { [F.enrollment]: [] }),
      trendAttendance('2026-11-31', true));
    expect(buildAttendanceTrends({ ...input, taggedField: 'tagged' }).enrollments[0].recent.scheduled).toBe(4);
    input.current.push(trendAttendance(trendToday, false, 'Regular', { [F.absent]: true }));
    expect(buildAttendanceTrends({ ...input, taggedField: 'tagged' }).enrollments[0]).toMatchObject({ recent: { scheduled: 5 }, absenceStreak: 4 });
  });
  it.each(['Enrolled! - Paused', 'Coach', 'Assisting', 'Waitlisted', 'Enrolled! - Low/No Attendance (Spot Not Held)', 'Previously Enrolled'])('excludes inactive or excluded enrollment %s', (status) => {
    const input = trendInput();
    input.enrollments[0].fields[ENR.status] = status;
    expect(buildAttendanceTrends(input).enrollments).toEqual([]);
  });
  it('honors first/last dates and active pause windows', () => {
    const input = trendInput();
    input.enrollments[0].fields[ENR.firstDay] = '2026-11-01';
    expect(buildAttendanceTrends(input).enrollments[0]).toMatchObject({ recent: { scheduled: 3 }, previous: { scheduled: 0, rate: null }, drop: null });
    input.enrollments[0].fields[ENROLLMENT_DATA_FIELDS.pauseStart] = '2026-11-10';
    expect(buildAttendanceTrends(input).enrollments).toEqual([]);
    delete input.enrollments[0].fields[ENROLLMENT_DATA_FIELDS.pauseStart];
    input.enrollments[0].fields[ENR.lastDay] = '2026-11-21';
    expect(buildAttendanceTrends(input).enrollments).toEqual([]);
  });
  it('returns null rates for zero denominators and keeps active students without attendance', () => {
    const input = { ...trendInput(), current: [] };
    expect(buildAttendanceTrends(input).students[0]).toMatchObject({ recent: { scheduled: 0, rate: null }, previous: { rate: null }, drop: null, daysSinceLastAttended: null });
  });
  it('merges linked historical sessions, excludes CREDIT/staff, and finds attendance older than 60 days', () => {
    const input = trendInput();
    input.current = input.current.filter((row) => !(row.fields as Record<string, unknown>)[F.present]);
    const archive = (date: string, code = 'Present', extra: Record<string, unknown> = {}) => ({ id: 'archived-' + date + code, fields: {
      [HIST.date]: date, [HIST.student]: [trendIds.student], [HIST.code]: code,
      [ARCHIVE_CLASS]: [trendIds.classId], [ARCHIVE_ENROLLMENT]: [trendIds.enrollment], [ARCHIVE_DETAIL]: 'Regular', ...extra,
    } });
    const report = buildAttendanceTrends({ ...input, archive: [archive('2026-08-01'), archive('2026-08-01'),
      archive('2026-11-20', 'CREDIT'), archive('2026-11-21', 'Present', { [ARCHIVE_ROLE]: 'Coach' })] });
    expect(report.students[0]).toMatchObject({ lastAttended: '2026-08-01', daysSinceLastAttended: 113, absenceStreak: 3 });
  });
  it('deduplicates student totals across active enrollments in the same class', () => {
    const input = trendInput();
    const other = 'rec' + 'o'.repeat(14);
    input.enrollments.push({ ...input.enrollments[0], id: other });
    input.current.push(trendAttendance('2026-11-16', true, 'Regular', { [F.enrollment]: [other] }));
    const report = buildAttendanceTrends(input);
    expect(report.enrollments).toHaveLength(2);
    expect(report.students[0].recent).toMatchObject({ scheduled: 4, attended: 2 });
  });
  it('defaults ON only in TEST and honors explicit overrides and defaults kill switch', () => {
    expect(attendanceTrendsEnabled({}, 'test')).toBe(true);
    expect(attendanceTrendsEnabled({}, 'production')).toBe(false);
    expect(attendanceTrendsEnabled({}, 'unknown')).toBe(false);
    expect(attendanceTrendsEnabled({ MIMA_ADMIN_TRENDS: '0' }, 'test')).toBe(false);
    expect(attendanceTrendsEnabled({ MIMA_ADMIN_TRENDS: 'true' }, 'production')).toBe(true);
    expect(attendanceTrendsEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
  });
  it('requires all Admin sessions, checks origin/identity/revocation, GET only, and reads nothing on denial', async () => {
    const { request, token, fetchImpl, store } = setup();
    for (const [headers, expected] of [
      [{ Authorization: '' }, 401], [{ 'X-Coach-Token': '' }, 403], [{ 'X-Reviewer-Token': '' }, 403],
      [{ 'X-Reviewer-Token': token('reviewer', 'office') }, 403],
      [{ 'X-Coach-Token': token('coach', 'milo') }, 403],
      [{ 'X-Reviewer-Token': token('reviewer', 'gabe', now - 31 * 60000) }, 403],
      [{ Origin: 'https://outside.example' }, 403], [{ 'Sec-Fetch-Site': 'cross-site' }, 403],
    ] as [Record<string, string>, number][]) expect((await request(undefined, { headers })).status).toBe(expected);
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE', 'HEAD']) expect((await request(undefined, { method })).status).toBe(405);
    expect((await request('attendance-trends?from=2026-01-01')).status).toBe(400);
    await store.set('coach-pins-v1', { coaches: { gabe: { disabled: true } } });
    expect((await request()).status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('returns no-store, caches complete reads, and exposes an authenticated disabled status without reading records', async () => {
    const { request, fetchImpl } = setup();
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ asOf: trendToday, enrollments: [{ drop: 75 }] });
    const calls = fetchImpl.mock.calls.length;
    expect((await request()).status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(calls);
    const off = setup({ MIMA_ADMIN_TRENDS: '0' });
    expect((await off.request()).status).toBe(404);
    expect(await (await off.request('attendance-trends/status')).json()).toEqual({ enabled: false });
    expect(off.fetchImpl).not.toHaveBeenCalled();
    expect((await setup({ MIMA_ADMIN_APP: '0' }).request()).status).toBe(404);
  });
  it('rejects incomplete reads and retries a failed cache entry', async () => {
    const { cfg, client } = setup();
    const readClasses = vi.spyOn(client, 'adminClasses').mockResolvedValueOnce({ complete: false, records: [] });
    const read = createAttendanceTrendsReader(client, cfg, () => now);
    await expect(read(trendToday)).rejects.toThrow('Incomplete');
    await expect(read(trendToday)).resolves.toMatchObject({ asOf: trendToday });
    expect(readClasses).toHaveBeenCalledTimes(2);
  });
  it('backfills linked history only for active students without a recent attended session', async () => {
    const { cfg, client } = setup();
    const input = trendInput();
    const history = vi.spyOn(client, 'adminStudentHistory').mockResolvedValue([[], []]);
    vi.spyOn(client, 'rowsBetween').mockResolvedValue({ complete: true, records: input.current.filter((row) => !(row.fields as Record<string, unknown>)[F.present]) });
    vi.spyOn(client, 'adminStudents').mockResolvedValue({ complete: true, records: [
      { ...input.students[0], fields: { [SF.name]: 'Sample Learner', fldDemorhALfUABLK: ['rec' + 'a'.repeat(14)], fldDemoMlrKOKKOfL: ['rec' + 'b'.repeat(14)] } },
      { id: 'rec' + 'x'.repeat(14), fields: { fldDemorhALfUABLK: ['rec' + 'z'.repeat(14)] } },
    ] });
    await createAttendanceTrendsReader(client, cfg, () => now)(trendToday);
    expect(history.mock.calls[0][0]).toEqual(['rec' + 'a'.repeat(14)]);
    expect(history.mock.calls[0][1]).toEqual(['rec' + 'b'.repeat(14)]);
  });
});
