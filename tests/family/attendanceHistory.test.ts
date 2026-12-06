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
import { ATT_FIELDS, ATT_TABLE, CACHE_MS, FORBIDDEN_FIELDS, assertSafeFields, cleanRows, createAttendanceReader, kindOf, streakOf, STATUS_SOURCES } from '../../server/family/attendanceHistory.mjs';
// @ts-expect-error plain .mjs server module
import { createMockAttendanceFetch, quirkyAttendanceRecords } from '../../server/family/attendanceMock.mjs';

// Phase 9: read-only day-by-day attendance from Current_Attendances. MADE-UP sample families only.
const TODAY = '2026-11-18';
const NOW = Date.parse('2026-11-18T18:00:00Z'); // Wed 8:00 AM HST
const SECRET = 't'.repeat(48);
const STAFF = 's'.repeat(40);
const rid = (s: string) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);
const fx = () => familyFixture(TODAY);
const statusOf = STATUS_SOURCES.checkbox.read;
const R = (h: any) => ({ date: h.date, present: h.present, kind: h.kind, unmarked: h.unmarked });

describe('Phase 9: cleaning the rows (the GO filter rules)', () => {
  const rows = () => cleanRows(quirkyAttendanceRecords(fx(), TODAY), { ownIds: new Set([rid('STUmia'), rid('STUkai')]), today: TODAY, statusOf });
  it('keeps only the family’s own students; drops future rows and today’s unmarked class; flags past unmarked days', () => {
    const r = rows();
    expect(new Set(r.map((x: any) => x.studentId))).toEqual(new Set([rid('STUmia'), rid('STUkai')]));
    expect(r.every((x: any) => x.date < TODAY)).toBe(true);
    expect(r.find((x: any) => x.date === '2026-10-09')).toMatchObject({ present: false, unmarked: true }); // neither box ticked: unmarked, not a miss
  });
  it('dedupes student+class+date preferring Present, drops staff rows and rows with two students', () => {
    const mia = rows().filter((x: any) => x.studentId === rid('STUmia'));
    expect(mia.filter((x: any) => x.date === '2026-11-17')).toHaveLength(1);
    expect(mia.find((x: any) => x.date === '2026-11-17').present).toBe(true);
    expect(mia.some((x: any) => x.date === '2026-11-16')).toBe(false); // Assistant
    expect(mia.some((x: any) => x.date === '2026-11-13')).toBe(false); // Mia + Kai on one row
    expect(mia.find((x: any) => x.date === '2026-10-22')).toMatchObject({ kind: 'makeup', present: true });
    expect(mia.find((x: any) => x.date === '2026-11-15')).toMatchObject({ kind: 'dropin', present: true });
  });
  it('applies every excluded detail, record:/NA statuses, blanks, the 90-day window and the higher-autonumber tiebreak', () => {
    const S = rid('STUmia');
    const C = rid('CLSID05');
    const rec = (date: string, opt: Record<string, unknown> = {}, statusField = 'fldDemoRJZCnyniBR') => ({ id: 'r', fields: { [ATT_FIELDS.student]: [S], [ATT_FIELDS.classLink]: [C], [ATT_FIELDS.date]: date, [statusField]: true, ...opt } });
    const own = new Set([S]);
    for (const d of ['Coach', 'Coaching Staff', 'Assistant', 'Recently Withdrawn (Switched/Cancelled)', 'Zapier Misfire', 'Observing', 'See Coach Note', 'Assisting']) {
      expect(cleanRows([rec('2026-11-10', { [ATT_FIELDS.detail]: d })], { ownIds: own, today: TODAY, statusOf })).toEqual([]);
    }
    const st = (s: string) => () => s;
    expect(cleanRows([rec('2026-11-10')], { ownIds: own, today: TODAY, statusOf: st('record: Switched Classes') })).toEqual([]);
    expect(cleanRows([rec('2026-11-10')], { ownIds: own, today: TODAY, statusOf: st('NA - record created in error') })).toEqual([]);
    expect(cleanRows([rec('2026-11-10')], { ownIds: own, today: TODAY, statusOf: st('Presumed Present') })[0].present).toBe(true);
    expect(cleanRows([rec('2026-11-10')], { ownIds: own, today: TODAY, statusOf: st('Onboarding/Trial') })).toEqual([]);
    expect(cleanRows([rec('2026-08-19'), rec('2026-08-20')], { ownIds: own, today: TODAY, statusOf }).map((x: any) => x.date)).toEqual(['2026-08-20']);
    expect(cleanRows([rec('')], { ownIds: own, today: TODAY, statusOf })).toEqual([]);
    expect(cleanRows([{ id: 'r', fields: { ...rec('2026-11-10').fields, [ATT_FIELDS.classLink]: [] } }], { ownIds: own, today: TODAY, statusOf })).toEqual([]);
    expect(cleanRows([rec('2026-11-10')], { ownIds: new Set([rid('STUother')]), today: TODAY, statusOf })).toEqual([]); // namesake / stand-in
    const two = cleanRows([rec('2026-11-10', { [ATT_FIELDS.autonumber]: 7, [ATT_FIELDS.detail]: 'Make Up' }), rec('2026-11-10', { [ATT_FIELDS.autonumber]: 9 })], { ownIds: own, today: TODAY, statusOf });
    expect(two).toHaveLength(1);
    expect(two[0]).toMatchObject({ auto: 9, kind: 'regular' });
  });
  it('maps old and new detail spellings to make-up, drop-in and trial', () => {
    expect(['Make Up', 'mu - make-up', 'Makeup', 'DEPRECATED - mu - make-up'].map(kindOf)).toEqual(['makeup', 'makeup', 'makeup', 'makeup']);
    expect(['Drop In', 'di - drop-in', 'Drop-in'].map(kindOf)).toEqual(['dropin', 'dropin', 'dropin']);
    expect(['Trial', 't - trial', 'TRIAL'].map(kindOf)).toEqual(['trial', 'trial', 'trial']);
    expect([null, '', 'New To Class', 'Unknown (Makeup, Trial, Supposed To Be Their Regular?)'].map(kindOf)).toEqual(['regular', 'regular', 'regular', 'regular']);
  });
});

