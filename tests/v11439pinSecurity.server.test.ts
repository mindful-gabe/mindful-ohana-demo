/** @vitest-environment node */
import { randomInt } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureConfig, NOW } from './jobH.fixture';
// @ts-expect-error plain .mjs server module
import { createSecureHandler, hashPin, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { COACH_PINS_KEY, coachSignOutKey } from '../server/coachPins.mjs';
import { createAdminHandler } from '../netlify/functions/admin-app';
import { createAttendanceTrendsHandler } from '../netlify/admin/attendanceTrends';
import { createContactsDirectoryHandler } from '../netlify/admin/contactsDirectory';
import { createFeatureFlagsViewHandler } from '../netlify/admin/featureFlagsView';
import { createAdminDeclutterHandler } from '../netlify/admin/adminDeclutter';
import { createTrialsWaitlistHandler } from '../netlify/admin/trialsWaitlist';
import { createBirthdaysHandler } from '../netlify/admin/birthdays';

// PIN hashing here is synchronous and these tests only await microtasks, so the worker never reaches its event loop. Vitest's
// worker RPC (onTaskUpdate) then times out after 60 s and fails the run although every test passed. Yield once per test.
beforeEach(() => new Promise<void>((resolve) => setImmediate(resolve)));

function setup() {
  const s = fixtureConfig();
  let time = NOW;
  let sequence = 0;
  const get = vi.fn((key: string) => s.store.get(key));
  const store = { ...s.store, get };
  const fetchImpl = vi.fn(async () => { throw new Error('Unexpected upstream access'); });
  const logs: string[] = [];
  const handle = createSecureHandler(s.cfg, { store, now: () => time, fetchImpl, log: (line: string) => logs.push(line) });
  const options = { env: s.env, store, fetchImpl, now: () => time };
  const admin = createAdminHandler(options);
  const extensions = [
    ['attendance-trends/status', createAttendanceTrendsHandler(options)],
    ['contacts/status', createContactsDirectoryHandler(options)],
    ['feature-flags/status', createFeatureFlagsViewHandler(options)],
    ['admin-declutter/status', createAdminDeclutterHandler(options)],
    ['trials-waitlist/status', createTrialsWaitlistHandler(options)],
    ['birthdays/status', createBirthdaysHandler(options)],
  ] as const;
  const token = (role: string, sub?: string, at = time) => signSession({ role, sub, gymId: s.cfg.gymId, now: at }, s.env.SESSION_SECRET).token;
  const sessions = (key: string, role = 'admin', at = time) => ({ Authorization: `Bearer ${token('device', undefined, at)}`,
    'X-Coach-Token': token(role, key, at), 'X-Reviewer-Token': token('reviewer', key, at) });
  const call = async (path: string, body?: unknown, extra: Record<string, string> = {}, method = 'POST', rotate = true) => {
    sequence++;
    const response = await handle(new Request(`https://job-k.example${path}`, {
      method, headers: { Origin: 'https://job-k.example', 'Content-Type': 'application/json',
        Authorization: `Bearer ${token('device')}`, 'X-Mima-Device': rotate ? `jobkdevice${String(sequence).padStart(12, '0')}` : 'jobkfixeddevice000001', ...extra },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
    }), { ip: rotate ? `192.0.2.${sequence % 250 + 1}` : '192.0.2.1' });
    return { status: response.status, body: await response.json() };
  };
  const change = (extra: Record<string, unknown> = {}, rotate = true) => call('/api/auth/coach-pin', {
    coach: 'milo', currentPin: s.pins.milo, newPin: s.pins.next, confirmPin: s.pins.next, ...extra,
  }, {}, 'POST', rotate);
  const adminCall = async (path: string, headers: Record<string, string>, handler = admin) => {
    const response = await handler(new Request(`https://job-k.example/admin-api/${path}`, { headers }));
    return { status: response.status, body: await response.json() };
  };
  const mutate = (action: string) => call('/api/admin/coaches', {
    action, key: 'renee', newPin: s.pins.temporary, confirmPin: s.pins.temporary, currentAdminPin: s.pins.gabe,
  }, sessions('gabe'));
  return { ...s, store, get, logs, fetchImpl, call, change, token, sessions, adminCall, extensions, mutate,
    advance: () => { time += 1000; } };
}

describe('Job K: counted, generic PIN change refusals', { timeout: 90_000 }, () => {
  it('gives identical shared/personal collision responses without identifying the matching PIN or coach', async () => {
    const s = setup();
    const results = [];
    for (const newPin of [s.pins.studio, s.pins.shared, s.pins.admin, s.pins.gabe]) {
      results.push(await s.change({ newPin, confirmPin: newPin }));
    }
    for (const result of results) expect(result).toEqual({ status: 400, body: { error: 'pick_another', message: 'Choose a different passcode.' } });
    expect(JSON.stringify(results)).not.toMatch(/shared_clash|coach_clash|gabe|scrypt/);
    for (const pin of Object.values(s.pins)) expect(s.logs.join('\n').includes(pin)).toBe(false);
  });

  it.each(['clash', 'format', 'simple', 'current', 'mismatch', 'unchanged'])('%s refusals exhaust both account and device buckets', async (kind) => {
    // Each refusal kind must count even when currentPin is correct, across devices AND on one device.
    for (const rotate of [true, false]) {
      const s = setup();
      const repeated = String(randomInt(10)).repeat(4);
      const cases: Record<string, Record<string, unknown>> = {
        clash: { newPin: s.pins.gabe, confirmPin: s.pins.gabe },
        format: { newPin: s.pins.next.slice(1) }, simple: { newPin: repeated, confirmPin: repeated },
        current: { currentPin: s.pins.wrong }, mismatch: { confirmPin: s.pins.wrong },
        unchanged: { newPin: s.pins.milo, confirmPin: s.pins.milo },
      };
      const limit = rotate ? 10 : 5;
      for (let i = 0; i < limit; i++) expect((await s.change(cases[kind], rotate)).status).toBe(kind === 'current' ? 422 : 400);
      expect(await s.change({}, rotate)).toMatchObject({ status: 429, body: { code: 'locked_out' } });
      if (rotate) {
        expect((await s.call('/api/auth/coach', { coach: 'milo', pin: s.pins.milo })).status).toBe(429);
        expect((await s.call('/api/auth/coach', { coach: 'gabe', pin: s.pins.gabe })).status).toBe(200);
      } else {
        const accounts = [...s.store._map.entries()].filter(([key]) => String(key).startsWith('acct-'));
        expect(accounts).toHaveLength(1);
        expect(accounts[0][1].fails).toHaveLength(5);
        // The locked device cannot sign in even as a different coach; the coach bucket has only five failures.
        expect((await s.call('/api/auth/coach', { coach: 'gabe', pin: s.pins.gabe }, {}, 'POST', false)).status).toBe(429);
        expect((await s.change()).status).toBe(200);
      }
    }
  });

  it('clears refusal counts only after a completed change', async () => {
    const s = setup();
    for (let i = 0; i < 4; i++) await s.change({ confirmPin: s.pins.wrong }, false);
    expect((await s.change({}, false)).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await s.change({ currentPin: s.pins.next, confirmPin: s.pins.wrong }, false)).status).toBe(400);
  });
});

