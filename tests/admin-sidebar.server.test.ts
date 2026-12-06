/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import {
  adminSidebarEnabled,
  canViewAdminDoToday,
  createAdminSidebarHandler,
} from '../netlify/admin/adminSidebar';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';

const now = Date.parse('2026-11-23T10:00:00Z');
const fixtureHash = hashPin('fx7284');
const baseEnv: NodeJS.ProcessEnv = {
  MIMA_ADMIN_APP: '1',
  AIRTABLE_PROFILE: 'test',
  SESSION_SECRET: 't'.repeat(48),
  AIRTABLE_PAT: 'patFAKEfixture.fake',
  MIMA_STUDIO_PIN_HASH: fixtureHash,
  MIMA_COACH_PIN_HASH: fixtureHash,
  MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee:Office:Renee,milo:Coach:Milo,office:Office:Sample',
  MIMA_REVIEWER_GABE_PIN_HASH: fixtureHash,
  MIMA_REVIEWER_RENEE_PIN_HASH: fixtureHash,
  MIMA_REVIEWER_MILO_PIN_HASH: fixtureHash,
  MIMA_REVIEWER_OFFICE_PIN_HASH: fixtureHash,
};

function setup(overrides: NodeJS.ProcessEnv = {}) {
  const settings = { ...baseEnv, ...overrides };
  const cfg = loadSecureConfig(settings);
  const fetchImpl = vi.fn(async () => {
    throw new Error('Status route must not call Airtable or external services');
  });
  const store = memoryStore();
  const handle = createAdminSidebarHandler({ env: settings, store, fetchImpl, now: () => now });
  const token = (role: string, sub?: string, at = now) =>
    signSession({ role, sub, gymId: cfg.gymId, now: at }, cfg.secret).token;
  const headers = {
    Authorization: `Bearer ${token('device')}`,
    'X-Coach-Token': token('coach'),
    'X-Reviewer-Token': token('reviewer', 'gabe'),
  };
  const request = (path = 'admin-sidebar/status', init: RequestInit = {}) =>
    handle(new Request(`https://mima.example/admin-api/${path}`, { ...init, headers: { ...headers, ...init.headers } }));
  return { request, token, fetchImpl, store };
}

describe('Admin sidebar flag, Admin-do-today visibility rule, and status endpoint', () => {
  it('defaults MIMA_ADMIN_SIDEBAR ON in TEST, OFF in LIVE/unknown, and honors explicit overrides and MIMA_FLAG_DEFAULTS=0', () => {
    expect(adminSidebarEnabled({}, 'test')).toBe(true);
    expect(adminSidebarEnabled({}, 'production')).toBe(false);
    expect(adminSidebarEnabled({}, 'unknown')).toBe(false);
    expect(adminSidebarEnabled({ MIMA_ADMIN_SIDEBAR: '0' }, 'test')).toBe(false);
    expect(adminSidebarEnabled({ MIMA_ADMIN_SIDEBAR: 'off' }, 'test')).toBe(false);
    expect(adminSidebarEnabled({ MIMA_ADMIN_SIDEBAR: 'false' }, 'test')).toBe(false);
    expect(adminSidebarEnabled({ MIMA_ADMIN_SIDEBAR: '1' }, 'production')).toBe(true);
    expect(adminSidebarEnabled({ MIMA_ADMIN_SIDEBAR: 'on' }, 'production')).toBe(true);
    expect(adminSidebarEnabled({ MIMA_ADMIN_SIDEBAR: 'true' }, 'production')).toBe(true);
    expect(adminSidebarEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(adminSidebarEnabled({ MIMA_FLAG_DEFAULTS: '0', MIMA_ADMIN_SIDEBAR: '1' }, 'test')).toBe(true);
  });

  it('enforces the same Gabe/Renee Admin-do-today visibility rule as Admin/Office', () => {
    expect(canViewAdminDoToday({ key: 'gabe', first: 'Gabe' }, {})).toBe(true);
    expect(canViewAdminDoToday({ key: 'renee', first: 'Renee' }, {})).toBe(true);
    expect(canViewAdminDoToday({ key: 'renee_v', first: 'Renee' }, {})).toBe(true);
    expect(canViewAdminDoToday({ key: 'milo', first: 'Milo' }, {})).toBe(false);
    expect(canViewAdminDoToday({ key: 'milo', first: 'Renee' }, {})).toBe(false);
    expect(canViewAdminDoToday({ key: 'office', first: 'Sample' }, {})).toBe(false);
    expect(canViewAdminDoToday(null, {})).toBe(false);
    expect(canViewAdminDoToday(undefined, {})).toBe(false);
    expect(canViewAdminDoToday({ key: 'milo', first: 'Milo' }, { MIMA_ADMIN_PEOPLE: 'milo' })).toBe(true);
    expect(canViewAdminDoToday({ key: 'gabe', first: 'Gabe' }, { MIMA_ADMIN_PEOPLE: 'milo' })).toBe(false);
  });

  it('returns no-store status for Gabe and Renee with zero Airtable reads on TEST and production', async () => {
    const on = setup();
    for (const who of ['gabe', 'renee']) {
      const res = await on.request(undefined, { headers: { 'X-Reviewer-Token': on.token('reviewer', who) } });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toEqual({ enabled: true, nestedEnabled: true, canViewAdminDoToday: true });
    }
    expect(on.fetchImpl).not.toHaveBeenCalled();

    const prod = setup({ AIRTABLE_PROFILE: 'production' });
    const resProd = await prod.request();
    expect(resProd.status).toBe(200);
    expect(resProd.headers.get('cache-control')).toBe('no-store');
    expect(await resProd.json()).toEqual({ enabled: false, nestedEnabled: false, canViewAdminDoToday: true });
    expect(prod.fetchImpl).not.toHaveBeenCalled();

    const off = setup({ MIMA_ADMIN_SIDEBAR: '0' });
    expect(await (await off.request()).json()).toEqual({ enabled: false, nestedEnabled: true, canViewAdminDoToday: true });
    expect(off.fetchImpl).not.toHaveBeenCalled();
  });

  it('enforces GET only, exact path, no query params, no-store, and server-enforced Admin auth', async () => {
    const { request, token, fetchImpl, store } = setup();
    for (const [headers, expected] of [
      [{ Authorization: '' }, 401],
      [{ 'X-Coach-Token': '' }, 403],
      [{ 'X-Reviewer-Token': '' }, 403],
      [{ 'X-Reviewer-Token': token('reviewer', 'milo') }, 403],
      [{ 'X-Reviewer-Token': token('reviewer', 'office') }, 403],
      [{ 'X-Coach-Token': token('coach', 'milo') }, 403],
      [{ 'X-Reviewer-Token': token('reviewer', 'gabe', now - 31 * 60000) }, 403],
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
    expect((await request('admin-sidebar/status?extra=1')).status).toBe(400);
    expect((await request('admin-sidebar')).status).toBe(404);
    expect((await request('admin-sidebar/other')).status).toBe(404);

    await store.set('coach-pins-v1', { coaches: { gabe: { disabled: true } } });
    expect((await request()).status).toBe(403);

    expect((await setup({ MIMA_ADMIN_APP: '0' }).request()).status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
