// v1.10.10 (Gabe t259u): Office > Passwords & PINs. Admin session + current Admin PIN re-typed; hashes in Blobs only.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { adminPinsEnabled, checkNewPin, OVERRIDE_KEY, AUDIT_KEY } from '../server/adminPins.mjs';

const NOW = Date.parse('2026-11-19T00:45:00Z');
// Made-up test PINs only.
const STUDIO = '4719';
const COACH = '5826';
const ADMIN = '739182';

function setup(env: Record<string, string> = {}, profile = 'test') {
  const e = { AIRTABLE_PAT: 'patFAKEunitTest1109.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin(STUDIO), MIMA_COACH_PIN_HASH: hashPin(COACH), MIMA_ADMIN_PIN_HASH: hashPin(ADMIN), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...env };
  const cfg = loadSecureConfig(e);
  const store = memoryStore();
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { store, now: () => NOW, log: (l: string) => logs.push(l) });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  const req = (path: string, { coach, method = 'GET', body, ip = '4.4.4.4' }: { coach?: string; method?: string; body?: unknown; ip?: string } = {}) =>
    h(
      new Request(`http://x.test${path}`, {
        method,
        headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(coach ? { 'X-Coach-Token': coach } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }),
      { ip },
    );
  const auth = async (role: string, pin: string, ip = '9.9.9.9') => {
    // v1.14.38 (review R1): the Coach / Admin dialogs need an unlocked device (a device session)
    const r = await h(new Request('http://x.test/api/auth', { method: 'POST', headers: { Origin: 'http://x.test', 'Content-Type': 'application/json', ...(role === 'studio' ? {} : { Authorization: `Bearer ${tok('device')}` }) }, body: JSON.stringify({ role, pin }) }), { ip });
    return { status: r.status, role: r.status === 200 ? (await r.json()).role : null };
  };
  const change = (body: Record<string, unknown>, ip?: string) => req('/api/admin/pins', { coach: tok('admin'), method: 'POST', body, ip });
  return { req, tok, auth, change, store, logs };
}

describe('v1.10.10 server: Office > Passwords & PINs', () => {
  it('flag: on unless MIMA_ADMIN_PINS=0, on TEST and (v1.11.2) LIVE; LIVE with Office off is PINs-only', async () => {
    expect(adminPinsEnabled({}, 'test')).toBe(true);
    expect(adminPinsEnabled({ MIMA_ADMIN_PINS: '0' }, 'test')).toBe(false);
    expect(adminPinsEnabled({}, 'production')).toBe(true);
    expect(adminPinsEnabled({ MIMA_ADMIN_PINS: '0' }, 'production')).toBe(false);
    expect(adminPinsEnabled({ MIMA_ADMIN_PINS: '1' }, 'production')).toBe(true);
    const s = setup();
    expect((await (await s.req('/api/office/status')).json()).adminPins).toBe(true);
    const p = setup({ MIMA_ADMIN_PINS: '0' }, 'production');
    expect((await (await p.req('/api/office/status')).json()).adminPins).toBe(false);
    expect((await p.req('/api/admin/pins', { coach: p.tok('admin') })).status).toBe(404);
    const live = setup({ MIMA_OFFICE: '0', MIMA_RETENTION: '0', MIMA_LOST_FOUND: '0', MIMA_COACH_PROMOTIONS: '0' }, 'production'); // Office turned off: PINs-only (v1.14.18: Office is on by default)
    const st = await (await live.req('/api/office/status')).json();
    expect(st).toMatchObject({ enabled: false, adminPins: true, pinsOnly: true, writes: false, retention: false, lostFound: false, promotions: false });
    expect((await live.req('/api/admin/pins', { coach: live.tok('admin') })).status).toBe(200);
    expect((await live.req('/api/admin/pins', { coach: live.tok('coach') })).status).toBe(403);
    expect((await live.req('/api/office/today', { coach: live.tok('admin') })).status).toBe(404); // the rest of Office stays off
  });
  it('needs an Admin session: none or coach -> 403; GET returns no PINs or hashes', async () => {
    const s = setup();
    expect((await s.req('/api/admin/pins')).status).toBe(403);
    expect((await s.req('/api/admin/pins', { coach: s.tok('coach') })).status).toBe(403);
    expect((await s.req('/api/admin/pins?x=1', { coach: s.tok('admin') })).status).toBe(400);
    const r = await s.req('/api/admin/pins', { coach: s.tok('admin') });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.pins.map((p: { target: string; source: string }) => `${p.target}:${p.source}`)).toEqual(['studio:setup', 'coach:setup', 'admin:setup']);
    expect(JSON.stringify(j)).not.toMatch(/scrypt|4719|5826|739182/);
  });
  it('changes the studio passcode: new one signs in, old one is refused; audit has no PIN', async () => {
    const s = setup();
    const r = await s.change({ action: 'set', target: 'studio', currentAdminPin: ADMIN, newPin: '2468', confirmPin: '2468' });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ ok: true, target: 'studio', warnings: [] });
    expect(j.pins[0]).toMatchObject({ target: 'studio', source: 'app', changedAt: NOW });
    expect(await s.auth('studio', '2468')).toEqual({ status: 200, role: 'device' });
    expect((await s.auth('studio', STUDIO)).status).toBe(401);
    const audit = await s.store.get(AUDIT_KEY);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'set', target: 'studio', by: 'admin' });
    expect(audit[0].ip).toMatch(/^[0-9a-f]{8}$/);
    const all = JSON.stringify([audit, s.logs, j]);
    expect(all).not.toContain('2468');
    expect(all).not.toContain('4.4.4.4');
    expect(s.logs.some((l) => l.includes('POST /api/admin/pins set studio'))).toBe(true);
    // stored as a salted scrypt hash, never plain
    const o = await s.store.get(OVERRIDE_KEY);
    expect(o.studio.hash).toMatch(/^scrypt:/);
  });
  it('wrong current Admin PIN -> 422 (not 401, which would sign the iPad out), counts toward lockout, nothing changes', async () => {
    const s = setup();
    const r = await s.change({ action: 'set', target: 'coach', currentAdminPin: '000001', newPin: '8642', confirmPin: '8642' });
    expect(r.status).toBe(422);
    expect((await r.json()).error).toBe('wrong_admin');
    expect(await s.store.get(OVERRIDE_KEY)).toBeNull();
    for (let i = 0; i < 4; i++) await s.change({ action: 'set', target: 'coach', currentAdminPin: '000001', newPin: '8642', confirmPin: '8642' });
    // 5 wrong -> this IP is locked out, even with the right Admin PIN
    expect((await s.change({ action: 'set', target: 'coach', currentAdminPin: ADMIN, newPin: '8642', confirmPin: '8642' })).status).toBe(429);
    // another device is fine
    expect((await s.change({ action: 'set', target: 'coach', currentAdminPin: ADMIN, newPin: '8642', confirmPin: '8642' }, '5.5.5.5')).status).toBe(200);
  });
  it('validation: format, mismatch, too simple, same as now, studio may not equal the Admin PIN', async () => {
    expect(checkNewPin('studio', '12', '12')).toBe('bad_format');
    expect(checkNewPin('admin', '2468', '2468')).toBe('bad_format');
    expect(checkNewPin('studio', '2468', '2469')).toBe('mismatch');
    expect(checkNewPin('studio', '1111', '1111')).toBe('too_simple');
    expect(checkNewPin('coach', '1234', '1234')).toBe('too_simple');
    expect(checkNewPin('nope', '2468', '2468')).toBe('bad_target');
    const s = setup();
    const same = await s.change({ action: 'set', target: 'studio', currentAdminPin: ADMIN, newPin: STUDIO, confirmPin: STUDIO });
    expect((await same.json()).error).toBe('same_as_now');
    const clash = await s.change({ action: 'set', target: 'studio', currentAdminPin: ADMIN, newPin: ADMIN, confirmPin: ADMIN });
    expect((await clash.json()).error).toBe('admin_clash');
  });
  it('studio == coach is allowed but warned', async () => {
    const s = setup();
    const j = await (await s.change({ action: 'set', target: 'studio', currentAdminPin: ADMIN, newPin: COACH, confirmPin: COACH })).json();
    expect(j.warnings).toEqual(['same_as_coach']);
    expect(await s.auth('coach', COACH)).toEqual({ status: 200, role: 'coach' });
  });
  it('changing the Admin PIN: the new one is needed next time; reset goes back to the setup value', async () => {
    const s = setup();
    expect((await s.change({ action: 'set', target: 'admin', currentAdminPin: ADMIN, newPin: '135792', confirmPin: '135792' })).status).toBe(200);
    expect((await s.auth('admin', ADMIN)).status).toBe(401);
    expect(await s.auth('admin', '135792', '8.8.8.8')).toEqual({ status: 200, role: 'admin' });
    // the old Admin PIN no longer confirms changes
    expect((await s.change({ action: 'reset', target: 'admin', currentAdminPin: ADMIN })).status).toBe(422);
    const r = await s.change({ action: 'reset', target: 'admin', currentAdminPin: '135792' });
    expect(r.status).toBe(200);
    expect((await r.json()).pins[2].source).toBe('setup');
    expect(await s.auth('admin', ADMIN, '7.7.7.7')).toEqual({ status: 200, role: 'admin' });
  });
  it('env PINs keep working when the feature is off (no override read)', async () => {
    const s = setup({ MIMA_ADMIN_PINS: '0' });
    await s.store.set(OVERRIDE_KEY, { studio: { hash: hashPin('2468'), at: NOW } });
    expect(await s.auth('studio', STUDIO)).toEqual({ status: 200, role: 'device' });
    expect((await s.auth('studio', '2468')).status).toBe(401);
  });
});
