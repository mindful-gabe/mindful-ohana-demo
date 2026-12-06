// v1.14.27 (Gabe 22 Nov 2026, item 1): LIVE v1.14.26 said "Too many tries. Wait 15 minutes" after CORRECT logins.
// Causes: (a) the app showed that text for EVERY 429, including the per-IP sign-in limit (10 a minute, counting correct
// logins and trusted-device renewals from every iPad on the studio wifi); (b) the lock was 15 minutes and doubled.
// Now: only wrong PINs count, a correct one clears the count, 5 wrong in 5 minutes -> 2 minutes, and the app shows the
// server's real reason and wait. Throwaway PINs; fake Airtable.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, LOCKOUT, IP_LIMIT } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';
import { ApiError } from '../src/api/contract';
import { lockoutMessage } from '../src/api/lockout';
import { createProductionApi } from '../src/api/impl.production';

const NOW = Date.parse('2026-11-23T01:00:00Z');
function setup() {
  const env = {
    AIRTABLE_PAT: 'patFAKEunitTestLOCK.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'),
    MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('6281'),
  };
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg, { records: [] });
  let t = NOW;
  const h = createSecureHandler(cfg, { client: createAirtableClient(cfg, { fetchImpl: fake.fetch }), store: memoryStore(), now: () => t });
  const call = async (path: string, body: unknown, ip = '8.8.8.8') => {
    const res = await h(new Request(`http://x.test${path}`, { method: 'POST', headers: { Origin: 'http://x.test', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { ip });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const studio = (pin: string, ip?: string) => call('/api/auth', { pin, role: 'studio', remember: true }, ip);
  return { call, studio, advance: (ms: number) => (t += ms) };
}

describe('v1.14.27 lockout: failures only, 5 in 5 minutes -> 2 minutes', () => {
  it('the policy is what Gabe asked for', () => {
    expect(LOCKOUT).toMatchObject({ maxFails: 5, windowMs: 5 * 60_000, baseLockMs: 2 * 60_000, maxLockMs: 2 * 60_000 });
  });
  it('correct logins never count: 30 correct studio passcodes in a row all work', async () => {
    const s = setup();
    for (let i = 0; i < 30; i++) {
      expect((await s.studio('4321')).status).toBe(200);
      s.advance(2_000); // 30 in a minute = well inside the flood brake (IP_LIMIT.authPerMinute)
    }
    expect(IP_LIMIT.authPerMinute).toBeGreaterThanOrEqual(30);
  });
  it('a correct login resets the count: 4 wrong, 1 right, 4 wrong -> still not locked', async () => {
    const s = setup();
    for (let i = 0; i < 4; i++) expect((await s.studio('0000')).status).toBe(401);
    expect((await s.studio('4321')).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await s.studio('0000')).status).toBe(401);
    expect((await s.studio('4321')).status).toBe(200);
  });
  it('5 wrong in 5 minutes lock for 2 minutes (the reply says so); then the right passcode works', async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) expect((await s.studio('0000')).status).toBe(401);
    const locked = await s.studio('4321');
    expect(locked.status).toBe(429);
    expect(locked.body).toMatchObject({ code: 'locked_out', retryAfterSec: 120 });
    expect(locked.body.message).toBe('Too many wrong tries on this device. Wait 2 minutes, then try again.'); // v1.14.34: per device
    expect(JSON.stringify(locked.body)).not.toMatch(/15 minutes/);
    s.advance(60_000);
    expect((await s.studio('4321')).body.retryAfterSec).toBe(60);
    s.advance(60_001);
    expect((await s.studio('4321')).status).toBe(200);
    // no doubling: the next 5 wrong lock for 2 minutes again
    for (let i = 0; i < 5; i++) await s.studio('0000');
    expect((await s.studio('4321')).body.retryAfterSec).toBe(120);
  });
  it('wrong tries more than 5 minutes apart never lock', async () => {
    const s = setup();
    for (let i = 0; i < 8; i++) {
      expect((await s.studio('0000')).status).toBe(401);
      s.advance(61_000 + 60_000); // ~2 minutes apart: never 5 inside 5 minutes
    }
  });
  it('other wifi (IP) is not locked by one iPad', async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) await s.studio('0000', '1.1.1.1');
    expect((await s.studio('4321', '1.1.1.1')).status).toBe(429);
    expect((await s.studio('4321', '2.2.2.2')).status).toBe(200);
  });
  it('reloads / trusted-device renewals never count toward the lockout', async () => {
    const s = setup();
    const trust = (await s.studio('4321')).body.trust;
    for (let i = 0; i < 25; i++) expect((await s.call('/api/auth/trusted', { trust })).status).toBe(200);
    for (let i = 0; i < 4; i++) await s.studio('0000');
    expect((await s.studio('4321')).status).toBe(200);
  });
  it('the coach login uses the same rule and says the real wait', async () => {
    const s = setup();
    for (let i = 0; i < 3; i++) expect((await s.call('/api/auth/coach', { coach: 'gabe', pin: '6281' })).status).toBe(200);
    for (let i = 0; i < 5; i++) expect((await s.call('/api/auth/coach', { coach: 'gabe', pin: '9990' })).status).toBe(401);
    const r = await s.call('/api/auth/coach', { coach: 'gabe', pin: '6281' });
    expect(r.status).toBe(429);
    expect(r.body.message).toMatch(/Wait 2 minutes/);
  });
  it('the flood brake (too many requests, right or wrong) says so: not a lockout and not "15 minutes"', async () => {
    const s = setup();
    let last = { status: 0, body: null as null | { code?: string; message?: string } };
    for (let i = 0; i <= IP_LIMIT.authPerMinute; i++) last = await s.call('/api/auth/trusted', { trust: 'nope' });
    expect(last.status).toBe(429);
    expect(last.body).toMatchObject({ code: 'auth_rate' });
    expect(last.body?.message).toMatch(/wifi in one minute/);
  });
});

describe('v1.14.27 the app shows the server\'s real reason', () => {
  it('lockoutMessage uses the server text, never "15 minutes"', () => {
    expect(lockoutMessage(new ApiError(429, 'locked_out', 'Too many wrong tries. Wait 2 minutes, then try again.'))).toMatch(/2 minutes/);
    expect(lockoutMessage(new ApiError(429, 'auth_rate', 'Too many sign-ins from this wifi in one minute. Wait a minute, then try again.'))).toMatch(/wifi/);
    expect(lockoutMessage(new ApiError(429, 'too_many_requests', 'x'))).not.toMatch(/15/);
  });
  it('the production API passes it through for the passcode', async () => {
    const http = { auth: () => Promise.reject(new ApiError(429, 'locked_out', 'Too many wrong tries. Wait 2 minutes, then try again.')) };
    const api = createProductionApi(http as never);
    await expect(api.auth('1', 'studio')).rejects.toMatchObject({ status: 429, message: 'Too many wrong tries. Wait 2 minutes, then try again.' });
  });
});
