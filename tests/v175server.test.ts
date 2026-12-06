// v1.7.5 (Gabe, 16 Nov 2026): the percentage rule. "Makeups that have been attended should count to increase
// the percentage of classes attended. But makeups which haven't been attended should not count to decrease
// the percentage." Denominator = regularly scheduled classes in the 60-day window; numerator = regular
// classes attended + make-ups attended; a missed make-up adds nothing; % capped at 100 with the raw count
// kept. Plus the info pop-up data (missed dates, make-up dates, make-ups still owed) with friendly names.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { STUDENT_ROW_FIELDS, F, rateFor, rowKind, windowStartIso, describeRate, studentEvents } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs script module
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const TODAY = '2026-11-16';
const NOW = Date.parse('2026-11-16T22:00:00Z');
const MON = 'recDemoAZKKtfkgbF';
const WED = 'recDemoGdXhWnfJFF';
const ENR_MON = 'recDemogNUDtzTGHI';
const ENR_WED = 'recDemoYMkaoMlbFE';

type Ev = { id: string; date: string; present: boolean; absent: boolean; classId: string; detail: string | null; enrollmentId: string | null };
const reg = (date: string, over: Partial<Ev> = {}): Ev => ({ id: `r${date}`, date, present: false, absent: false, classId: MON, detail: 'Regular', enrollmentId: ENR_MON, ...over });
const mu = (date: string, over: Partial<Ev> = {}): Ev => ({ id: `m${date}`, date, present: false, absent: false, classId: MON, detail: 'Make Up', enrollmentId: null, ...over });

