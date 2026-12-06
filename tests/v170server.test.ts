// v1.7.1 (Gabe, 16 Nov 2026): coach-only Change student and Add walk-in on the Netlify function.
// Node environment (Request keeps Origin). A fake Airtable records every upstream call.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { WALKIN, walkInToFields, walkInNote, studentToFields, studentSearchFormula, rankStudentPicks, cleanQuery } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs script module
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const TODAY = '2026-11-16';
const NOW = Date.parse('2026-11-16T22:00:00Z'); // 12:00 PM HST

describe('v1.7.1 coach routes: change student + add walk-in', () => {
  const env = {
    AIRTABLE_PAT: 'patFAKEunitTest001.' + 'a'.repeat(64),
    SESSION_SECRET: 's'.repeat(48),
    MIMA_STUDIO_PIN_HASH: hashPin('4321'),
    MIMA_COACH_PIN_HASH: hashPin('5555'),
    MIMA_LOCAL_HARNESS: '1',
    AIRTABLE_PROFILE: 'test',
    MIMA_ADD_STUDENT_PLANNED: '0', // v1.14.134: this test pins the flag-off rule (no future dates); tests/v114134addPlanned covers it on
  };
  const setup = () => {
    const cfg = loadSecureConfig(env);
    const fake = createFakeAirtable(cfg, {
      records: [
        { id: 'recDemoqXVSfCxOvn', fields: { fldDemoGnUMhzyagw: TODAY, fldDemoNGvSZjUkeG: ['recDemoJSDLcpAtOP'], fldDemovHFTpZsbKZ: ['recDemoMrGGgLEIUA'], fldDemorSfWeITcDx: 'Make Up', fldDemoQcwuFVMfVf: 'Finn (Mom is Andrea)' } },
        { id: 'recROWbella00001', fields: { fldDemoGnUMhzyagw: TODAY, fldDemoNGvSZjUkeG: ['recDemoTmNVWZLXAk'], fldDemovHFTpZsbKZ: ['recDemoMrGGgLEIUA'], fldDemorSfWeITcDx: 'Regular' } },
      ],
    });
    const client = createAirtableClient(cfg, { fetchImpl: fake.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
    const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
    const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
    const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
    const req = (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) =>
      h(
        new Request('http://x.test' + p, {
          method,
          headers: { Origin: 'http://x.test', ...(body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${device}`, ...headers },
          body: body ? JSON.stringify(body) : undefined,
        }),
        { ip: '1.1.1.1' },
      );
    return { fake, req, device, coach };
  };
  const writes = (fake: { calls: { method: string; url: string; body?: { fields: Record<string, unknown> } }[] }) => fake.calls.filter((c) => c.method !== 'GET');

  it('student search needs the coach session and returns only id, name, photo, active', async () => {
    const { req, coach, device, fake } = setup();
    expect((await req('GET', '/api/students?q=fin')).status).toBe(403);
    expect((await req('GET', '/api/students?q=fin', undefined, { 'X-Coach-Token': device })).status).toBe(403);
    const r = await req('GET', '/api/students?q=fin', undefined, { 'X-Coach-Token': coach });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.students).toEqual([{ id: 'recDemoNYFEnFQkia', name: 'Finn Rowan', photo: null, active: true, detail: null, rank: null, startedOn: null }]); // v1.14.135: + rank, startedOn (belt + Member since on the picker row)
    // active-only by default; all=1 includes former students
    expect((await (await req('GET', '/api/students?q=bella', undefined, { 'X-Coach-Token': coach })).json()).students).toHaveLength(0);
    expect((await (await req('GET', '/api/students?q=bella&all=1', undefined, { 'X-Coach-Token': coach })).json()).students).toHaveLength(1);
    expect((await req('GET', '/api/students?q=%22)%2C1', undefined, { 'X-Coach-Token': coach })).status).toBe(400);
    expect(writes(fake)).toHaveLength(0);
  });

  it('change student writes ONLY student_linked, after checking it is a Students record', async () => {
    const { req, coach, fake } = setup();
    const path = '/api/attendance/recDemoqXVSfCxOvn/student';
    expect((await req('PATCH', path, { studentId: 'recDemoNYFEnFQkia' })).status).toBe(403);
    expect((await req('PATCH', path, { studentId: 'recDemoNYFEnFQkia', attendance_code: 'x' }, { 'X-Coach-Token': coach })).status).toBe(403);
    expect((await req('PATCH', path, { studentId: 'recDemoTJiHwIqcUu' }, { 'X-Coach-Token': coach })).status).toBe(400);
    const r = await req('PATCH', path, { studentId: 'recDemoNYFEnFQkia' }, { 'X-Coach-Token': coach });
    expect(r.status).toBe(200);
    const w = writes(fake);
    expect(w).toHaveLength(1);
    expect(w[0].body!.fields).toEqual({ fldDemoNGvSZjUkeG: ['recDemoNYFEnFQkia'] });
    expect(fake.store.get('recDemoqXVSfCxOvn').fields.fldDemoQcwuFVMfVf).toBe('Finn (Mom is Andrea)');
    // a student who already has a row in that class/date is refused (409, with the row)
    const dup = await req('PATCH', path, { studentId: 'recDemoTmNVWZLXAk' }, { 'X-Coach-Token': coach });
    expect(dup.status).toBe(409);
    expect((await dup.json()).row.id).toBe('recROWbella00001');
  });

  it('add walk-in creates one row with exactly the walk-in fields (never attendance_code), today or past, no future, no duplicates', async () => {
    const { req, coach, fake } = setup();
    const body = { studentId: 'recDemoNYFEnFQkia', classId: 'recDemoMrGGgLEIUA', date: TODAY };
    expect((await req('POST', '/api/attendance', body)).status).toBe(403);
    expect((await req('POST', '/api/attendance', { ...body, present: true }, { 'X-Coach-Token': coach })).status).toBe(403);
    expect((await req('POST', '/api/attendance', { ...body, date: '2026-11-17' }, { 'X-Coach-Token': coach })).status).toBe(400);
    expect((await req('POST', '/api/attendance', { ...body, classId: 'recDemoAzgFkhcDeF' }, { 'X-Coach-Token': coach })).status).toBe(400);
    const r = await req('POST', '/api/attendance', body, { 'X-Coach-Token': coach });
    expect(r.status).toBe(201);
    const row = await r.json();
    expect(row.present).toBe(true);
    expect(row.attendanceDetail).toBe('Make Up');
    const w = writes(fake);
    expect(w).toHaveLength(1);
    expect(w[0].body!.fields).toEqual({
      fldDemoNGvSZjUkeG: ['recDemoNYFEnFQkia'],
      fldDemovHFTpZsbKZ: ['recDemoMrGGgLEIUA'],
      fldDemoGnUMhzyagw: TODAY,
      fldDemorSfWeITcDx: 'Make Up',
      fldDemoRJZCnyniBR: true,
      fldDemorwnnKrMePt: 'student',
      fldDemoEhFWQwRpqt: 'iPad Attendance App (coach walk-in)',
      fldDemovhGHaPsylq: 'Walk-in added on the iPad by a coach on 11/16/26',
    });
    expect(JSON.stringify(w[0].body)).not.toMatch(/fldDemoDlyHcBZZkA|fldDemokhjzjzRaPH|fldDemoQcwuFVMfVf|fldDemokyOGSvrdpy|fldDemoIDYovaNRnm/);
    // second time: duplicate
    const dup = await req('POST', '/api/attendance', body, { 'X-Coach-Token': coach });
    expect(dup.status).toBe(409);
    const dj = await dup.json();
    expect(dj.error).toBe('duplicate');
    expect(dj.row.studentId).toBe('recDemoNYFEnFQkia');
    expect(writes(fake)).toHaveLength(1);
  });

  it('add walk-in on a past date is allowed, and the note names both today and the attendance date', async () => {
    const { req, coach, fake } = setup();
    const past = '2026-11-12';
    const body = { studentId: 'recDemoNYFEnFQkia', classId: 'recDemoMrGGgLEIUA', date: past };
    const r = await req('POST', '/api/attendance', body, { 'X-Coach-Token': coach });
    expect(r.status).toBe(201);
    const w = writes(fake);
    expect(w).toHaveLength(1);
    expect(w[0].body!.fields.fldDemoGnUMhzyagw).toBe(past);
    expect(w[0].body!.fields.fldDemovhGHaPsylq).toBe('Walk-in added on the iPad by a coach on 11/16/26 for 11/12/26');
    expect(w[0].body!.fields.fldDemoEhFWQwRpqt).toBe('iPad Attendance App (coach walk-in)');
    expect(JSON.stringify(w[0].body)).not.toMatch(/fldDemoDlyHcBZZkA|fldDemokhjzjzRaPH|fldDemoQcwuFVMfVf/);
  });

  it('pure mapping guards', () => {
    expect(() => studentToFields({ studentId: 'recDemoNYFEnFQkia', x: 1 })).toThrow();
    expect(() => walkInToFields({ studentId: 'recDemoNYFEnFQkia', classId: 'recDemoMrGGgLEIUA', date: TODAY, attendanceDetail: 'Regular' }, TODAY)).toThrow();
    expect(walkInNote(TODAY, TODAY)).toBe('Walk-in added on the iPad by a coach on 11/16/26');
    expect(walkInNote('2026-11-12', TODAY)).toBe('Walk-in added on the iPad by a coach on 11/16/26 for 11/12/26');
    expect(walkInToFields({ studentId: 'recDemoNYFEnFQkia', classId: 'recDemoMrGGgLEIUA', date: '2026-11-12' }, TODAY).fldDemovhGHaPsylq).toBe(
      'Walk-in added on the iPad by a coach on 11/16/26 for 11/12/26',
    );
    expect(Object.values(WALKIN)).not.toContain('fldDemoDlyHcBZZkA');
    expect(Object.values(WALKIN)).not.toContain('fldDemokhjzjzRaPH');
    expect(Object.values(WALKIN)).not.toContain('fldDemoQcwuFVMfVf');
    expect(cleanQuery('O’Colmain')).toBe('O’Colmain');
    expect(cleanQuery('a") , 1')).toBeNull();
    expect(studentSearchFormula('bi', { all: true })).toContain('FIND("bi", LOWER({first_name}&""))=1');
    expect(studentSearchFormula('bi', { all: true })).toContain('FIND("bi", LOWER({last_name}&""))=1');
    // Gabe 30 Nov 2026: enrolled? decides; the "active student" tag is no longer a way into the default picker.
    expect(studentSearchFormula('bi', { all: false })).not.toContain('active student');
    expect(studentSearchFormula('bi', { all: false })).toContain('{enrolled?}&"" = "yes"');
    expect(studentSearchFormula('bi', { all: false })).not.toContain('active prospect');
    expect(studentSearchFormula('lin', { all: true, mode: 'starts' })).toContain('FIND("lin", LOWER({first_name}&""))=1');
    expect(studentSearchFormula('lin', { all: true, mode: 'starts' })).not.toContain('FIND("lin", LOWER({student}&""))');
    expect(studentSearchFormula('lin', { all: true, mode: 'contains' })).toContain('FIND("lin", LOWER({student}&""))');
    expect(studentSearchFormula('lin', { all: true, mode: 'contains' })).not.toContain('=1');
    expect(rankStudentPicks([
      { id: 'recA', name: 'Sabina Lee', photo: null, active: true, first: 'Sabina', last: 'Lee' },
      { id: 'recB', name: 'Owen Manuel', photo: null, active: true, first: 'Owen', last: 'Manuel' },
      { id: 'recB', name: 'Owen Manuel', photo: null, active: true, first: 'Owen', last: 'Manuel' },
    ], 'lin').map((p: { id: string }) => p.id)).toEqual(['recB', 'recA']);
  });
});