describe('Job K: Coach/Admin dialog account lockouts survive device/IP rotation', { timeout: 90_000 }, () => {
  it.each(['coach', 'admin'])('%s protects named and unnamed PIN checks', async (role) => {
    for (const identity of ['coach', 'person', 'personal', 'unnamed']) {
      const s = setup();
      const headers: Record<string, string> = identity === 'personal' ? { 'X-Reviewer-Token': s.token('reviewer', 'gabe') } : {};
      const body = (pin: string) => ({ role, pin, ...(identity === 'coach' ? { coach: 'gabe' } : identity === 'person' ? { person: 'gabe' } : {}) });
      for (let i = 0; i < 10; i++) expect((await s.call('/api/auth', body(s.pins.wrong), headers)).status).toBe(401);
      expect((await s.call('/api/auth', body(s.pins.gabe), headers)).status).toBe(429);
      // v1.14.39: PIN-only (unnamed) tries count in one shared bucket, so Gabe's named sign-in elsewhere still works.
      expect((await s.call('/api/auth/coach', { coach: 'gabe', pin: s.pins.gabe })).status).toBe(identity === 'unnamed' ? 200 : 429);
      expect((await s.call('/api/auth', { role: 'studio', pin: s.pins.studio })).status).toBe(200);
      expect((await s.call('/api/auth', { role: 'coach', pin: s.pins.shared })).status).toBe(200);
      if (identity !== 'unnamed') {
        expect((await s.call('/api/auth', { role, coach: 'renee', pin: s.pins.renee })).status).toBe(200);
        expect((await s.call('/api/auth', { role: 'admin', pin: s.pins.admin }, headers)).status).toBe(identity === 'personal' ? 429 : 401);
      }
    }
  });

  it('a locked unnamed candidate cannot be checked by the sweep, while another coach can still sign in', async () => {
    const s = setup();
    for (let i = 0; i < 10; i++) await s.call('/api/auth', { role: 'admin', coach: 'gabe', pin: s.pins.wrong });
    expect((await s.call('/api/auth', { role: 'admin', pin: s.pins.gabe })).status).toBe(401);
    expect((await s.call('/api/auth', { role: 'admin', pin: s.pins.renee })).status).toBe(200);
  });
});

