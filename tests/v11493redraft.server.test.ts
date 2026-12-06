// v1.14.93 (Gabe 26 Nov 3:57 PM: "Yes, replace the reply and keep the old one in the AI log"; MIMA_ACTION_ITEMS_REDRAFT, TEST on / LIVE
// off). The bot's redraft for one Action item: Proposed SMS message = the new reply, the old reply appended to the AI chat log with
// the time, Submit response back to false. TEST base + table only; one exact PATCH shape; never a text. Fake Airtable, made-up item.
import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { ACTION_ITEMS_TEST, actionItemWriteKind, actionItemsRedraftEnabled, redraftLogEntry, redraftResultFields } from '../server/actionItems.mjs';

const F = ACTION_ITEMS_TEST.fields as Record<string, string>;
const ID = 'recDemolnJaOeXWwl';
const NOW = Date.parse('2026-11-28T02:05:00Z'); // Nov 27, 4:05 PM HST
const token = 'mimabot_grok_' + randomBytes(33).toString('base64url');
const KEYS = `grok:${createHash('sha256').update(token).digest('hex')}`;

function setup(env: Record<string, string> = {}, profile: 'test' | 'production' = 'test', status = 'Open') {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEredraft93.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'),
    MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL', MIMA_ACTION_ITEMS: '1', MIMA_ACTION_ITEMS_WRITES: '1',
    MIMA_INBOX_BOT_KEYS: KEYS, ...env };
  const cfg = loadSecureConfig(e);
  let fields: Record<string, unknown> = { [F.shortTitle]: 'Call back about Tuesday', [F.status]: status, [F.proposedSms]: 'Aloha Pat! Tuesday works.', [F.aiLog]: 'Bot: drafted from the absence on 11/25.', [F.submitResponse]: true };
  const patches: unknown[] = [];
  const calls: { method: string; url: string }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method || 'GET';
    calls.push({ method, url: String(url) });
    if (method === 'PATCH') { const b = JSON.parse(init.body!); patches.push(b); fields = { ...fields, ...b.fields }; }
    return new Response(JSON.stringify(method === 'GET' ? { records: [{ id: ID, fields }] } : { id: ID, fields }), { status: 200 });
  });
  const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW, fetchImpl: fetchImpl as never, log: (s: string) => logs.push(s) });
  const post = async (body: unknown, auth = `Bearer ${token}`, path = `/api/action-items/bot/${ID}/redraft`) => {
    const r = await h(new Request(`http://x.test${path}`, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    return { status: r.status, json: JSON.parse(await r.text()) };
  };
  return { post, patches, calls, logs, client, cfg, fields: () => fields };
}

describe('MIMA_ACTION_ITEMS_REDRAFT', () => {
  it('TEST on by default, LIVE off by default; an explicit value wins', () => {
    expect(actionItemsRedraftEnabled({}, 'test')).toBe(true);
    expect(actionItemsRedraftEnabled({}, 'production')).toBe(false);
    expect(actionItemsRedraftEnabled({ MIMA_ACTION_ITEMS_REDRAFT: '0' }, 'test')).toBe(false);
  });
});

describe('the redraft fields', () => {
  it('new reply in, old reply appended to the AI chat log with the HST time, Submit response false', () => {
    const out = redraftResultFields(F, { proposedSms: 'Old reply', aiLog: 'Earlier note' }, 'New reply', NOW, 'grok');
    expect(out).toEqual({ [F.proposedSms]: 'New reply', [F.submitResponse]: false, [F.aiLog]: 'Earlier note\n\n[Nov 27, 2026 4:05 PM HST] Previous suggested reply (replaced by redraft, grok): Old reply' });
    expect(redraftLogEntry('x', NOW)).toBe('[Nov 27, 2026 4:05 PM HST] Previous suggested reply (replaced by redraft): x');
    expect(redraftResultFields(F, { proposedSms: '', aiLog: 'log' }, 'First reply', NOW)).toEqual({ [F.proposedSms]: 'First reply', [F.submitResponse]: false }); // nothing to keep
  });
  it('only that exact shape is an allowed write; anything extra is refused', () => {
    const ok = { typecast: false, fields: redraftResultFields(F, { proposedSms: 'Old', aiLog: '' }, 'New', NOW) };
    expect(actionItemWriteKind(ok, ACTION_ITEMS_TEST)).toBe('redraft-result');
    expect(actionItemWriteKind({ typecast: false, fields: { ...ok.fields, [F.status]: 'Closed' } }, ACTION_ITEMS_TEST)).toBeNull();
    expect(actionItemWriteKind({ typecast: false, fields: { [F.proposedSms]: 'New', [F.submitResponse]: true } }, ACTION_ITEMS_TEST)).toBeNull();
    expect(actionItemWriteKind({ typecast: false, fields: { [F.aiLog]: 'only the log', [F.submitResponse]: false } }, ACTION_ITEMS_TEST)).toBeNull();
  });
});

describe('the bot route (TEST base only)', () => {
  it('applies the redraft in ONE PATCH on the TEST table; no text, no other call', async () => {
    const s = setup();
    const r = await s.post({ reply: 'Aloha Pat! Tuesday at 4 works, see you then.' });
    expect(r.status).toBe(200);
    expect(s.patches).toHaveLength(1);
    expect(s.patches[0]).toEqual({ fields: { [F.proposedSms]: 'Aloha Pat! Tuesday at 4 works, see you then.', [F.submitResponse]: false,
      [F.aiLog]: 'Bot: drafted from the absence on 11/25.\n\n[Nov 27, 2026 4:05 PM HST] Previous suggested reply (replaced by redraft, grok): Aloha Pat! Tuesday works.' }, typecast: false });
    expect(s.calls.filter((c) => c.method !== 'GET').every((c) => c.method === 'PATCH' && c.url.includes(ACTION_ITEMS_TEST.table))).toBe(true);
    expect(s.calls.some((c) => /openphone|quo|sms/i.test(c.url))).toBe(false);
    expect(s.logs.join('\n')).toMatch(/action_item redraft-result recDemolnJaOeXWwl by=bot:grok/);
    expect(r.json.item.proposedSms).toBe('Aloha Pat! Tuesday at 4 works, see you then.');
    expect(r.json.item.redraftRequested).toBe(false);
  });
  it('refused: LIVE (even with every flag), the flag off, a bad bot key, a closed item, extra body keys, an empty reply', async () => {
    const live = setup({ MIMA_ACTION_ITEMS_REDRAFT: '1' }, 'production');
    // LIVE writes can be on now, but Redraft stays TEST only (its own refusal code)
    expect((await live.post({ reply: 'x' })).json.error).toBe('action_items_redraft_off');
    expect(live.patches).toHaveLength(0);
    const off = setup({ MIMA_ACTION_ITEMS_REDRAFT: '0' });
    expect((await off.post({ reply: 'x' })).json.error).toBe('action_items_redraft_off');
    const s = setup();
    expect((await s.post({ reply: 'x' }, 'Bearer mimabot_grok_' + 'A'.repeat(44))).status).toBe(401);
    expect((await s.post({ reply: 'x', status: 'Closed' })).status).toBe(400);
    expect((await s.post({ reply: '   ' })).status).toBe(400);
    expect(s.patches).toHaveLength(0);
    const closed = setup({}, 'test', 'Closed');
    expect((await closed.post({ reply: 'x' })).status).toBe(409);
    expect(closed.patches).toHaveLength(0);
  });
  it('the Airtable client itself refuses a redraft write when the flag is off', async () => {
    const s = setup({ MIMA_ACTION_ITEMS_REDRAFT: '0' });
    await expect(s.client.patchActionItem(ID, redraftResultFields(F, { proposedSms: 'Old', aiLog: '' }, 'New', NOW), ACTION_ITEMS_TEST)).rejects.toMatchObject({ status: 403 });
  });
});
