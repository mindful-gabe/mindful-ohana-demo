// v1.14.5: generate attendance IN ADVANCE.
// Made-up records only, fake Airtable. Checks: the plan (3 class weeks, first/last day, closures, dedupe), the exact fields
// (never attendance_code), create only behind MIMA_ROLLING_GENERATE=1 + the dry run's run id, NO delete anywhere, and that the
// app does not count future unmarked rows (roster "planned", % and history only up to today).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ATTENDANCE_CODE_FIELD,
  CREATED_BY,
  GEN_CA,
  GEN_ENR,
  builtInClosures,
  deleteCandidates,
  fieldsForCreate,
  planRolling,
  rollingWindow,
  inPause,
  // @ts-expect-error plain .mjs
} from '../server/rollingAttendance.mjs';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';
// @ts-expect-error plain .mjs
import { rateFor } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs
import { buildAttendanceHistory } from '../server/attendanceHistory.mjs';

const TODAY = '2026-11-20'; // Friday
const MON = 'recDemoAZKKtfkgbF';
const THU = 'recDemoNECnDZIYLS';
const KID = (n: number) => `recKIDroll${String(n).padStart(7, '0')}`;
const enr = (id: string, kid: string, cls: string | string[], over: Record<string, unknown> = {}) => ({
  id,
  fields: { [GEN_ENR.student]: [kid], [GEN_ENR.classLink]: Array.isArray(cls) ? cls : [cls], [GEN_ENR.status]: 'Enrolled!', [GEN_ENR.defaultDetail]: 'Regular', ...over },
});
const classDays = new Map([[MON, 'Monday'], [THU, 'Thursday']]);

