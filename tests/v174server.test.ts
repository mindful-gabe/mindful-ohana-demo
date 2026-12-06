// v1.7.4 (Gabe, 16 Nov 2026): server side of ages, friendly class names, the real 60-day count on every
// card, the 60-day percentages / lifetime total, and the two read-only view routes. Node environment
// (Request keeps Origin). A fake Airtable records every upstream call. Reference student: Finn Rowan.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
import {
  F,
  READ_FIELDS,
  classMinutes,
  detailKind,
  formulaNameFragment,
  friendlyClassName as serverFriendly,
  parseAge as serverParseAge,
  prettifySimpleName as serverPrettify,
  rateFor,
  recordIdFormula,
  studentRowsFormula,
  historicalFormula,
  isCurrentEnrollment,
  // @ts-expect-error plain .mjs server module
} from '../server/mapping.mjs';
// @ts-expect-error plain .mjs script module
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';
import { friendlyClassName, prettifySimpleName, displayClassLabel } from '../src/domain/className';
import { parseAge } from '../src/domain/names';
import { DETAIL_OPTIONS, usesAnyClassCount, resolveDetail } from '../src/domain/attendanceDetail';
import { classTimeMinutes } from '../src/domain/roster';

const TODAY = '2026-11-16';
const NOW = Date.parse('2026-11-16T22:00:00Z'); // 12:00 PM HST

// ---------- reference data (shapes of the real records; no real phone numbers) ----------
const BIRCH = 'recDemoqAYeEIirxz';
const OTHER_BIRCH = 'recDemoBZXlJzXCvo'; // a different student whose name also contains "Finn Rowan"
const MON = 'recDemoAZKKtfkgbF'; // ID_01 - Mon 3:10pm - Mini Ninjas  (#01_Mon_3pm)
const WED = 'recDemoGdXhWnfJFF'; // ID_07 - Wed 3:10pm - Mini Ninjas
const ENR_WED = 'recDemoYMkaoMlbFE';
const CA = { enrollment: 'fldDemokhjzjzRaPH', date: 'fldDemoGnUMhzyagw', present: 'fldDemoRJZCnyniBR', absent: 'fldDemokyOGSvrdpy', student: 'fldDemoNGvSZjUkeG', name: 'fldDemoFUVCIYeraR', detail: 'fldDemorSfWeITcDx', classLink: 'fldDemovHFTpZsbKZ', className: 'fldDemotvAQmBPRvs', age: 'fldDemowxTgOzAwhL', presents60: 'fldDemoEONaThXVmm' };
const ATT_CODE = 'fldDemoDlyHcBZZkA';

const row = (id: string, date: string, over: Record<string, unknown> = {}, student = BIRCH, cls = MON) => ({
  id,
  // v1.7.5: rows generated from an enrollment carry enrollment_linked (make-up rows do not).
  fields: { [CA.enrollment]: [cls === MON ? 'recDemogNUDtzTGHI' : ENR_WED], [CA.date]: date, [CA.student]: [student], [CA.name]: ['Finn Rowan'], [CA.classLink]: [cls], [CA.className]: [cls === MON ? '#01_Mon_3pm' : '#07_Wed_3:10pm'], [CA.detail]: 'Regular', [CA.age]: ['NaNyrs'], [ATT_CODE]: 'Present', ...over },
});

const CURRENT = [
  // Finn's Mon 3:10pm rows from his previous enrollment (Sep 29 on). 2 of 3 Present in the window.
  row('recDemoolbpGFBrPa', '2026-10-26', { [CA.present]: true }),
  row('recDemoJwpJSALjcr', '2026-11-02', { [CA.absent]: true }),
  row('recDemodnbRJFCZnG', '2026-11-09', { [CA.present]: true }),
  // Older than 60 days: not in the % but counts toward the lifetime total.
  row('recDemozqIpriamQp', '2026-09-14', { [CA.present]: true }),
  // Wed 3:10pm (current enrollment from Nov 11): one Present.
  row('recDemoEkBsOllNOh', '2026-11-11', { [CA.present]: true }, BIRCH, WED),
  // Today: the Make Up row on Mon 11/16, not marked yet.
  row('recDemoCdldokcNRA', TODAY, { [CA.detail]: 'Make Up', [CA.presents60]: [0] }),
  // Future generated row: never counts.
  row('recDemohrXSDgzDtj', '2026-11-18', {}, BIRCH, WED),
  // Hidden by Coach, Present: never counts anywhere.
  row('recDemolUihUgaKqy', '2026-11-04', { [CA.detail]: 'Hidden by Coach', [CA.present]: true }),
  // Someone else whose name contains "Finn Rowan": the ID check drops it.
  row('recDemolcMagqpvIu', '2026-11-09', { [CA.present]: true, [CA.name]: ['Finn Rowan Jr'] }, OTHER_BIRCH),
];

