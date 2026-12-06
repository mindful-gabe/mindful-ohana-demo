// v1.14.35 (Gabe 22 Nov 2026, 3:10 PM, item 9): "Only Gabe's and Renee's PINs may open Admin and Office (server-enforced, not just
// hidden in the UI). Milo, Thea and any other coach get attendance only." Throwaway PINs; fake Airtable.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession, verifySession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';
import { adminPeopleList, canOpenAdmin, ADMIN_LIMITED_TEXT } from '../server/adminAccess.mjs';

const NOW = Date.parse('2026-11-23T03:00:00Z');
const SECRET = 's'.repeat(48);
const ADMIN = '9753';
const PEOPLE = 'gabe:Head Coach:Gabe,renee:Office:Renee,milo:Coach:Milo,thea:Assistant Coach:Thea';
function setup(extra: Record<string, string> = {}, personal = true) {
  const env: Record<string, string> = {
    AIRTABLE_PAT: 'patFAKEunitTestADM.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'),
    MIMA_ADMIN_PIN_HASH: hashPin(ADMIN), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production', MIMA_ADMIN_PINS: '1',
    ...(personal ? { MIMA_REVIEWERS: PEOPLE, MIMA_REVIEWER_GABE_PIN_HASH: hashPin('6281'), MIMA_REVIEWER_RENEE_PIN_HASH: hashPin('7394'), MIMA_REVIEWER_MILO_PIN_HASH: hashPin('5917'), MIMA_REVIEWER_THEA_PIN_HASH: hashPin('4062') } : { MIMA_REVIEWERS: 'none:Coach:None' }),
    ...extra,
  };
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg, { records: [] });
  const h = createSecureHandler(cfg, { client: createAirtableClient(cfg, { fetchImpl: fake.fetch }), store: memoryStore(), now: () => NOW });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: NOW, ...(sub ? { sub } : {}) }, SECRET).token;
  let n = 0;
  const call = async (method: string, path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await h(new Request(`http://x.test${path}`, { method, headers: { Origin: 'http://x.test', 'Content-Type': 'application/json', 'X-Mima-Device': `device${String(++n).padStart(12, '0')}`, Authorization: `Bearer ${tok('device')}`, ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body) }), { ip: '7.7.7.7' });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const admin = (pin: string, personalOf?: string) => call('POST', '/api/auth', { pin, role: 'admin' }, personalOf ? { 'X-Reviewer-Token': tok('reviewer', personalOf) } : {});
  return { call, admin, tok };
}
const subOf = (t: string) => verifySession(t, SECRET, { now: NOW + 1000, gymId: 'mima-honolulu' });

describe('v1.14.35 who may open Admin and Office', () => {
  it('Gabe and Renee by key; MIMA_ADMIN_PEOPLE replaces the list', () => {
    expect(canOpenAdmin({ key: 'gabe' })).toBe(true);
    expect(canOpenAdmin({ key: 'renee' })).toBe(true);
    expect(canOpenAdmin({ key: 'renee_v' })).toBe(true);
    for (const key of ['milo', 'thea', 'sam', 'office']) expect(canOpenAdmin({ key, first: 'Kelly' })).toBe(false); // a name is not enough
    expect(adminPeopleList({ MIMA_ADMIN_PEOPLE: 'gabe, renee_v' })).toEqual(['gabe', 'renee_v']);
    expect(canOpenAdmin({ key: 'renee' }, { MIMA_ADMIN_PEOPLE: 'gabe' })).toBe(false);
    expect(ADMIN_LIMITED_TEXT).toBe('Admin is limited to Gabe and Renee.');
  });
});

