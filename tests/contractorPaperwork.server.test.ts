// v1.14.121 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): contractor app part 2, the paperwork checklist. A coach ticks their OWN
// items with their personal passcode; the Admin session sees everyone's ticks. Only done / not-done + date is stored. Made-up
// PINs and names only (same harness as tests/v1130payroll.server.test.ts).
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID, PROFILES } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { createContractorPaperwork, PAPERWORK_ITEMS, PAPERWORK_KEY_PREFIX } from '../server/contractorPaperwork.mjs';

const T0 = Date.parse('2026-11-19T01:00:00Z');
const ADMIN = '739182';
const SECRET = 's'.repeat(48);

function setup(env: Record<string, string> = {}) {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEppw.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_ADMIN_PIN_HASH: hashPin(ADMIN), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', AIRTABLE_BASE_ID: PROFILES.test.baseId, ...env };
  const cfg = loadSecureConfig(e);
  const fetchImpl = async () => { throw new Error('paperwork must not call out'); };
  const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const store = memoryStore();
  const h = createSecureHandler(cfg, { client, store, now: () => T0, fetchImpl: fetchImpl as never, log: () => {} });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: T0, ...(sub ? { sub } : {}) }, SECRET).token;
  const req = async (path: string, o: { method?: string; body?: unknown; coach?: string | null; personal?: string | null } = {}) => {
    const r = await h(new Request(`http://x.test${path}`, { method: o.method || 'GET', headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(o.coach === null ? {} : { 'X-Coach-Token': o.coach ?? tok('coach') }), ...(o.personal ? { 'X-Reviewer-Token': o.personal } : {}), ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }));
    const text = await r.text();
    return { status: r.status, json: text ? JSON.parse(text) : null };
  };
  return { cfg, store, req, tok };
}
async function addCoach(s: ReturnType<typeof setup>, key: string, first: string, pin: string) {
  expect((await s.req('/api/admin/coaches', { method: 'POST', coach: s.tok('admin'), body: { action: 'save', key, first, title: 'Coach', newPin: pin, confirmPin: pin, currentAdminPin: ADMIN } })).status).toBe(200);
}
async function signIn(s: ReturnType<typeof setup>, key: string, pin: string) {
  const r = await s.req('/api/review/auth', { method: 'POST', body: { reviewer: key, pin } });
  expect(r.status).toBe(200);
  return r.json.token as string;
}

describe('paperwork store (unit)', () => {
  it('ticks only known items with done true/false; stores no other data; rejects extra keys', async () => {
    const mem = new Map<string, unknown>();
    const store = { get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: unknown) => void mem.set(k, v) };
    const pw = createContractorPaperwork({ store, today: () => '2026-11-18' });
    expect(PAPERWORK_ITEMS.map((i: { key: string }) => i.key)).toEqual(['w9', 'ge_license', 'payment', 'conduct']);
    expect((await pw.mark('milo', { item: 'w9', done: true }, 'Milo')).body.mine).toEqual({ w9: { done: true, at: '2026-11-18', by: 'Milo' } });
    for (const bad of [{ item: 'w9' }, { item: 'w9', done: 'yes' }, { item: 'ssn', done: true }, { item: 'w9', done: true, tin: '123456789' }, null, []]) {
      expect((await pw.mark('milo', bad, 'Milo')).status).toBe(400);
    }
    expect(JSON.stringify([...mem.values()])).not.toMatch(/123456789/);
    await pw.mark('milo', { item: 'w9', done: false }, 'Milo');
    expect(await pw.mine('milo')).toEqual({});
    expect([...mem.keys()]).toEqual([PAPERWORK_KEY_PREFIX + 'milo']);
    const all = await pw.all([{ key: 'milo', first: 'Milo' }, { key: 'bad key!', first: 'X' }]);
    expect(all.people).toEqual([{ key: 'milo', label: 'Milo', done: {}, missing: ['w9', 'ge_license', 'payment', 'conduct'] }]);
  });
});

describe('paperwork routes', () => {
  it('personal passcode required; each coach sees and ticks only their own list; Admin sees everyone', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    await addCoach(s, 'thea', 'Thea', '1357');
    expect((await s.req('/api/contractor/paperwork')).status).toBe(403); // shared coach session is not enough
    const milo = await signIn(s, 'milo', '2468');
    const kam = await signIn(s, 'thea', '1357');
    const got = await s.req('/api/contractor/paperwork', { personal: milo });
    expect(got.status).toBe(200);
    expect(got.json.mine).toEqual({});
    expect((await s.req('/api/contractor/paperwork', { method: 'POST', personal: milo, body: { item: 'ge_license', done: true } })).json.mine.ge_license).toMatchObject({ done: true, at: '2026-11-18' });
    // a coach can't tick someone else's list: the body has no "who"
    expect((await s.req('/api/contractor/paperwork', { method: 'POST', personal: milo, body: { item: 'w9', done: true, coachKey: 'thea' } })).status).toBe(400);
    expect((await s.req('/api/contractor/paperwork', { personal: kam })).json.mine).toEqual({});
    // Admin overview: admin session only
    expect((await s.req('/api/contractor/paperwork/all')).status).toBe(403);
    const all = await s.req('/api/contractor/paperwork/all', { coach: s.tok('admin') });
    expect(all.status).toBe(200);
    const byKey = Object.fromEntries(all.json.people.map((p: { key: string }) => [p.key, p]));
    expect(byKey.milo.done.ge_license.done).toBe(true);
    expect(byKey.thea.missing).toHaveLength(4);
  });
  it('flag off (LIVE default): 404 everywhere', async () => {
    const s = setup({ AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE_BASE_ID });
    await addCoach(s, 'milo', 'Milo', '2468');
    const milo = await signIn(s, 'milo', '2468');
    expect((await s.req('/api/contractor/paperwork', { personal: milo })).status).toBe(404);
    expect((await s.req('/api/contractor/paperwork', { method: 'POST', personal: milo, body: { item: 'w9', done: true } })).status).toBe(404);
    expect((await s.req('/api/contractor/paperwork/all', { coach: s.tok('admin') })).status).toBe(404);
  });
});