describe('Phase 9: unmarked days', () => {
  const S = rid('STUmia');
  const C = rid('CLSID05');
  const rec = (date: string, boxes: Record<string, boolean> = {}, detail?: string) => ({ id: 'r', fields: { [ATT_FIELDS.student]: [S], [ATT_FIELDS.classLink]: [C], [ATT_FIELDS.date]: date, ...boxes, ...(detail ? { [ATT_FIELDS.detail]: detail } : {}) } });
  const run = (records: any[]) => cleanRows(records, { ownIds: new Set([S]), today: TODAY, statusOf });
  it('checkbox is the default source; neither box on a past day = unmarked, today = no row, never read from attendance_code', () => {
    expect(STATUS_SOURCES.checkbox.fields).not.toContain('fldDemoDlyHcBZZkA');
    const r = run([rec('2026-11-10'), rec(TODAY), rec('2026-11-11', { fldDemoRJZCnyniBR: true }), rec('2026-11-12', { fldDemokyOGSvrdpy: true })]);
    expect(r.map((x: any) => [x.date, x.present, !!x.unmarked])).toEqual([['2026-11-12', false, false], ['2026-11-11', true, false], ['2026-11-10', false, true]]);
    const dup = run([rec('2026-11-10'), rec('2026-11-10', { fldDemokyOGSvrdpy: true }), rec('2026-11-09', { fldDemoRJZCnyniBR: true }), rec('2026-11-09')]);
    expect(dup.map((x: any) => [x.date, x.present, !!x.unmarked])).toEqual([['2026-11-10', false, false], ['2026-11-09', true, false]]); // marked beats unmarked
  });
  it('an unmarked day neither breaks nor extends a streak', () => {
    const h = (date: string, present: boolean, unmarked = false) => ({ date, present, kind: 'regular', ...(unmarked ? { unmarked: true } : {}) });
    expect(streakOf([h('2026-11-17', true), h('2026-11-10', false, true), h('2026-11-03', true)])).toBe(2);
    expect(streakOf([h('2026-11-17', false, true), h('2026-11-10', false, true)])).toBe(0);
    expect(streakOf([h('2026-11-17', true), h('2026-11-10', false)])).toBe(1); // a real miss still breaks
  });
  it('the reader returns unmarked rows flagged, and the screens get unmarked: true', async () => {
    const m = createMockAttendanceFetch(fx(), TODAY);
    const r = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', fetchImpl: m.fetchImpl, ...clock() }); // no statusSource: default
    const out = await r.forFamily('famU', fam, TODAY);
    const un = out.byStudent.get(rid('STUmia')).filter((h: any) => h.unmarked);
    expect(un.length).toBeGreaterThan(0);
    expect(un.every((h: any) => h.present === false)).toBe(true);
  });
});

