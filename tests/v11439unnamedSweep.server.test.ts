/** @vitest-environment node */
// v1.14.39 (item 13 review of Codex #70): a PIN-only try in the Coach/Admin dialog (nobody named; the shared iPad) counts in one
// shared "unnamed" bucket per dialog. It still caps guessing (rotating devices/IPs cannot reset it), but mistypes on the iPad no
// longer lock every coach's own PIN on every phone (Gabe item 7: never lock the whole studio). Runtime-random PINs only.
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureConfig, NOW } from './jobH.fixture';
// @ts-expect-error plain .mjs server module
import { createSecureHandler, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { LOCKOUT_TEXT } from '../server/lockoutText.mjs';

// PIN hashing here is synchronous and these tests only await microtasks, so the worker never reaches its event loop. Vitest's
// worker RPC (onTaskUpdate) then times out after 60 s and fails the run although every test passed. Yield once per test.
beforeEach(() => new Promise<void>((resolve) => setImmediate(resolve)));

function setup() {
  const s = fixtureConfig();
  const handle = createSecureHandler(s.cfg, { store: s.store, now: () => NOW, fetchImpl: async () => { throw new Error('no upstream'); }, log: () => {} });
  const token = (role: string, sub?: string) => signSession({ role, sub, gymId: s.cfg.gymId, now: NOW }, s.env.SESSION_SECRET).token;
  let n = 0;
  const call = async (path: string, body: unknown, extra: Record<string, string> = {}) => {
    n++;
    const r = await handle(new Request(`https://sweep.example${path}`, {
      method: 'POST', headers: { Origin: 'https://sweep.example', 'Content-Type': 'application/json', Authorization: `Bearer ${token('device')}`,
        'X-Mima-Device': `sweepdevice${String(n).padStart(12, '0')}`, ...extra }, body: JSON.stringify(body),
    }), { ip: `198.51.100.${n % 250 + 1}` }); // a new device and wifi every try: only account-style buckets can stop this
    return { status: r.status, body: await r.json() };
  };
  return { ...s, call, token };
}

describe('v1.14.39 unnamed Coach/Admin dialog tries share one bucket', { timeout: 90_000 }, () => {
  it.each(['coach', 'admin'])('%s: 10 unnamed wrong PINs lock unnamed checks only; named sign-ins keep working', async (role) => {
    const s = setup();
    for (let i = 0; i < 10; i++) expect((await s.call('/api/auth', { role, pin: s.pins.wrong })).status).toBe(401);
    const locked = await s.call('/api/auth', { role, pin: s.pins.gabe });
    expect(locked).toMatchObject({ status: 429, body: { code: 'locked_out', scope: 'pin' } });
    expect(locked.body.message).toBe(LOCKOUT_TEXT.locked(locked.body.retryAfterSec, 'pin'));
    // Every coach can still sign in by name (phone) and through their personal session on the iPad.
    for (const key of ['gabe', 'renee', 'milo'] as const) expect((await s.call('/api/auth/coach', { coach: key, pin: s.pins[key] })).status).toBe(200);
    expect((await s.call('/api/auth', { role, pin: s.pins.renee }, { 'X-Reviewer-Token': s.token('reviewer', 'renee') })).status).toBe(200);
    // Shared PINs never use an account bucket.
    expect((await s.call('/api/auth', { role: 'coach', pin: s.pins.shared })).status).toBe(200);
    // The two dialogs have separate buckets.
    const other = role === 'coach' ? 'admin' : 'coach';
    expect((await s.call('/api/auth', { role: other, pin: s.pins.gabe })).status).toBe(200);
  });
  it('a named try still counts against that coach only, and a locked coach is never checked by an unnamed try', async () => {
    const s = setup();
    for (let i = 0; i < 10; i++) await s.call('/api/auth', { role: 'coach', coach: 'milo', pin: s.pins.wrong });
    expect((await s.call('/api/auth/coach', { coach: 'milo', pin: s.pins.milo })).status).toBe(429);
    expect((await s.call('/api/auth', { role: 'coach', pin: s.pins.milo })).status).toBe(401); // Milo skipped: no oracle
    expect((await s.call('/api/auth', { role: 'coach', pin: s.pins.gabe })).status).toBe(200);
  });
});