describe('the plan', () => {
  it('window = the coming Monday to the Sunday 3 weeks later (never today)', () => {
    expect(rollingWindow(TODAY)).toEqual({ from: '2026-11-23', to: '2026-12-13', weeks: 3 });
    expect(rollingWindow('2026-11-22').from).toBe('2026-11-23'); // Sunday -> tomorrow
    expect(rollingWindow('2026-11-23').from).toBe('2026-11-30'); // Monday -> next Monday
    expect(builtInClosures(2026).find((c: { title: string }) => c.title === 'Thanksgiving').date).toBe('2026-11-26');
  });
  it('one row per class day; first/last day; Thanksgiving skipped; existing rows win (dedupe); odd enrollments reported', () => {
    const existing = [{ id: 'recDemolWQnShxarm', fields: { [GEN_CA.student]: [KID(1)], [GEN_CA.classLink]: [MON], [GEN_CA.date]: '2026-11-30', [GEN_CA.detail]: 'Make Up' } }];
    const plan = planRolling({
      today: TODAY,
      classDays,
      existing,
      closures: builtInClosures(2026),
      enrollments: [
        enr('recDemoyiRyAXFukj', KID(1), MON),
        enr('recDemovyKdGFZleY', KID(2), THU),
        enr('recDemoTgjoyCHUtq', KID(3), MON, { [GEN_ENR.lastDay]: '2026-12-01' }),
        enr('recDemoIZPHNeWCML', KID(4), MON, { [GEN_ENR.firstDay]: '2026-12-01', [GEN_ENR.defaultDetail]: 'Assisting' }),
        enr('recDemophjZdmTBum', KID(5), [MON, THU]),
        enr('recDemoRDiOchQyvf', KID(6), MON, { [GEN_ENR.defaultDetail]: 'Chose Not To Enroll' }),
      ],
    });
    const by = (k: string) => plan.creates.filter((c: { studentId: string }) => c.studentId === k).map((c: { date: string; week: string; detail: string }) => `${c.date} ${c.week} ${c.detail}`);
    expect(by(KID(1))).toEqual(['2026-11-23 WEEK 1 Regular', '2026-12-07 WEEK 3 Regular']); // 11-30 already has a row
    expect(by(KID(2))).toEqual(['2026-12-03 WEEK 2 Regular', '2026-12-10 WEEK 3 Regular']); // Thanksgiving 11-26 closed
    expect(by(KID(3))).toEqual(['2026-11-23 WEEK 1 Regular', '2026-11-30 WEEK 2 Regular']); // last day Dec 1
    expect(by(KID(4))).toEqual(['2026-12-07 WEEK 3 Assisting']); // first day Dec 1
    expect(by(KID(5))).toEqual([]);
    expect(by(KID(6))).toEqual([]);
    expect(plan.problems).toEqual([{ enrollmentId: 'recDemophjZdmTBum', why: 'needs exactly one student and one class' }]);
    expect(plan.skipped).toMatchObject({ exists: 1, closed: 1 });
    expect(plan.closed).toEqual([{ date: '2026-11-26', title: 'Thanksgiving' }]);
    // idempotent: with the planned rows in place, a second plan creates nothing
    const again = planRolling({ today: TODAY, classDays, closures: builtInClosures(2026), enrollments: [enr('recDemoyiRyAXFukj', KID(1), MON)], existing: [...existing, ...plan.creates.filter((c: { studentId: string }) => c.studentId === KID(1)).map((c: Record<string, unknown>) => ({ id: 'x', fields: fieldsForCreate(c) }))] });
    expect(again.creates).toHaveLength(0);
  });
  it('the fields written are exactly the allowlist: never attendance_code, present or anything else', () => {
    const f = fieldsForCreate({ studentId: KID(1), classId: MON, enrollmentId: 'recDemoyiRyAXFukj', date: '2026-11-23', detail: 'Regular', week: 'WEEK 1', pauseEnd: null, notes: null });
    expect(f).not.toHaveProperty(ATTENDANCE_CODE_FIELD);
    expect(Object.keys(f).sort()).toEqual([GEN_CA.student, GEN_CA.classLink, GEN_CA.enrollment, GEN_CA.date, GEN_CA.detail, GEN_CA.week, GEN_CA.createdBy].sort());
    expect(f[GEN_CA.createdBy]).toBe(CREATED_BY);
    expect(readFileSync('server/rollingAttendance.mjs', 'utf8')).not.toMatch(/method:\s*'DELETE'|'DELETE'/);
    expect(readFileSync('server/airtable.mjs', 'utf8')).not.toMatch(/request\('DELETE'/);
  });
  it('Sunday clear = a DRY-RUN list only: just untouched generator rows; notes, present, trials, edits and the past are kept', () => {
    const row = (id: string, over: Record<string, unknown> = {}, created = '2026-11-16T16:07:00.000Z', modified = '2026-11-16T16:07:30.000Z') => ({
      id, createdTime: created, fields: { [GEN_CA.date]: '2026-11-30', [GEN_CA.detail]: 'Regular', [GEN_CA.enrollment]: ['recDemoyiRyAXFukj'], [GEN_CA.createdBy]: 'generateAttendance for_for_4_weeks automation', fldDemoFmyXjGOIsJ: modified, ...over },
    });
    const { candidates, kept } = deleteCandidates([
      row('recDemoCvWcjREGPB'),
      row('recDemoWiEsnPAfoP', { fldDemoGjgsXRgsSf: 'Away for a family trip' }),
      row('recDemouVGEpQZNRa', { fldDemoRJZCnyniBR: true }),
      row('recDemocEiLtghRVb', { [GEN_CA.detail]: 'Trial' }),
      row('recDemoqJJNoDWkls', {}, '2026-11-16T16:07:00.000Z', '2026-11-18T01:00:00.000Z'),
      row('recDemottRaYDcdIt', { [GEN_CA.date]: '2026-11-19' }),
      row('recDemoTCWtKfDMuo', { [GEN_CA.createdBy]: 'Renee' }),
    ], TODAY);
    expect(candidates.map((c: { id: string }) => c.id)).toEqual(['recDemoCvWcjREGPB']);
    expect(kept).toMatchObject({ 'has a note or review': 1, present: 1, 'special detail': 1, 'edited after creation': 1, 'not made by a generator': 1 });
  });
});

// ---------------- the admin route, end to end with the fake Airtable ----------------
const SECRET = 's'.repeat(48);
function setup(env: Record<string, string> = {}) {
  const cfg = loadSecureConfig({ AIRTABLE_PAT: 'patFAKEroll.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', ...env });
  const records = [
    // today's row (marked) and an existing future make-up: never touched
    { id: 'recDemoTBgpULWgwY', fields: { fldDemoGnUMhzyagw: TODAY, fldDemoNGvSZjUkeG: [KID(1)], fldDemovHFTpZsbKZ: [MON], fldDemoRJZCnyniBR: true } },
    { id: 'recDemoYdUOPXLIby', fields: { fldDemoGnUMhzyagw: '2026-11-30', fldDemoNGvSZjUkeG: [KID(1)], fldDemovHFTpZsbKZ: [MON], fldDemorSfWeITcDx: 'Make Up' } },
  ];
  const fake = createFakeAirtable(cfg, {
    records,
    tables: {
      tblDemouxUHCNlnbX: [enr('recDemoyiRyAXFukj', KID(1), MON), enr('recDemovyKdGFZleY', KID(2), THU)],
      tblDemoSCRuFZWgTH: [
        { id: MON, fields: { fldDemoTlTjehkjWX: 'ID_01 - Mon 3:10pm - Mini Ninjas', fldDemoYDZxEDuULF: '#01_Mon_3pm', fldDemogACBpmIYPe: 'Monday', fldDemoVjQSTgbQeO: 'active' } },
        { id: THU, fields: { fldDemoTlTjehkjWX: 'ID_21 - Thu 4pm - Samurai Squad', fldDemoYDZxEDuULF: '#21_Thu_4pm', fldDemogACBpmIYPe: 'Thursday', fldDemoVjQSTgbQeO: 'active' } },
      ],
    },
  });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const now = Date.parse(`${TODAY}T22:00:00Z`);
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => now, log: () => {} });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now }, SECRET).token;
  const req = async (method: string, body?: unknown, role = 'admin') => {
    const r = await h(new Request('http://x.test/api/admin/rolling-attendance', { method, headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, 'X-Coach-Token': tok(role), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }), { ip: '1.1.1.1' });
    return { status: r.status, json: await r.json() };
  };
  return { fake, req };
}

