// v1.7.7 (Gabe, 16 Nov 2026): make-ups count only toward "all classes"; GET /api/rates gives both
// percentages for every card of one class (coach session, read only), students and staff.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { rateFor, rosterRatesFormula, staffRowKind } from '../server/mapping.mjs';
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
const mu = (date: string, over: Partial<Ev> = {}): Ev => ({ id: `m${date}`, date, present: false, absent: false, classId: WED, detail: 'Make Up', enrollmentId: null, ...over });

describe('v1.7.7 make-ups count toward all classes only', () => {
  it("Gabe's example: miss Mon, miss a make-up, attend a make-up -> Mon still shows the miss, all classes 100%", () => {
    const ev = [reg('2026-11-02', { absent: true }), mu('2026-11-04', { absent: true }), mu('2026-11-06', { present: true })];
    expect(rateFor(ev, { today: TODAY, classId: MON })).toMatchObject({ possible: 1, attended: 0, percent: 0, makeups: 0 });
    expect(rateFor(ev, { today: TODAY })).toMatchObject({ possible: 1, attended: 1, percent: 100, makeups: 1, owed: 0 });
  });

  it('a make-up attended in a class slot never raises that class (it is not that enrollment)', () => {
    const ev = [reg('2026-11-02', { present: true }), reg('2026-11-09', { absent: true }), mu('2026-11-09', { classId: MON, present: true })];
    expect(rateFor(ev, { today: TODAY, classId: MON })).toMatchObject({ possible: 2, attended: 1, percent: 50 });
    expect(rateFor(ev, { today: TODAY })).toMatchObject({ possible: 2, attended: 2, percent: 100 });
  });

  it('missed make-ups never lower either rate', () => {
    const base = [reg('2026-11-02', { present: true }), reg('2026-11-09', { present: true })];
    const withMissed = [...base, mu('2026-11-04', { absent: true }), mu('2026-11-05')];
    expect(rateFor(withMissed, { today: TODAY })).toMatchObject({ possible: 2, attended: 2, percent: 100 });
    expect(rateFor(withMissed, { today: TODAY, classId: MON })).toMatchObject({ possible: 2, attended: 2, percent: 100 });
  });

  it('staff cards count their own staff rows; student cards still leave staff rows out', () => {
    const ev = [reg('2026-11-02', { detail: 'Coach', present: true }), reg('2026-11-09', { detail: 'Coach', absent: true })];
    expect(rateFor(ev, { today: TODAY })).toMatchObject({ possible: 0 });
    expect(rateFor(ev, { today: TODAY, staff: true })).toMatchObject({ possible: 2, attended: 1, percent: 50 });
    expect(staffRowKind(reg('2026-11-02', { detail: 'Coach' }))).toBe('regular');
    expect(staffRowKind(reg('2026-11-02', { detail: 'Coach', enrollmentId: null }))).toBe('makeup');
    expect(staffRowKind(reg('2026-11-02', { detail: 'Hidden by Coach' }))).toBe('excluded');
  });

  it('the window formula only takes safe name fragments', () => {
    expect(rosterRatesFormula(['Finn Rowan', 'Kai Reed'])).toBe(
      `AND(IS_AFTER({attendance_date}, DATEADD(TODAY(), -61, 'days')), OR(FIND("Finn Rowan", ARRAYJOIN({student_linked})), FIND("Kai Reed", ARRAYJOIN({student_linked}))))`,
    );
    expect(rosterRatesFormula(['a"b', 'x\\y'])).toBeNull();
    expect(rosterRatesFormula([])).toBeNull();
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

const COACH_ID = 'recDemoiVaanXPbRw';
const ENR_COACH = 'recDemorcvXVkucNk';
const coachRow = (id: string, date: string, opts: { present?: boolean } = {}) => ({
  id,
  fields: {
    [CA.date]: date,
    [CA.student]: [COACH_ID],
    [CA.name]: ['Gabe Coach'],
    [CA.detail]: 'Head Coach',
    [CA.classLink]: [MON],
    [CA.className]: ['#01_Mon_3pm'],
    [CA.enrollment]: [ENR_COACH],
    ...(opts.present ? { [CA.present]: true } : {}),
  },
});
const ROWS = [...BIRCH_ROWS, coachRow('recDemoZtWIgUYioa', '2026-11-02', { present: true }), coachRow('recDemoLFYsWeMVmU', '2026-11-09'), coachRow('recDemoRnquYOigGB', TODAY, { present: true })];

function setup() {
  const env = { AIRTABLE_PAT: 'patFAKEunitTest176.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test' };
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg, { records: ROWS, tables: TABLES });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const get = (p: string, headers: Record<string, string> = {}) => h(new Request('http://x.test' + p, { headers: { Origin: 'http://x.test', Authorization: `Bearer ${device}`, ...headers } }), { ip: '1.1.1.1' });
  return { fake, get, coach };
}

describe('v1.7.7 GET /api/rates (coach session, read only)', () => {
  it("gives both rates for every card of the class: Finn 33% / 57%, the Head Coach's own rows 67% / 67%", async () => {
    const { get, coach, fake } = setup();
    const r = await get(`/api/rates?date=${TODAY}&classId=${MON}`, { 'X-Coach-Token': coach });
    expect(r.status).toBe(200);
    const text = await r.text();
    const v = JSON.parse(text);
    expect(v).toMatchObject({ date: TODAY, classId: MON });
    // Finn's make-up card today: Mon 2 of 6 (make-ups never count here); all classes 4 of 7
    expect(v.rates.recDemoVJXijrfbuR).toMatchObject({ thisClass: { percent: 33, attended: 2, possible: 6 }, allClasses: { percent: 57, attended: 4, possible: 7 } });
    // Head Coach: Nov 2 present, Nov 9 missed, today present -> 2 of 3
    expect(v.rates.recDemoRnquYOigGB).toMatchObject({ thisClass: { percent: 67, attended: 2, possible: 3 }, allClasses: { percent: 67, attended: 2, possible: 3 } });
    // v1.10.9: the same pair for each of the card's own marks (Gabe t261u)
    expect(Object.keys(v.rates.recDemoRnquYOigGB.byMark).sort()).toEqual(['absent', 'blank', 'present']);
    expect(v.rates.recDemoRnquYOigGB.byMark.present.thisClass).toEqual({ percent: 67, attended: 2, possible: 3 });
    expect(v.rates.recDemoRnquYOigGB.byMark.blank.thisClass).toEqual({ percent: 50, attended: 1, possible: 2 });
    // only Mon rows of that date; nothing beyond the numbers; never attendance_code
    expect(Object.keys(v.rates).sort()).toEqual(['recDemoVJXijrfbuR', 'recDemoRnquYOigGB', 'recDemoClbLZBKqLx'].sort());
    expect(text).not.toMatch(/attendance_code|fldDemoDlyHcBZZkA|Finn|missed|makeupDates/);
    expect(fake.calls.every((c: { method: string }) => c.method === 'GET')).toBe(true);
    const win = fake.calls.find((c: { url: string }) => c.url.includes('IS_AFTER') && c.url.includes('FIND'));
    expect(new URL(win.url).searchParams.getAll('fields[]')).not.toContain('fldDemoDlyHcBZZkA');
  });

  it('needs the coach session, GET only, and exactly date + classId', async () => {
    const { get, coach } = setup();
    expect((await get(`/api/rates?date=${TODAY}&classId=${MON}`)).status).toBe(403);
    expect((await get(`/api/rates?date=${TODAY}`, { 'X-Coach-Token': coach })).status).toBe(400);
    expect((await get(`/api/rates?date=nope&classId=${MON}`, { 'X-Coach-Token': coach })).status).toBe(400);
    expect((await get(`/api/rates?date=${TODAY}&classId=notarec`, { 'X-Coach-Token': coach })).status).toBe(400);
    expect((await get(`/api/rates?date=${TODAY}&classId=${MON}&x=1`, { 'X-Coach-Token': coach })).status).toBe(400);
  });
});
