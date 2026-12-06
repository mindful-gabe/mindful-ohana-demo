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
import { memoryKidsStore } from '../../server/family/kids.mjs';
// @ts-expect-error plain .mjs server module
import { ASSISTING_CHOICES, ATT_FIELDS, countAssisting, createAttendanceReader, FORBIDDEN_FIELDS, STATUS_SOURCES } from '../../server/family/attendanceHistory.mjs';
// @ts-expect-error plain .mjs server module
import { createMockAttendanceFetch, quirkyAttendanceRecords } from '../../server/family/attendanceMock.mjs';

// @ts-expect-error plain .mjs server module
import { beltGuidePublished, beltGuideView } from '../../server/family/beltGuide.mjs';

// Phase 11: assisting credits + the belt explainer. MADE-UP sample families only.
const TODAY = '2026-11-18';
const NOW = Date.parse('2026-11-18T18:00:00Z');
const SECRET = 't'.repeat(48);
const STAFF = 's'.repeat(40);
const rid = (s: string) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);
const fx = () => familyFixture(TODAY);
const clock = () => { let t = NOW; return { now: () => t, sleep: async (ms: number) => void (t += ms) }; };
const MIA = [{ id: rid('STUmia'), firstName: 'Mia', lastName: 'Meadow' }];
const LIST = ['Assisting', 'Junior Assistant', 'Assistant'];
const mk = (m: any) => createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', fetchImpl: m.fetchImpl, ...clock() });

describe('Phase 11: counting assisting credits', () => {
  const S = rid('STUmia');
  const C = rid('CLSID05');
  const statusOf = STATUS_SOURCES.checkbox.read;
  const rec = (date: string, detail: string, o: Record<string, unknown> = {}) => ({ id: 'r', fields: { [ATT_FIELDS.student]: [S], [ATT_FIELDS.classLink]: [C], [ATT_FIELDS.date]: date, [ATT_FIELDS.detail]: detail, fldDemoRJZCnyniBR: true, ...o } });
  const n = (rows: any[], want = LIST) => countAssisting(rows, { ownIds: new Set([S]), today: TODAY, want: new Set(want.map((w) => w.toLowerCase())), statusOf }).get(S) || 0;
  it('1 row = 1 credit when the date is on or before today and present is ticked', () => {
    expect(n([rec('2026-11-10', 'Assistant'), rec('2026-11-11', 'Junior Assistant'), rec(TODAY, 'Assisting')])).toBe(3);
  });
  it('skips future dates, unmarked, absent, details not in the list, Coach/Coaching Staff, two-student rows', () => {
    expect(n([rec('2026-11-19', 'Assistant')])).toBe(0);
    expect(n([rec('2026-11-10', 'Assistant', { fldDemoRJZCnyniBR: false })])).toBe(0);
    expect(n([rec('2026-11-10', 'Assistant', { fldDemoRJZCnyniBR: false, fldDemokyOGSvrdpy: true })])).toBe(0);
    expect(n([rec('2026-11-10', 'Assistant - Paused')])).toBe(0);
    expect(n([rec('2026-11-10', 'Coach'), rec('2026-11-10', 'Coaching Staff'), rec('2026-11-10', 'Regular'), rec('2026-11-10', '')])).toBe(0);
    expect(n([rec('2026-11-10', 'Assistant', { [ATT_FIELDS.student]: [S, rid('STUkai')] })])).toBe(0);
  });
  it('dedupes on student + class + date, and an empty list counts nothing', () => {
    expect(n([rec('2026-11-10', 'Assistant'), rec('2026-11-10', 'Assistant', { [ATT_FIELDS.autonumber]: 9 })])).toBe(1);
    expect(n([rec('2026-11-10', 'Assistant')], [])).toBe(0);
  });
  it('includes exactly the four assisting choices', () => {
    expect([...ASSISTING_CHOICES]).toEqual(['Assisting', 'Junior Assistant', 'Assistant', 'Assistant - Paused']);
  });
});