describe('v1.7.5 percentage rule', () => {
  it("Gabe's example (v1.7.7): missed regular, missed make-up, attended make-up -> all classes 100%, that class still shows the miss", () => {
    const ev = [reg('2026-11-02', { absent: true }), mu('2026-11-04', { absent: true }), mu('2026-11-09', { present: true })];
    const all = rateFor(ev, { today: TODAY });
    expect(all).toMatchObject({ possible: 1, attended: 1, regularAttended: 0, makeups: 1, percent: 100, extra: 0, owed: 0 });
    expect(all.missed).toEqual([{ date: '2026-11-02', classId: MON }]);
    expect(all.makeupDates).toEqual([{ date: '2026-11-09', classId: MON }]);
    // v1.7.7: make-ups never count toward one class's rate (even one attended in that class's slot)
    const cls = rateFor(ev, { today: TODAY, classId: MON });
    expect(cls).toMatchObject({ possible: 1, attended: 0, regularAttended: 0, makeups: 0, percent: 0, owed: 1 });
    expect(cls.makeupDates).toEqual([]);
  });

  it('a missed or no-show make-up adds nothing to either side', () => {
    const base = [reg('2026-11-02', { present: true }), reg('2026-11-09', { absent: true })];
    const before = rateFor(base, { today: TODAY });
    const after = rateFor([...base, mu('2026-11-04', { absent: true }), mu('2026-11-05'), mu('2026-11-06', { detail: 'Trial' }), mu('2026-11-07', { detail: 'Drop In', absent: true })], { today: TODAY });
    expect(after).toMatchObject({ possible: before.possible, attended: before.attended, percent: 50, makeups: 0 });
    expect(after.makeupDates).toEqual([]);
  });

  it('caps the % at 100 but keeps the raw count ("6 of 6 + 1 extra make-up")', () => {
    const six = ['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09'].map((d) => reg(d, { present: true }));
    const r = rateFor([...six, mu('2026-11-11', { present: true, classId: WED })], { today: TODAY });
    expect(r).toMatchObject({ possible: 6, attended: 7, regularAttended: 6, makeups: 1, percent: 100, extra: 1, owed: 0 });
  });

  it('make-ups owed = missed regular classes minus make-ups attended (never below 0)', () => {
    const r = rateFor([reg('2026-10-26', { absent: true }), reg('2026-11-02'), reg('2026-11-09', { present: true }), mu('2026-11-11', { present: true, classId: WED })], { today: TODAY });
    expect(r).toMatchObject({ possible: 3, attended: 2, percent: 67, owed: 1 });
    expect(r.missed.map((m: { date: string }) => m.date)).toEqual(['2026-10-26', '2026-11-02']); // blank past rows count as missed
  });

  it('which rows are regular vs make-up (fields: attendance_detail fldDemorSfWeITcDx, enrollment_linked fldDemokhjzjzRaPH)', () => {
    expect(rowKind(reg('2026-11-02'))).toBe('regular');
    expect(rowKind(reg('2026-11-02', { detail: null }))).toBe('regular');
    expect(rowKind(reg('2026-11-02', { detail: 'Enrolled! - Cancelling Soon (ending membership)' }))).toBe('regular');
    // make-up types, with or without an enrollment link
    for (const d of ['Make Up', 'Makeup', 'mu - make-up', 'Trial', 'TRIAL', 'Drop In', 'Drop-in', 'Makeup or trial?', 'Unknown (Makeup, Trial, Supposed To Be Their Regular?)']) {
      expect(rowKind(reg('2026-11-02', { detail: d })), d).toBe('makeup');
    }
    // a "Regular" row that was not generated from an enrollment (walk-in, booking) only counts when attended
    expect(rowKind(reg('2026-11-02', { enrollmentId: null }))).toBe('makeup');
    // never counted
    for (const d of ['Hidden by Coach', 'Recently Withdrawn (Switched/Cancelled)', 'Zapier Misfire', 'Enrolled! - Paused', 'Coach', 'Assisting', 'Assistant - Paused']) {
      expect(rowKind(reg('2026-11-02', { detail: d })), d).toBe('excluded');
    }
    expect(STUDENT_ROW_FIELDS).toContain('enrollment');
    expect(F.enrollment).toBe('fldDemokhjzjzRaPH');
    expect(studentEvents([{ id: 'recX', fields: { fldDemoNGvSZjUkeG: ['recS'], fldDemokhjzjzRaPH: [ENR_MON], fldDemoGnUMhzyagw: TODAY } }], 'recS')[0].enrollmentId).toBe(ENR_MON);
  });

  it('the same class and date count once (duplicate rows)', () => {
    const r = rateFor([reg('2026-11-02'), reg('2026-11-02', { id: 'dup', present: true }), mu('2026-11-09', { present: true }), mu('2026-11-09', { id: 'dup2', present: true })], { today: TODAY });
    expect(r).toMatchObject({ possible: 1, regularAttended: 1, makeups: 1, attended: 2, percent: 100, extra: 1 });
  });

  it("the window is the same 60 days everywhere (today-59 through today); today's row once marked", () => {
    expect(windowStartIso(TODAY)).toBe('2026-09-18');
    const ev = [reg('2026-09-17', { absent: true }), reg('2026-09-18', { absent: true }), reg(TODAY), reg('2026-11-18', { absent: true })];
    expect(rateFor(ev, { today: TODAY })).toMatchObject({ possible: 1, windowStart: '2026-09-18' });
    expect(rateFor([reg(TODAY, { absent: true })], { today: TODAY })).toMatchObject({ possible: 1, attended: 0 });
    expect(rateFor([mu(TODAY, { present: true })], { today: TODAY })).toMatchObject({ possible: 0, attended: 1, makeups: 1 });
  });

  it("My classes count from the enrollment's first day (from), inside the same 60-day window", () => {
    const ev = [reg('2026-11-04', { classId: WED, enrollmentId: ENR_WED, absent: true }), mu('2026-11-04', { classId: WED, present: true }), reg('2026-11-11', { classId: WED, enrollmentId: ENR_WED, present: true })];
    expect(rateFor(ev, { today: TODAY, classId: WED, from: '2026-11-11' })).toMatchObject({ possible: 1, attended: 1, makeups: 0, percent: 100 });
    expect(rateFor(ev, { today: TODAY, classId: WED, from: '2026-01-01' })).toMatchObject({ possible: 2, attended: 1, makeups: 0 }); // earlier than the window: window wins; v1.7.7: the make-up does not count for the class
  });

  it('describeRate swaps class IDs for friendly class names (nothing internal leaves the server)', () => {
    const d = describeRate(rateFor([reg('2026-11-02'), mu('2026-11-04', { present: true, classId: WED })], { today: TODAY }), (id: string) => (id === MON ? 'Mon 3:10pm Mini Ninjas' : 'Wed 3:10pm Mini Ninjas'));
    expect(d.missed).toEqual([{ date: '2026-11-02', className: 'Mon 3:10pm Mini Ninjas' }]);
    expect(d.makeupDates).toEqual([{ date: '2026-11-04', className: 'Wed 3:10pm Mini Ninjas' }]);
    expect(JSON.stringify(d)).not.toMatch(/rec[A-Za-z0-9]{14}/);
  });
});

