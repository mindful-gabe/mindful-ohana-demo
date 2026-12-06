// v1.14.1: the bot answers a feedback item with the server-only secret; only the coach who sent it
// sees the reply. Made-up PINs, names and text only. (Node environment: happy-dom would drop the Origin header.)
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';

const NOW = Date.parse('2026-11-20T20:00:00Z');
const ADMIN = '739182';
const SECRET = 'f'.repeat(40);

function setup(extra: Record<string, string> = { MIMA_FEEDBACK_READ_SECRET: SECRET }) {
  const e = { AIRTABLE_PAT: 'patFAKEv1141.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_ADMIN_PIN_HASH: hashPin(ADMIN), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', ...extra };
  const cfg = loadSecureConfig(e);
  const h = createSecureHandler(cfg, { client: { fields: {} }, store: memoryStore(), now: () => NOW });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  const req = (path: string, o: { method?: string; body?: unknown; coach?: string | null; personal?: string | null; secret?: string; device?: boolean } = {}) =>
    h(
      new Request(`http://x.test${path}`, {
        method: o.method || 'GET',
        headers: {
          Origin: 'http://x.test',
          ...(o.device === false ? {} : { Authorization: `Bearer ${tok('device')}` }),
          ...(o.coach ? { 'X-Coach-Token': o.coach } : {}),
          ...(o.personal ? { 'X-Reviewer-Token': o.personal } : {}),
          ...(o.secret ? { 'X-Mima-Feedback-Secret': o.secret } : {}),
          ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      }),
      { ip: '4.4.4.4' },
    );
  const coach = async (key: string, first: string, pin: string) => {
    await req('/api/admin/coaches', { method: 'POST', coach: tok('admin'), body: { currentAdminPin: ADMIN, action: 'save', key, first, title: 'Coach', newPin: pin, confirmPin: pin } });
    return (await (await req('/api/review/auth', { method: 'POST', body: { reviewer: key, pin } })).json()).token as string;
  };
  return { req, coach };
}

describe('POST /api/feedback/reply (bot secret)', () => {
  it('off without the secret env; wrong secret 401; reply shows only to the coach who sent it; limits', async () => {
    expect((await setup({}).req('/api/feedback/reply', { method: 'POST', body: { id: 'x', text: 'y' }, device: false })).status).toBe(404);
    const s = setup();
    const milo = await s.coach('milo', 'Milo', '3691');
    const sam = await s.coach('sam', 'Sam', '4826');
    const sent = await (await s.req('/api/feedback', { method: 'POST', personal: milo, body: { text: 'The footer overlaps on my phone', requestId: 'fb_req_0001' } })).json();
    expect(sent.queue).toBe('review');
    const body = { id: sent.id, text: 'Thanks Milo, fixed in v1.14.0 (the footer wraps now).', by: 'Claude Code' };
    expect((await s.req('/api/feedback/reply', { method: 'POST', body, device: false })).status).toBe(401);
    expect((await s.req('/api/feedback/reply', { method: 'POST', body, device: false, secret: 'nope'.repeat(10) })).status).toBe(401);
    expect((await s.req('/api/feedback/reply', { method: 'POST', body: { ...body, text: 'x'.repeat(1001) }, device: false, secret: SECRET })).status).toBe(400);
    expect((await s.req('/api/feedback/reply', { method: 'POST', body: { ...body, id: 'fb_20261120_000000000000' }, device: false, secret: SECRET })).status).toBe(404);
    expect((await s.req('/api/feedback/reply', { method: 'POST', body, device: false, secret: SECRET })).status).toBe(200);
    const mine = (await (await s.req('/api/feedback', { personal: milo })).json()).items;
    expect(mine[0].replies).toEqual([{ at: new Date(NOW).toISOString(), text: body.text, by: 'Claude Code' }]);
    const other = (await (await s.req('/api/feedback', { personal: sam })).json()).items;
    expect(other).toEqual([]);
    for (let i = 0; i < 9; i++) await s.req('/api/feedback/reply', { method: 'POST', body, device: false, secret: SECRET });
    expect((await s.req('/api/feedback/reply', { method: 'POST', body, device: false, secret: SECRET })).status).toBe(409);
  });
});