describe('Phase 11: the reader (same guards, own cache)', () => {
  it('reads Current_Attendances only: GET, fields by id, never attendance_code, detail named in the formula', async () => {
    const m = createMockAttendanceFetch(fx(), TODAY);
    const out = await mk(m).assistingForFamily('a', MIA, TODAY, LIST);
    expect(out.ok).toBe(true);
    expect(out.byStudent.get(MIA[0].id)).toBe(3); // Assistant + 2 Junior Assistant; paused, unmarked, absent, duplicate, future all out
    const u = m.calls[0].url;
    expect(m.calls.every((c: any) => c.method === 'GET')).toBe(true);
    expect(u.pathname.endsWith('/tblDemoBtlcYXsjdg')).toBe(true);
    expect(u.searchParams.getAll('fields[]').some((f: string) => FORBIDDEN_FIELDS.includes(f))).toBe(false);
    expect(u.searchParams.get('filterByFormula')).toMatch(/\{attendance_detail\}="Assisting".*"Junior Assistant".*"Assistant"/);
    expect(u.searchParams.get('filterByFormula')).not.toContain('Assistant - Paused');
    expect(u.search).not.toMatch(/fldDemoDlyHcBZZkA|attendance_code/);
  });
  it('an EMPTY list makes no request at all (ok:false)', async () => {
    const m = createMockAttendanceFetch(fx(), TODAY);
    expect(await mk(m).assistingForFamily('a', MIA, TODAY, [])).toMatchObject({ ok: false });
    expect(await mk(m).assistingForFamily('a', MIA, TODAY, ['Coach'])).toMatchObject({ ok: false }); // not a choice
    expect(m.calls).toHaveLength(0);
    expect(m.metaCalls).toHaveLength(0);
  });
  it('caches, and a failed read or a renamed detail field is ok:false, never a 0', async () => {
    const m = createMockAttendanceFetch(fx(), TODAY);
    const r = mk(m);
    await r.assistingForFamily('a', MIA, TODAY, LIST);
    await r.assistingForFamily('a', MIA, TODAY, LIST);
    expect(m.calls).toHaveLength(1);
    expect(await mk(createMockAttendanceFetch(fx(), TODAY, { failWith: 500 })).assistingForFamily('a', MIA, TODAY, LIST)).toMatchObject({ ok: false });
    expect(await mk(createMockAttendanceFetch(fx(), TODAY, { renames: { [ATT_FIELDS.detail]: 'detail_v2' } })).assistingForFamily('a', MIA, TODAY, LIST)).toMatchObject({ ok: false });
  });
});

describe('Phase 11: config', () => {
  const base = { FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET };
  it('flag off by default; the list defaults to Gabe\'s three (Paused excluded); empty value = none; only the four choices are accepted', () => {
    const c = loadFamilyConfig(base);
    expect(c.flags.assisting).toBe(false);
    expect([...c.assistingDetails]).toEqual(['Assistant', 'Assisting', 'Junior Assistant']);
    expect([...loadFamilyConfig({ ...base, FAMILY_ASSISTING_DETAILS: '' }).assistingDetails]).toEqual([]);
    expect([...loadFamilyConfig({ ...base, FAMILY_ASSISTING_DETAILS: 'assistant, JUNIOR ASSISTANT' }).assistingDetails]).toEqual(['Assistant', 'Junior Assistant']);
    expect(() => loadFamilyConfig({ ...base, FAMILY_ASSISTING_DETAILS: 'Coach' })).toThrow(/not one of/);
  });
});

describe('Phase 11: belt explainer content', () => {
  it('ships unpublished (placeholders, ready:false) and never carries a real-looking timeline', () => {
    expect(beltGuidePublished()).toBe(false);
    const v = beltGuideView();
    expect(v.draft).toBe(true);
    expect(JSON.stringify(v)).toContain('Coach Gabe to fill in: typical time to a new stripe');
    expect(JSON.stringify(v)).not.toMatch(/\d+\s*(weeks?|months?|years?|classes)/i);
  });
  it('publishes only when ready is true AND no placeholder text remains', () => {
    const real = { ready: true, title: 'T', intro: 'Hello', sections: [{ id: 'a', title: 'A', body: 'Text' }] };
    expect(beltGuidePublished(real)).toBe(true);
    expect(beltGuidePublished({ ...real, ready: false })).toBe(false);
    expect(beltGuidePublished({ ...real, sections: [{ id: 'a', title: 'A', body: 'Coach Gabe to fill in: x' }] })).toBe(false);
    expect(beltGuidePublished({ ...real, sections: [] })).toBe(false);
  });
});

