// v1.9.6 server side: Office > Added by hand, READ only (admin session, flag MIMA_OFFICE_WALKINS).
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { officeWalkInsEnabled, sourceOf, walkInHistory, walkInHistoryFormula, walkInRowOf, walkInsFormula } from '../server/walkins.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const NOW = Date.parse('2026-11-18T20:00:00Z'); // 10:00 AM HST, Wed Nov 18
const ATTENDANCE_CODE = 'fldDemoDlyHcBZZkA';
const row = (id: string, f: Record<string, unknown>, createdTime = '2026-11-18T01:00:00.000Z') => ({ id, createdTime, fields: f });
const ROWS = [
  // flagged: iPad walk-in, no enrollment, today
  row('recDemorMtAmbjRMf', { fldDemoGnUMhzyagw: '2026-11-18', fldDemoNGvSZjUkeG: ['recDemogIYPSpSeIi'], fldDemoFUVCIYeraR: ['June Test'], fldDemorSfWeITcDx: 'Make Up', fldDemoRJZCnyniBR: true, fldDemovHFTpZsbKZ: ['recDemoMrGGgLEIUA'], fldDemoEhFWQwRpqt: 'iPad Attendance App (coach walk-in)' }),
  // flagged: added in Airtable, no enrollment, no source
  row('recDemoGJqZLcfuSH', { fldDemoGnUMhzyagw: '2026-11-10', fldDemoQcwuFVMfVf: 'Kai NoRecord', fldDemorSfWeITcDx: 'Drop In' }),
  // not flagged: has an enrollment
  row('recDemoBlkUkcDXzP', { fldDemoGnUMhzyagw: '2026-11-18', fldDemoNGvSZjUkeG: ['recDemofbbvsueSqt'], fldDemokhjzjzRaPH: ['recDemojcasesCoaP'], fldDemoEhFWQwRpqt: 'iPad Attendance App (coach walk-in)' }),
  // not flagged: the Zapier booking zap made it (a booked trial, already in Pipeline)
  row('recDemoxCDlZPNEVV', { fldDemoGnUMhzyagw: '2026-11-17', fldDemoNGvSZjUkeG: ['recDemoSqmriDdEWo'], fldDemorSfWeITcDx: 'Trial', fldDemoEhFWQwRpqt: 'Zapier Booking Processor' }),
  // not flagged: hidden / staff / too old / future
  row('recDemoVMlJMQWBcM', { fldDemoGnUMhzyagw: '2026-11-18', fldDemoNGvSZjUkeG: ['recDemoqRuOAHdjdB'], fldDemorSfWeITcDx: 'Hidden by Coach' }),
  row('recDemomYEjKwhqww', { fldDemoGnUMhzyagw: '2026-11-18', fldDemoNGvSZjUkeG: ['recDemohFaLDQaEiL'], fldDemorSfWeITcDx: 'Coach' }),
  row('recDemoTRgOoLbqOH', { fldDemoGnUMhzyagw: '2026-11-04', fldDemoNGvSZjUkeG: ['recDemogIYPSpSeIi'], fldDemorSfWeITcDx: 'Trial', fldDemokyOGSvrdpy: true }),
  row('recDemomrhcWUmYFD', { fldDemoGnUMhzyagw: '2026-11-19', fldDemoNGvSZjUkeG: ['recDemogIYPSpSeIi'] }),
];
const STUDENTS = [{ id: 'recDemogIYPSpSeIi', fields: { fldDemoanOklPBrtX: 'June Test', fldDemoOpchgloHXk: ['active prospect'], fldDemohdbCjvlnYN: 'no', fldDemoofxtKcmxeY: ['recDemoNBkNONCEll'] } }];
const ENROLLMENTS = [
  { id: 'recDemoNBkNONCEll', fields: { fldDemoeFWHxbNLBq: ['recDemoMrGGgLEIUA'], fldDemoqJSITiVjfF: 'Chose Not To Enroll', fldDemoJDzLfbHsfn: '2026-06-01' } },
  { id: 'recDemojcasesCoaP', fields: { fldDemoqJSITiVjfF: 'Enrolled!' } }, // someone else's: never returned
];