// Finn Rowan's real rows on MiMA TEST (read Nov 16 2026; attendance_code not read), as the proxy sees them.
const BIRCH = 'recDemoqAYeEIirxz';
const CA = { date: 'fldDemoGnUMhzyagw', present: 'fldDemoRJZCnyniBR', student: 'fldDemoNGvSZjUkeG', detail: 'fldDemorSfWeITcDx', classLink: 'fldDemovHFTpZsbKZ', className: 'fldDemotvAQmBPRvs', enrollment: 'fldDemokhjzjzRaPH', name: 'fldDemoFUVCIYeraR' };
const finnRow = (id: string, date: string, detail: string, cls: string, opts: { present?: boolean; enrollment?: string } = {}) => ({
  id,
  fields: {
    [CA.date]: date,
    [CA.student]: [BIRCH],
    [CA.name]: ['Finn Rowan'],
    [CA.detail]: detail,
    [CA.classLink]: [cls],
    [CA.className]: [cls === MON ? '#01_Mon_3pm' : '#07_Wed_3pm'],
    ...(opts.enrollment ? { [CA.enrollment]: [opts.enrollment] } : {}),
    ...(opts.present ? { [CA.present]: true } : {}),
  },
});
const UNKNOWN = 'Unknown (Makeup, Trial, Supposed To Be Their Regular?)';
const WITHDRAWN = 'Recently Withdrawn (Switched/Cancelled)';
const BIRCH_ROWS = [
  finnRow('recDemonUunjYrWQL', '2026-09-07', UNKNOWN, MON, { present: true }),
  finnRow('recDemoRvsiHdGZWU', '2026-09-21', 'Regular', MON, { enrollment: ENR_MON }),
  finnRow('recDemoHzvdJQZvHG', '2026-09-28', 'Regular', MON, { enrollment: ENR_MON }),
  finnRow('recDemonedfrfeqYB', '2026-10-12', 'Regular', MON, { enrollment: ENR_MON, present: true }),
  finnRow('recDemoZTWNOHHftI', '2026-10-19', 'Regular', MON, { enrollment: ENR_MON }),
  finnRow('recDemoltHzhDARyv', '2026-10-26', 'Regular', MON, { enrollment: ENR_MON }),
  finnRow('recDemoosCouTUkWr', '2026-11-02', 'Regular', MON, { enrollment: ENR_MON, present: true }),
  finnRow('recDemoMyJXIKJOWp', '2026-11-02', WITHDRAWN, MON),
  finnRow('recDemoMJgiOmHvIb', '2026-11-04', 'Make Up', WED, { present: true }),
  finnRow('recDemoFDZohYcKJC', '2026-11-09', WITHDRAWN, MON),
  finnRow('recDemopcYcTZtUaq', '2026-11-11', 'Regular', WED, { enrollment: ENR_WED }),
  finnRow('recDemoClbLZBKqLx', '2026-11-16', WITHDRAWN, MON),
  finnRow('recDemoVJXijrfbuR', '2026-11-16', 'Make Up', MON, { present: true }),
  finnRow('recDemoObBSjuZpLv', '2026-11-23', WITHDRAWN, MON),
];
const TABLES = {
  tblDemoYbCKcAQWGf: [{ id: BIRCH, fields: { fldDemoanOklPBrtX: 'Finn Rowan', fldDemoWdXjjjACku: 'NaNyrs', fldDemomFWQdVcUKF: 3, fldDemokNhkQNPExl: ['2026-11-11'], fldDemoglMadgfDDS: ['2026-09-29'], fldDemoofxtKcmxeY: [ENR_WED] } }],
  tblDemoSCRuFZWgTH: [
    { id: MON, fields: { fldDemoTlTjehkjWX: 'ID_01 - Mon 3:10pm - Mini Ninjas', fldDemoYDZxEDuULF: '#01_Mon_3pm', fldDemogACBpmIYPe: 'Monday' } },
    { id: WED, fields: { fldDemoTlTjehkjWX: 'ID_07 - Wed 3:10pm - Mini Ninjas', fldDemoYDZxEDuULF: '#07_Wed_3pm', fldDemogACBpmIYPe: 'Wednesday' } },
  ],
  tblDemouxUHCNlnbX: [{ id: ENR_WED, fields: { fldDemoeFWHxbNLBq: [WED], fldDemoqJSITiVjfF: 'Enrolled!', fldDemomgEDiquecf: '2026-11-11' } }],
  tblDemopToUGowiRc: [
    { id: 'recDemoRSeFsyYllh', fields: { fldDemoGgYbuiFlAW: [BIRCH], fldDemoHhOcsNpTnZ: 'CREDIT' } },
    { id: 'recDemoFbFrpeKymR', fields: { fldDemoGgYbuiFlAW: [BIRCH], fldDemoHhOcsNpTnZ: 'CREDIT' } },
    { id: 'recDemoJrqFbRgutm', fields: { fldDemoGgYbuiFlAW: [BIRCH], fldDemoHhOcsNpTnZ: "Absent (or Class Hasn't Happened Yet)" } },
  ],
};

