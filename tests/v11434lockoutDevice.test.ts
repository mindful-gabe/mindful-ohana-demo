// v1.14.34 (Gabe 22 Nov 2:22 PM, item 7): the lockout also showed in a fresh Guest/Incognito window: it was counted per IP on
// the server, and every iPad on the studio wifi shares one IP, so one device locked out the whole studio. Now it counts per
// DEVICE (X-Mima-Device, a random id per browser); per-wifi (30 in 15 min) and global (100 in 15 min) brakes stay against attacks.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, LOCKOUT, lockId } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const NOW = Date.parse('2026-11-23T02:00:00Z');
const dev = (n: number) => `device${String(n).padStart(12, '0')}`;
function setup() {
  const env = {
    AIRTABLE_PAT: 'patFAKEunitTestDEV.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'),
    MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production', MIMA_REVIEWERS: 'gabe:Head Coach:Gabe', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('gabe'),
  };
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg, { records: [] });
  let t = NOW;
  const h = createSecureHandler(cfg, { client: createAirtableClient(cfg, { fetchImpl: fake.fetch }), store: memoryStore(), now: () => t });
  const studio = async (pin: string, device?: string, ip = '9.9.9.9') => {
    const headers: Record<string, string> = { Origin: 'http://x.test', 'Content-Type': 'application/json', ...(device ? { 'X-Mima-Device': device } : {}) };
    const res = await h(new Request('http://x.test/api/auth', { method: 'POST', headers, body: JSON.stringify({ pin, role: 'studio' }) }), { ip });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { studio, advance: (ms: number) => (t += ms) };
}

describe('v1.14.34 lockout per device, not per studio', () => {
  it('lockId: "ip#device" only for a well-formed device id', () => {
    expect(lockId('1.2.3.4', dev(1))).toBe(`1.2.3.4#${dev(1)}`);
    expect(lockId('1.2.3.4', 'short')).toBe('1.2.3.4');
    expect(lockId('1.2.3.4', 'bad id with spaces!!')).toBe('1.2.3.4');
    expect(lockId('1.2.3.4', null)).toBe('1.2.3.4');
  });
  it('one iPad locked out (5 wrong); another iPad on the same wifi still signs in', async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) expect((await s.studio('0000', dev(1))).status).toBe(401);
    const locked = await s.studio('4321', dev(1));
    expect(locked.status).toBe(429);
    expect(locked.body).toMatchObject({ scope: 'device', retryAfterSec: 120 });
    expect(locked.body.message).toMatch(/on this device/);
    expect((await s.studio('4321', dev(2))).status).toBe(200); // the rest of the studio is fine
  });
  it('a Guest window (new device id) is not blocked by another device\'s lock', async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) await s.studio('0000', dev(3));
    expect((await s.studio('4321', dev(4))).status).toBe(200);
  });
  it('but new Guest windows can\'t be used to guess forever: 30 wrong from one wifi in 15 minutes pauses that wifi', async () => {
    const s = setup();
    expect(LOCKOUT.ipMaxFails).toBe(30);
    for (let i = 0; i < 30; i++) await s.studio('0000', dev(100 + Math.floor(i / 4))); // 4 tries per "Guest window", never 5
    const r = await s.studio('4321', dev(999));
    expect(r.status).toBe(429);
    expect(r.body.scope).toBe('wifi');
    expect(r.body.message).toMatch(/from this wifi/);
    expect((await s.studio('4321', dev(999), '8.8.8.8')).status).toBe(200); // another wifi is fine
    s.advance(LOCKOUT.ipLockMs + 1);
    expect((await s.studio('4321', dev(999))).status).toBe(200);
  });
  it('a correct login clears that device only, not the wifi count', async () => {
    const s = setup();
    for (let i = 0; i < 4; i++) await s.studio('0000', dev(5));
    expect((await s.studio('4321', dev(5))).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await s.studio('0000', dev(5))).status).toBe(401); // reset: 4 more allowed
  });
  it('an old app with no device id still has its own 5-try limit (per IP), apart from devices that send one', async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) await s.studio('0000');
    expect((await s.studio('4321')).status).toBe(429);
    expect((await s.studio('4321', dev(6))).status).toBe(200);
  });
});
