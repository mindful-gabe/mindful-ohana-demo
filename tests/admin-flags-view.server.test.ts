/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import { buildFeatureFlagsView, createFeatureFlagsViewHandler, featureFlagsViewEnabled } from '../netlify/admin/featureFlagsView';
import { featureSettings } from '../netlify/admin/featureSettings';
// @ts-expect-error existing server module is plain JavaScript
import { PROFILES } from '../server/config.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';

const now = Date.parse('2026-11-22T22:00:00Z');
const pinHash = hashPin('fx7284');
const fixtureEnv = {
  MIMA_ADMIN_APP: '1', AIRTABLE_PROFILE: 'test', SESSION_SECRET: 'FAKE_SESSION_SECRET_'.repeat(3),
  AIRTABLE_PAT: 'patFAKEfixture.fake', MIMA_STUDIO_PIN_HASH: pinHash, MIMA_COACH_PIN_HASH: pinHash,
  MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,milo:Coach:Milo,office:Office:Sample',
  MIMA_REVIEWER_GABE_PIN_HASH: pinHash, MIMA_REVIEWER_MILO_PIN_HASH: pinHash, MIMA_REVIEWER_OFFICE_PIN_HASH: pinHash,
};
function setup(overrides: NodeJS.ProcessEnv = {}) {
  const env = { ...fixtureEnv, ...overrides };
  const cfg = loadSecureConfig(env);
  const fetchImpl = vi.fn(async () => { throw new Error('No outbound requests allowed'); });
  const store = memoryStore();
  const handle = createFeatureFlagsViewHandler({ env, store, fetchImpl, now: () => now });
  const token = (role: string, sub?: string, at = now) => signSession({ role, sub, gymId: cfg.gymId, now: at }, cfg.secret).token;
  const headers = { Authorization: `Bearer ${token('device')}`, 'X-Coach-Token': token('coach'), 'X-Reviewer-Token': token('reviewer', 'gabe') };
  const request = (path = 'feature-flags', init: RequestInit = {}) => handle(new Request(`https://mima.example/admin-api/${path}`,
    { ...init, headers: { ...headers, ...init.headers } }));
  return { request, token, fetchImpl, store };
}
function report(env: NodeJS.ProcessEnv = {}, profile: 'test' | 'production' = 'test', baseId = PROFILES[profile].baseId) {
  return buildFeatureFlagsView(env, profile, baseId);
}
function state(name: string, env: NodeJS.ProcessEnv = {}, profile: 'test' | 'production' = 'test') {
  const data = report(env, profile);
  return data.flags.find((row) => row.name === name)![data.currentSite];
}