function setup(env: Record<string, string>, withReader = true) {
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_TOKEN: STAFF, FAMILY_FLAG_KIDS: '1', FAMILY_FLAG_KID_TRAINING: '1', FAMILY_FLAG_FAMILY_HOME: '1', FAMILY_FLAG_COMMUNITY: '1', ...env });
  const f = fx();
  const m = createMockAttendanceFetch(f, TODAY);
  const attendance = withReader ? createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', fetchImpl: m.fetchImpl, now: () => NOW, sleep: async () => {} }) : null;
  const h = createFamilyHandler(cfg, { attendance, directory: memoryDirectory(f), otp: createFakeOtp(), requests: memoryRequestStore(), kids: memoryKidsStore(), now: () => NOW });
  const jar: Record<string, string> = {};
  let n = 1;
  async function call(method: string, path: string, body?: unknown, who = '', headers: Record<string, string> = {}) {
    const res = await h(new Request(`https://family.test${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined }), { ip: `192.0.2.${n++ % 250}` });
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }
  const signIn = async () => (await call('POST', '/family-api/auth/phone/start', { phone: '8085550142' }, 'g'), call('POST', '/family-api/auth/phone/verify', { phone: '8085550142', code: '246810' }, 'g'));
  async function kidFor(student: string, username: string) {
    await signIn();
    const c = await call('POST', '/family-api/kids/guardian/consent', { studentId: rid('STU' + student), agree: true, version: 'kids-v1' }, 'g');
    await call('POST', `/family-api/kids/staff/consents/${c.body.id}/verify`, { staffName: 'Renee', minorConfirmed: true, guardianIdChecked: true }, '', { authorization: `Bearer ${STAFF}` });
    await call('POST', '/family-api/kids/guardian/kids', { studentId: rid('STU' + student), username, pin: '480913' }, 'g');
    await call('POST', '/family-api/kids/auth/pin', { username, pin: '480913' }, username);
  }
  async function record() {
    await signIn();
    const made = await call('POST', '/family-api/community/verify-links', { studentId: rid('STUmia'), recipient: 'Sample school', ttl: '1h' }, 'g');
    const token = /\/v\/(.+)$/.exec(made.body.url)![1];
    return call('GET', `/family-api/verify/${token}`, undefined, '', { 'x-viewer': 'viewer-aaaaaaaaaaaaaaaa' });
  }
  return { call, kidFor, record, m };
}

describe('Phase 11: wired in', () => {
  it('flag off (default): no assisting read, no number on the kid page, old record value untouched, button hidden', async () => {
    const s = setup({ FAMILY_ATTENDANCE_STATUS_SOURCE: 'checkbox', FAMILY_ASSISTING_DETAILS: 'Assistant' });
    await s.kidFor('mia', 'miastar');
    const t = await s.call('GET', '/family-api/kids/me/training', undefined, 'miastar');
    expect(t.body.assistingCredits).toBeNull();
    expect(s.m.calls).toHaveLength(0);
    const r = await s.record();
    expect(r.status).toBe(200);
    expect(r.body.beltGuide).toBe(false);
    expect(r.body.assistantHoursSince).toBeUndefined();
  });
  it('flag on but list explicitly EMPTY: nothing shown (null, not 0) and no read', async () => {
    const s = setup({ FAMILY_FLAG_ASSISTING: '1', FAMILY_ASSISTING_DETAILS: '' });
    await s.kidFor('mia', 'miastar');
    expect((await s.call('GET', '/family-api/kids/me/training', undefined, 'miastar')).body.assistingCredits).toBeNull();
    const r = await s.record();
    expect(r.body.assistantHours).toBeNull();
    expect(s.m.calls).toHaveLength(0);
  });
  it('flag on, list set but no reader/token: nothing shown', async () => {
    const s = setup({ FAMILY_FLAG_ASSISTING: '1', FAMILY_ASSISTING_DETAILS: 'Assistant' }, false);
    await s.kidFor('mia', 'miastar');
    expect((await s.call('GET', '/family-api/kids/me/training', undefined, 'miastar')).body.assistingCredits).toBeNull();
    expect((await s.record()).body.assistantHours).toBeNull();
  });
  it('flag on + list + reader: the total shows on My training and the verified record, labelled since Apr 2026', async () => {
    const s = setup({ FAMILY_FLAG_ASSISTING: '1' }); // default list; Assistant - Paused never counts
    await s.kidFor('mia', 'miastar');
    expect((await s.call('GET', '/family-api/kids/me/training', undefined, 'miastar')).body.assistingCredits).toBe(3);
    const r = await s.record();
    expect(r.body).toMatchObject({ assistantHours: 3, assistantHoursSince: 'since Apr 2026' });
    expect(JSON.stringify(r.body)).not.toMatch(/fld|attendance_code|recSTUother/);
  });
  it('the public belt explainer route needs no sign-in, carries no student data, and says draft', async () => {
    const s = setup({});
    const r = await s.call('GET', '/family-api/verify/belt-guide');
    expect(r.status).toBe(200);
    expect(r.body.draft).toBe(true);
    expect(JSON.stringify(r.body)).not.toMatch(/Mia|Meadow|rec[A-Z]/);
  });
});
