/** @vitest-environment happy-dom */
// v1.9.0: Office mode for Renee. Server = READ only + Admin PIN; pipeline rules; requests; client queue.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';
import { bucketOf, cadenceOf, draftFor, leadSourceReport, stageOf } from '../src/domain/pipeline';
import { CHECKLIST, REQUEST_TYPES, hasPlaceholder, replyDraft } from '../src/domain/requests';
import { can } from '../src/domain/staffAccess';
import { addDays } from '../src/domain/dates';
import { demoOffice } from '../src/api/mock/officeFixtures';
import { api, type OfficeItem } from '../src/api';
import { messages } from '../src/state/messages';
import { elevation } from '../src/state/store';
import * as office from '../src/state/office';

const NOW = Date.parse('2026-11-18T20:00:00Z'); // 10 AM HST
const TODAY = '2026-11-18';
const stu = (id: string, f: Record<string, unknown>) => ({ id, fields: { fldDemoanOklPBrtX: id.slice(3, 9), ...f } });
const STUDENTS = [
  stu('recDemonlhLcFjcyV', { fldDemoOpchgloHXk: ['active prospect'], fldDemoOQqViGigBC: '2026-11-17', fldDemonUmkYYivIQ: ['recDemorRagxcWOvh'] }),
  stu('recDemoWPXWCWgXGt', { fldDemoOpchgloHXk: ['inactive prospect - (no need to contact)'] }),
  stu('recDemoozIlTtHdFM', { fldDemoOpchgloHXk: ['active student'], fldDemohdbCjvlnYN: 'yes' }),
  stu('recDemoqAqwszAmYg', { fldDemoOpchgloHXk: ['active student'], fldDemohdbCjvlnYN: 'yes', fldDemoKUIYiYQvKm: 'Pause for December', fldDemoTpWhZnqjhK: '2026-11-18' }),
  stu('recDemoVTunRuUavW', { fldDemoOpchgloHXk: ['NEVER CONTACT - delete phone number', 'active prospect'] }),
  stu('recDemobqjIyKWstL', { fldDemoOpchgloHXk: ['former student'], fldDemoOKKOcqRzqp: '2026-11-11T01:10:00.000Z' }),
];
const GUARDIANS = [{ id: 'recDemorRagxcWOvh', fields: { fldDemoGuUXsqqGPT: 'Leah', fldDemobGQEKwlEMh: 'Stonebridge', fldDemoLGGfDkUdCu: '(808) 555-0181' } }];
const NOTES = [
  { id: 'recDemowbGmdWNMlR', fields: { fldDemoiGEXGsNYSF: 'Otis Pali', fldDemoqXFCATjYtO: 'OK to try Samurai Squad', fldDemoLknrREksdN: 'To Do' } },
  { id: 'recDemoCNgJKrntKH', fields: { fldDemoiGEXGsNYSF: 'Old', fldDemoLknrREksdN: 'Done' } },
];

function setup(env: Record<string, string> = {}, profile = 'test') {
  const e = { AIRTABLE_PAT: 'patFAKEunitTest190o.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...env };
  const cfg = loadSecureConfig(e);
  const fake = createFakeAirtable(cfg, { records: [], tables: { tblDemoYbCKcAQWGf: STUDENTS, tblDemoYzEzPfdHry: GUARDIANS, tblDemodqGuglhXId: NOTES } });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  const get = (path: string, coach?: string, method = 'GET') =>
    h(new Request(`http://x.test${path}`, { method, headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(coach ? { 'X-Coach-Token': coach } : {}) } }), { ip: '3.3.3.3' });
  return { get, tok, fake };
}