describe('Phase 9: detail ALLOWLIST', () => {
  const S = rid('STUmia');
  const C = rid('CLSID05');
  const rec = (detail?: string | null) => ({ id: 'r', fields: { [ATT_FIELDS.student]: [S], [ATT_FIELDS.classLink]: [C], [ATT_FIELDS.date]: '2026-11-10', fldDemoRJZCnyniBR: true, ...(detail != null ? { [ATT_FIELDS.detail]: detail } : {}) } });
  const n = (d?: string | null) => cleanRows([rec(d)], { ownIds: new Set([S]), today: TODAY, statusOf }).length;
  it('counts a blank detail, Regular, New To Class, Make Up, Drop In and Trial (and the old spellings)', () => {
    for (const d of [undefined, '', 'Regular', 'New To Class', 'Make Up', 'Drop In', 'Trial', 'make up', 'mu - make-up', 'DEPRECATED - mu - make-up', 'Makeup', 'di - drop-in', 'Drop-in', 't - trial', 'TRIAL']) expect(n(d)).toBe(1);
  });
  it('excludes every other detail, including unknown choices', () => {
    for (const d of ['Assistant - Paused', 'Assisting', 'Junior Assistant', 'Hidden by Coach', '— PLACEHOLDER —', 'Coach', 'Coaching Staff', 'Assistant', 'Recently Withdrawn (Switched/Cancelled)', 'Zapier Misfire', 'Observing', 'See Coach Note', 'Brand New Choice 2027', 'Regular Coach']) expect(n(d)).toBe(0);
  });
});

describe('Phase 9: field names from the schema (formula uses {Field Name}; fields[] stays on ids)', () => {
  it('reads the schema once (metadata only, no records), builds the formula with names and keeps fields[] on ids', async () => {
    const m = createMockAttendanceFetch(fx(), TODAY);
    const c = clock();
    const r = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', fetchImpl: m.fetchImpl, ...c });
    await r.forFamily('a', fam, TODAY);
    c.advance(CACHE_MS + 1000);
    await r.forFamily('a', fam, TODAY);
    expect(m.metaCalls).toHaveLength(1);
    expect(m.metaCalls[0].url.pathname).toBe('/v0/meta/bases/appTESTxxxxxxxxxx/tables');
    expect(m.metaCalls[0].method).toBe('GET');
    const u = m.calls[0].url;
    expect(u.searchParams.get('filterByFormula')).toMatch(/\{student_linked\}.*\{attendance_date\}/);
    expect(u.searchParams.get('returnFieldsByFieldId')).toBe('true');
    expect(u.searchParams.getAll('fields[]').every((f: string) => /^fld/.test(f))).toBe(true);
  });
  it('a renamed field fails loudly (ok:false, logged, no record read) and recovers after the retry pause', async () => {
    const logs: string[] = [];
    const m = createMockAttendanceFetch(fx(), TODAY, { renames: { [ATT_FIELDS.date]: 'attendance_date_v2' } });
    const c = clock();
    const r = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', fetchImpl: m.fetchImpl, log: (s: string) => logs.push(s), ...c });
    expect(await r.forFamily('a', fam, TODAY)).toMatchObject({ ok: false });
    expect(logs.join()).toMatch(/attendance_field_renamed attendance_date/);
    expect(m.calls).toHaveLength(0);
    // metadata unavailable: also ok:false, and retried no more than once a minute
    const down = createMockAttendanceFetch(fx(), TODAY, { failMeta: 403 });
    const r2 = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', fetchImpl: down.fetchImpl, ...clock() });
    expect(await r2.forFamily('a', fam, TODAY)).toMatchObject({ ok: false });
    expect(down.calls).toHaveLength(0);
  });
  it('a 422 on the formula falls back safely (ok:false) and re-checks the schema next time', async () => {
    const m = createMockAttendanceFetch(fx(), TODAY, { reject422: true });
    const r = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', fetchImpl: m.fetchImpl, ...clock() });
    expect(await r.forFamily('a', fam, TODAY)).toMatchObject({ ok: false });
    expect(await r.forFamily('a', fam, TODAY)).toMatchObject({ ok: false });
    expect(m.metaCalls).toHaveLength(2);
  });
});

