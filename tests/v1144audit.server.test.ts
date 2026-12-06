// v1.14.4 gap audit: /api/sms/status says whether the AI key is set (yes/no only; the key itself never leaves the server).
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';

const SECRET = 's'.repeat(48);
async function status(extra: Record<string, string>) {
  const env = { AIRTABLE_PAT: 'patFAKEaudit.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', ...extra };
  const cfg = loadSecureConfig(env);
  const fetchImpl = async () => { throw new Error('must not call out'); };
  const client = createAirtableClient(cfg, { fetchImpl, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => Date.now(), fetchImpl, log: () => {} });
  const tok = signSession({ role: 'device', gymId: cfg.gymId, now: Date.now() }, SECRET).token;
  const r = await h(new Request('http://x.test/api/sms/status', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok}` } }));
  return { code: r.status, text: await r.text() };
}
describe('v1.14.4 AI key status', () => {
  it('ai: false without ANTHROPIC_API_KEY, true with it; the key is never in the reply', async () => {
    const off = await status({});
    expect(off.code).toBe(200);
    expect(JSON.parse(off.text).ai).toBe(false);
    const key = 'sk-ant-FAKEkeyForTestOnly-' + 'x'.repeat(20);
    const on = await status({ ANTHROPIC_API_KEY: key });
    expect(JSON.parse(on.text).ai).toBe(true);
    expect(on.text).not.toContain(key);
  });
});