describe('§34 server (read only, Admin PIN)', () => {
  it('status: on for TEST, off for production unless MIMA_OFFICE=1, and MIMA_OFFICE=0 turns it off', async () => {
    expect(await (await setup().get('/api/office/status')).json()).toMatchObject({ enabled: true, admin: false, adminPinSet: true, writes: true }); // v1.14.18
    expect(await (await setup({ MIMA_OFFICE_WRITES: '0' }).get('/api/office/status')).json()).toMatchObject({ writes: false });
    expect((await (await setup({}, 'production').get('/api/office/status')).json()).enabled).toBe(true); // v1.14.18
    expect((await (await setup({ MIMA_OFFICE: '0' }, 'production').get('/api/office/status')).json()).enabled).toBe(false);
    expect((await (await setup({ MIMA_OFFICE: '1' }, 'production').get('/api/office/status')).json()).enabled).toBe(true);
    const off = setup({ MIMA_OFFICE: '0' });
    expect((await off.get('/api/office/today', off.tok('admin'))).status).toBe(404);
  });
  it('needs the ADMIN session (coach PIN is not enough) and is GET only', async () => {
    const s = setup();
    expect((await s.get('/api/office/today')).status).toBe(403);
    expect((await s.get('/api/office/today', s.tok('coach'))).status).toBe(403);
    expect([403, 405]).toContain((await s.get('/api/office/today', s.tok('admin'), 'POST')).status);
    expect((await s.get('/api/office/today?x=1', s.tok('admin'))).status).toBe(400);
  });
  it('lists prospects, recent trials and members with an action due; never inactive / NEVER CONTACT; only GETs', async () => {
    const s = setup();
    const r = await s.get('/api/office/today', s.tok('admin'));
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.today).toBe(TODAY);
    expect(j.writes).toBe(false);
    expect(j.items.map((x: OfficeItem) => x.id).sort()).toEqual(['recDemonlhLcFjcyV', 'recDemoqAqwszAmYg', 'recDemobqjIyKWstL'].sort());
    expect(j.items.find((x: OfficeItem) => x.id === 'recDemobqjIyKWstL').trialDate).toBe('2026-11-10'); // HST date of the trial
    expect(j.notes.map((n: { id: string }) => n.id)).toEqual(['recDemowbGmdWNMlR']);
    expect(JSON.stringify(j)).not.toContain('555-0181'); // no phones in the list
    const calls = s.fake.calls as { method: string; url: string }[];
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(calls.some((c) => c.url.includes('fldDemoDlyHcBZZkA'))).toBe(false); // attendance_code is never read
    const g = await (await s.get('/api/office/students/recDemonlhLcFjcyV/guardians', s.tok('admin'))).json();
    expect(g.guardians[0]).toMatchObject({ name: 'Leah Stonebridge', phone: '(808) 555-0181' });
    expect((await s.get('/api/office/students/nope/guardians', s.tok('admin'))).status).toBe(400);
  });
  it('v1.14.52 (CALAHR round 4, item 1): one batched guardians read for many students; admin only; ids checked', async () => {
    const s = setup();
    const before = (s.fake.calls as unknown[]).length;
    const r = await s.get('/api/office/guardians?ids=recDemonlhLcFjcyV,recDemoWPXWCWgXGt,recDemoozIlTtHdFM', s.tok('admin'));
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.students.recDemonlhLcFjcyV.guardians[0]).toMatchObject({ name: 'Leah Stonebridge', phone: '(808) 555-0181', primary: true });
    expect(j.students.recDemoWPXWCWgXGt.guardians).toEqual([]);
    const calls = (s.fake.calls as { method: string }[]).slice(before);
    expect(calls.length).toBeLessThanOrEqual(2); // one Students batch + one Guardians batch
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect((await s.get('/api/office/guardians?ids=recDemonlhLcFjcyV', s.tok('coach'))).status).toBe(403);
    expect((await s.get('/api/office/guardians?ids=nope', s.tok('admin'))).status).toBe(400);
    expect((await s.get(`/api/office/guardians?ids=${Array.from({ length: 26 }, (_, i) => `recPROSPECT${String(i).padStart(6, '0')}`).join(',')}`, s.tok('admin'))).status).toBe(400);
  });
});

const item = (over: Partial<OfficeItem>): OfficeItem => ({ ...demoOffice(TODAY).items[0], id: 'recX', name: 'Hana Stonebridge', firstName: 'Hana', gender: 'Female', warmth: null, inquiryDate: null, createdOn: null, trialDate: null, trialing: false, lastActionOn: null, actionNeededBy: null, ...over });