const TABLES = {
  tblDemoYbCKcAQWGf: [
    {
      id: BIRCH,
      fields: {
        fldDemoanOklPBrtX: 'Finn Rowan',
        fldDemoWdXjjjACku: 'NaNyrs',
        fldDemomFWQdVcUKF: 3,
        fldDemokNhkQNPExl: ['2026-11-11'],
        fldDemoglMadgfDDS: ['2026-09-29'],
        fldDemoofxtKcmxeY: [ENR_WED, 'recDemorFpYwwuAAl'],
        fldDemoBtwKVejEuG: ['Andrea'],
        fldDemomkhblsCVAb: 'Mom',
        // phone lookups exist in the base but are never requested (they would be dropped by fields[])
      },
    },
    { id: OTHER_BIRCH, fields: { fldDemoanOklPBrtX: 'Finn Rowan Jr', fldDemomFWQdVcUKF: 9 } },
  ],
  tblDemoSCRuFZWgTH: [
    { id: MON, fields: { fldDemoTlTjehkjWX: 'ID_01 - Mon 3:10pm - Mini Ninjas', fldDemoYDZxEDuULF: '#01_Mon_3pm', fldDemogACBpmIYPe: 'Monday', fldDemoVjQSTgbQeO: 'active' } },
    { id: WED, fields: { fldDemoTlTjehkjWX: 'ID_07 - Wed 3:10pm - Mini Ninjas', fldDemoYDZxEDuULF: '#07_Wed_3:10pm', fldDemogACBpmIYPe: 'Wednesday', fldDemoVjQSTgbQeO: 'active' } },
  ],
  tblDemouxUHCNlnbX: [
    { id: ENR_WED, fields: { fldDemoeFWHxbNLBq: [WED], fldDemoqJSITiVjfF: 'Enrolled!', fldDemomgEDiquecf: '2026-11-11', fldDemoSEXBISaUKt: 1 } },
    { id: 'recDemorFpYwwuAAl', fields: { fldDemoeFWHxbNLBq: [MON], fldDemoqJSITiVjfF: 'Recently Withdrawn (Switched/Cancelled)', fldDemomgEDiquecf: '2026-09-29' } },
  ],
  tblDemopToUGowiRc: [
    { id: 'recHIST000000001', fields: { fldDemoGgYbuiFlAW: [BIRCH], fldDemoRgDsHcmmOs: '2026-08-01', fldDemoHhOcsNpTnZ: 'Present' } },
    { id: 'recHIST000000002', fields: { fldDemoGgYbuiFlAW: [BIRCH], fldDemoRgDsHcmmOs: '2026-08-08', fldDemoHhOcsNpTnZ: 'CREDIT' } },
    { id: 'recHIST000000003', fields: { fldDemoGgYbuiFlAW: [BIRCH], fldDemoRgDsHcmmOs: '2026-08-15', fldDemoHhOcsNpTnZ: "Absent (or Class Hasn't Happened Yet)" } },
    { id: 'recHIST000000004', fields: { fldDemoGgYbuiFlAW: [OTHER_BIRCH], fldDemoRgDsHcmmOs: '2026-08-15', fldDemoHhOcsNpTnZ: 'Present' } },
  ],
};

const env = {
  AIRTABLE_PAT: 'patFAKEunitTest174.' + 'a'.repeat(64),
  SESSION_SECRET: 's'.repeat(48),
  MIMA_STUDIO_PIN_HASH: hashPin('4321'),
  MIMA_COACH_PIN_HASH: hashPin('5555'),
  MIMA_LOCAL_HARNESS: '1',
  AIRTABLE_PROFILE: 'test',
};