describe('Phase 9: streak rules', () => {
  const h = (date: string, present: boolean, kind?: string) => ({ date, present, kind });
  it('a Make Up covers a missed regular slot; without one the miss ends the streak', () => {
    expect(streakOf([h('2026-11-17', true), h('2026-11-12', true, 'makeup'), h('2026-11-10', false), h('2026-11-03', true)])).toBe(3);
    expect(streakOf([h('2026-11-17', true), h('2026-11-10', false), h('2026-11-03', true)])).toBe(1);
    // a make-up only covers misses before it, and only one each
    expect(streakOf([h('2026-11-17', true), h('2026-11-12', true, 'makeup'), h('2026-11-10', false), h('2026-11-03', false), h('2026-10-27', true)])).toBe(2);
    expect(streakOf([h('2026-11-17', false), h('2026-11-12', true, 'makeup')])).toBe(0);
  });
  it('Trials never count, either way; drop-ins count', () => {
    expect(streakOf([h('2026-11-17', true, 'trial'), h('2026-11-10', true)])).toBe(1);
    expect(streakOf([h('2026-11-17', false, 'trial'), h('2026-11-10', true)])).toBe(1);
    expect(streakOf([h('2026-11-17', true, 'dropin'), h('2026-11-10', true)])).toBe(2);
    expect(streakOf([])).toBe(0);
  });
});

function clock() {
  let t = NOW;
  return { now: () => t, sleep: async (ms: number) => void (t += ms), advance: (ms: number) => void (t += ms) };
}
const fam = [
  { id: rid('STUmia'), firstName: 'Mia', lastName: 'Meadow' },
  { id: rid('STUkai'), firstName: 'Kai', lastName: 'Meadow' },
];

