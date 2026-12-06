// v1.14.126 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): contractor app part 3, time off. A coach writes their OWN dates + note with
// their personal passcode; the Admin session sees everyone's upcoming time off. A written note only. Made-up PINs and names only.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID, PROFILES } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { createContractorTimeOff, TIMEOFF_KEY_PREFIX } from '../server/contractorTimeOff.mjs';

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

describe('time-off store (unit)', () => {
  it('saves own dates + note; refuses past, reversed, too long or extra fields; withdraw keeps the note', async () => {
    const mem = new Map<string, unknown>();
    const store = { get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: unknown) => void mem.set(k, v) };
    let n = 0;
    const to = createContractorTimeOff({ store, today: () => '2026-11-28', now: () => T0, newId: () => `to_test${String(++n).padStart(6, '0')}` });
    const ok = await to.write('milo', { from: '2026-12-20', to: '2026-12-27', note: '  family   trip  ' });
    expect(ok.status).toBe(200);
    expect(ok.body.items[0]).toMatchObject({ from: '2026-12-20', to: '2026-12-27', note: 'family trip', withdrawnAt: null });
    for (const bad of [{ from: '2026-11-20', to: '2026-11-21' }, { from: '2026-12-27', to: '2026-12-20' }, { from: '2026-12-01', to: '2027-06-01' }, { from: '2026-12-01', to: '2026-12-02', phone: '8085550100' }, { from: '2026-13-01', to: '2026-13-02' }, null]) {
      expect((await to.write('milo', bad)).status).toBe(400);
    }
    expect(JSON.stringify([...mem.values()])).not.toMatch(/8085550100/);
    const id = ok.body.items[0].id;
    const w = await to.write('milo', { id, withdraw: true });
    expect(w.body.items[0].withdrawnAt).toBeTruthy();
    expect((await to.write('milo', { id: 'to_nope00000000', withdraw: true })).status).toBe(404);
    expect([...mem.keys()]).toEqual([TIMEOFF_KEY_PREFIX + 'milo']);
    await to.write('thea', { from: '2026-12-05', to: '2026-12-05' });
    const all = await to.upcoming([{ key: 'milo', first: 'Milo' }, { key: 'thea', first: 'Thea' }]);
    expect(all.items.map((x: { label: string; from: string }) => [x.label, x.from])).toEqual([['Thea', '2026-12-05']]); // withdrawn left out
  });
});

describe('time-off routes', () => {
  it('personal passcode for your own notes; Admin sees everyone; flag off = 404', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    expect((await s.req('/api/contractor/timeoff')).status).toBe(403);
    const milo = await signIn(s, 'milo', '2468');
    const saved = await s.req('/api/contractor/timeoff', { method: 'POST', personal: milo, body: { from: '2026-12-20', to: '2026-12-22', note: 'trip' } });
    expect(saved.status).toBe(200);
    expect(saved.json.items).toHaveLength(1);
    expect((await s.req('/api/contractor/timeoff', { method: 'POST', personal: milo, body: { from: '2026-11-01', to: '2026-11-02' } })).json.error).toBe('bad_dates');
    expect((await s.req('/api/contractor/timeoff/all')).status).toBe(403);
    const all = await s.req('/api/contractor/timeoff/all', { coach: s.tok('admin') });
    expect(all.json.items).toEqual([expect.objectContaining({ label: 'Milo', from: '2026-12-20', to: '2026-12-22', note: 'trip' })]);
    const live = setup({ AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE_BASE_ID });
    await addCoach(live, 'milo', 'Milo', '2468');
    const e2 = await signIn(live, 'milo', '2468');
    expect((await live.req('/api/contractor/timeoff', { personal: e2 })).status).toBe(404);
    expect((await live.req('/api/contractor/timeoff/all', { coach: live.tok('admin') })).status).toBe(404);
  });
});