describe('v1.14.35 the Admin session (Admin + Office) is server-enforced', () => {
  it('Gabe\'s and Renee\'s own PINs open Admin, named', async () => {
    const s = setup();
    for (const [pin, key] of [['6281', 'gabe'], ['7394', 'renee']]) {
      const r = await s.admin(pin);
      expect(r.status).toBe(200);
      expect(r.body.role).toBe('admin');
      expect(subOf(r.body.token)?.s).toBe(key);
    }
  });
  it('v1.14.38 (R1): Milo\'s and Thea\'s own PINs are just wrong PINs in the Admin dialog (401, counted, no hint)', async () => {
    const s = setup();
    for (const pin of ['5917', '4062']) {
      const r = await s.admin(pin);
      expect(r.status).toBe(401);
      expect(r.body.token).toBeUndefined();
    }
  });
  it('v1.14.38 (R1): every refusal counts toward the lockout; nothing a coach PIN matches resets it', async () => {
    const s = setup();
    const one = { 'X-Mima-Device': 'samedevice00000001' };
    const admin = (pin: string) => s.call('POST', '/api/auth', { pin, role: 'admin' }, one);
    for (let i = 0; i < 2; i++) await admin('0001');
    for (const pin of ['5917', '4062', ADMIN]) expect((await admin(pin)).status).toBe(401); // right PINs, wrong place: counted
    expect((await admin('6281')).status).toBe(429); // 5 counted: even Gabe's own PIN waits now on this device
  });
  it('v1.14.38 (R1): no device session = no PIN check at all', async () => {
    const s = setup();
    const r = await s.call('POST', '/api/auth', { pin: '6281', role: 'admin' }, { Authorization: '' });
    expect(r.status).toBe(401);
  });
  it('the shared Admin PIN works only while Gabe or Renee is signed in on the device', async () => {
    const s = setup();
    expect((await s.admin(ADMIN, 'gabe')).status).toBe(200);
    expect(subOf((await s.admin(ADMIN, 'renee')).body.token)?.s).toBe('renee');
    expect((await s.admin(ADMIN, 'milo')).body.error).toBe('admin_limited');
    expect((await s.admin(ADMIN)).status).toBe(401); // v1.14.38: nobody named = a wrong PIN here (no hint, counted)
  });
  it('the Coach dialog: the Admin PIN still opens Coach Mode for others, never Admin', async () => {
    const s = setup();
    const r = await s.call('POST', '/api/auth', { pin: ADMIN, role: 'coach' });
    expect(r.status).toBe(200);
    expect(r.body.role).toBe('coach');
    const g = await s.call('POST', '/api/auth', { pin: ADMIN, role: 'coach' }, { 'X-Reviewer-Token': s.tok('reviewer', 'gabe') });
    expect(g.body.role).toBe('admin');
  });
  it('Office routes refuse a coach session (Milo): no Admin data, only with an Admin session', async () => {
    const s = setup();
    const dev = { Authorization: `Bearer ${s.tok('device')}` };
    expect((await s.call('GET', '/api/admin/coaches', null, { ...dev, 'X-Coach-Token': s.tok('coach', 'milo') })).status).toBe(403);
    expect((await s.call('GET', '/api/admin/pins', null, { ...dev, 'X-Coach-Token': s.tok('coach', 'milo') })).status).toBe(403);
    const gabe = (await s.admin('6281')).body.token;
    expect((await s.call('GET', '/api/admin/coaches', null, { ...dev, 'X-Coach-Token': gabe })).status).toBe(200);
  });
  it('a site with no personal coach PINs keeps the shared Admin PIN (nobody locked out)', async () => {
    const s = setup({}, false);
    const r = await s.admin(ADMIN);
    expect(r.status).toBe(200);
    expect(r.body.role).toBe('admin');
  });
  it('the Office status tells the app the site\'s list (when set)', async () => {
    const s = setup({ MIMA_ADMIN_PEOPLE: 'gabe,renee' });
    const r = await s.call('GET', '/api/office/status', null, { Authorization: `Bearer ${s.tok('device')}` });
    expect(r.body.adminPeople).toEqual(['gabe', 'renee']);
  });
});