describe('Phase 9: the reader (GET only, fields by id, batches, throttle, backoff, cache)', () => {
  it('sends one GET to Current_Attendances with fields[] by id, returnFieldsByFieldId, pageSize 100, the names and the window', async () => {
    const m = createMockAttendanceFetch(fx(), TODAY);
    const c = clock();
    const r = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', statusSource: 'checkbox', fetchImpl: m.fetchImpl, ...c });
    const out = await r.forFamily('famA', fam, TODAY);
    expect(out.ok).toBe(true);
    expect(m.calls).toHaveLength(1);
    const u = m.calls[0].url;
    expect(m.calls[0].method).toBe('GET');
    expect(u.pathname).toBe(`/v0/appTESTxxxxxxxxxx/${ATT_TABLE}`);
    expect(u.searchParams.get('returnFieldsByFieldId')).toBe('true');
    expect(u.searchParams.get('pageSize')).toBe('100');
    expect(u.searchParams.getAll('fields[]').sort()).toEqual([...Object.values(ATT_FIELDS), 'fldDemoRJZCnyniBR', 'fldDemokyOGSvrdpy'].sort());
    for (const f of FORBIDDEN_FIELDS) expect(u.search).not.toContain(f);
    expect(u.search).not.toMatch(/attendance_code|tblDemopToUGowiRc/);
    const f = u.searchParams.get('filterByFormula')!;
    expect(f).toContain('{student_linked}');
    expect(f).not.toMatch(/\{fld/); // names, never ids, in the formula
    expect(f).toContain('FIND("Mia Meadow"');
    expect(f).toContain('FIND("Kai Meadow"');
    expect(f).toContain('IS_AFTER({attendance_date},"2026-08-19")');
    expect(f).toContain('IS_BEFORE({attendance_date},"2026-11-19")');
    const mia = out.byStudent.get(rid('STUmia')).map(R);
    expect(streakOf(mia)).toBe(10); // the 10-22 Make Up covers the 10-20 miss
  });
  it('batches 15 students per request, follows offsets, and keeps about 1 request per second', async () => {
    const m = createMockAttendanceFetch(fx(), TODAY);
    const c = clock();
    const stamps: number[] = [];
    const fetchImpl = async (u: string, i: any) => (stamps.push(c.now()), m.fetchImpl(u, i));
    const r = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', statusSource: 'checkbox', fetchImpl, ...c });
    const many = Array.from({ length: 32 }, (_, i) => ({ id: rid('STUs' + i), firstName: 'Sample', lastName: 'Kid' + i }));
    await r.forFamily('big', many, TODAY);
    expect(stamps).toHaveLength(4); // 1 schema read + 3 record batches
    for (let i = 1; i < stamps.length; i++) expect(stamps[i] - stamps[i - 1]).toBeGreaterThanOrEqual(1000);
    // paging: 2 students' worth of rows at pageSize 100 is one page; force paging with a big fake page set
    const pages: string[] = [];
    const paged = async (u: string) => {
      const url = new URL(u);
      if (/\/meta\//.test(url.pathname)) return m.fetchImpl(u, {});
      pages.push(url.searchParams.get('offset') || '');
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => (url.searchParams.get('offset') ? { records: [] } : { records: [], offset: 'itrNEXT' }) };
    };
    await createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', statusSource: 'checkbox', fetchImpl: paged, ...clock() }).forFamily('p', fam, TODAY);
    expect(pages).toEqual(['', 'itrNEXT']);
  });
  it('backs off on 429 (Retry-After), then succeeds; gives up quietly on other errors', async () => {
    const c = clock();
    const m = createMockAttendanceFetch(fx(), TODAY);
    let first = true;
    const waits: number[] = [];
    const sleep = async (ms: number) => (waits.push(ms), c.sleep(ms));
    const fetchImpl = async (u: string, i: any) => (first ? ((first = false), { ok: false, status: 429, headers: { get: (k: string) => (k === 'retry-after' ? '30' : null) }, json: async () => ({}) }) : m.fetchImpl(u, i));
    const r = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', statusSource: 'checkbox', fetchImpl, now: c.now, sleep });
    expect((await r.forFamily('f', fam, TODAY)).ok).toBe(true);
    expect(waits).toContain(30_000);
    const bad = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', statusSource: 'checkbox', fetchImpl: createMockAttendanceFetch(fx(), TODAY, { failWith: 422 }).fetchImpl, ...clock() });
    expect(await bad.forFamily('f', fam, TODAY)).toMatchObject({ ok: false });
    const always429 = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', statusSource: 'checkbox', fetchImpl: createMockAttendanceFetch(fx(), TODAY, { failWith: 429 }).fetchImpl, ...clock() });
    expect(await always429.forFamily('f', fam, TODAY)).toMatchObject({ ok: false });
    expect(always429.requestCount).toBe(5); // 1 schema read, then 1 + 3 retries, then stop
  });
  it('caches each family for 15 minutes and shares one in-flight read', async () => {
    const m = createMockAttendanceFetch(fx(), TODAY);
    const c = clock();
    const r = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', statusSource: 'checkbox', fetchImpl: m.fetchImpl, ...c });
    const [a, b] = await Promise.all([r.forFamily('f', fam, TODAY), r.forFamily('f', fam, TODAY)]);
    expect(a).toBe(b);
    expect(m.calls).toHaveLength(1);
    c.advance(CACHE_MS - 1000);
    await r.forFamily('f', fam, TODAY);
    expect(m.calls).toHaveLength(1);
    c.advance(2000);
    await r.forFamily('f', fam, TODAY);
    expect(m.calls).toHaveLength(2);
    await r.forFamily('other', [{ id: rid('STUnoa'), firstName: 'Noa', lastName: 'Silva' }], TODAY);
    expect(m.calls).toHaveLength(3);
  });
  it('refuses attendance_code, the two un-GO’d fields, the historical table and an unconfirmed status source', () => {
    for (const f of FORBIDDEN_FIELDS) expect(() => assertSafeFields([f])).toThrow();
    expect(() => assertSafeFields(['fldDemoNGvSZjUkeG'], 'tblDemopToUGowiRc')).toThrow();
    expect(() => createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'x', statusSource: 'attendance_code' })).toThrow(/not confirmed/);
    expect(() => createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: '', statusSource: 'checkbox' })).toThrow();
    const base = { FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET };
    expect(() => loadFamilyConfig({ ...base, FAMILY_ATTENDANCE_STATUS_SOURCE: 'attendance_code' })).toThrow(/never read/);
    expect(() => loadFamilyConfig({ ...base, FAMILY_ATTENDANCE_STATUS_SOURCE: 'fldDemoDlyHcBZZkA' })).toThrow(/never read/);
    expect(() => loadFamilyConfig({ ...base, FAMILY_ATTENDANCE_STATUS_SOURCE: 'present_text' })).toThrow();
  });
  it('the read token is a hidden setting: never enumerable, never public, never in JSON', () => {
    const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_AIRTABLE_READ_TOKEN: 'patSAMPLEnotreal.0000', FAMILY_ATTENDANCE_STATUS_SOURCE: 'checkbox' });
    expect(cfg.airtableReadToken).toBe('patSAMPLEnotreal.0000');
    expect(Object.keys(cfg)).not.toContain('airtableReadToken');
    expect(JSON.stringify(cfg)).not.toContain('patSAMPLE');
    expect(JSON.stringify(publicConfig(cfg))).not.toContain('patSAMPLE');
    expect(publicConfig(cfg).flags.attendanceHistory).toBe(false);
  });
});