function setup(env: Record<string, string> = {}, profile = 'test') {
  const e = { AIRTABLE_PAT: 'patFAKEunitTest196w.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...env };
  const cfg = loadSecureConfig(e);
  const fake = createFakeAirtable(cfg, { records: structuredClone(ROWS), tables: { tblDemoYbCKcAQWGf: structuredClone(STUDENTS), tblDemouxUHCNlnbX: structuredClone(ENROLLMENTS) } });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch });
  const store = memoryStore();
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { client, store, now: () => NOW, log: (l: string) => logs.push(l) });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  const call = (path: string, coach?: string, method = 'GET') =>
    h(new Request(`http://x.test${path}`, { method, headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(coach ? { 'X-Coach-Token': coach } : {}) } }), { ip: '4.4.4.4' });
  return { call, tok, fake, logs };
}

describe('§39 server: Office > Added by hand (READ only)', () => {
  it('flag: TEST on unless MIMA_OFFICE_WALKINS=0; production only with =1; needs Office', async () => {
    expect(officeWalkInsEnabled({}, 'test')).toBe(true);
    expect(officeWalkInsEnabled({ MIMA_OFFICE_WALKINS: '0' }, 'test')).toBe(false);
    expect(officeWalkInsEnabled({}, 'production')).toBe(true); // v1.14.18: on in LIVE too
    expect(officeWalkInsEnabled({ MIMA_OFFICE_WALKINS: '0' }, 'production')).toBe(false);
    expect(officeWalkInsEnabled({ MIMA_OFFICE_WALKINS: '1' }, 'production')).toBe(true);
    const s = setup();
    const st = await (await s.call('/api/office/status')).json();
    expect(st.walkIns).toBe(true);
    const off = setup({ MIMA_OFFICE_WALKINS: '0' });
    expect((await off.call('/api/office/walkins', off.tok('admin'))).status).toBe(404);
    const noOffice = setup({ MIMA_OFFICE: '0' });
    expect((await (await noOffice.call('/api/office/status')).json()).walkIns).toBe(false);
  });

  it('needs the Admin PIN session (coach is not enough), GET only, no query', async () => {
    const s = setup();
    expect((await s.call('/api/office/walkins')).status).toBe(403);
    expect((await s.call('/api/office/walkins', s.tok('coach'))).status).toBe(403);
    expect((await s.call('/api/office/walkins', s.tok('admin'), 'POST')).status).toBe(405);
    expect((await s.call('/api/office/walkins?x=1', s.tok('admin'))).status).toBe(400);
    expect(s.fake.calls.length).toBe(0);
  });

  it('lists only rows added by hand in the last 14 days, with history and the student’s enrollments; never writes', async () => {
    const s = setup();
    const res = await s.call('/api/office/walkins', s.tok('admin'));
    expect(res.status).toBe(200);
    const b = await res.json();
    expect(b.today).toBe('2026-11-18');
    expect(b.rows.map((r: { id: string }) => r.id)).toEqual(['recDemorMtAmbjRMf', 'recDemoGJqZLcfuSH']);
    expect(b.rows[0]).toMatchObject({ studentId: 'recDemogIYPSpSeIi', name: 'June Test', source: 'ipad', present: true, detail: 'Make Up', createdAt: '2026-11-18T01:00:00.000Z' });
    expect(b.rows[1]).toMatchObject({ studentId: null, name: 'Kai NoRecord', source: 'other' });
    expect(b.students).toEqual([{ id: 'recDemogIYPSpSeIi', name: 'June Test', types: ['active prospect'], enrolled: false }]);
    expect(b.enrollments).toEqual([{ id: 'recDemoNBkNONCEll', studentId: 'recDemogIYPSpSeIi', classId: 'recDemoMrGGgLEIUA', status: 'Chose Not To Enroll', firstDay: null, lastDay: '2026-06-01', current: false }]);
    // history: the trial on 11/4 (missed) and today (came); the future row is left out
    expect(b.history.recDemogIYPSpSeIi.map((e: unknown[]) => e[0])).toEqual(['2026-11-04', '2026-11-18']);
    expect(b.history.recDemogIYPSpSeIi[0]).toEqual(['2026-11-04', '', 'Trial', 0, 1, 0]);
    expect(b.complete).toBe(true);
    for (const c of s.fake.calls) {
      expect(c.method).toBe('GET');
      expect(c.url).not.toContain(ATTENDANCE_CODE);
      expect(c.url).not.toMatch(/fldDemoLGGfDkUdCu/); // never a guardian phone
    }
    expect(s.logs.some((l) => /GET \/api\/office\/walkins 2 rows 1 students \(read only\)/.test(l))).toBe(true);
    // cached for 5 minutes: a second call makes no new Airtable request
    const n = s.fake.calls.length;
    expect((await s.call('/api/office/walkins', s.tok('admin'))).status).toBe(200);
    expect(s.fake.calls.length).toBe(n);
  });

  it('production profile: off with MIMA_OFFICE_WALKINS=0 (v1.14.18: on by default)', async () => {
    const s = setup({ MIMA_OFFICE: '1', MIMA_OFFICE_WALKINS: '0', MIMA_ALLOWED_ORIGINS: 'https://x.example' }, 'production');
    expect((await s.call('/api/office/walkins', s.tok('admin'))).status).toBe(404);
  });

  it('helpers: formulas, source and exact-ID history', () => {
    expect(walkInsFormula()).toContain('ARRAYJOIN({enrollment_linked})=""');
    expect(walkInHistoryFormula(['June Test', 'bad"name'])).toBe(`AND(IS_AFTER({attendance_date}, DATEADD(TODAY(), -91, 'days')), OR(FIND("June Test", ARRAYJOIN({student_linked}))))`);
    expect(walkInHistoryFormula([])).toBeNull();
    expect(sourceOf('iPad Attendance App (coach new student)')).toBe('ipad');
    expect(sourceOf('Zapier Booking Processor')).toBe('zapier');
    expect(sourceOf(undefined)).toBe('other');
    expect(walkInRowOf({ id: 'recX', fields: { fldDemoGnUMhzyagw: '2026-11-04' } }, '2026-11-18')).toBeNull(); // 15th day back: outside
    expect(walkInRowOf({ id: 'recX', fields: { fldDemoGnUMhzyagw: '2026-11-05' } }, '2026-11-18')).not.toBeNull(); // 14 days incl. today
    expect(walkInRowOf({ id: 'recX', fields: { fldDemoGnUMhzyagw: '2026-11-19' } }, '2026-11-18')).toBeNull(); // future
    const h = walkInHistory(
      [
        { id: 'a', fields: { fldDemoGnUMhzyagw: '2026-11-10', fldDemoNGvSZjUkeG: ['recDemogIYPSpSeIi'], fldDemovHFTpZsbKZ: ['recC'] } },
        { id: 'b', fields: { fldDemoGnUMhzyagw: '2026-11-10', fldDemoNGvSZjUkeG: ['recDemogIYPSpSeIi'], fldDemovHFTpZsbKZ: ['recC'], fldDemoRJZCnyniBR: true } },
        { id: 'c', fields: { fldDemoGnUMhzyagw: '2026-11-10', fldDemoNGvSZjUkeG: ['recDemozAjgJjyuXP'] } },
      ],
      ['recDemogIYPSpSeIi'],
      '2026-11-18',
    );
    expect(h).toEqual({ recDemogIYPSpSeIi: [['2026-11-10', 'recC', '', 1, 0, 0]] });
  });
});
