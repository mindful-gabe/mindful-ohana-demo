import { randomInt } from 'node:crypto';
// @ts-expect-error plain .mjs server module (same harness as v11434pinReset.test.ts)
import { hashPin, loadSecureConfig, memoryStore, signSession, createSecureHandler } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { trivialPin } from '../server/coachSignIn.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs local fake; never contacts Airtable
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

export const NOW = Date.parse('2026-11-23T03:00:00Z');
// Runtime-only synthetic PINs. No deployed PINs, hashes or tokens are fixtures.
export function fixturePins(count: number): string[] {
  const pins = new Set<string>();
  while (pins.size < count) {
    const candidate = Array.from({ length: 4 }, () => randomInt(10)).join('');
    // Avoid accidental matches in the response timestamp when checking that PINs are not returned.
    if (!trivialPin(candidate) && !String(NOW).includes(candidate)) pins.add(candidate);
  }
  return [...pins];
}
export function fixtureConfig(overrides: NodeJS.ProcessEnv = {}) {
  const [studio, shared, admin, gabe, renee, milo, temporary, next, wrong] = fixturePins(9);
  const env = {
    AIRTABLE_PAT: 'patFAKEjobH.' + 'a'.repeat(64), SESSION_SECRET: 'job-h-fixture-'.repeat(5),
    AIRTABLE_PROFILE: 'test', MIMA_LOCAL_HARNESS: '1', MIMA_ADMIN_APP: '1', MIMA_ADMIN_PINS: '1',
    MIMA_OFFICE: '1', MIMA_CLOCK_V2: '0',
    MIMA_STUDIO_PIN_HASH: hashPin(studio), MIMA_COACH_PIN_HASH: hashPin(shared), MIMA_ADMIN_PIN_HASH: hashPin(admin),
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee:Office:Renee,milo:Coach:Milo',
    MIMA_REVIEWER_GABE_PIN_HASH: hashPin(gabe), MIMA_REVIEWER_RENEE_PIN_HASH: hashPin(renee), MIMA_REVIEWER_MILO_PIN_HASH: hashPin(milo),
    ...overrides,
  };
  const cfg = loadSecureConfig(env);
  const store = memoryStore();
  const token = (role: string, sub?: string, expired = false) => signSession({
    role, sub, gymId: cfg.gymId, now: NOW, ...(expired ? { ttlMs: -1 } : {}),
  }, env.SESSION_SECRET).token;
  return { env, cfg, store, token, pins: { studio, shared, admin, gabe, renee, milo, temporary, next, wrong } };
}
export function secureFixture(overrides: NodeJS.ProcessEnv = {}) {
  const s = fixtureConfig(overrides);
  const fake = createFakeAirtable(s.cfg, { records: [] });
  const handler = createSecureHandler(s.cfg, {
    client: createAirtableClient(s.cfg, { fetchImpl: fake.fetch }), store: s.store, now: () => NOW, log: () => {},
  });
  let sequence = 0;
  const call = async (path: string, body?: unknown, headers: Record<string, string> = {}, method = 'POST') => {
    const response = await handler(new Request(`https://job-h.example${path}`, {
      method, headers: { Origin: 'https://job-h.example', 'Content-Type': 'application/json',
        'X-Mima-Device': `jobhdevice${String(++sequence).padStart(12, '0')}`, ...headers },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
    }), { ip: '192.0.2.23' });
    return { status: response.status, body: await response.json() };
  };
  return { ...s, call };
}
