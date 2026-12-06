/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import { adminHomeEnabled, createAdminHomeHandler } from '../netlify/admin/adminHome';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';

const now = Date.parse('2026-11-27T22:00:00Z');
const pinHash = hashPin('fx4921');
const baseEnv: NodeJS.ProcessEnv = {
  MIMA_ADMIN_APP: '1',
  AIRTABLE_PROFILE: 'test',
  SESSION_SECRET: 't'.repeat(48),
  AIRTABLE_PAT: 'patFAKEfixture.fake',
  MIMA_ADMIN_PEOPLE: 'gabe,renee',
  MIMA_STUDIO_PIN_HASH: pinHash,
  MIMA_COACH_PIN_HASH: pinHash,
  MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee:Admin:Renee,milo:Coach:Milo,office:Office:Sample',
  MIMA_REVIEWER_GABE_PIN_HASH: pinHash,
  MIMA_REVIEWER_RENEE_PIN_HASH: pinHash,
  MIMA_REVIEWER_MILO_PIN_HASH: pinHash,
  MIMA_REVIEWER_OFFICE_PIN_HASH: pinHash,
};

function setup(overrides: NodeJS.ProcessEnv = {}) {
  const settings = { ...baseEnv, ...overrides };
  const cfg = loadSecureConfig(settings);
  const fetchImpl = vi.fn(async () => {
    throw new Error('Status route must never call Airtable or external services');
  });
  const store = memoryStore();
  const handle = createAdminHomeHandler({ env: settings, store, fetchImpl, now: () => now });
  const token = (role: string, sub?: string, at = now) =>
    signSession({ role, sub, gymId: cfg.gymId, now: at }, cfg.secret).token;
  const headers = {
    Authorization: `Bearer ${token('device')}`,
    'X-Coach-Token': token('coach'),
    'X-Reviewer-Token': token('reviewer', 'gabe'),
  };
  const request = (path = 'admin-home/status', init: RequestInit = {}) =>
    handle(new Request(`https://mima.example/admin-api/${path}`, { ...init, headers: { ...headers, ...init.headers } }));
  return { request, token, fetchImpl, store };
}

describe('Unified Admin Home flag and status route (MIMA_ADMIN_HOME)', () => {
  it('defaults ON only in TEST, OFF in LIVE/production/unknown, and honors explicit overrides and MIMA_FLAG_DEFAULTS=0', () => {
    expect(adminHomeEnabled({}, 'test')).toBe(true);
    expect(adminHomeEnabled({}, 'production')).toBe(false);
    expect(adminHomeEnabled({}, 'unknown')).toBe(false);
    expect(adminHomeEnabled({ MIMA_ADMIN_HOME: '0' }, 'test')).toBe(false);
    expect(adminHomeEnabled({ MIMA_ADMIN_HOME: 'off' }, 'test')).toBe(false);
    expect(adminHomeEnabled({ MIMA_ADMIN_HOME: 'false' }, 'test')).toBe(false);
    expect(adminHomeEnabled({ MIMA_ADMIN_HOME: '1' }, 'production')).toBe(true);
    expect(adminHomeEnabled({ MIMA_ADMIN_HOME: 'on' }, 'production')).toBe(true);
    expect(adminHomeEnabled({ MIMA_ADMIN_HOME: 'true' }, 'production')).toBe(true);
    expect(adminHomeEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(adminHomeEnabled({ MIMA_FLAG_DEFAULTS: '0', MIMA_ADMIN_HOME: '1' }, 'test')).toBe(true);
  });

  it('returns no-store status for Gabe and Renee with zero Airtable reads on TEST and LIVE', async () => {
    const on = setup();
    const resGabe = await on.request();
    expect(resGabe.status).toBe(200);
    expect(resGabe.headers.get('cache-control')).toBe('no-store');
    expect(await resGabe.json()).toEqual({ enabled: true });

    const resRenee = await on.request(undefined, {
      headers: { 'X-Reviewer-Token': on.token('reviewer', 'renee') },
    });
    expect(resRenee.status).toBe(200);
    expect(await resRenee.json()).toEqual({ enabled: true });
    expect(on.fetchImpl).not.toHaveBeenCalled();

    const prod = setup({ AIRTABLE_PROFILE: 'production' });
    const resProd = await prod.request();
    expect(resProd.status).toBe(200);
    expect(resProd.headers.get('cache-control')).toBe('no-store');
    expect(await resProd.json()).toEqual({ enabled: false });
    expect(prod.fetchImpl).not.toHaveBeenCalled();

    const off = setup({ MIMA_ADMIN_HOME: '0' });
    expect(await (await off.request()).json()).toEqual({ enabled: false });
    expect(off.fetchImpl).not.toHaveBeenCalled();
  });

  it('enforces GET-only, exact path, no query params, origin/HTTPS checks, and Gabe/Renee Admin access', async () => {
    const { request, token, fetchImpl, store } = setup();
    for (const [headers, expected] of [
      [{ Authorization: '' }, 401],
      [{ 'X-Coach-Token': '' }, 403],
      [{ 'X-Reviewer-Token': '' }, 403],
      [{ 'X-Reviewer-Token': token('reviewer', 'milo') }, 403],
      [{ 'X-Reviewer-Token': token('reviewer', 'office') }, 403],
      [{ 'X-Coach-Token': token('coach', 'milo') }, 403],
      [{ 'X-Reviewer-Token': token('reviewer', 'gabe', now - 31 * 60_000) }, 403],
      [{ Origin: 'https://outside.example' }, 403],
      [{ 'Sec-Fetch-Site': 'cross-site' }, 403],
    ] as [Record<string, string>, number][]) {
      const res = await request(undefined, { headers });
      expect(res.status).toBe(expected);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }

    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE', 'HEAD']) {
      expect((await request(undefined, { method })).status).toBe(405);
    }
    expect((await request('admin-home/status?extra=1')).status).toBe(400);
    expect((await request('admin-home')).status).toBe(404);
    expect((await request('admin-home/other')).status).toBe(404);

    await store.set('coach-pins-v1', { coaches: { gabe: { disabled: true } } });
    expect((await request()).status).toBe(403);

    expect((await setup({ MIMA_ADMIN_APP: '0' }).request()).status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
