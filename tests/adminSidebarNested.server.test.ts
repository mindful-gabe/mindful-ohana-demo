/** @vitest-environment node */
// A3 & A6.4 row P1 (Admin side): MIMA_ADMIN_SIDEBAR_NESTED flag, status route, and registry tests.
// Synthetic fixture data only.
import { describe, expect, it, vi } from 'vitest';
import { adminSidebarNestedEnabled } from '../server/adminSidebarNested.mjs';
import { createAdminSidebarHandler } from '../netlify/admin/adminSidebar';
import { buildFeatureFlagsView, codeMimaNames } from '../netlify/admin/featureFlagsView';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';

const now = Date.parse('2026-11-27T20:00:00Z');
const fixtureHash = hashPin('fx4921');
const baseEnv: NodeJS.ProcessEnv = {
  MIMA_ADMIN_APP: '1',
  AIRTABLE_PROFILE: 'test',
  SESSION_SECRET: 'n'.repeat(48),
  AIRTABLE_PAT: 'patFAKEsidebarnested.fake',
  MIMA_STUDIO_PIN_HASH: fixtureHash,
  MIMA_COACH_PIN_HASH: fixtureHash,
  MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee:Admin:Renee,milo:Coach:Milo',
  MIMA_REVIEWER_GABE_PIN_HASH: fixtureHash,
  MIMA_REVIEWER_RENEE_PIN_HASH: fixtureHash,
  MIMA_REVIEWER_MILO_PIN_HASH: fixtureHash,
};

function setup(overrides: NodeJS.ProcessEnv = {}) {
  const settings = { ...baseEnv, ...overrides };
  const cfg = loadSecureConfig(settings);
  const fetchImpl = vi.fn(async () => {
    throw new Error('Status route must not call Airtable or external services');
  });
  const store = memoryStore();
  const handle = createAdminSidebarHandler({ env: settings, store, fetchImpl, now: () => now });
  const token = (role: string, sub?: string) =>
    signSession({ role, sub, gymId: cfg.gymId, now }, cfg.secret).token;
  const request = (who: 'gabe' | 'renee' | 'milo' = 'gabe') =>
    handle(
      new Request('https://mima.example/admin-api/admin-sidebar/status', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token('device')}`,
          'X-Coach-Token': token('coach'),
          'X-Reviewer-Token': token('reviewer', who),
        },
      }),
    );
  return { request, fetchImpl };
}

describe('MIMA_ADMIN_SIDEBAR_NESTED', () => {
  it('defaults ON on TEST and OFF on LIVE; explicit values win; MIMA_FLAG_DEFAULTS=0 disables TEST default', () => {
    expect(adminSidebarNestedEnabled({}, 'test')).toBe(true);
    expect(adminSidebarNestedEnabled({}, 'production')).toBe(false);
    expect(adminSidebarNestedEnabled({}, 'unknown')).toBe(false);
    expect(adminSidebarNestedEnabled({ MIMA_ADMIN_SIDEBAR_NESTED: '0' }, 'test')).toBe(false);
    expect(adminSidebarNestedEnabled({ MIMA_ADMIN_SIDEBAR_NESTED: 'off' }, 'test')).toBe(false);
    expect(adminSidebarNestedEnabled({ MIMA_ADMIN_SIDEBAR_NESTED: 'false' }, 'test')).toBe(false);
    expect(adminSidebarNestedEnabled({ MIMA_ADMIN_SIDEBAR_NESTED: '1' }, 'production')).toBe(true);
    expect(adminSidebarNestedEnabled({ MIMA_ADMIN_SIDEBAR_NESTED: 'on' }, 'production')).toBe(true);
    expect(adminSidebarNestedEnabled({ MIMA_ADMIN_SIDEBAR_NESTED: 'true' }, 'production')).toBe(true);
    expect(adminSidebarNestedEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(adminSidebarNestedEnabled({ MIMA_ADMIN_SIDEBAR_NESTED: '1', MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(true);
    expect(adminSidebarNestedEnabled({ MIMA_ADMIN_SIDEBAR_NESTED: 'maybe' }, 'production')).toBe(false);
    expect(adminSidebarNestedEnabled({ MIMA_ADMIN_SIDEBAR_NESTED: 'maybe' }, 'test')).toBe(true);
  });

  it('rides on /admin-api/admin-sidebar/status for Gabe and Renee (TEST on, LIVE off, overrides respected, zero Airtable calls)', async () => {
    const testSite = setup();
    for (const who of ['gabe', 'renee'] as const) {
      const res = await testSite.request(who);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toEqual({ enabled: true, nestedEnabled: true, canViewAdminDoToday: true });
    }
    expect((await testSite.request('milo')).status).toBe(403);
    expect(testSite.fetchImpl).not.toHaveBeenCalled();

    const liveSite = setup({ AIRTABLE_PROFILE: 'production' });
    const liveRes = await liveSite.request('renee');
    expect(liveRes.status).toBe(200);
    expect(await liveRes.json()).toEqual({ enabled: false, nestedEnabled: false, canViewAdminDoToday: true });

    const testOff = setup({ MIMA_ADMIN_SIDEBAR_NESTED: '0' });
    expect(await (await testOff.request('gabe')).json()).toEqual({ enabled: true, nestedEnabled: false, canViewAdminDoToday: true });

    const liveOn = setup({ AIRTABLE_PROFILE: 'production', MIMA_ADMIN_SIDEBAR: '1', MIMA_ADMIN_SIDEBAR_NESTED: '1' });
    expect(await (await liveOn.request('renee')).json()).toEqual({ enabled: true, nestedEnabled: true, canViewAdminDoToday: true });
  });

  it('is registered in featureFlagsView codeMimaNames and the feature flags report', () => {
    expect(codeMimaNames).toContain('MIMA_ADMIN_SIDEBAR_NESTED');
    const testReport = buildFeatureFlagsView({}, 'test', 'appDemoQQnVtsJJwI');
    const liveReport = buildFeatureFlagsView({}, 'production', 'appDemohSDeqkOvhL');
    expect(testReport.flags.find((f) => f.name === 'MIMA_ADMIN_SIDEBAR_NESTED')?.TEST.enabled).toBe(true);
    expect(liveReport.flags.find((f) => f.name === 'MIMA_ADMIN_SIDEBAR_NESTED')?.LIVE.enabled).toBe(false);
  });
});