describe('§34 pipeline rules', () => {
  it('stages', () => {
    expect(stageOf(item({ inquiryDate: TODAY }), TODAY)).toBe('new');
    expect(stageOf(item({ lastActionOn: '2026-11-15' }), TODAY)).toBe('contacted');
    expect(stageOf(item({ trialDate: '2026-11-20' }), TODAY)).toBe('trial-booked');
    expect(stageOf(item({ trialDate: '2026-11-10' }), TODAY)).toBe('trial-attended');
    expect(stageOf(item({ types: ['inactive prospect - (no need to contact)'], prospect: false }), TODAY)).toBe('not-now');
    expect(stageOf(item({ enrolled: true, prospect: false, types: ['active student'] }), TODAY)).toBe('enrolled');
    expect(stageOf(item({}), TODAY, { stage: 'enrolled' })).toBe('enrolled');
  });
  it("Gabe's cadence: the day after the trial, then weekly for 3 weeks, then a week-4 note, then Not now", () => {
    const t = '2026-10-20';
    let c = cadenceOf(item({ trialDate: t }), TODAY);
    expect([c.due, c.step]).toEqual(['2026-10-21', 1]);
    c = cadenceOf(item({ trialDate: t, lastActionOn: '2026-10-21' }), TODAY);
    expect([c.due, c.step]).toEqual(['2026-10-28', 2]);
    c = cadenceOf(item({ trialDate: t, lastActionOn: '2026-10-28' }), TODAY);
    expect([c.due, c.step]).toEqual(['2026-11-04', 3]);
    c = cadenceOf(item({ trialDate: t, lastActionOn: '2026-11-04' }), TODAY);
    expect([c.due, c.step]).toEqual(['2026-11-11', 4]);
    expect(draftFor(item({ trialDate: t }), c, 'Leah Stonebridge')).toMatch(/^Aloha Leah, this is our last check-in.*- Mindful Martial Arts team$/);
    c = cadenceOf(item({ trialDate: t, lastActionOn: '2026-11-11' }), TODAY);
    expect(c).toMatchObject({ due: null, suggestNotNow: true });
  });
  it('explicit dates win; a booked trial gets a reminder the day before; warmth sets the interval', () => {
    expect(cadenceOf(item({ actionNeededBy: '2026-11-25', lastActionOn: '2026-11-01' }), TODAY).due).toBe('2026-11-25');
    expect(cadenceOf(item({ actionNeededBy: '2026-11-25' }), TODAY, { nextBy: '2026-11-19' }).due).toBe('2026-11-19');
    expect(cadenceOf(item({ trialDate: '2026-11-21' }), TODAY).due).toBe('2026-11-20');
    expect(cadenceOf(item({ trialDate: '2026-11-21', lastActionOn: '2026-11-20' }), TODAY).due).toBeNull();
    expect(cadenceOf(item({ lastActionOn: '2026-11-01', warmth: '05. Follow up in one month (cool)', inquiryDate: '2026-11-01' }), TODAY).due).toBe('2026-12-01');
    expect(bucketOf('2026-11-17', TODAY)).toBe('overdue');
    expect(bucketOf(TODAY, TODAY)).toBe('today');
    expect(bucketOf(TODAY, TODAY, { skipUntil: '2026-11-19' })).toBe('later');
    expect(bucketOf(addDays(TODAY, 5), TODAY)).toBe('upcoming');
  });
  it('warm drafts: Aloha, the child by name, no guessed pronouns, the team sign-off', () => {
    const t = draftFor(item({ gender: null, firstName: 'Kai', inquiryDate: TODAY }), cadenceOf(item({ inquiryDate: TODAY }), TODAY), null);
    expect(t).toBe("Aloha there! Mahalo for reaching out about classes for Kai. We'd love to have Kai try a free class with us. Which day works best for a trial? - Mindful Martial Arts team");
    const r = draftFor(item({ trialDate: '2026-11-20' }), cadenceOf(item({ trialDate: '2026-11-20' }), TODAY), 'Leah Stonebridge');
    expect(r).toContain("Hana's free trial class is Friday, Nov 20");
    const tm = draftFor(item({ trialDate: '2026-11-19' }), cadenceOf(item({ trialDate: '2026-11-19' }), TODAY), 'Leah Stonebridge', { today: TODAY });
    expect(tm).toContain('free trial class is tomorrow (Thursday, Nov 19)');
    expect(leadSourceReport(demoOffice(TODAY).items, TODAY)[0].leads).toBeGreaterThan(0);
  });
});

