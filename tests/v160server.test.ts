// v1.6.0 (Gabe, 16 Nov 2026): coach "Hide from roster" on the Netlify function. Node environment
// (no happy-dom) so Request keeps the Origin header. A fake Airtable records every upstream call.
import { describe, expect, it } from 'vitest';
import { COACH_HIDE_DETAIL } from '../src/domain/hideRow';
import { isHiddenDetail } from '../src/domain/attendanceDetail';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { hideToFields, HIDE_DETAIL, DETAIL_FIELD, recordToRow } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs script module
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

describe('v1.6.0 Hide from roster: server allowlist', () => {
  const env = {
    AIRTABLE_PAT: 'patFAKEunitTest001.' + 'a'.repeat(64),
    SESSION_SECRET: 's'.repeat(48),
    MIMA_STUDIO_PIN_HASH: hashPin('4321'),
    MIMA_COACH_PIN_HASH: hashPin('5555'),
    MIMA_LOCAL_HARNESS: '1',
    AIRTABLE_PROFILE: 'test',
  };
  const setup = () => {
    const cfg = loadSecureConfig(env);
    const fake = createFakeAirtable(cfg);
    const client = createAirtableClient(cfg, { fetchImpl: fake.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
    const h = createSecureHandler(cfg, { client, store: memoryStore() });
    const device = signSession({ role: 'device', gymId: cfg.gymId }, env.SESSION_SECRET).token;
    const coach = signSession({ role: 'coach', gymId: cfg.gymId }, env.SESSION_SECRET).token;
    const req = (p: string, body: unknown, headers: Record<string, string> = {}) =>
      h(new Request('http://x.test' + p, { method: 'PATCH', headers: { Origin: 'http://x.test', 'Content-Type': 'application/json', Authorization: `Bearer ${device}`, ...headers }, body: JSON.stringify(body) }), { ip: '1.1.1.1' });
    return { fake, req, device, coach };
  };
  const ID = 'recDemoRWluMXfUsr';

  it('the hidden value is one the roster already filters out', () => {
    expect(HIDE_DETAIL).toBe(COACH_HIDE_DETAIL);
    expect(isHiddenDetail(COACH_HIDE_DETAIL)).toBe(true);
    // v1.6.1: dedicated option; the old Zapier Misfire rows stay hidden too
    expect(HIDE_DETAIL).toBe('Hidden by Coach');
    expect(isHiddenDetail('Zapier Misfire')).toBe(true);
    expect(() => hideToFields({ attendanceDetail: 'Zapier Misfire' })).toThrow();
  });

  it('v1.6.1 the roster row carries the Zapier name (student_name_as_text_field), read-only', () => {
    const r = recordToRow(
      { id: 'recDemoRWluMXfUsr', fields: { fldDemoFUVCIYeraR: ['Finn Rowan'], fldDemoQcwuFVMfVf: 'Andrea Andrea (Mom is Andrea)' } },
      { gymId: 'mima', date: '2026-11-16', isTestBase: true },
    );
    expect(r.studentName).toBe('Finn Rowan');
    expect(r.zapierName).toBe('Andrea Andrea (Mom is Andrea)');
  });

  it('with a coach session: writes ONLY attendance_detail = hidden value', async () => {
    const { fake, req, coach } = setup();
    const r = await req(`/api/attendance/${ID}/hide`, { attendanceDetail: HIDE_DETAIL }, { 'X-Coach-Token': coach });
    expect(r.status).toBe(200);
    const patches = fake.calls.filter((c: { method: string }) => c.method === 'PATCH');
    expect(patches).toHaveLength(1);
    expect(patches[0].body.fields).toEqual({ [DETAIL_FIELD]: HIDE_DETAIL });
    expect(patches[0].body.typecast).toBe(false);
  });

  it('refused: no coach session, the iPad session as coach token, other values, extra fields', async () => {
    const { fake, req, coach, device } = setup();
    expect((await req(`/api/attendance/${ID}/hide`, { attendanceDetail: HIDE_DETAIL })).status).toBe(403);
    expect((await req(`/api/attendance/${ID}/hide`, { attendanceDetail: HIDE_DETAIL }, { 'X-Coach-Token': device })).status).toBe(403);
    expect((await req(`/api/attendance/${ID}/hide`, { attendanceDetail: 'Regular' }, { 'X-Coach-Token': coach })).status).toBe(403);
    expect((await req(`/api/attendance/${ID}/hide`, { attendanceDetail: HIDE_DETAIL, present: true }, { 'X-Coach-Token': coach })).status).toBe(403);
    expect((await req(`/api/attendance/${ID}/hide`, { attendance_code: 'x' }, { 'X-Coach-Token': coach })).status).toBe(403);
    // the present/absent route still refuses attendance_detail
    expect((await req(`/api/attendance/${ID}`, { attendanceDetail: HIDE_DETAIL }, { 'X-Coach-Token': coach })).status).toBe(403);
    expect(fake.calls.filter((c: { method: string }) => c.method === 'PATCH')).toHaveLength(0);
    expect(() => hideToFields({ attendanceDetail: 'Chose Not To Enroll' })).toThrow();
  });

  it('present/absent writes are unchanged', async () => {
    const { fake, req } = setup();
    expect((await req(`/api/attendance/${ID}`, { present: true })).status).toBe(200);
    const p = fake.calls.filter((c: { method: string }) => c.method === 'PATCH')[0];
    expect(Object.keys(p.body.fields).sort()).toEqual(['fldDemoRJZCnyniBR', 'fldDemokyOGSvrdpy'].sort());
  });
});