describe('GET / POST /api/admin/rolling-attendance', () => {
  it('Admin only; the dry run reads and writes nothing; create is OFF unless MIMA_ROLLING_GENERATE=1', async () => {
    const s = setup();
    expect((await s.req('GET', undefined, 'coach')).status).toBe(403);
    const dry = await s.req('GET');
    expect(dry.status).toBe(200);
    expect(dry.json).toMatchObject({ ok: true, mode: 'dry', window: { from: '2026-11-23', to: '2026-12-13' }, enabled: false });
    expect(dry.json.counts).toMatchObject({ create: 4, exists: 1, closed: 1 }); // Mon x3 minus the make-up day; Thu x3 minus Thanksgiving
    expect(dry.json.warnings[0]).toMatch(/Studio calendar/);
    expect(dry.json.deleteDryRun.note).toMatch(/DRY RUN ONLY/);
    expect(s.fake.calls.filter((c: { method: string }) => c.method !== 'GET')).toHaveLength(0);
    const off = await s.req('POST', { confirm: dry.json.runId, acceptBuiltInClosures: true });
    expect(off.status).toBe(403);
    expect(off.json.error).toBe('generate_off');
    expect(s.fake.calls.filter((c: { method: string }) => c.method !== 'GET')).toHaveLength(0);
  });
  it('with the switch on: needs the dry run id and the closures OK; creates exactly the planned rows (no code, no delete); a second run creates nothing', async () => {
    const s = setup({ MIMA_ROLLING_GENERATE: '1' });
    const dry = await s.req('GET');
    expect((await s.req('POST', { confirm: 'rl_wrong', acceptBuiltInClosures: true })).json.error).toBe('confirm_mismatch');
    expect((await s.req('POST', { confirm: dry.json.runId })).json.error).toBe('closures_not_confirmed');
    const go = await s.req('POST', { confirm: dry.json.runId, acceptBuiltInClosures: true });
    expect(go.status).toBe(200);
    expect(go.json.created).toBe(4);
    const writes = s.fake.calls.filter((c: { method: string }) => c.method !== 'GET');
    expect(writes.every((c: { method: string }) => c.method === 'POST')).toBe(true);
    const sent = writes.flatMap((c: { body: { records: { fields: Record<string, unknown> }[] } }) => c.body.records.map((r) => r.fields));
    expect(sent).toHaveLength(4);
    expect(sent.every((f: Record<string, unknown>) => !(ATTENDANCE_CODE_FIELD in f) && !('fldDemoRJZCnyniBR' in f))).toBe(true);
    expect(sent.map((f: Record<string, string>) => f[GEN_CA.date]).sort()).toEqual(['2026-11-23', '2026-12-03', '2026-12-07', '2026-12-10']);
    // idempotent
    const dry2 = await s.req('GET');
    expect(dry2.json.counts.create).toBe(0);
    expect(dry2.json.counts.exists).toBe(5);
  });
});

