// v1.13.0 (Gabe t291u item 10): coach ratings route. Netlify Blobs store only (memoryStore here): NO Airtable write;
// iPad session to read, coach/admin session to set; keyed by HST date + class + student; one audit line per change.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const NOW = Date.parse('2026-11-18T20:00:00Z'); // 10:00 AM HST, 18 Nov
const ROW = 'recDemotrSllahxsc';
const ROW2 = 'recDemoPzOOFlSRif';
const ROW_PH = 'recDemoaXMomjYQQL';
const ROW_FUT = 'recDemoaHGARUAZkP';
const ROW_NAME = 'recDemokdPiWiKPSw';
const STU = 'recDemofkFkVYRcVH';
const CLS = 'recDemoylUrXZqeHb';
const F = { date: 'fldDemoGnUMhzyagw', isTest: 'fldDemoRJZCnyniBR', student: 'fldDemoNGvSZjUkeG', classLink: 'fldDemovHFTpZsbKZ' };
const ROWS = [
  { id: ROW, fields: { [F.date]: '2026-11-18', [F.isTest]: true, [F.student]: [STU], [F.classLink]: [CLS] } },
  { id: ROW2, fields: { [F.date]: '2026-11-18', [F.isTest]: true, [F.student]: [STU], [F.classLink]: [CLS] } }, // same student + class
  { id: ROW_PH, fields: { [F.date]: '2026-11-18', [F.isTest]: true, [F.student]: ['recDemoADzdQshCgM'], [F.classLink]: [CLS] } },
  { id: ROW_NAME, fields: { [F.date]: '2026-11-18', [F.isTest]: true, [F.student]: ['recDemoXCibLoWRpA'], fldDemotvAQmBPRvs: ['#01_Mon_3pm'] } }, // no class link
  { id: ROW_FUT, fields: { [F.date]: '2026-11-19', [F.isTest]: true, [F.student]: [STU], [F.classLink]: [CLS] } },
];

function setup() {
  const e = { AIRTABLE_PAT: 'patFAKEunitTestRATE.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test' };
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
  return { call, tok, fake, store };
}

describe('v1.13.0 coach ratings (Blobs store, no Airtable)', () => {
  it('read needs the iPad session; set needs a coach session; validates; stores by date + class + student with an audit line', async () => {
    const s = setup();
    expect((await s.call('/api/ratings?date=2026-11-18', undefined, 'GET', undefined, false)).status).toBe(401);
    // v1.14.7 (Gabe 3:25 PM): performance ratings are coach-only data: the iPad session alone can no longer read them.
    expect((await s.call('/api/ratings?date=2026-11-18')).status).toBe(403);
    expect(await (await s.call('/api/ratings?date=2026-11-18', s.tok('coach'))).json()).toEqual({ date: '2026-11-18', ratings: [], pending: true });
    expect((await s.call('/api/ratings?date=bad', s.tok('coach'))).status).toBe(400);
    const body = { rowId: ROW, date: '2026-11-18', rating: 'excellent' };
    expect((await s.call('/api/ratings', undefined, 'POST', body)).status).toBe(403); // no coach session
    expect((await s.call('/api/ratings', s.tok('device'), 'POST', body)).status).toBe(403); // the iPad session is not a coach session
    expect((await s.call('/api/ratings', s.tok('coach'), 'POST', { ...body, rating: 'great' })).status).toBe(400);
    expect((await s.call('/api/ratings', s.tok('coach'), 'POST', { ...body, attendance_code: 'x' })).status).toBe(400);
    expect((await s.call('/api/ratings', s.tok('coach'), 'POST', { ...body, date: '2026-11-17' })).status).toBe(409);
    expect((await s.call('/api/ratings', s.tok('coach'), 'POST', { ...body, rowId: 'recDemoVkADFEgQMj' })).status).toBe(404);
    expect((await s.call('/api/ratings', s.tok('coach'), 'POST', { ...body, rowId: ROW_PH })).status).toBe(409); // placeholder student
    expect((await s.call('/api/ratings', s.tok('coach'), 'POST', { ...body, rowId: ROW_FUT, date: '2026-11-19' })).status).toBe(409); // future (HST)

    const r1 = await (await s.call('/api/ratings', s.tok('coach'), 'POST', body)).json();
    expect(r1.ratings).toEqual([{ classId: CLS, studentId: STU, rowId: ROW, rating: 'excellent' }]);
    // keyed by class + student: a second row for the same student in the same class overwrites, not duplicates
    const r2 = await (await s.call('/api/ratings', s.tok('admin'), 'POST', { ...body, rowId: ROW2, rating: 'poor' })).json();
    expect(r2.ratings).toEqual([{ classId: CLS, studentId: STU, rowId: ROW2, rating: 'poor' }]);
    expect((await (await s.call('/api/ratings?date=2026-11-18', s.tok('coach'))).json()).ratings).toHaveLength(1);
    const r3 = await (await s.call('/api/ratings', s.tok('coach'), 'POST', { ...body, rating: null })).json();
    expect(r3.ratings).toEqual([]);

    // no class link: the same "class:<name>" key the roster uses (server/mapping.mjs)
    const r4 = await (await s.call('/api/ratings', s.tok('coach'), 'POST', { rowId: ROW_NAME, date: '2026-11-18', rating: 'excellent' })).json();
    expect(r4.ratings).toEqual([{ classId: 'class:#01_Mon_3pm', studentId: 'recDemoXCibLoWRpA', rowId: ROW_NAME, rating: 'excellent' }]);
    await s.call('/api/ratings', s.tok('coach'), 'POST', { rowId: ROW_NAME, date: '2026-11-18', rating: null });
    const stored = await s.store.get('rating:2026-11-18');
    expect(stored).toEqual({});
    const log = await s.store.get('ratinglog:2026-11-18');
    expect(log.map((l: { rating: string | null; prev: string | null; by: string }) => [l.rating, l.prev, l.by])).toEqual([
      ['excellent', null, 'coach session'],
      ['poor', 'excellent', 'admin session'],
      [null, 'poor', 'coach session'],
      ['excellent', null, 'coach session'],
      [null, 'excellent', 'coach session'],
    ]);
    expect(JSON.stringify(log)).not.toMatch(/name|phone|attendance_code/i);
    // Airtable: reads only
    expect(s.fake.calls.filter((c: { method: string }) => c.method !== 'GET')).toEqual([]);
  });
});
