/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import { buildContactsDirectory, contactsDirectoryEnabled, createContactsDirectoryHandler, createContactsDirectoryReader } from '../netlify/admin/contactsDirectory';
import { createAdminAirtable } from '../netlify/functions/admin-app';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { ENR, GUARDIAN_LINKS, NEW_GUARDIAN, SF } from '../server/mapping.mjs';
import { filterContacts, groupContacts } from '../src/admin/contactsDirectoryTypes';
import { contactId, contactsInput, contactsReport } from './admin-contacts.fixture';
const now = Date.parse('2026-11-22T22:00:00Z');
// Entirely synthetic signing configuration, never a real credential.
const pinHash = hashPin('fxc4821');
const env = { NETLIFY: 'true', MIMA_ADMIN_APP: '1', AIRTABLE_PROFILE: 'test', SESSION_SECRET: 'fixture'.repeat(8), AIRTABLE_PAT: 'patFAKEfixture.fake',
  MIMA_STUDIO_PIN_HASH: pinHash, MIMA_COACH_PIN_HASH: pinHash, MIMA_REVIEWERS: 'fixture:Coach:Fixture,renee:Office:Fixture Office,other:Coach:Fixture Other',
  MIMA_ADMIN_PEOPLE: 'fixture,renee', // v1.14.35 (Gabe item 9): Admin readers are named; this fixture coach stands in for one
  MIMA_REVIEWER_FIXTURE_PIN_HASH: pinHash, MIMA_REVIEWER_RENEE_PIN_HASH: pinHash, MIMA_REVIEWER_OTHER_PIN_HASH: pinHash };