describe('the app never counts the future rows', () => {
  it('rates and history ignore rows after today; today unmarked is not "absent"', () => {
    const events = [
      { id: 'a', date: '2026-11-16', present: true, absent: false, classId: MON, detail: 'Regular', enrollmentId: 'recDemoyiRyAXFukj' },
      { id: 'b', date: TODAY, present: false, absent: false, classId: MON, detail: 'Regular', enrollmentId: 'recDemoyiRyAXFukj' },
      { id: 'c', date: '2026-11-23', present: false, absent: false, classId: MON, detail: 'Regular', enrollmentId: 'recDemoyiRyAXFukj' },
      { id: 'd', date: '2026-11-30', present: false, absent: false, classId: MON, detail: 'Regular', enrollmentId: 'recDemoyiRyAXFukj' },
    ];
    expect(rateFor(events, { today: TODAY, classId: MON })).toMatchObject({ possible: 1, attended: 1, percent: 100 });
    expect(rateFor(events, { today: TODAY })).toMatchObject({ possible: 1, attended: 1 });
    const h = buildAttendanceHistory({ events: events.map((e) => ({ ...e, kind: 'regular' })), classes: [{ classId: MON, label: 'Mon', enrollmentIds: ['recDemoyiRyAXFukj'], rate: null }], overall: null, today: TODAY, labelOf: () => 'Mon' });
    expect(h.records.map((r: { date: string; status: string }) => `${r.date} ${r.status}`)).toEqual([`${TODAY} unmarked`, '2026-11-16 present']);
  });
});

describe('P-iPad-292: server planner pause windows and no enrollment notes', () => {
  const CA = GEN_CA;
  it('inPause follows the review rule', () => {
    const p = { pauseStarts: '2026-11-16', pauseEnds: '2026-12-07', status: 'Enrolled! - Paused' };
    expect(['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07'].map((d) => inPause(d, p))).toEqual([false, true, true, false]);
    expect(inPause('2026-11-30', { pauseEnds: '2026-12-07', status: 'Enrolled! - Paused' })).toBe(true);
    expect(inPause('2026-11-30', { pauseEnds: '2026-12-07', status: 'Enrolled!' })).toBe(false);
    expect(inPause('2026-12-30', { pauseStarts: '2026-11-16' })).toBe(true); // open-ended pause
  });
  it('plans Levi-style rows only from the return date and never carries notes', () => {
    const plan = planRolling({
      enrollments: [{ id: 'recDemoAavRQXzlgN', fields: { [GEN_ENR.student]: ['recDemoUxxjekpCtq'], [GEN_ENR.classLink]: ['recDemomEFnXuyHwx'], [GEN_ENR.status]: 'Enrolled! - Paused', [GEN_ENR.defaultDetail]: 'Enrolled! - Paused', [GEN_ENR.pauseStarts]: '2026-11-16', [GEN_ENR.pauseEnds]: '2026-12-07' } }],
      classDays: new Map([['recDemomEFnXuyHwx', 'Monday']]), existing: [], closures: [], today: '2026-11-21',
    });
    expect(plan.creates.map((c: { date: string }) => c.date)).toEqual(['2026-12-07']);
    expect(plan.skipped.paused).toBe(2);
    expect(plan.paused[0].skippedDates).toEqual(['2026-11-23', '2026-11-30']);
    expect(Object.keys(fieldsForCreate(plan.creates[0]))).not.toContain('fldDemoZCBbKMZFjk');
    expect(Object.values(CA)).not.toContain('fldDemoZCBbKMZFjk');
  });
});
