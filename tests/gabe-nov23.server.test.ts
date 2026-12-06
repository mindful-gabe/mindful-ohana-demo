// Gabe 23 Nov 2026 (6:47 AM review): LIVE "Error (tap to retry)". The LIVE function log showed three
// "400 PATCH /api/attendance/rec… future_date": a coach changed a mark on a planned date (allowed in the app since
// v1.14.19, after the coach PIN + "Are you sure?") but the server refused every future date, so the change stayed in the
// iPad's queue as an error. Node environment so Request keeps the Origin header; a fake Airtable records every call.
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { addDaysIso } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs script module
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

import { fixturePins } from './jobH.fixture';

// Fixed clock: 23 Nov 2026 3:00 PM HST (01:00Z on the 24th). Runtime-generated fixture PINs (no PIN literals).
const NOW = Date.parse('2026-11-24T01:00:00Z');
const TODAY = '2026-11-23';
const SOON = 'recDemotqToCNTNpl';
const FAR = 'recDemocWkfPPyFUz';
const D31 = 'recDemoDuxVxvyKNh';
const D32 = 'recDemoVJMWudAyig';
const TOMORROW = 'recDemopAAiXnvRkq';
const TODAYROW = 'recDemoRWluMXfUsr';

describe('Gabe 23 Nov + Gemini H1: a coach can change a mark on a planned date, with the coach session', () => {
  const [studioPin, coachPin] = fixturePins(2);
  const env = {
    AIRTABLE_PAT: 'patFAKEunitTest001.' + 'a'.repeat(64),
    SESSION_SECRET: 's'.repeat(48),
    MIMA_STUDIO_PIN_HASH: hashPin(studioPin),
    MIMA_COACH_PIN_HASH: hashPin(coachPin),
    MIMA_LOCAL_HARNESS: '1',
    AIRTABLE_PROFILE: 'test',
  };
  const setup = (nowMs = NOW) => {
    const cfg = loadSecureConfig(env);
    const row = (id: string, date: string) => ({ id, fields: { fldDemoGnUMhzyagw: date, fldDemoFUVCIYeraR: ['Kai Meadow'], fldDemotvAQmBPRvs: ['#01_Mon_3pm'], fldDemorSfWeITcDx: 'Student' } });
    const fake = createFakeAirtable(cfg, {
      records: [
        row(SOON, addDaysIso(TODAY, 7)), row(FAR, addDaysIso(TODAY, 60)), row(D31, addDaysIso(TODAY, 31)), row(D32, addDaysIso(TODAY, 32)),
        row(TOMORROW, addDaysIso(TODAY, 1)), row(TODAYROW, TODAY),
      ],
    });
    const client = createAirtableClient(cfg, { fetchImpl: fake.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
    const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => nowMs });
    const device = signSession({ role: 'device', gymId: cfg.gymId, now: nowMs }, env.SESSION_SECRET).token;
    const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: nowMs }, env.SESSION_SECRET).token;
    const req = (p: string, body: unknown, opts: { coach?: boolean } = {}) =>
      h(new Request('http://x.test' + p, {
        method: 'PATCH',
        headers: { Origin: 'http://x.test', 'Content-Type': 'application/json', Authorization: `Bearer ${device}`, ...(opts.coach ? { 'X-Coach-Token': coach } : {}) },
        body: JSON.stringify(body),
      }), { ip: '1.1.1.1' });
    const patches = () => fake.calls.filter((c: { method: string }) => c.method === 'PATCH');
    return { req, patches, h, device, coach };
  };

  it('a planned date a week ahead is saved with the coach session', async () => {
    const { req, patches } = setup();
    const r = await req(`/api/attendance/${SOON}`, { absent: true }, { coach: true });
    expect(r.status).toBe(200);
    expect(patches()).toHaveLength(1);
  });

  it('a planned date with only the iPad session is refused (no_coach_session) and nothing is written', async () => {
    const { req, patches } = setup();
    const r = await req(`/api/attendance/${SOON}`, { absent: true });
    expect(r.status).toBe(403);
    expect(JSON.stringify(await r.json())).toContain('no_coach_session');
    expect(patches()).toHaveLength(0);
  });

  it('+31 days is allowed with the coach session; +32 is refused with future_date', async () => {
    const { req, patches } = setup();
    expect((await req(`/api/attendance/${D31}`, { present: true }, { coach: true })).status).toBe(200);
    expect(patches()).toHaveLength(1);
    const r32 = await req(`/api/attendance/${D32}`, { present: true }, { coach: true });
    expect(r32.status).toBe(400);
    expect(JSON.stringify(await r32.json())).toContain('future_date');
    expect((await req(`/api/attendance/${FAR}`, { present: true }, { coach: true })).status).toBe(400);
    expect(patches()).toHaveLength(1);
  });

  it('Hawaii midnight: at 11:59 PM HST tomorrow is still a planned date; at 12:01 AM HST it is today', async () => {
    // 2026-11-24 09:59Z = 23 Nov 11:59 PM HST; 10:01Z = 24 Nov 12:01 AM HST.
    const before = setup(Date.parse('2026-11-24T09:59:00Z'));
    expect((await before.req(`/api/attendance/${TOMORROW}`, { present: true })).status).toBe(403);
    expect(before.patches()).toHaveLength(0);
    const after = setup(Date.parse('2026-11-24T10:01:00Z'));
    expect((await after.req(`/api/attendance/${TOMORROW}`, { present: true })).status).toBe(200);
    // ... and the +31 limit moves with the HST date: 24 Dec is +31 from 23 Nov only after midnight HST... before it, +32.
    const d32before = setup(Date.parse('2026-11-24T09:59:00Z'));
    expect((await d32before.req(`/api/attendance/${D32}`, { present: true }, { coach: true })).status).toBe(400);
    const d32after = setup(Date.parse('2026-11-24T10:01:00Z'));
    expect((await d32after.req(`/api/attendance/${D32}`, { present: true }, { coach: true })).status).toBe(200);
  });

  it('today is unchanged: one tap on the iPad session', async () => {
    const { req } = setup();
    expect((await req(`/api/attendance/${TODAYROW}`, { present: true })).status).toBe(200);
  });

  it('hiding a row on a planned date is still refused (only marks changed)', async () => {
    const { h, device, coach, patches } = setup();
    const r = await h(new Request(`http://x.test/api/attendance/${SOON}/hide`, { method: 'PATCH', headers: { Origin: 'http://x.test', 'Content-Type': 'application/json', Authorization: `Bearer ${device}`, 'X-Coach-Token': coach }, body: JSON.stringify({ attendanceDetail: 'Hidden by Coach' }) }), { ip: '1.1.1.1' });
    expect(r.status).toBe(400);
    expect(patches()).toHaveLength(0);
  });
});

