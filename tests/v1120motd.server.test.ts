// v1.12.0 (Gabe t268u): Move of the Day server route. Pending store only: NO Airtable write; coach session to mark.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const NOW = Date.parse('2026-11-18T20:00:00Z');
const ROW = 'recDemoXmUWCwxgEj';
const ROWS = [{ id: ROW, fields: { fldDemoGnUMhzyagw: '2026-11-18', fldDemoRJZCnyniBR: true } }];

function setup() {
  const e = { AIRTABLE_PAT: 'patFAKEunitTestMOTD.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test' };
  const cfg = loadSecureConfig(e);
  const fake = createFakeAirtable(cfg, { records: structuredClone(ROWS) });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch });
  const store = memoryStore();
  const h = createSecureHandler(cfg, { client, store, now: () => NOW });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  const call = (path: string, coach?: string, method = 'GET', body?: unknown, device = true) =>
    h(
      new Request(`http://x.test${path}`, {
        method,
        headers: { Origin: 'http://x.test', ...(device ? { Authorization: `Bearer ${tok('device')}` } : {}), ...(coach ? { 'X-Coach-Token': coach } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }),
      { ip: '4.4.4.4' },
    );
  return { call, tok, fake };
}

describe('v1.12.0 Move of the Day (pending store)', () => {
  it('needs the iPad session to read and a coach session to mark; checks the row date; never writes Airtable', async () => {
    const s = setup();
    expect((await s.call('/api/move-of-day?date=2026-11-18', undefined, 'GET', undefined, false)).status).toBe(401);
    const r0 = await (await s.call('/api/move-of-day?date=2026-11-18')).json();
    expect(r0).toEqual({ date: '2026-11-18', rowIds: [], claimed: [], pending: true }); // v1.14.7: + student claims
    expect((await s.call('/api/move-of-day?date=bad')).status).toBe(400);
    const body = { rowId: ROW, date: '2026-11-18', on: true };
    expect((await s.call('/api/move-of-day', undefined, 'POST', body)).status).toBe(403);
    expect((await s.call('/api/move-of-day', s.tok('coach'), 'POST', { ...body, date: '2026-11-17' })).status).toBe(409);
    expect((await s.call('/api/move-of-day', s.tok('coach'), 'POST', { ...body, attendance_code: 'x' })).status).toBe(400);
    expect((await s.call('/api/move-of-day', s.tok('coach'), 'POST', { ...body, rowId: 'recDemoVkADFEgQMj' })).status).toBe(404);
    const r1 = await (await s.call('/api/move-of-day', s.tok('coach'), 'POST', body)).json();
    expect(r1.rowIds).toEqual([ROW]);
    expect((await (await s.call('/api/move-of-day?date=2026-11-18')).json()).rowIds).toEqual([ROW]);
    const r2 = await (await s.call('/api/move-of-day', s.tok('admin'), 'POST', { ...body, on: false })).json();
    expect(r2.rowIds).toEqual([]);
    expect(s.fake.calls.filter((c: { method: string }) => c.method !== 'GET')).toEqual([]);
  });
});