function setup(overrides: NodeJS.ProcessEnv = {}) {
  const settings = { ...env, ...overrides };
  const cfg = loadSecureConfig(settings), input = contactsInput();
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.method).toBe('GET');
    const table = new URL(String(url)).pathname.split('/').pop();
    const records = table === 'tblDemoSCRuFZWgTH' ? input.classes : table === 'tblDemouxUHCNlnbX' ? input.enrollments
      : table === 'tblDemoYbCKcAQWGf' ? input.students : input.guardians;
    return Response.json({ records });
  });
  const client = createAdminAirtable(cfg, fetchImpl, (run) => run()), store = memoryStore();
  const handle = createContactsDirectoryHandler({ env: settings, store, fetchImpl, now: () => now, client });
  const token = (role: string, sub?: string, time = now) => signSession({ role, sub, gymId: cfg.gymId, now: time }, cfg.secret).token;
  const headers = { Authorization: `Bearer ${token('device')}`, 'X-Coach-Token': token('coach'), 'X-Reviewer-Token': token('reviewer', 'fixture') };
  const request = (path = 'contacts', init: RequestInit = {}) => handle(new Request(`https://contacts.example.test/admin-api/${path}`,
    { ...init, headers: { ...headers, ...init.headers } }));
  return { request, fetchImpl, client, store, token };
}
const filters = { classId: '', day: '', status: '', missingOnly: false, includeTrials: false };
describe('Contacts directory data', () => {
  it('returns one row per student, joins guardians, relationships and day/time, groups and filters exact class memberships', () => {
    const report = contactsReport();
    expect(report.students).toHaveLength(4);
    expect(report.students[0]).toMatchObject({ studentName: 'Sample Alpha', classes: [{ day: 'Monday', time: '4:00 PM' }, { day: 'Tuesday', time: '3:10 PM' }],
      guardians: [{ name: 'Fixture Guardian g', relationship: 'Parent', phone: '808-555-0101', email: 'alpha@example.com' }] });
    expect(groupContacts(report.students).map((group) => group.students.length)).toEqual([3, 1]);
    const tuesday = filterContacts(report.students, { ...filters, day: 'Tuesday', classId: contactId('t') });
    expect(tuesday).toHaveLength(2); expect(groupContacts(tuesday)).toHaveLength(1);
    expect(filterContacts(report.students, { ...filters, status: 'Switching soon' }).map((row) => row.studentName)).toEqual(['Sample Charlie']);
  });
  it('counts other families sharing a normalized phone, without counting siblings or exposing the phone in flags', () => {
    const rows = contactsReport().students;
    for (const name of ['Sample Alpha', 'Sample Bravo', 'Sample Sibling']) expect(rows.find((row) => row.studentName === name)?.flags.duplicatePhoneFamilies).toBe(1);
    expect(JSON.stringify(rows.map((row) => row.flags))).not.toContain('555');
    const input = contactsInput(); input.guardians[1].fields[NEW_GUARDIAN.phone] = '808-555-0102';
    expect(buildContactsDirectory(input).students.every((row) => row.flags.duplicatePhoneFamilies === 0)).toBe(true);
  });
  it('joins inverse links, de-duplicates guardians and connects transitive sibling families', () => {
    const input = contactsInput();
    input.guardians[0].fields[NEW_GUARDIAN.students] = [contactId('b')];
    input.students[0].fields[GUARDIAN_LINKS[1]] = [contactId('g')];
    const rows = buildContactsDirectory(input).students;
    expect(rows[0].guardians).toHaveLength(1);
    expect(rows.find((row) => row.studentName === 'Sample Bravo')?.guardians).toHaveLength(2);
    expect(rows.every((row) => row.flags.duplicatePhoneFamilies === 0)).toBe(true);
  });
  it('flags missing guardians, phones and emails, including unresolved guardian links', () => {
    const input = contactsInput(); input.students[0].fields[GUARDIAN_LINKS[1]] = [contactId('z')];
    const report = buildContactsDirectory({ ...input, includeTrials: true });
    expect(report.students[0].flags).toMatchObject({ missingPhone: true, missingEmail: true });
    expect(report.students.find((row) => row.studentName === 'Sample Charlie')?.flags.noGuardian).toBe(true);
    expect(report.students.find((row) => row.studentName === 'Sample Trial')?.flags.missingPhone).toBe(true);
    expect(filterContacts(report.students, { ...filters, includeTrials: true, missingOnly: true })).toHaveLength(5);
  });
  it.each(['Enrolled! - Paused', 'Previously Enrolled', 'Waitlisted', 'Hidden by Coach', 'Coach', 'Head Coach', 'Coaching Staff', 'Assisting', 'Junior Assistant',
    'Enrolled! - Low/No Attendance (Spot Not Held)', 'Enrolled! - Reducing Soon'])('excludes %s enrollments', (status) => {
    const input = contactsInput(); input.enrollments = [input.enrollments[0]]; input.enrollments[0].fields[ENR.status] = status;
    expect(buildContactsDirectory(input).students).toHaveLength(0);
  });
  it('requires include trials and honors dates/hidden students, while retaining broken class links', () => {
    expect(contactsReport(true).students).toHaveLength(5);
    const input = contactsInput(); input.enrollments = [input.enrollments[0]];
    input.enrollments[0].fields[ENR.firstDay] = '2026-11-23'; expect(buildContactsDirectory(input).students).toHaveLength(0);
    input.enrollments[0].fields[ENR.firstDay] = '2026-01-01'; input.enrollments[0].fields[ENR.lastDay] = '2026-11-21';
    expect(buildContactsDirectory(input).students).toHaveLength(0);
    delete input.enrollments[0].fields[ENR.lastDay]; input.students[0].fields[SF.type] = ['Hidden'];
    expect(buildContactsDirectory(input).students).toHaveLength(0);
    delete input.students[0].fields[SF.type]; input.enrollments[0].fields[ENR.classLink] = [];
    expect(buildContactsDirectory(input).students[0].classes[0].name).toBe('Unknown class');
  });
  it('reports unmapped optional fields honestly and keeps staff name/role only', () => {
    expect(contactsReport()).toMatchObject({ availability: { emergencyContact: false, preferredContact: false }, staff: [{ name: 'Fixture Coach', role: 'Coach' }] });
    expect(contactsReport().students[0].emergencyContact).toBeNull();
  });
});
describe('Contacts directory HTTP and privacy', () => {
  it('defaults TEST on, production/local off, honoring explicit overrides and the defaults switch', () => {
    expect(contactsDirectoryEnabled({ NETLIFY: 'true' }, 'test')).toBe(true);
    expect(contactsDirectoryEnabled({}, 'production')).toBe(false); expect(contactsDirectoryEnabled({})).toBe(false);
    expect(contactsDirectoryEnabled({}, 'test')).toBe(false);
    expect(contactsDirectoryEnabled({ MIMA_LOCAL_HARNESS: '1' }, 'test')).toBe(false);
    expect(contactsDirectoryEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(contactsDirectoryEnabled({ MIMA_ADMIN_CONTACTS: '0' }, 'test')).toBe(false);
    expect(contactsDirectoryEnabled({ MIMA_ADMIN_CONTACTS: 'true' }, 'production')).toBe(true);
  });
  it('GETs only and returns no-store; status and disabled routes read no Airtable data', async () => {
    const { request, fetchImpl } = setup();
    expect(await (await request('contacts/status')).json()).toEqual({ enabled: true }); expect(fetchImpl).not.toHaveBeenCalled();
    const response = await request(); expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
    const report = await response.json(); expect(report.students).toHaveLength(4);
    expect(report.staff.every((entry: object) => Object.keys(entry).sort().join(',') === 'id,name,role')).toBe(true);
    expect(JSON.stringify(report)).not.toContain(pinHash); expect(JSON.stringify(report)).not.toContain('fixture'.repeat(8));
    expect((await (await request('contacts?includeTrials=1')).json()).students).toHaveLength(5);
    const off = setup({ MIMA_ADMIN_CONTACTS: '0' }); expect((await off.request()).status).toBe(404);
    const status = await off.request('contacts/status'); expect(await status.json()).toEqual({ enabled: false });
    expect(status.headers.get('cache-control')).toBe('no-store'); expect(off.fetchImpl).not.toHaveBeenCalled();
    expect((await setup({ MIMA_ADMIN_APP: '0' }).request()).status).toBe(404);
  });
  it('requires all sessions and current eligible identity, including revocation and matching coach identity', async () => {
    const { request, token, fetchImpl, store } = setup();
    for (const [headers, status] of [
      [{ Authorization: '' }, 401], [{ 'X-Coach-Token': '' }, 403], [{ 'X-Reviewer-Token': '' }, 403],
      [{ 'X-Reviewer-Token': token('reviewer', 'missing') }, 403], [{ 'X-Coach-Token': token('coach', 'other') }, 403],
      [{ 'X-Reviewer-Token': token('reviewer', 'fixture', now - 31 * 60_000) }, 403],
      [{ Origin: 'https://outside.example.test' }, 403], [{ 'Sec-Fetch-Site': 'cross-site' }, 403],
    ] as [Record<string, string>, number][]) {
      expect((await request(undefined, { headers })).status).toBe(status);
      expect((await request('contacts/status', { headers })).status).toBe(status);
    }
    await store.set('coach-pins-v1', { coaches: { fixture: { disabled: true } } });
    expect((await request()).status).toBe(403); expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each(['POST', 'PATCH', 'PUT', 'DELETE', 'HEAD'])('rejects %s with 405 and zero reads', async (method) => {
    const { request, fetchImpl } = setup();
    const response = await request(undefined, { method }); expect(response.status).toBe(405);
    expect(response.headers.get('cache-control')).toBe('no-store'); expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each(['contacts?name=Sample', 'contacts?includeTrials=true', 'contacts?includeTrials=1&includeTrials=0', 'contacts/status?includeTrials=1'])('rejects query %s without reads', async (path) => {
    const { request, fetchImpl } = setup(); expect((await request(path)).status).toBe(400); expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('sanitizes upstream errors in thrown errors and HTTP responses, never logging records', async () => {
    const { client, request } = setup();
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'debug')];
    const pii = 'Sample Alpha 808-555-0101 alpha@example.com';
    vi.spyOn(client, 'adminGuardians').mockRejectedValue(new Error(pii));
    try {
      await expect(createContactsDirectoryReader(client, () => now)('2026-11-22')).rejects.toThrow(/^Contacts directory unavailable$/);
      const response = await request(); expect(response.status).toBe(503); expect(await response.text()).not.toContain(pii);
      expect(logs.every((spy) => spy.mock.calls.length === 0)).toBe(true);
    } finally { logs.forEach((spy) => spy.mockRestore()); }
  });
  it('caches only complete results, retries incomplete reads and expires cache', async () => {
    const { client } = setup(); let time = now;
    const classes = vi.spyOn(client, 'adminClasses').mockResolvedValueOnce({ complete: false, records: [] });
    const read = createContactsDirectoryReader(client, () => time);
    await expect(read('2026-11-22')).rejects.toThrow('Contacts directory unavailable');
    await read('2026-11-22'); await read('2026-11-22'); expect(classes).toHaveBeenCalledTimes(2);
    time += 60_001; await read('2026-11-22'); expect(classes).toHaveBeenCalledTimes(3);
  });
});