describe('Admin feature flags view server', () => {
  it('defaults to TEST only; explicit overrides precede the defaults kill switch', () => {
    expect(featureFlagsViewEnabled({}, 'test')).toBe(true);
    expect(featureFlagsViewEnabled({}, 'production')).toBe(false);
    expect(featureFlagsViewEnabled({}, 'unknown')).toBe(false);
    for (const value of ['0', ' off ', 'FALSE']) expect(featureFlagsViewEnabled({ MIMA_ADMIN_FLAGS_VIEW: value }, 'test')).toBe(false);
    for (const value of ['1', ' on ', 'TRUE']) expect(featureFlagsViewEnabled({ MIMA_ADMIN_FLAGS_VIEW: value, MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(true);
    for (const value of ['0', 'off', 'false']) expect(featureFlagsViewEnabled({ MIMA_FLAG_DEFAULTS: value }, 'test')).toBe(false);
    expect(featureFlagsViewEnabled({ MIMA_ADMIN_FLAGS_VIEW: 'unrecognized' }, 'test')).toBe(true);
  });
  it('imports the registry, preserves labels and booleans, and never substitutes defaults for the other site', () => {
    for (const profile of ['test', 'production'] as const) {
      const data = report({}, profile);
      expect(data.flags.map(({ name }) => name)).toEqual(featureSettings({}, profile, PROFILES[profile].baseId).flags.map(({ name }) => name));
      for (const row of data.flags) {
        expect(typeof row[data.currentSite].enabled).toBe('boolean');
        expect(row[data.currentSite === 'TEST' ? 'LIVE' : 'TEST']).toEqual({ enabled: null, source: 'not computed' });
      }
    }
  });
  it('explains defaults, explicit booleans, old defaults and Gabe exceptions without echoing values', () => {
    expect(state('MIMA_RETENTION')).toEqual({ enabled: true, source: 'default (finished features on)' });
    expect(state('MIMA_RETENTION', { MIMA_RETENTION: 'false' })).toEqual({ enabled: false, source: 'set on this site' });
    expect(state('MIMA_RETENTION', { MIMA_FLAG_DEFAULTS: '0' }, 'production')).toEqual({ enabled: false, source: 'old default (MIMA_FLAG_DEFAULTS=0)' });
    expect(state('MIMA_RETENTION', { MIMA_FLAG_DEFAULTS: '0' })).toEqual({ enabled: true, source: 'old default (MIMA_FLAG_DEFAULTS=0)' });
    for (const name of ['MIMA_AUTOCHARGE_ON_YES', 'MIMA_ROLLING_GENERATE', 'MIMA_PROMOTION_UNDO'])
      expect(state(name)).toEqual({ enabled: false, source: 'kept off by Gabe' });
    expect(state('MIMA_ROLLING_GENERATE', { MIMA_ROLLING_GENERATE: 'on' }).enabled).toBe(false);
    expect(state('MIMA_ROLLING_GENERATE', { MIMA_ROLLING_GENERATE: '1' })).toEqual({ enabled: true, source: 'set on this site' });
    expect(state('MIMA_COACH_NOTES', { MIMA_FLAG_DEFAULTS: '0' }).source).toBe('default (finished features on)');
  });
  it('honors parent gates and avoids inventing a source when prerequisites block explicit ON', () => {
    expect(state('MIMA_OFFICE_TODAY', { MIMA_OFFICE: '0', MIMA_OFFICE_TODAY: '1' })).toEqual({ enabled: false, source: 'set on this site' });
    expect(state('MIMA_SOTM', { MIMA_COACH_PROMOTIONS: '0', MIMA_SOTM: '1' }).enabled).toBe(false);
    expect(state('MIMA_PROMOTION_WRITES', { MIMA_PROMOTION_WRITES: '1' }, 'production')).toEqual({ enabled: false, source: 'not computed' });
    expect(state('MIMA_SOTM_WRITES', { MIMA_SOTM_WRITES: '1' }, 'production')).toEqual({ enabled: false, source: 'kept off by Gabe' });
    expect(report({}, 'test', 'fixture-invalid-base').flags.find((row) => row.name === 'MIMA_PROMOTION_WRITES')!.TEST.source).toBe('not computed');
  });
  it('corrects known legacy-registry drift using current runtime rules', () => {
    expect(state('MIMA_OPEN_ACCESS', { MIMA_OPEN_ACCESS: '1' })).toEqual({ enabled: false, source: 'kept off by Gabe' });
    for (const name of ['MIMA_PARENT_SMS', 'MIMA_PURCHASES']) {
      expect(state(name, {}, 'production')).toEqual({ enabled: false, source: 'kept off by Gabe' });
      expect(state(name, { [name]: '1' }, 'production')).toEqual({ enabled: true, source: 'set on this site' });
    }
  });
  it('requires device, coach and matching eligible personal sessions on both routes, with no outbound calls', async () => {
    const { request, token, fetchImpl, store } = setup();
    for (const path of ['feature-flags', 'feature-flags/status']) {
      for (const [headers, expected] of [
        [{ Authorization: '' }, 401], [{ Authorization: 'Bearer fake' }, 401],
        [{ 'X-Coach-Token': '' }, 403], [{ 'X-Reviewer-Token': '' }, 403],
        [{ 'X-Reviewer-Token': token('reviewer', 'office') }, 403],
        [{ 'X-Coach-Token': token('coach', 'milo') }, 403],
        [{ 'X-Reviewer-Token': token('reviewer', 'gabe', now - 31 * 60000) }, 403],
      ] as [Record<string, string>, number][]) expect((await request(path, { headers })).status).toBe(expected);
    }
    await store.set('coach-pins-v1', { coaches: { gabe: { disabled: true } } });
    expect((await request()).status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('is GET only, rejects queries, unknown paths, HTTP and cross-site requests; all responses are no-store', async () => {
    const { request, fetchImpl } = setup();
    for (const path of ['feature-flags', 'feature-flags/status']) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
        const response = await request(path, { method });
        expect(response.status).toBe(405); expect(response.headers.get('cache-control')).toBe('no-store');
      }
      expect((await request(`${path}?anything=1`)).status).toBe(400);
      expect((await request(path, { headers: { Origin: 'https://outside.example' } })).status).toBe(403);
      expect((await request(path, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(403);
    }
    expect((await request('feature-flags/unknown')).status).toBe(404);
    const handle = createFeatureFlagsViewHandler({ env: fixtureEnv, store: memoryStore(), fetchImpl, now: () => now });
    expect((await handle(new Request('http://mima.example/admin-api/feature-flags'))).status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('hides a disabled feature while keeping its status authenticated; Admin-off hides both', async () => {
    const off = setup({ MIMA_ADMIN_FLAGS_VIEW: '0' });
    expect((await off.request()).status).toBe(404);
    const status = await off.request('feature-flags/status');
    expect(status.headers.get('cache-control')).toBe('no-store');
    expect(await status.json()).toEqual({ enabled: false });
    expect((await off.request('feature-flags/status', { headers: { Authorization: '' } })).status).toBe(401);
    const adminOff = setup({ MIMA_ADMIN_APP: '0' });
    expect((await adminOff.request()).status).toBe(404);
    expect((await adminOff.request('feature-flags/status')).status).toBe(404);
    expect(off.fetchImpl).not.toHaveBeenCalled();
    const live = setup({ AIRTABLE_PROFILE: 'production' });
    expect((await live.request()).status).toBe(404);
  });
  it('never returns env values, auth tokens, coach names, configuration values or error text', async () => {
    const fakeSecrets = {
      SQUARE_ACCESS_TOKEN: 'FAKE_SQUARE_SECRET_DO_NOT_RETURN', QUO_API_KEY: 'FAKE_QUO_SECRET_DO_NOT_RETURN',
      MIMA_FEEDBACK_READ_SECRET: 'FAKE_FEEDBACK_SECRET_DO_NOT_RETURN', MIMA_OWNER_APPROVAL_PHONE: '+12025550123',
      MIMA_PAYROLL_SCRIPT_URL: 'https://example.invalid/FAKE_PRIVATE_URL',
      MIMA_REVIEWER_FAKE_PIN_HASH: 'FAKE_HASH_DO_NOT_RETURN', MIMA_ADMIN_TRENDS: 'FAKE_NON_BOOLEAN_DO_NOT_RETURN',
    };
    const { request, token, fetchImpl, store } = setup(fakeSecrets);
    const response = await request();
    expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
    const json = await response.text();
    for (const secret of [...Object.values(fakeSecrets), fixtureEnv.SESSION_SECRET, fixtureEnv.AIRTABLE_PAT, pinHash,
      token('device'), token('coach'), token('reviewer', 'gabe'), PROFILES.test.baseId]) expect(json).not.toContain(secret);
    const data = JSON.parse(json);
    expect(Object.keys(data).sort()).toEqual(['currentSite', 'flags', 'notInRegistry']);
    for (const row of data.flags) {
      expect(Object.keys(row).sort()).toEqual(['LIVE', 'TEST', 'group', 'label', 'name']);
      expect(Object.keys(row.TEST).sort()).toEqual(['enabled', 'source']);
    }
    expect(data.notInRegistry).toContain('MIMA_ADMIN_TRENDS');
    vi.spyOn(store, 'get').mockRejectedValue(new Error('FAKE_STORAGE_SECRET_DO_NOT_RETURN'));
    const failed = await request();
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ error: 'admin_request_failed' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
