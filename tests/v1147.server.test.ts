// v1.14.7 (Gabe 20 Nov 2026 3:25 PM): student Move of the Day claims (no PIN), coach-only ratings, the class evaluation store
// and the AI evaluation route. Blobs store only: NO Airtable write.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { cleanPicks } from '../server/aiEvaluation.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const NOW = Date.parse('2026-11-18T20:00:00Z'); // 10 AM HST, 18 Nov
const ROW = 'recDemoXmUWCwxgEj';
const ROW2 = 'recDemoPogVdsXkxV';
const CLS = 'recDemoGGlKzXeyQC';
const ROWS = [
  { id: ROW, fields: { fldDemoGnUMhzyagw: '2026-11-18', fldDemoRJZCnyniBR: true } },
  { id: ROW2, fields: { fldDemoGnUMhzyagw: '2026-11-17', fldDemoRJZCnyniBR: true } },
];

function setup(extra: Record<string, string> = {}) {
  const e = { AIRTABLE_PAT: 'patFAKEunitTestEVAL.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', ...extra };
  const cfg = loadSecureConfig(e);
  const fake = createFakeAirtable(cfg, { records: structuredClone(ROWS) });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch });
  const store = memoryStore();
  const h = createSecureHandler(cfg, { client, store, now: () => NOW, fetchImpl: async () => new Response('{}', { status: 500 }) });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  const call = (path: string, coach?: string, method = 'GET', body?: unknown) =>
    h(
      new Request(`http://x.test${path}`, {
        method,
        headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(coach ? { 'X-Coach-Token': coach } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }),
      { ip: '4.4.4.4' },
    );
  return { call, tok, fake, store };
}

describe('v1.14.7 Move of the Day claims from the locked screen', () => {
  it('a student claims without a PIN; the claim shows; a coach confirms or removes; students cannot remove a confirmed one', async () => {
    const s = setup();
    const claim = { rowId: ROW, date: '2026-11-18', on: true, claim: true };
    const r1 = await (await s.call('/api/move-of-day', undefined, 'POST', claim)).json();
    expect(r1).toMatchObject({ rowIds: [ROW], claimed: [ROW] });
    // the student can take back their own unconfirmed claim
    expect((await (await s.call('/api/move-of-day', undefined, 'POST', { ...claim, on: false })).json()).rowIds).toEqual([]);
    await s.call('/api/move-of-day', undefined, 'POST', claim);
    // a coach confirms: still on, no longer a claim
    const r2 = await (await s.call('/api/move-of-day', s.tok('coach'), 'POST', { rowId: ROW, date: '2026-11-18', on: true })).json();
    expect(r2).toMatchObject({ rowIds: [ROW], claimed: [] });
    // a student cannot remove a coach-confirmed mark
    const r3 = await (await s.call('/api/move-of-day', undefined, 'POST', { ...claim, on: false })).json();
    expect(r3.rowIds).toEqual([ROW]);
    // claims only for today's rows; a non-claim still needs the coach
    expect((await s.call('/api/move-of-day', undefined, 'POST', { rowId: ROW2, date: '2026-11-17', on: true, claim: true })).status).toBe(409);
    expect((await s.call('/api/move-of-day', undefined, 'POST', { rowId: ROW, date: '2026-11-18', on: false })).status).toBe(403);
    expect(s.fake.calls.filter((c: { method: string }) => c.method !== 'GET')).toEqual([]);
  });
});

describe('v1.14.7 performance ratings are coach-only data', () => {
  it('the iPad session alone cannot read them', async () => {
    const s = setup();
    expect((await s.call('/api/ratings?date=2026-11-18')).status).toBe(403);
    expect((await s.call('/api/ratings?date=2026-11-18', s.tok('coach'))).status).toBe(200);
  });
});

describe('v1.14.7 class evaluations (Blobs store)', () => {
  it('coach session to read and save; validates; one entry per class per day; future dates refused; no Airtable write', async () => {
    const s = setup();
    expect((await s.call('/api/evaluations?date=2026-11-18')).status).toBe(403);
    expect(await (await s.call('/api/evaluations?date=2026-11-18', s.tok('coach'))).json()).toEqual({ date: '2026-11-18', evaluations: [] });
    const body = { date: '2026-11-18', classId: CLS, transcript: 'We did the plan. Kai was excellent.', curriculum: { planned: null, status: 'did', note: 'did the plan' } };
    expect((await s.call('/api/evaluations', undefined, 'POST', body)).status).toBe(403);
    expect((await s.call('/api/evaluations', s.tok('coach'), 'POST', { ...body, attendance_code: 'x' })).status).toBe(400);
    expect((await s.call('/api/evaluations', s.tok('coach'), 'POST', { ...body, curriculum: { status: 'great' } })).status).toBe(400);
    expect((await s.call('/api/evaluations', s.tok('coach'), 'POST', { ...body, classId: 'nope' })).status).toBe(400);
    expect((await s.call('/api/evaluations', s.tok('coach'), 'POST', { ...body, date: '2026-11-19' })).status).toBe(409);
    const ok = await (await s.call('/api/evaluations', s.tok('coach'), 'POST', body)).json();
    expect(ok.evaluations).toHaveLength(1);
    expect(ok.evaluations[0]).toMatchObject({ classId: CLS, transcript: body.transcript, curriculum: { status: 'did' } });
    const again = await (await s.call('/api/evaluations', s.tok('coach'), 'POST', { ...body, transcript: 'Changed.' })).json();
    expect(again.evaluations).toHaveLength(1);
    expect(again.evaluations[0].transcript).toBe('Changed.');
    expect(s.fake.calls.filter((c: { method: string }) => c.method !== 'GET')).toEqual([]);
  });
});

describe('v1.14.7 AI class evaluation route', () => {
  const body = { transcript: 'Kai was excellent', students: [{ rowId: ROW, name: 'Kai' }] };
  it('needs a coach; 503 ai_not_configured without the key (the iPad then picks locally)', async () => {
    const s = setup();
    expect((await s.call('/api/ai/evaluation', undefined, 'POST', body)).status).toBe(403);
    const r = await s.call('/api/ai/evaluation', s.tok('coach'), 'POST', body);
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe('ai_not_configured');
    expect((await s.call('/api/ai/evaluation', s.tok('coach'), 'POST', { ...body, phone: '808' })).status).toBe(400);
  });
  it('cleanPicks keeps only the class students and known ratings', () => {
    const out = cleanPicks(
      { transcript: 't', curriculum: { status: 'added', note: 'n' }, ratings: [{ rowId: ROW, rating: 'excellent' }, { rowId: 'recDemotPPxNkDUmO', rating: 'poor' }, { rowId: ROW, rating: 'poor' }, { rowId: ROW2, rating: 'great' }], motd: [ROW, ROW, 'recX'] },
      [{ rowId: ROW }, { rowId: ROW2 }],
    );
    expect(out).toEqual({ transcript: 't', curriculum: { status: 'added', note: 'n' }, ratings: [{ rowId: ROW, rating: 'excellent' }], motd: [ROW] });
  });
});
