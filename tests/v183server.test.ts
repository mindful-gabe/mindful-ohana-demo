// v1.8.3: real Quo sending. Kill switch, TEST allowlist, coach only, one text per requestId, logged.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession, smsFingerprint } from '../server/secure.mjs';

const NOW = Date.parse('2026-11-16T22:00:00Z');
const GABE = '+18085550100';
const PARENT = '(808) 555-0142';

function setup(extra: Record<string, string> = {}, profile = 'test') {
  // v1.12.x: MIMA_SMS_DRY_RUN=0 keeps these v1.8.3 key/no-key checks; a personal coach PIN is now needed to send (Gabe t267u).
  const env = { AIRTABLE_PAT: 'patFAKEunitTest183.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, MIMA_SMS_DRY_RUN: '0', MIMA_PARENT_SMS: '1', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), ...extra };
  const cfg = loadSecureConfig(env);
  const sent: { url: string; headers: Record<string, string>; body: { content: string; from: string; to: string[] } }[] = [];
  const fetchImpl = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ data: { id: 'ACmsg0001', status: 'queued' } }), { status: 202 });
  };
  const store = memoryStore();
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { client: { fields: {} }, store, now: () => NOW, fetchImpl, log: (s: string) => logs.push(s) });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const personal = signSession({ role: 'reviewer', gymId: cfg.gymId, now: NOW, sub: 'gabe' }, env.SESSION_SECRET).token;
  const base = { Origin: 'http://x.test', Authorization: `Bearer ${device}` };
  const status = () => h(new Request('http://x.test/api/sms/status', { headers: base }), { ip: '1.1.1.1' });
  const send = (body: unknown, withCoach = true) =>
    h(new Request('http://x.test/api/sms/send', { method: 'POST', body: JSON.stringify(body), headers: { ...base, 'Content-Type': 'application/json', ...(withCoach ? { 'X-Coach-Token': coach, 'X-Reviewer-Token': personal } : {}) } }), { ip: '1.1.1.1' });
  return { status, send, sent, store, logs, cfg };
}
const KEYS = { QUO_API_KEY: 'quo-test-key', QUO_FROM_NUMBER: '+18085550185' };

describe('v1.8.3 Quo sending', () => {
  it('no key -> sending is off and nothing is sent (kill switch)', async () => {
    const { status, send, sent } = setup();
    expect(await (await status()).json()).toEqual({ enabled: false, testOnly: true, dryRun: false, ai: false }); // v1.14.4: ai = is the AI key set (yes/no only)
    const r = await send({ to: GABE, text: 'Hi', requestId: 'req-000001' });
    expect(r.status).toBe(503);
    expect(sent).toHaveLength(0);
  });

  it('TEST: only allowlisted numbers; a parent number is blocked with a clear message', async () => {
    const { status, send, sent } = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: '808-555-0100' });
    expect(await (await status()).json()).toEqual({ enabled: true, testOnly: true, dryRun: false, ai: false });
    const r = await send({ to: PARENT, text: 'Hi', requestId: 'req-000002' });
    expect(r.status).toBe(403);
    expect((await r.json()).message).toMatch(/TEST site.*Nothing was sent/);
    expect(sent).toHaveLength(0);
  });

  it('TEST with no allowlist: sending is off', async () => {
    const { status } = setup(KEYS);
    expect((await (await status()).json()).enabled).toBe(false);
  });

  it('sends one text from the studio line, logs it, and a retry with the same requestId never texts twice', async () => {
    const { send, sent, store, logs } = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: GABE });
    const r = await send({ to: GABE, text: 'Hi Nora, Coach Gabe here.', requestId: 'req-000003' });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ id: 'ACmsg0001', status: 'queued' });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://api.openphone.com/v1/messages');
    expect((sent[0] as unknown as { headers: Record<string, string> }).headers['Content-Type']).toBe('application/json');
    expect(sent[0].headers.Authorization).toBe('quo-test-key');
    expect(sent[0].body).toEqual({ content: 'Hi Nora, Coach Gabe here.', from: '+18085550185', to: [GABE] });
    expect((await send({ to: GABE, text: 'Hi Nora, Coach Gabe here.', requestId: 'req-000003' })).status).toBe(200);
    expect(sent).toHaveLength(1);
    const day = await store.get('smslog:2026-11-16');
    expect(day[0]).toMatchObject({ by: 'coach', to: GABE, text: 'Hi Nora, Coach Gabe here.', id: 'ACmsg0001' });
    expect(logs.join('\n')).not.toContain('quo-test-key');
    expect(logs.join('\n')).not.toContain('5550100');
  });

  it('needs the coach session and exactly { to, text, requestId }', async () => {
    const { send, sent } = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: GABE });
    expect((await send({ to: GABE, text: 'Hi', requestId: 'req-000004' }, false)).status).toBe(403);
    expect((await send({ to: GABE, text: 'Hi', requestId: 'req-000004', from: '+1' })).status).toBe(400);
    expect((await send({ to: '12', text: 'Hi', requestId: 'req-000004' })).status).toBe(400);
    expect((await send({ to: GABE, text: '', requestId: 'req-000004' })).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('the key can only go to the Quo API host', () => {
    expect(() => setup({ ...KEYS, QUO_API_BASE: 'https://evil.example.com' })).toThrow(/QUO_API_BASE/);
    expect(setup({ ...KEYS, QUO_API_BASE: 'https://api.openphone.com/v9' }).cfg.sms.base).toBe('https://api.openphone.com');
  });

  it('a lost answer is never reported as "not sent", and a retry is refused; same text + number in 24h asks first', async () => {
    const env = { ...KEYS, MIMA_SMS_TEST_ALLOWLIST: GABE };
    const { send, sent, store } = setup(env);
    // reused request id with different words -> refused
    expect((await send({ to: GABE, text: 'One', requestId: 'req-000010' })).status).toBe(201);
    expect((await send({ to: GABE, text: 'Two', requestId: 'req-000010' })).status).toBe(409);
    // same number + same words, new id -> duplicate check; confirmDuplicate sends
    const dup = await send({ to: GABE, text: 'One', requestId: 'req-000011' });
    expect(dup.status).toBe(409);
    expect((await dup.json()).error).toBe('duplicate');
    expect((await send({ to: GABE, text: 'One', requestId: 'req-000011', confirmDuplicate: true })).status).toBe(201);
    expect(sent).toHaveLength(2);
    // a pending attempt (answer lost) -> retry refused, nothing sent
    await store.set('sms:req-000012', { state: 'pending', fp: smsFingerprint(GABE, 'Three') });
    const again = await send({ to: GABE, text: 'Three', requestId: 'req-000012' });
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe('maybe_sent');
    expect(sent).toHaveLength(2);
  });

  it('rejects invalid US numbers', async () => {
    const { send } = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: GABE });
    expect((await send({ to: '(108) 555-0100', text: 'Hi', requestId: 'req-000013' })).status).toBe(400);
  });

  it('LIVE base sends to any valid number (no allowlist)', async () => {
    const { send, sent } = setup(KEYS, 'production');
    expect((await send({ to: PARENT, text: 'Hi', requestId: 'req-000005' })).status).toBe(201);
    expect(sent[0].body.to).toEqual(['+18085550142']);
  });
});
