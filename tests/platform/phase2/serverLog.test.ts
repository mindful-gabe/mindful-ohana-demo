// Platform phase 2: beacon lines kept 14 days in the server store, readable by Office (Admin session) through
// GET /api/platform/serverlog. Masked numbers, no message text.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../../../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../../../server/airtable.mjs';
// @ts-expect-error plain .mjs script module
import { createFakeAirtable } from '../../../scripts/fake-airtable.mjs';
// @ts-expect-error plain .mjs server module
import { hstDay, SERVERLOG_PREFIX } from '../../../server/platform.mjs';

const env = {
  AIRTABLE_PAT: 'patFAKEunitTest001.' + 'a'.repeat(64),
  SESSION_SECRET: 's'.repeat(48),
  MIMA_STUDIO_PIN_HASH: hashPin('4321'),
  MIMA_COACH_PIN_HASH: hashPin('5555'),
  MIMA_ADMIN_PIN_HASH: hashPin('7777'),
  MIMA_LOCAL_HARNESS: '1',
};

function setup() {
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg);
  const client = createAirtableClient(cfg, { fetchImpl: (u: string, i: RequestInit) => fake.fetch(u, i), limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const store = memoryStore();
  let t = Date.UTC(2026, 10, 18, 20, 0, 0);
  const h = createSecureHandler(cfg, { client, store, now: () => t, log: () => undefined });
  const req = (method: string, p: string, { body, headers = {} }: { body?: unknown; headers?: Record<string, string> } = {}) =>
    h(
      new Request('http://x.test' + p, {
        method,
        headers: { Origin: 'http://x.test', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { ip: '9.9.9.9' },
    );
  // v1.14.38 (review R1): the Coach / Admin dialogs need an unlocked device (a device session)
  const device = () => signSession({ role: 'device', gymId: cfg.gymId, now: t }, env.SESSION_SECRET).token;
  const auth = async (pin: string, role: string) => (await (await req('POST', '/api/auth', { body: { pin, role }, headers: role === 'studio' ? {} : { Authorization: `Bearer ${device()}` } })).json()).token as string;
  return { req, auth, store, advance: (ms: number) => (t += ms), now: () => t };
}

const beacon = { v: 1, kind: 'roster_load_failed', code: '503 unavailable', app: '1.9.0', route: 'roster', online: true, ua: 'iPad iOS 15.7 Safari 15.6' };

describe('GET /api/platform/serverlog', () => {
  it('needs the iPad session AND an Admin session (coach is not enough)', async () => {
    const s = setup();
    expect((await s.req('GET', '/api/platform/serverlog')).status).toBe(401);
    const dev = await s.auth('4321', 'studio');
    const coach = await s.auth('5555', 'coach');
    const admin = await s.auth('7777', 'admin');
    expect((await s.req('GET', '/api/platform/serverlog', { headers: { Authorization: `Bearer ${dev}` } })).status).toBe(403);
    expect((await s.req('GET', '/api/platform/serverlog', { headers: { Authorization: `Bearer ${dev}`, 'X-Coach-Token': coach } })).status).toBe(403);
    const ok = await s.req('GET', '/api/platform/serverlog', { headers: { Authorization: `Bearer ${dev}`, 'X-Coach-Token': admin } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ beacons: [], reviews: [], texts: [], stored: true });
    expect((await s.req('POST', '/api/platform/serverlog', { headers: { Authorization: `Bearer ${dev}`, 'X-Coach-Token': admin } })).status).toBe(405);
    expect((await s.req('GET', '/api/platform/serverlog?x=1', { headers: { Authorization: `Bearer ${dev}`, 'X-Coach-Token': admin } })).status).toBe(400);
    expect((await s.req('GET', '/api/platform/nope', { headers: { Authorization: `Bearer ${dev}` } })).status).toBe(404);
  });

  it('shows the day\'s beacon lines; texts and reviews come back masked, without message text', async () => {
    const s = setup();
    expect((await s.req('POST', '/api/beacon', { body: beacon })).status).toBe(204);
    const day = hstDay(s.now());
    await s.store.set(`smslog:${day}`, [{ state: 'sent', at: '2026-11-18T20:01:00.000Z', by: 'coach', to: '+18085550123', text: 'Sample text body', status: 'sent', test: true }]);
    await s.store.set(`reviewlog:${day}`, [{ at: '2026-11-18T20:02:00.000Z', reviewerLabel: 'Sample Reviewer', kind: 'absence', student: 'Sample Student', to: '***0123', originalText: 'x', finalText: 'Sample text body', result: 'sent', edited: true }]);
    const dev = await s.auth('4321', 'studio');
    const admin = await s.auth('7777', 'admin');
    const j = await (await s.req('GET', `/api/platform/serverlog?date=${day}`, { headers: { Authorization: `Bearer ${dev}`, 'X-Coach-Token': admin } })).json();
    expect(j.beacons).toHaveLength(1);
    expect(j.beacons[0].line).toContain('roster_load_failed');
    expect(j.texts).toEqual([{ at: '2026-11-18T20:01:00.000Z', by: 'coach', to: '***0123', status: 'sent', test: true }]);
    expect(j.reviews[0]).toEqual({ at: '2026-11-18T20:02:00.000Z', by: 'Sample Reviewer', kind: 'absence', result: 'sent', to: '***0123', edited: true });
    const raw = JSON.stringify(j);
    expect(raw).not.toContain('Sample text body');
    expect(raw).not.toContain('8085550123');
    expect(raw).not.toContain('Sample Student');
  });

  it('keeps at most 300 beacon lines a day and clears the day that falls out of the 14-day window', async () => {
    const s = setup();
    const old = hstDay(s.now() - 14 * 86_400_000);
    await s.store.set(`${SERVERLOG_PREFIX}${old}`, [{ at: 'x', line: 'old' }]);
    for (let i = 0; i < 3; i++) await s.req('POST', '/api/beacon', { body: { ...beacon, code: `50${i} x` } });
    expect(await s.store.get(`${SERVERLOG_PREFIX}${old}`)).toEqual([]);
    expect((await s.store.get(`${SERVERLOG_PREFIX}${hstDay(s.now())}`)).length).toBe(3);
  });
});