const corePaths = ['access', 'feature-settings'];
describe('Job K: reset/disable revoke active Admin and coach sessions', { timeout: 90_000 }, () => {
  it.each(['reset', 'disable'])('%s revokes only the affected coach on core, delegated and platform routes', async (action) => {
    const s = setup();
    const old = s.sessions('renee');
    const other = s.sessions('gabe');
    const oldCoach = s.sessions('renee', 'coach');
    for (const path of corePaths) expect((await s.adminCall(path, old)).status).toBe(200);
    expect((await s.call('/api/platform/serverlog', undefined, old, 'GET')).status).toBe(200);
    s.advance();
    expect((await s.mutate(action)).status).toBe(200);
    for (const path of corePaths) {
      expect(await s.adminCall(path, old)).toEqual({ status: 401, body: { error: 'signed_out' } });
      expect((await s.adminCall(path, other)).status).toBe(200);
      // Shared Coach Mode does not erase the revoked personal identity.
      expect((await s.adminCall(path, { ...old, 'X-Coach-Token': s.token('coach') })).status).toBe(401);
    }
    for (const [path, handler] of s.extensions) {
      expect(await s.adminCall(path, old, handler)).toEqual({ status: 401, body: { error: 'signed_out' } });
      expect((await s.adminCall(path, other, handler)).status).toBe(200);
    }
    for (const path of ['/api/admin/coaches', '/api/platform/serverlog']) {
      for (const headers of [old, oldCoach]) expect(await s.call(path, undefined, headers, 'GET')).toEqual({ status: 401, body: { error: 'signed_out' } });
      expect((await s.call(path, undefined, other, 'GET')).status).toBe(200);
    }
    // New timestamps alone cannot bypass a disabled PIN or mustChange.
    expect((await s.adminCall('access', s.sessions('renee'))).status).toBe(403);
    expect((await s.call('/api/session/refresh', {}, s.sessions('renee'))).status).toBe(401);
    s.advance();
    if (action === 'reset') {
      expect((await s.call('/api/auth/coach-pin', { coach: 'renee', currentPin: s.pins.temporary, newPin: s.pins.next, confirmPin: s.pins.next })).status).toBe(200);
    } else {
      expect((await s.call('/api/admin/coaches', { action: 'save', key: 'renee', first: 'Renee', title: 'Office',
        newPin: s.pins.next, confirmPin: s.pins.next, currentAdminPin: s.pins.gabe }, other)).status).toBe(200);
    }
    const freshLogin = await s.call('/api/auth/coach', { coach: 'renee', pin: s.pins.next });
    expect(freshLogin.status).toBe(200);
    const elevation = await s.call('/api/auth', { role: 'admin', coach: 'renee', pin: s.pins.next });
    expect(elevation.status).toBe(200);
    const fresh = { ...old, 'X-Coach-Token': elevation.body.token, 'X-Reviewer-Token': freshLogin.body.personal.token };
    s.get.mockClear();
    expect((await s.adminCall('feature-settings', fresh)).status).toBe(200);
    expect(s.get.mock.calls.filter(([key]) => key === coachSignOutKey('renee'))).toHaveLength(1);
    expect(s.get.mock.calls.filter(([key]) => key === COACH_PINS_KEY)).toHaveLength(1);
    s.get.mockClear();
    expect((await s.call('/api/session/refresh', {}, fresh)).status).toBe(200);
    expect(s.get.mock.calls.filter(([key]) => key === coachSignOutKey('renee'))).toHaveLength(1);
    // Timestamp revocation still applies after mustChange is cleared / the coach is re-enabled.
    expect((await s.adminCall('access', old)).status).toBe(401);
    expect((await s.call('/api/platform/serverlog', undefined, old, 'GET')).status).toBe(401);
    s.fetchImpl.mockClear();
    expect((await s.adminCall('feature-settings', fresh)).status).toBe(200);
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });

  it('uses strict iat < signedOutAt, and accepts a token issued at the boundary', async () => {
    const s = setup();
    await s.store.set(coachSignOutKey('renee'), NOW);
    expect((await s.adminCall('access', s.sessions('renee', 'admin', NOW - 1))).status).toBe(401);
    expect((await s.adminCall('access', s.sessions('renee', 'admin', NOW))).status).toBe(200);
    expect((await s.call('/api/platform/serverlog', undefined, s.sessions('renee', 'admin', NOW), 'GET')).status).toBe(200);
  });

  it.each([COACH_PINS_KEY, coachSignOutKey('renee')])('denies access when an auth read fails', async (failedKey) => {
    const s = setup();
    s.get.mockImplementation(async (key: string) => {
      if (key === failedKey) throw new Error('Synthetic storage failure');
      return s.store._map.has(key) ? structuredClone(s.store._map.get(key)) : null;
    });
    expect((await s.adminCall('access', s.sessions('renee'))).status).toBe(503);
    expect((await s.call('/api/platform/serverlog', undefined, s.sessions('renee'), 'GET')).status).toBe(500);
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects mustChange and disabled state even without a signout record', async () => {
    const s = setup();
    const old = s.sessions('renee');
    for (const entry of [{ hash: hashPin(s.pins.renee), mustChange: true, first: 'Renee', title: 'Office' }, { disabled: true }]) {
      await s.store.set(COACH_PINS_KEY, { coaches: { renee: entry } });
      expect((await s.adminCall('access', old)).status).toBe(403);
      expect((await s.call('/api/platform/serverlog', undefined, old, 'GET')).status).toBe(401);
      expect((await s.adminCall('access', s.sessions('gabe'))).status).toBe(200);
    }
  });
});