function setup(env: Record<string, string>, withReader = true) {
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_TOKEN: STAFF, FAMILY_FLAG_KIDS: '1', FAMILY_FLAG_KID_TRAINING: '1', FAMILY_FLAG_FAMILY_HOME: '1', ...env });
  const f = fx();
  const m = createMockAttendanceFetch(f, TODAY);
  const attendance = withReader ? createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', statusSource: 'checkbox', fetchImpl: m.fetchImpl, now: () => NOW, sleep: async () => {} }) : null;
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
    expect((await call('POST', '/family-api/kids/auth/pin', { username, pin: '480913' }, username)).status).toBe(200);
  }
  return { call, signIn, kidFor, m };
}

describe('Phase 9: wired into /me, /home and the kid’s My training', () => {
  it('flag off (default): no Airtable read at all, the old history stays', async () => {
    const s = setup({});
    await s.signIn();
    const me = await s.call('GET', '/family-api/me', undefined, 'g');
    expect(me.status).toBe(200);
    expect(s.m.calls).toHaveLength(0);
    expect(me.body.children[0].historyLive).toBeUndefined();
  });
  it('flag on: own children only, live history with kinds, server streak, nothing future, one read per page open', async () => {
    const s = setup({ FAMILY_FLAG_ATTENDANCE_HISTORY: '1' });
    await s.signIn();
    const me = await s.call('GET', '/family-api/me', undefined, 'g');
    const mia = me.body.children.find((c: any) => c.firstName === 'Mia');
    expect(mia).toMatchObject({ historyLive: true, streak: 10 });
    expect(mia.history.some((h: any) => h.kind === 'makeup')).toBe(true);
    expect(mia.history.every((h: any) => h.date < TODAY)).toBe(true);
    expect(JSON.stringify(me.body)).not.toMatch(/Other Family|recSTUother|fld|attendance_code/);
    expect(s.m.calls).toHaveLength(1);
    await s.call('GET', '/family-api/home', undefined, 'g');
    expect(s.m.calls).toHaveLength(1); // 15-minute cache
  });
  it('flag on but no reader configured: unchanged (screens keep the fallback)', async () => {
    const s = setup({ FAMILY_FLAG_ATTENDANCE_HISTORY: '1' }, false);
    await s.signIn();
    const me = await s.call('GET', '/family-api/me', undefined, 'g');
    expect(me.status).toBe(200);
    expect(me.body.children[0].historyLive).toBeUndefined();
  });
  it("the kid's My training uses the live read for their own record only, with the same streak rules", async () => {
    const s = setup({ FAMILY_FLAG_ATTENDANCE_HISTORY: '1' });
    await s.kidFor('mia', 'miastar');
    const before = s.m.calls.length;
    const t = await s.call('GET', '/family-api/kids/me/training', undefined, 'miastar');
    expect(t.status).toBe(200);
    expect(t.body).toMatchObject({ historyKnown: true, streak: 10 });
    const last = s.m.calls[s.m.calls.length - 1].url.searchParams.get('filterByFormula')!;
    expect(s.m.calls.length).toBe(before + 1);
    expect(last).toContain('Mia Meadow');
    expect(last).not.toContain('Kai Meadow');
  });
});