// Gabe 23 Nov 2026: "I thought I had much more than 78 students". LIVE (read 23 Nov, 7:05 AM HST): 78 active memberships,
// each linked to exactly one student (78 students), and 105 students with enrolled? = yes. The billing read now carries
// enrolled so Admin can show both numbers and list only active students.
describe('Gabe 23 Nov: the billing read carries each student\'s enrolled flag', () => {
  it('billing() returns enrolled true/false from Students."enrolled?" (one Students scan)', async () => {
    const { createAdminData } = await import('../netlify/functions/admin-app');
    // @ts-expect-error plain .mjs server module
    const { SF } = await import('../server/mapping.mjs');
    // @ts-expect-error plain .mjs server module
    const { BM } = await import('../server/memberships.mjs');
    const page = (records: unknown[]) => Promise.resolve({ records, complete: true });
    const adminStudents = vi.fn((fields: string[]) => {
      expect(fields).toContain(SF.enrolled);
      return page([
        { id: 'recSTUa', fields: { [SF.name]: 'Kid A', [SF.enrolled]: 'yes' } },
        { id: 'recSTUb', fields: { [SF.name]: 'Kid B', [SF.enrolled]: 'no' } },
        { id: 'recSTUc', fields: { [SF.name]: '"Children" Victor' } },
      ]);
    });
    const client = {
      adminStudents,
      adminMemberships: () => page([{ id: 'recBMa', fields: { [BM.name]: 'A plan', [BM.status]: 'Active', [BM.members]: ['recSTUa'] } }]),
      adminClasses: () => page([]),
      adminEnrollmentRecords: () => Promise.resolve([]),
    };
    const out = await createAdminData(client as never, 'fixture-absent').billing();
    expect(adminStudents).toHaveBeenCalledTimes(1);
    const by = Object.fromEntries(out.students.map((s) => [s.name, s]));
    expect(by['Kid A']).toMatchObject({ enrolled: true });
    expect(by['Kid B']).toMatchObject({ enrolled: false });
    expect(by['"Children" Victor']).toMatchObject({ enrolled: false });
  });
});
