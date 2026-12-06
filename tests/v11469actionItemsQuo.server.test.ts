// v1.14.69: Quo text history in the Action Item detail and the
// number for a filled-in Open in Quo. READ ONLY (Quo GET only, never a send), behind MIMA_ACTION_ITEMS_QUO: TEST only with "1",
// never on LIVE. Phones are never logged in full. Fake Airtable + fake Quo, made-up people and 555 numbers; nothing calls out.
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { actionItemsQuoEnabled, ACTION_ITEMS_TEST, recipientGuardians } from '../server/actionItems.mjs';

const NOW = Date.parse('2026-11-27T20:00:00Z');
const SECRET = 's'.repeat(48);
const F = ACTION_ITEMS_TEST.fields as Record<string, string>;
const PAT_PHONE = '+18085550100';
const SAM_PHONE = '+18085550111';

function setup(env: Record<string, string> = {}, profile: 'test' | 'production' = 'test', opts: { recipient?: string; quoMessages?: unknown[]; quoKey?: boolean } = {}) {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEquo11469.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_LOCAL_HARNESS: '1',
    AIRTABLE_PROFILE: profile, AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL', MIMA_ACTION_ITEMS: '1',
    ...(opts.quoKey === false ? {} : { QUO_API_KEY: 'fake-quo-key-for-tests', QUO_FROM_NUMBER: '+18085550199' }), ...env };
  const cfg = loadSecureConfig(e);
  const calls: { method: string; url: string }[] = [];
  const logs: string[] = [];
  const item = { id: 'recDemolnJaOeXWwl', fields: { [F.shortTitle]: 'Call back about Tuesday', [F.student]: ['recDemoToVcDoAwpu'], [F.status]: 'Open', ...(opts.recipient ? { [F.proposedRecipient]: opts.recipient } : {}) } };
  const quoMessages = opts.quoMessages ?? [
    { from: PAT_PHONE, to: ['+18085550199'], direction: 'incoming', text: 'Can Sample do Tuesdays? Call me at 808-555-0100', createdAt: '2026-11-25T19:10:00.000Z' },
    { from: '+18085550199', to: [PAT_PHONE], direction: 'outgoing', text: 'Let me check!', createdAt: '2026-11-25T19:30:00.000Z' },
  ];
  const fetchImpl = vi.fn(async (url: string, init: { method?: string } = {}) => {
    const method = init.method || 'GET';
    calls.push({ method, url: String(url) });
    const u = new URL(String(url));
    if (u.host === 'api.openphone.com') {
      if (u.pathname === '/v1/phone-numbers') return new Response(JSON.stringify({ data: [{ id: 'PN1', number: '+18085550199' }] }), { status: 200 });
      if (u.pathname === '/v1/messages') {
        const who = u.searchParams.getAll('participants')[0];
        return new Response(JSON.stringify({ data: who === PAT_PHONE ? quoMessages : [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }
    if (u.pathname.includes(ACTION_ITEMS_TEST.table) || u.pathname.includes('tblDemoBMbXPuyXAZ')) return new Response(JSON.stringify({ records: [item] }), { status: 200 });
    if (u.pathname.endsWith('/recDemoToVcDoAwpu')) return new Response(JSON.stringify({ id: 'recDemoToVcDoAwpu', fields: { fldDemoanOklPBrtX: 'Sample Kid', fldDemonUmkYYivIQ: ['recDemoBsIaQwzWbc'], fldDemobmGqXotVHR: ['recDemoKGMojyKFSq'] } }), { status: 200 });
    if (u.pathname.endsWith('/recDemoBsIaQwzWbc')) return new Response(JSON.stringify({ id: 'recDemoBsIaQwzWbc', fields: { fldDemoGuUXsqqGPT: 'Pat', fldDemobGQEKwlEMh: 'Guardian', fldDemoLGGfDkUdCu: '(808) 555-0100' } }), { status: 200 });
    if (u.pathname.endsWith('/recDemoKGMojyKFSq')) return new Response(JSON.stringify({ id: 'recDemoKGMojyKFSq', fields: { fldDemoGuUXsqqGPT: 'Sam', fldDemobGQEKwlEMh: 'Guardian', fldDemoLGGfDkUdCu: '808-555-0111' } }), { status: 200 });
    if (u.pathname.includes('tblDemoYbCKcAQWGf')) return new Response(JSON.stringify({ records: [{ id: 'recDemoToVcDoAwpu', fields: { fldDemoanOklPBrtX: 'Sample Kid' } }] }), { status: 200 });
    return new Response(JSON.stringify({ records: [] }), { status: 200 });
  });
  const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW, fetchImpl: fetchImpl as never, log: (s: string) => logs.push(s) });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, SECRET).token;
  const call = async (path: string, o: { method?: string; coach?: boolean } = {}) => {
    const headers: Record<string, string> = { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(o.coach === false ? {} : { 'X-Coach-Token': tok('coach') }) };
    const r = await h(new Request(`http://x.test${path}`, { method: o.method || 'GET', headers }));
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  return { call, calls, logs };
}
const ON = { MIMA_ACTION_ITEMS_QUO: '1' };
const PATH = '/api/action-items/recDemolnJaOeXWwl/recent';

describe('the flag', () => {
  it('TEST only with exactly "1"; never on LIVE, whatever the value', () => {
    expect(actionItemsQuoEnabled({}, 'test')).toBe(false);
    expect(actionItemsQuoEnabled({ MIMA_ACTION_ITEMS_QUO: 'true' }, 'test')).toBe(false);
    expect(actionItemsQuoEnabled({ MIMA_ACTION_ITEMS_QUO: '1' }, 'test')).toBe(true);
    expect(actionItemsQuoEnabled({ MIMA_ACTION_ITEMS_QUO: '1' }, 'production')).toBe(false);
  });
  it('off (TEST default, and LIVE even with "1"): 404 quo_history_off and Quo is never called', async () => {
    for (const s of [setup(), setup({ ...ON }, 'production')]) {
      const r = await s.call(PATH);
      expect(r).toMatchObject({ status: 404, json: { error: 'quo_history_off' } });
      expect(s.calls.some((c) => c.url.includes('openphone'))).toBe(false);
    }
    expect((await setup().call('/api/office/status')).json.actionItemsQuo).toBe(false);
    expect((await setup(ON).call('/api/office/status')).json.actionItemsQuo).toBe(true);
  });
  it('no Quo key on the site: 503 naming QUO_API_KEY and QUO_FROM_NUMBER', async () => {
    const s = setup(ON, 'test', { quoKey: false });
    const r = await s.call(PATH);
    expect(r).toMatchObject({ status: 503, json: { error: 'quo_not_configured' } });
    expect(r.json.message).toMatch(/QUO_API_KEY and QUO_FROM_NUMBER/);
  });
  it('needs a coach session', async () => {
    expect((await setup(ON).call(PATH, { coach: false })).status).toBe(403);
  });
});

describe('Quo history (read only)', () => {
  it('newest first, phones and emails removed, the reply number for Open in Quo; only GETs, never a send', async () => {
    const s = setup(ON);
    const r = await s.call(PATH);
    expect(r.status).toBe(200);
    expect(r.json.messages.map((m: { direction: string }) => m.direction)).toEqual(['outgoing', 'incoming']);
    expect(r.json.messages[1]).toMatchObject({ guardian: 'Pat Guardian', text: 'Can Sample do Tuesdays? Call me at [phone]' });
    expect(r.json.quoTo).toEqual([{ name: 'Pat Guardian', phone: PAT_PHONE }]);
    expect(r.json.complete).toBe(true);
    const quo = s.calls.filter((c) => c.url.includes('openphone'));
    expect(quo.length).toBeGreaterThan(0);
    expect(quo.every((c) => c.method === 'GET' && /\/v1\/(phone-numbers|messages)\b/.test(c.url))).toBe(true);
    expect(s.calls.every((c) => c.method === 'GET')).toBe(true); // no Airtable write, no Quo send, no webhook
  });
  it('logs never hold a full phone number or a message body', async () => {
    const s = setup(ON);
    await s.call(PATH);
    const all = s.logs.join('\n');
    expect(all).toMatch(/recent n=2 to=\*\*\*0100/);
    expect(all).not.toMatch(/808|555-01|\+1808|Tuesdays/);
  });
  it('the reply number follows Proposed recipient (Guardian 2 / Both)', async () => {
    expect((await setup(ON, 'test', { recipient: 'Guardian 2' }).call(PATH)).json.quoTo).toEqual([{ name: 'Sam Guardian', phone: SAM_PHONE }]);
    expect((await setup(ON, 'test', { recipient: 'Both' }).call(PATH)).json.quoTo.map((x: { phone: string }) => x.phone)).toEqual([PAT_PHONE, SAM_PHONE]);
    expect(recipientGuardians([{ name: 'A', primary: false }, { name: 'B', primary: true }], null).map((g: { name: string }) => g.name)).toEqual(['B']);
  });
  it('at most 10 texts, from the last 30 days', async () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ from: PAT_PHONE, to: ['+18085550199'], direction: 'incoming', text: `Text ${i}`, createdAt: new Date(NOW - i * 3600_000).toISOString() }));
    const s = setup(ON, 'test', { quoMessages: many });
    const r = await s.call(PATH);
    expect(r.json.messages).toHaveLength(10);
    expect(r.json.messages[0].text).toBe('Text 0');
    const q = s.calls.find((c) => c.url.includes('/v1/messages'))!;
    expect(new URL(q.url).searchParams.get('createdAfter')).toBe(new Date(NOW - 30 * 86_400_000).toISOString());
  });
});