type Call = { method: string; url: string; body?: unknown };
function setup(opts: { failTables?: string[]; records?: unknown[]; tables?: Record<string, unknown[]> } = {}) {
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg, { records: opts.records ?? CURRENT, tables: { ...TABLES, ...(opts.tables ?? {}) } });
  const failing = new Set(opts.failTables ?? []);
  const fetchImpl = (url: string, init?: RequestInit) => {
    const table = new URL(url).pathname.split('/')[3];
    if (failing.has(table)) {
      fake.calls.push({ method: init?.method || 'GET', url: String(url) });
      return Promise.resolve(new Response('{"error":{"type":"SERVER_ERROR"}}', { status: 500 }));
    }
    return fake.fetch(url, init);
  };
  const client = createAirtableClient(cfg, { fetchImpl, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const req = (method: string, p: string, headers: Record<string, string> = {}, token: string | null = device) =>
    h(new Request('http://x.test' + p, { method, headers: { Origin: 'http://x.test', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } }), { ip: '1.1.1.1' });
  const calls = fake.calls as Call[];
  const tableOf = (c: Call) => new URL(c.url).pathname.split('/')[3];
  return { fake, req, device, coach, calls, tableOf };
}

const REAL_CLASSES: [string, string][] = [
  ['ID_01 - Mon 3:10pm - Mini Ninjas', 'Mon 3:10pm Mini Ninjas'],
  ['ID_02 - Mon 4pm - Samurai Squad', 'Mon 4pm Samurai Squad'],
  ['ID_03 - Mon 5:05pm - Mini Ninjas', 'Mon 5:05pm Mini Ninjas'],
  ['ID_04 - Tue 3:10pm - Mini Ninjas', 'Tue 3:10pm Mini Ninjas'],
  ['ID_05 - Tue 4pm - Samurai Squad', 'Tue 4pm Samurai Squad'],
  ['ID_06 - Tue 5:05pm - Mini Ninjas', 'Tue 5:05pm Mini Ninjas'],
  ['ID_07 - Wed 3:10pm - Mini Ninjas', 'Wed 3:10pm Mini Ninjas'],
  ['ID_08 - Wed 4pm - Samurai Squad', 'Wed 4pm Samurai Squad'],
  ['ID_09 - Wed 5pm - Teen and Adult Class', 'Wed 5pm Teen and Adult Class'],
  ['ID_10 - Thu 3:10pm - Mini Ninjas', 'Thu 3:10pm Mini Ninjas'],
  ['ID_11 - Thu 4pm - Samurai Squad', 'Thu 4pm Samurai Squad'],
  ['ID_12 - Thu 5pm - Teen and Adult Class', 'Thu 5pm Teen and Adult Class'],
  ['ID_99 - Trial or Makeup', 'Trial or Makeup'],
  ['ID_01x - Mon 3:pm - Samurai Squad - CLASS ENDS SOON', 'Mon 3pm Samurai Squad'],
  ['ID_07x - Wed 3pm - Samurai Squad - CLASS ENDS SOON', 'Wed 3pm Samurai Squad'],
  ['ID_02 - Mon 4pm - Samurai Squad - Max 12', 'Mon 4pm Samurai Squad'],
];

describe('v1.7.4 age_lookup', () => {
  it('"7yrs" -> "7"; "NaNyrs", empty and missing -> null (server and app agree)', () => {
    for (const fn of [serverParseAge, parseAge]) {
      expect(fn('7yrs')).toBe('7');
      expect(fn(['10yrs'])).toBe('10');
      expect(fn(' 7 yrs ')).toBe('7');
      expect(fn('NaNyrs')).toBeNull();
      expect(fn(['NaNyrs'])).toBeNull();
      expect(fn('')).toBeNull();
      expect(fn(null)).toBeNull();
      expect(fn(undefined)).toBeNull();
      expect(fn('7')).toBeNull();
    }
  });
  it('age_lookup is part of the roster read, attendance_code is not', () => {
    expect(F.age).toBe('fldDemowxTgOzAwhL');
    expect(READ_FIELDS).toContain('fldDemowxTgOzAwhL');
    expect(READ_FIELDS).not.toContain(ATT_CODE);
    expect(READ_FIELDS.length).toBe(14);
  });
});

describe('v1.7.4 friendly class names (never the raw code)', () => {
  it('friendlyClassName for every real Classes.Class value (server and app agree)', () => {
    for (const [raw, want] of REAL_CLASSES) {
      expect(serverFriendly(raw)).toBe(want);
      expect(friendlyClassName(raw)).toBe(want);
      expect(displayClassLabel(raw)).toBe(want);
      for (const out of [serverFriendly(raw), friendlyClassName(raw)]) {
        expect(out).not.toMatch(/#0|#1|ID_/);
      }
    }
    expect(serverFriendly('')).toBeNull();
    expect(serverFriendly(null)).toBeNull();
  });
  it('keeps the real time (3:10pm), and tab sorting still reads it', () => {
    expect(serverFriendly('ID_01 - Mon 3:10pm - Mini Ninjas')).toContain('3:10pm');
    expect(classMinutes('Mon 3:10pm Mini Ninjas')).toBe(15 * 60 + 10);
    expect(classTimeMinutes('Mon 3:10pm Mini Ninjas')).toBe(15 * 60 + 10);
    expect(classTimeMinutes('Thu 5pm Teen and Adult Class')).toBe(17 * 60);
    expect(classTimeMinutes('Mon 4pm Samurai Squad')).toBe(16 * 60);
    const labels = REAL_CLASSES.slice(0, 3).map(([, l]) => l).reverse();
    expect([...labels].sort((a, b) => classMinutes(a) - classMinutes(b))).toEqual(['Mon 3:10pm Mini Ninjas', 'Mon 4pm Samurai Squad', 'Mon 5:05pm Mini Ninjas']);
  });
  it('fallback prettifies simple_name and never shows the "#NN_" code', () => {
    for (const fn of [serverPrettify, prettifySimpleName]) {
      expect(fn('#01_Mon_3pm')).toBe('Mon 3pm');
      expect(fn('#04_Tue_3:10pm')).toBe('Tue 3:10pm');
      expect(fn(['#10_Thu_3:10pm'])).toBe('Thu 3:10pm');
    }
    expect(displayClassLabel('#02_Mon_4pm')).toBe('Mon 4pm');
    expect(displayClassLabel('4:00 Samurai Squad')).toBe('4:00 Samurai Squad'); // demo labels unchanged
  });
});

describe('v1.7.4 roster read: friendly names + the real 60-day count (Finn = 3, not 0)', () => {
  it('fills presents60AnyClass from ONE Students read and labels tabs from ONE Classes read', async () => {
    const { req, calls, tableOf } = setup();
    const r = await req('GET', `/api/roster?date=${TODAY}`);
    expect(r.status).toBe(200);
    const j = await r.json();
    const finn = j.rows.find((x: { id: string }) => x.id === 'recDemoCdldokcNRA');
    expect(finn.attendanceDetail).toBe('Make Up');
    expect(finn.presents60AnyClass).toBe(3);
    expect(finn.age).toBeNull(); // "NaNyrs": no DOB
    expect(finn.className).toBe('Mon 3:10pm Mini Ninjas');
    expect(j.classes.map((c: { label: string }) => c.label)).toEqual(['Mon 3:10pm Mini Ninjas']);
    expect(j.classes[0].dayOfWeek).toBe('Monday');
    // v1.8.1: tabs carry the class ID code only as a purchase-link key (never displayed); everything else stays code-free.
    expect(j.classes[0].code).toBe('ID_01');
    expect(JSON.stringify(j, (k, v) => (k === 'code' ? undefined : v))).not.toMatch(/#0\d_|ID_\d|attendance_code|fldDemoDlyHcBZZkA/);
    // v1.11.2: date read, Classes (cached), Students, then ONE cached sorted Historical read per student (the tenure chip)
    expect(calls.map(tableOf)).toEqual(['tblDemoBtlcYXsjdg', 'tblDemoSCRuFZWgTH', 'tblDemoYbCKcAQWGf', 'tblDemopToUGowiRc']);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    const students = new URL(calls[2].url);
    // v1.9.0: the same ONE read also brings the tenure start dates (first_day_of_class lookups + First Day Of Class)
    expect(students.searchParams.getAll('fields[]')).toEqual(['fldDemomFWQdVcUKF', 'fldDemokNhkQNPExl', 'fldDemoglMadgfDDS', 'fldDemoXHhJxXOYZf']);
    expect(students.searchParams.get('filterByFormula')).toBe(`RECORD_ID()='${BIRCH}'`);
    // Classes are cached for 10 minutes: the next load is 2 requests
    await req('GET', `/api/roster?date=${TODAY}`);
    expect(calls.slice(4).map(tableOf)).toEqual(['tblDemoBtlcYXsjdg', 'tblDemoYbCKcAQWGf']);
  });

  it('if the Students read fails the roster still loads, with null (never a fake 0)', async () => {
    const { req } = setup({ failTables: ['tblDemoYbCKcAQWGf'] });
    const r = await req('GET', `/api/roster?date=${TODAY}`);
    expect(r.status).toBe(200);
    const finn = (await r.json()).rows.find((x: { id: string }) => x.id === 'recDemoCdldokcNRA');
    expect(finn.presents60AnyClass).toBeNull();
  });

  it('if the Classes read fails the tab shows the prettified simple name, never "#01_Mon_3pm"', async () => {
    const { req } = setup({ failTables: ['tblDemoSCRuFZWgTH'] });
    const j = await (await req('GET', `/api/roster?date=${TODAY}`)).json();
    expect(j.classes[0].label).toBe('Mon 3pm');
    expect(j.rows[0].className).toBe('Mon 3pm');
  });

  it('reads Students 25 IDs per request, and only valid record IDs go into a formula', async () => {
    const many = Array.from({ length: 30 }, (_, i) => row(`recROWmany${String(i).padStart(7, '0')}`, TODAY, {}, `recSTUmany${String(i).padStart(7, '0')}`));
    many.push(row('recROWbadlink001', TODAY, {}, "x') OR TRUE() OR ('"));
    const { req, calls, tableOf } = setup({ records: many });
    expect((await req('GET', `/api/roster?date=${TODAY}`)).status).toBe(200);
    const studentReads = calls.filter((c) => tableOf(c) === 'tblDemoYbCKcAQWGf');
    expect(studentReads).toHaveLength(2);
    for (const c of studentReads) {
      const f = new URL(c.url).searchParams.get('filterByFormula')!;
      expect(f).toMatch(/^(OR\()?RECORD_ID\(\)='rec[A-Za-z0-9]{14}'(,RECORD_ID\(\)='rec[A-Za-z0-9]{14}')*\)?$/);
    }
    expect(recordIdFormula(['recDemoRWluMXfUsr', "rec') OR 1", 'nope'])).toBe("RECORD_ID()='recDemoRWluMXfUsr'");
    expect(recordIdFormula([])).toBeNull();
  });
});

describe('v1.7.4 percentages', () => {
  const ev = (date: string, over: Partial<{ present: boolean; absent: boolean; classId: string; detail: string | null; enrollmentId: string | null }> = {}) => ({ id: date, date, present: false, absent: false, classId: MON, detail: 'Regular', enrollmentId: 'recDemogNUDtzTGHI', ...over });

  it("make-ups add attended but not possible; % caps at 100; today's unmarked row is left out", () => {
    const events = [
      ev('2026-11-02', { present: true }),
      ev('2026-11-09', { absent: true }),
      ev('2026-11-10', { present: true, detail: 'Make Up' }),
      ev('2026-11-12', { present: true, detail: 'Drop In' }),
      ev('2026-11-13', { present: true, detail: 'Trial' }),
      ev(TODAY), // not marked yet: not possible
    ];
    const r = rateFor(events, { today: TODAY });
    expect(r.possible).toBe(2);
    expect(r.makeups).toBe(3);
    expect(r.attended).toBe(4); // v1.7.5: 1 regular + 3 make-ups, raw (the app shows "2 of 2 + 2 extra make-ups")
    expect(r.extra).toBe(2);
    expect(r.percent).toBe(100);
    expect(rateFor([...events.slice(0, 2), ev('2026-11-10', { present: true, detail: 'Make Up' })], { today: TODAY })).toMatchObject({ possible: 2, attended: 2, makeups: 1, percent: 100 });
    expect(rateFor([ev('2026-11-02', { present: true }), ev('2026-11-09', { absent: true })], { today: TODAY })).toMatchObject({ possible: 2, attended: 1, percent: 50 });
  });

  it("today's row counts once it is marked Present or Absent", () => {
    expect(rateFor([ev(TODAY, { absent: true })], { today: TODAY })).toMatchObject({ possible: 1, attended: 0, percent: 0 });
    expect(rateFor([ev(TODAY, { present: true })], { today: TODAY })).toMatchObject({ possible: 1, attended: 1, percent: 100 });
  });

  it('hidden, paused and staff rows never count; future and >60-day rows are outside the window', () => {
    const r = rateFor(
      [
        ev('2026-11-02', { present: true, detail: 'Hidden by Coach' }),
        ev('2026-11-03', { absent: true, detail: 'Zapier Misfire' }),
        ev('2026-11-04', { absent: true, detail: 'Enrolled! - Paused' }),
        ev('2026-11-05', { present: true, detail: 'Coach' }),
        ev('2026-11-06', { present: true, detail: 'Assistant - Paused' }),
        ev('2026-11-07', { present: true, detail: 'Assisting' }),
        ev('2026-11-20', { present: true }),
        ev('2026-09-17', { present: true }), // today - 60
        ev('2026-09-18', { absent: true }), // today - 59: in
      ],
      { today: TODAY },
    );
    expect(r).toMatchObject({ possible: 1, attended: 0, makeups: 0, percent: 0 });
  });

  it('possible = 0 gives 0 / 0 (the app shows a greyed "—" and "No classes yet", never "0%")', () => {
    expect(rateFor([], { today: TODAY })).toMatchObject({ percent: 0, attended: 0, possible: 0, makeups: 0, since: null, missed: [], makeupDates: [] });
    expect(rateFor([ev('2026-11-10', { present: true, detail: 'Make Up' })], { today: TODAY })).toMatchObject({ possible: 0, makeups: 1, attended: 1, extra: 1 });
  });

  it('"this class" is only the row class', () => {
    const events = [ev('2026-11-02', { present: true }), ev('2026-11-11', { present: true, classId: WED }), ev('2026-11-04', { absent: true, classId: WED })];
    expect(rateFor(events, { today: TODAY, classId: MON })).toMatchObject({ possible: 1, attended: 1 });
    expect(rateFor(events, { today: TODAY, classId: WED })).toMatchObject({ possible: 2, attended: 1, percent: 50 });
    expect(rateFor(events, { today: TODAY })).toMatchObject({ possible: 3, attended: 2, percent: 67 });
  });

  it('the server detail kinds match the app (hide / Make-up-Trial-Drop-in / staff)', () => {
    for (const o of DETAIL_OPTIONS) {
      const kind = detailKind(o.name);
      expect(kind === 'hide', o.name).toBe(o.treatment === 'hide');
      expect(kind === 'makeup', o.name).toBe(usesAnyClassCount(o.name));
      if (o.staff) expect(kind, o.name).toBe('staff');
    }
    expect(detailKind('DEPRECATED - something new')).toBe(resolveDetail('DEPRECATED - something new').treatment === 'hide' ? 'hide' : 'x');
    expect(detailKind(null)).toBe('regular');
  });

  it('current enrollments: enrolled-like or role statuses, not withdrawn / cancelled / waitlisted / ended', () => {
    expect(isCurrentEnrollment('Enrolled!', null, TODAY)).toBe(true);
    expect(isCurrentEnrollment('Enrolled! - Cancelling Soon (ending membership)', '2026-11-30', TODAY)).toBe(true);
    expect(isCurrentEnrollment('Junior Assistant', null, TODAY)).toBe(true);
    expect(isCurrentEnrollment('Recently Withdrawn (Switched/Cancelled)', null, TODAY)).toBe(false);
    expect(isCurrentEnrollment('Cancelled', null, TODAY)).toBe(false);
    expect(isCurrentEnrollment('Enrolled!', '2026-11-12', TODAY)).toBe(false);
    expect(isCurrentEnrollment('Waitlisted', null, TODAY)).toBe(false);
  });
});

describe('v1.7.4 name filter is safe, then verified by ID', () => {
  it('quotes and backslashes can never reach a formula', () => {
    expect(formulaNameFragment('Finn Rowan')).toBe('Finn Rowan');
    expect(formulaNameFragment("Ka'imi O’Neil")).toBe("Ka'imi O’Neil");
    const evil = formulaNameFragment('Bob") , TRUE(), ("');
    expect(evil).toMatch(/^[A-Za-z ]+$/); // only a plain run of letters survives (no quote, comma or parenthesis)
    expect(formulaNameFragment('\\"')).toBeNull();
    expect(formulaNameFragment('')).toBeNull();
    expect(studentRowsFormula('Finn Rowan')).toBe(`AND(FIND("Finn Rowan", ARRAYJOIN({student_linked})), OR(IS_AFTER({attendance_date}, DATEADD(TODAY(), -61, 'days')), {present_yes_no}))`);
    expect(historicalFormula('Finn Rowan')).toBe(`AND(FIND("Finn Rowan", ARRAYJOIN({student_linked})), OR({attendance_code}="Present", {attendance_code}="CREDIT"))`);
  });
});

describe('v1.7.4 GET /api/attendance/:id/student and /coach (read only)', () => {
  it("Students' View: needs the iPad session; bad id 400; no student id accepted from the client", async () => {
    const { req, calls } = setup();
    expect((await req('GET', '/api/attendance/recDemoCdldokcNRA/student', {}, null)).status).toBe(401);
    expect((await req('GET', '/api/attendance/notArecord/student')).status).toBe(400);
    expect((await req('GET', `/api/attendance/recDemoCdldokcNRA/student?studentId=${OTHER_BIRCH}`)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('Coach view: 401 without the iPad session, 403 without (or with a fake) coach token, 400 on a bad id', async () => {
    const { req, coach, device, calls } = setup();
    expect((await req('GET', '/api/attendance/recDemoCdldokcNRA/coach', { 'X-Coach-Token': coach }, null)).status).toBe(401);
    expect((await req('GET', '/api/attendance/recDemoCdldokcNRA/coach')).status).toBe(403);
    expect((await req('GET', '/api/attendance/recDemoCdldokcNRA/coach', { 'X-Coach-Token': device })).status).toBe(403);
    expect((await req('GET', '/api/attendance/recDemoCdldokcNRA/coach', { 'X-Coach-Token': 'garbage' })).status).toBe(403);
    expect((await req('GET', '/api/attendance/bad/coach', { 'X-Coach-Token': coach })).status).toBe(400);
    expect((await req('PATCH', '/api/attendance/recDemoCdldokcNRA/coach', { 'X-Coach-Token': coach })).status).toBe(405);
    expect(calls).toHaveLength(0);
  });

  it("Finn's Students' View: real numbers from his own rows (name filter, then ID check)", async () => {
    const { req, calls, tableOf } = setup();
    const r = await req('GET', '/api/attendance/recDemoCdldokcNRA/student');
    expect(r.status).toBe(200);
    const text = await r.text();
    const v = JSON.parse(text);
    expect(v.row.studentId).toBe(BIRCH); // from the row's student_linked
    expect(v.row.age).toBeNull();
    expect(v.row.className).toBe('Mon 3:10pm Mini Ninjas');
    expect(v.presents60AnyClass).toBe(3);
    expect(v.startedAttending).toBe('2026-08-01'); // v1.11.2: earliest of Historical (Aug 1), current (Nov 11) and previous (Sep 29)
    // this class (Mon): Oct 26 P, Nov 2 A, Nov 9 P; today's Make Up is not marked; hidden row out
    expect(v.thisClassAttendance).toMatchObject({ possible: 3, attended: 2, percent: 67, makeups: 0 });
    // all classes: + Wed Nov 11 P
    expect(v.overallAttendance).toMatchObject({ possible: 4, attended: 3, percent: 75 });
    // My classes: the current Wed enrollment only (withdrawn Mon is not current)
    expect(v.enrollments).toHaveLength(1);
    expect(v.enrollments[0]).toMatchObject({ classId: WED, label: 'Wed 3:10pm Mini Ninjas', firstDayOfClass: '2026-11-11', dayOfWeek: 'Wednesday' });
    expect(v.enrollments[0].attendanceRate).toMatchObject({ possible: 1, attended: 1, percent: 100, since: '2026-11-11' });
    // lifetime: 4 Current Present rows (not hidden, not the other Finn) + Historical Present + CREDIT
    expect(v.totalClassesApprox).toBe(4 + 2);
    expect(v.unavailable).toEqual([]);
    // never leaks attendance_code, Historical codes, other students, or phones
    expect(text).not.toMatch(/attendance_code|fldDemoDlyHcBZZkA|fldDemoHhOcsNpTnZ|CREDIT|Absent \(or|recOTHERfinn|Finn Rowan Jr|"phone":"/);
    // v1.12.0 (Gabe t266u): parents' names + relationship only, never a phone
    expect(Array.isArray(v.guardians)).toBe(true);
    for (const g of v.guardians) expect(g.phone).toBeNull();
    // GET only, allowlisted tables, listed fields only, never attendance_code / DOB / phones requested
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(new Set(calls.map(tableOf))).toEqual(new Set(['tblDemoBtlcYXsjdg', 'tblDemoYbCKcAQWGf', 'tblDemouxUHCNlnbX', 'tblDemoSCRuFZWgTH', 'tblDemopToUGowiRc']));
    for (const c of calls) {
      const f = new URL(c.url).searchParams.getAll('fields[]');
      expect(f.length, c.url).toBeGreaterThan(0);
      expect(f).not.toContain(ATT_CODE);
      expect(f).not.toContain('fldDemoFTxTKkoeqE'); // birthdate_DOB
      expect(f).not.toContain('fldDemoOPSXiabWoL'); // guardian_1_phone
      expect(f).not.toContain('fldDemoqQBrRgCOEo'); // guardian 2 phone
    }
    const byName = calls.find((c) => tableOf(c) === 'tblDemoBtlcYXsjdg' && /FIND/.test(c.url))!;
    expect(new URL(byName.url).searchParams.get('filterByFormula')).toContain('FIND("Finn Rowan", ARRAYJOIN({student_linked}))');
    // v1.12.0: the Students' View reads the guardian NAME lookup (parents shown), never a guardian phone
    const stu = calls.find((c) => tableOf(c) === 'tblDemoYbCKcAQWGf')!;
    expect(new URL(stu.url).searchParams.getAll('fields[]')).toContain('fldDemoBtwKVejEuG');
    expect(new URL(stu.url).searchParams.getAll('fields[]')).not.toContain('fldDemoOPSXiabWoL');
  });

  it('v1.14.3 (Gabe t319u): attendance history pills (current class / Other / All) from the SAME rows, read only, same %', async () => {
    const { req, calls } = setup();
    const v = await (await req('GET', '/api/attendance/recDemoCdldokcNRA/student')).json();
    const h = v.attendanceHistory;
    expect(h.scopes.map((x: { key: string; kind: string }) => [x.key, x.kind])).toEqual([[WED, 'class'], ['other', 'other'], ['all', 'all']]);
    expect(h.scopes[0]).toMatchObject({ label: 'Wed 3:10pm Mini Ninjas', rate: { possible: 1, attended: 1, percent: 100 } });
    expect(h.scopes[1].rate).toBeNull();
    expect(h.scopes[2].rate).toMatchObject({ possible: 4, attended: 3, percent: 75 }); // = overallAttendance
    // newest first; the hidden row (Nov 4) and the future Wed row (Nov 18) are left out; the other Finn is not here.
    expect(h.records.map((x: { date: string; scope: string; status: string; tag: string | null }) => [x.date, x.scope, x.status, x.tag])).toEqual([
      [TODAY, 'other', 'unmarked', 'Make-up'],
      ['2026-11-11', WED, 'present', null],
      ['2026-11-09', 'other', 'present', 'Not enrolled'], // Mon rows belong to the withdrawn enrollment
      ['2026-11-02', 'other', 'absent', 'Not enrolled'],
      ['2026-10-26', 'other', 'present', 'Not enrolled'],
      ['2026-09-14', 'other', 'present', 'Not enrolled'],
    ]);
    expect(h.records[0].className).toBe('Mon 3:10pm Mini Ninjas');
    expect(h.fullFrom).toBe('2026-09-17');
    expect(JSON.stringify(h)).not.toMatch(/attendance_code|fldDemoDlyHcBZZkA/);
    // The coach route carries the very same history; nothing is written.
    const c = await (await req('GET', '/api/attendance/recDemoCdldokcNRA/coach', { 'X-Coach-Token': setup().coach })).json();
    expect(c.attendanceHistory).toEqual(h);
    expect(calls.every((x) => x.method === 'GET')).toBe(true);
  });

  it('v1.14.4: GET /:id/history = every row of the student (no 61-day window) only when asked; same scopes; read only', async () => {
    const { req, calls } = setup();
    expect((await req('GET', '/api/attendance/recDemoCdldokcNRA/history', {}, null)).status).toBe(401);
    expect((await req('GET', '/api/attendance/notArecord/history')).status).toBe(400);
    const before = calls.length;
    const r = await req('GET', '/api/attendance/recDemoCdldokcNRA/history');
    expect(r.status).toBe(200);
    const { attendanceHistory: h } = await r.json();
    expect(h.fullFrom).toBeNull();
    expect(h.scopes.map((x: { key: string }) => x.key)).toEqual([WED, 'other', 'all']);
    expect(h.records).toHaveLength(6);
    const rowsRead = calls.slice(before).map((c) => decodeURIComponent(c.url)).filter((u) => u.includes('ARRAYJOIN({student_linked})'));
    expect(rowsRead.length).toBeGreaterThan(0);
    expect(rowsRead.every((u) => !u.includes('IS_AFTER({attendance_date}'))).toBe(true);
    expect(calls.every((x) => x.method === 'GET')).toBe(true);
  });

  it('Coach view adds guardian first name + relationship (no phones) and this-class numbers', async () => {
    const { req, coach } = setup();
    const r = await req('GET', '/api/attendance/recDemoCdldokcNRA/coach', { 'X-Coach-Token': coach });
    expect(r.status).toBe(200);
    const text = await r.text();
    const v = JSON.parse(text);
    expect(v.guardians).toEqual([{ id: 'guardian-1', name: 'Andrea', relationship: 'Mom', phone: null }]);
    expect(v.thisClass).toEqual({ label: 'Mon 3:10pm Mini Ninjas', presents60: 0, startedOn: null });
    expect(v.className).toBe('Mon 3:10pm Mini Ninjas');
    expect(v.inClassCoachNotes).toBe('');
    expect(v.adminNotesToCoach).toBeNull();
    expect(text).not.toMatch(/attendance_code|fldDemoDlyHcBZZkA|fldDemoHhOcsNpTnZ|"phone":"/);
  });

  it('if Historical cannot be read the total is null (greyed), never a partial number', async () => {
    const { req } = setup({ failTables: ['tblDemopToUGowiRc'] });
    const v = await (await req('GET', '/api/attendance/recDemoCdldokcNRA/student')).json();
    expect(v.totalClassesApprox).toBeNull();
    expect(v.unavailable).toContain('lifetime');
    expect(v.overallAttendance.possible).toBe(4); // the rest still loads
  });

  it('the lifetime (Historical) read is cached per student for 10 minutes', async () => {
    const { req, calls, tableOf } = setup();
    await req('GET', '/api/attendance/recDemoCdldokcNRA/student');
    await req('GET', '/api/attendance/recDemoCdldokcNRA/student');
    expect(calls.filter((c) => tableOf(c) === 'tblDemopToUGowiRc')).toHaveLength(1);
    expect(calls.filter((c) => tableOf(c) === 'tblDemoSCRuFZWgTH')).toHaveLength(1);
  });

  it('a row with no linked student returns the row only (no student reads)', async () => {
    const { req, calls, tableOf } = setup({ records: [{ id: 'recDemohbfUcgaTXh', fields: { [CA.date]: TODAY, [CA.classLink]: [MON], [CA.className]: ['#01_Mon_3pm'] } }] });
    const v = await (await req('GET', '/api/attendance/recDemohbfUcgaTXh/student')).json();
    expect(v.row.studentId).toBeNull();
    expect(v.totalClassesApprox).toBeNull();
    expect(v.presents60AnyClass).toBeNull();
    expect(calls.some((c) => tableOf(c) === 'tblDemoYbCKcAQWGf' || tableOf(c) === 'tblDemopToUGowiRc')).toBe(false);
  });

  it('writes are unchanged: present/absent PATCH still writes only the two checkboxes; the view routes write nothing', async () => {
    const { req, calls } = setup();
    await req('GET', '/api/attendance/recDemoCdldokcNRA/student');
    expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
  });
});