function setup() {
  const env = { AIRTABLE_PAT: 'patFAKEunitTest175.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test' };
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg, { records: BIRCH_ROWS, tables: TABLES });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const get = (p: string, headers: Record<string, string> = {}) => h(new Request('http://x.test' + p, { headers: { Origin: 'http://x.test', Authorization: `Bearer ${device}`, ...headers } }), { ip: '1.1.1.1' });
  return { fake, get, coach };
}

describe("v1.7.5 Finn's real TEST rows through the read-only routes", () => {
  it('this class 33% (2 of 6, v1.7.7: no make-ups), all classes 57% (4 of 7), make-ups owed, dates with friendly names', async () => {
    const { get, fake } = setup();
    const r = await get('/api/attendance/recDemoVJXijrfbuR/student');
    expect(r.status).toBe(200);
    const text = await r.text();
    const v = JSON.parse(text);
    // Mon 3:10pm: 6 regular (Sep 21, 28, Oct 12, 19, 26, Nov 2), 2 attended. v1.7.7: today's make-up in this
    // class slot does not count toward this class (only toward all classes).
    expect(v.thisClassAttendance).toMatchObject({ possible: 6, regularAttended: 2, makeups: 0, attended: 2, percent: 33, extra: 0, owed: 4, windowStart: '2026-09-18' });
    expect(v.thisClassAttendance.missed).toEqual(['2026-09-21', '2026-09-28', '2026-10-19', '2026-10-26'].map((date) => ({ date, className: 'Mon 3:10pm Mini Ninjas' })));
    expect(v.thisClassAttendance.makeupDates).toEqual([]);
    // All classes: + Wed Nov 11 (regular, not marked) and the Wed Nov 4 make-up
    expect(v.overallAttendance).toMatchObject({ possible: 7, attended: 4, makeups: 2, percent: 57, owed: 3 });
    expect(v.overallAttendance.makeupDates).toEqual([
      { date: '2026-11-04', className: 'Wed 3:10pm Mini Ninjas' },
      { date: '2026-11-16', className: 'Mon 3:10pm Mini Ninjas' },
    ]);
    // My classes (current Wed enrollment from Nov 11): same rule and window, from the enrollment's first day,
    // so the Nov 4 Wed make-up (before he enrolled there) does not count toward it
    expect(v.enrollments[0].attendanceRate).toMatchObject({ possible: 1, attended: 0, percent: 0, owed: 1, windowStart: '2026-09-18', since: '2026-11-11' });
    expect(v.enrollments[0].attendanceRate.missed).toEqual([{ date: '2026-11-11', className: 'Wed 3:10pm Mini Ninjas' }]);
    // Sep 7 "Unknown (…)" row is outside the window; withdrawn rows never count
    expect(JSON.stringify(v.overallAttendance)).not.toContain('2026-09-07');
    // nothing internal: no codes, no record ids in the date lists, no attendance_code
    expect(JSON.stringify([v.thisClassAttendance, v.overallAttendance])).not.toMatch(/#0\d|ID_\d|rec[A-Za-z0-9]{14}/);
    expect(text).not.toMatch(/attendance_code|fldDemoDlyHcBZZkA|fldDemoHhOcsNpTnZ|CREDIT/);
    // lifetime: Current present rows (Sep 7, Oct 12, Nov 2, Nov 4, Nov 16) + 2 CREDIT rows in Historical
    expect(v.totalClassesApprox).toBe(5 + 2);
    // the per-student read asks for enrollment_linked, never attendance_code
    const byName = fake.calls.find((c: { url: string }) => c.url.includes('/tblDemoBtlcYXsjdg?') && c.url.includes('FIND'));
    const fields = new URL(byName.url).searchParams.getAll('fields[]');
    expect(fields).toContain('fldDemokhjzjzRaPH');
    expect(fields).not.toContain('fldDemoDlyHcBZZkA');
    expect(fake.calls.every((c: { method: string }) => c.method === 'GET')).toBe(true);
  });

  it('the Coach view gets the same numbers and lists', async () => {
    const { get, coach } = setup();
    const v = await (await get('/api/attendance/recDemoVJXijrfbuR/coach', { 'X-Coach-Token': coach })).json();
    expect(v.thisClassAttendance).toMatchObject({ percent: 33, owed: 4 });
    expect(v.overallAttendance).toMatchObject({ percent: 57, owed: 3 });
    expect(v.overallAttendance.missed).toHaveLength(5);
  });
});
