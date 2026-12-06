/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
import { adminAppLoader, adminAppVisible } from '../src/ui/AdminAppHook';
import { officeStatus } from '../src/state/office';
import { elevation } from '../src/state/store';
import { reviewerSession } from '../src/state/review';

const root = join(__dirname, '..');
const NOW = Date.parse('2026-11-21T22:00:00Z');
function status(env: Record<string, string> = {}, profile = 'test') {
  const e = { AIRTABLE_PAT: 'patFAKEadminHook.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...env };
  const cfg = loadSecureConfig(e);
  const h = createSecureHandler(cfg, { store: memoryStore(), now: () => NOW });
  const tok = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  return h(new Request('http://x.test/api/office/status', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok}` } }), { ip: '4.4.4.4' }).then((r: Response) => r.json());
}

describe('Admin menu hook', () => {
  afterEach(() => {
    officeStatus.value = null;
    elevation.value = null;
    reviewerSession.value = null;
  });
  it('v1.14.18 (Gabe t387u): MIMA_ADMIN_APP is ON by default on TEST and LIVE; =0 or MIMA_FLAG_DEFAULTS=0 turns it off', async () => {
    expect((await status()).adminApp).toBe(true);
    expect((await status({}, 'production')).adminApp).toBe(true);
    expect((await status({ MIMA_ADMIN_APP: '0' }, 'production')).adminApp).toBe(false);
    expect((await status({ MIMA_FLAG_DEFAULTS: '0' }, 'production')).adminApp).toBe(false);
    expect((await status({ MIMA_ADMIN_APP: '1' })).adminApp).toBe(true);
    expect((await status({ MIMA_ADMIN_APP: '1' }, 'production')).adminApp).toBe(true);
  });
  it('shows Admin for coach and admin sessions before personal sign-in, then hides it on expiry', () => {
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, adminApp: true };
    expect(adminAppVisible()).toBe(false);
    for (const role of ['coach', 'admin'] as const) {
      elevation.value = { role, token: 'session', expiresAt: Date.now() + 60_000 } as never;
      expect(adminAppVisible()).toBe(true);
    }
    elevation.value = { role: 'coach', token: 'session', expiresAt: Date.now() - 1 } as never;
    expect(adminAppVisible()).toBe(false);
  });
  it('lazy-loads the app for an eligible session when the flag is on', async () => {
    elevation.value = { role: 'admin', token: 't', expiresAt: Date.now() + 60_000 } as never;
    officeStatus.value = { enabled: true, admin: true, adminPinSet: true, adminApp: false };
    expect(adminAppVisible()).toBe(false);
    officeStatus.value = { ...officeStatus.value, adminApp: true };
    expect(adminAppVisible()).toBe(true);
    const load = adminAppLoader();
    expect(load).toBeTypeOf('function');
    expect((await load?.())?.default).toBeTypeOf('function');
  });
  it('the menu mounts the tile + host and the hook is a lazy glob (no static import of src/admin)', () => {
    const menu = readFileSync(join(root, 'src/ui/CoachMenu.tsx'), 'utf8');
    expect(menu).toMatch(/<AdminAppTile \/>/);
    expect(menu).toMatch(/<AdminAppHost \/>/);
    const hook = readFileSync(join(root, 'src/ui/AdminAppHook.tsx'), 'utf8');
    expect(hook).toMatch(/import\.meta\.glob<AdminModule>\('\.\.\/admin\/AdminApp\.tsx'\)/);
    expect(hook).not.toMatch(/from '\.\.\/admin\//);
    expect(hook).toMatch(/aria-label="Admin"/);
  });
});