describe('§34 member requests + roles', () => {
  it('every checklist starts with the full combined last name; SOP steps are there', () => {
    for (const t of REQUEST_TYPES) expect(CHECKLIST[t][0].text).toMatch(/FULL combined last name/);
    expect(CHECKLIST['class-switch'].map((s) => s.text).join(' ')).toMatch(/BOTH Enrollments records/);
    expect(CHECKLIST['card-update'].map((s) => s.text).join(' ')).toMatch(/Email Card Update Link/);
    expect(CHECKLIST.cancel.map((s) => s.text).join(' ')).toMatch(/never delete/);
    expect(hasPlaceholder(replyDraft('pause', { guardian: 'Erin D', student: 'Sky' }))).toBe(true);
    expect(hasPlaceholder(replyDraft('make-up', { guardian: 'Erin D', student: 'Sky' }))).toBe(false);
  });
  it('roles', () => {
    expect(can('admin', 'office')).toBe(true);
    expect(can('coach', 'office')).toBe(false);
    expect(can('assistant', 'review-send')).toBe(false);
    expect(can('admin', 'office-writes')).toBe(false); // off until P2
  });
});

describe('§34 Office on the iPad (demo adapter)', () => {
  beforeEach(() => {
    messages.value = [];
    office.officeActions.value = [];
    office.officeMarks.value = {};
    office.memberRequests.value = [];
    office.officeGuardians.value = {};
    localStorage.clear();
  });
  afterEach(() => vi.restoreAllMocks());
  it('Approve puts the text in the coach review queue (proposed, not approved, not sent) and logs a local action', async () => {
    elevation.value = { token: 'adm', role: 'admin', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    const data = demoOffice(TODAY);
    vi.spyOn(api, 'getOfficeToday').mockResolvedValue(data);
    vi.spyOn(api, 'getOfficeGuardiansBatch').mockImplementation(async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { guardians: [{ name: 'Leah Stonebridge', phone: '(808) 555-0181' }], pronoun: null }])));
    const sms = vi.spyOn(api, 'sendSms');
    const rs = vi.spyOn(api, 'reviewSend');
    await office.refreshOffice();
    const r = office.officeRows.value.find((x) => x.item.id === 'recDemoQOgidocddG')!;
    expect(r.bucket).toBe('today');
    await office.loadGuardians(r.item.id);
    expect(office.approveFollowup(r)).toBe(true);
    expect(messages.value).toHaveLength(1);
    expect(messages.value[0]).toMatchObject({ kind: 'prospect-followup', status: 'proposed', guardianPhone: '(808) 555-0181', studentName: 'Hana Stonebridge' });
    expect(messages.value[0].text).toMatch(/^Aloha Leah!.*- Mindful Martial Arts team$/);
    expect(sms).not.toHaveBeenCalled();
    expect(rs).not.toHaveBeenCalled();
    expect(office.officeActions.value[0]).toMatchObject({ studentId: 'recDemoQOgidocddG', action: 'Record Note' });
    expect(office.officeRows.value.find((x) => x.item.id === 'recDemoQOgidocddG')!.bucket).toBe('upcoming');
    const lines = office.airtableLinesFor(office.officeActions.value[0]);
    expect(lines).toMatch(/last_action_taken_on = .* HST/);
    expect(lines).toMatch(/action_needed_by = 2026-11-25|action_needed_by = \d{4}-\d{2}-\d{2}/);
  });
  it('Office needs the Admin PIN session to load', async () => {
    elevation.value = { token: 'c', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    await office.refreshOffice();
    expect(office.officeError.value).toMatch(/Admin timed out/);
  });
  it('a member request: checklist, reply blocked until [BRACKETS] are filled, then queued for coach review', () => {
    const r = office.newRequest({ type: 'pause', studentName: 'Sky Delacruz', guardianName: 'Erin Delacruz', guardianPhone: '(808) 555-0187', details: 'December trip' });
    office.toggleCheck(r.id, 'name');
    expect(office.memberRequests.value[0]).toMatchObject({ status: 'in-progress', checks: { name: true } });
    expect(office.queueRequestReply(r.id)).toBe(false);
    office.setRequestReply(r.id, "Aloha Erin! We've got Sky's pause noted: last class Dec 8, back Jan 5. Mahalo! - Mindful Martial Arts team");
    expect(office.queueRequestReply(r.id)).toBe(true);
    expect(messages.value[0]).toMatchObject({ kind: 'member-reply', status: 'proposed' });
    expect(office.memberRequests.value[0].status).toBe('waiting-family');
    expect(office.memberRequests.value[0].log.map((l) => l.text)).toContain('Reply sent to coach review');
  });
});
