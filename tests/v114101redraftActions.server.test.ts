// v1.14.101 (Gabe 28 Nov: "yes, a redraft also replaces Proposed actions, and the old ones are saved to the AI chat log, the same as
// the reply"). MIMA_ACTION_ITEMS_REDRAFT, TEST base only. The redraft write may now carry new
// Proposed actions (with or without a new reply); the old actions go to the AI chat log the same way; nothing is sent and nothing
// acts on the actions (Should bots act? is never part of it). Fake Airtable + a fake AI endpoint; made-up item; fixture keys only.
import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { ACTION_ITEMS_TEST, actionItemWriteKind, redraftResultFields } from '../server/actionItems.mjs';

const F = ACTION_ITEMS_TEST.fields as Record<string, string>;
const ID = 'recDemolnJaOeXWwl';
const NOW = Date.parse('2026-11-28T02:05:00Z'); // Nov 27, 4:05 PM HST
const SECRET = 's'.repeat(48);
const token = 'mimabot_grok_' + randomBytes(33).toString('base64url');
const KEYS = `grok:${createHash('sha256').update(token).digest('hex')}`;
const OLD_SMS = 'Aloha Pat! Call us at (808) 555-0100 about Tuesday.';
const OLD_ACTIONS = 'Move Finn from Mon 3:10 to Tue 3:10 Mini Ninjas';

function setup({ profile = 'test', ai = 'ok', actions = OLD_ACTIONS }: { profile?: 'test' | 'production'; ai?: 'ok' | 'actions-fail'; actions?: string } = {}) {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEredraft101.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'),
    MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL', MIMA_ACTION_ITEMS: '1', MIMA_ACTION_ITEMS_WRITES: '1',
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('5150'), ANTHROPIC_API_KEY: 'fixture-ai-key-for-tests', MIMA_INBOX_BOT_KEYS: KEYS };
  const cfg = loadSecureConfig(e);
  let fields: Record<string, unknown> = { [F.shortTitle]: 'Call back about Tuesday', [F.status]: 'Open', [F.proposedSms]: OLD_SMS, [F.aiLog]: 'Bot: drafted.', [F.submitResponse]: false, ...(actions ? { [F.proposedActions]: actions } : {}) };
  const patches: Record<string, unknown>[] = [];
  const aiBodies: string[] = [];
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method || 'GET';
    calls.push(`${method} ${url}`);
    if (String(url).includes('anthropic.com')) {
      aiBodies.push(init.body!);
      const forActions = /proposed staff actions/.test(init.body!);
      if (forActions && ai === 'actions-fail') return new Response('{}', { status: 500 });
      return new Response(JSON.stringify({ content: [{ type: 'text', text: forActions ? 'Move Finn to Tue 3:10 Mini Ninjas starting Dec 1' : 'Aloha Pat! Tuesday at 4 works, starting Dec 1.' }] }), { status: 200 });
    }
    if (method === 'PATCH') { const b = JSON.parse(init.body!); patches.push(b.fields); fields = { ...fields, ...b.fields }; }
    return new Response(JSON.stringify(method === 'GET' ? { records: [{ id: ID, fields }] } : { id: ID, fields }), { status: 200 });
  });
  const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW, fetchImpl: fetchImpl as never, log: () => {} });
  const tok = (role: string, sub?: string) => signSession({ role, sub, gymId: cfg.gymId, now: NOW }, SECRET).token;
  const redraft = async (text: string) => {
    const r = await h(new Request(`http://x.test/api/action-items/${ID}/response`, { method: 'PATCH', headers: { Origin: 'http://x.test', 'Content-Type': 'application/json',
      Authorization: `Bearer ${tok('device')}`, 'X-Coach-Token': tok('coach'), 'X-Reviewer-Token': tok('reviewer', 'gabe') }, body: JSON.stringify({ text, redraft: true }) }));
    return { status: r.status, json: JSON.parse(await r.text()) };
  };
  const bot = async (body: unknown) => {
    const r = await h(new Request(`http://x.test/api/action-items/bot/${ID}/redraft`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    return { status: r.status, json: JSON.parse(await r.text()) };
  };
  return { redraft, bot, patches, aiBodies, calls, fields: () => fields };
}

describe('the redraft fields carry Proposed actions the same way as the reply', () => {
  it('both replaced; the old reply, then the old actions, appended to the AI chat log with the time and who', () => {
    const out = redraftResultFields(F, { proposedSms: 'Old reply', proposedActions: 'Old action', aiLog: 'Earlier note' }, { reply: 'New reply', actions: 'New action' }, NOW, 'Gabe');
    expect(out).toEqual({ [F.submitResponse]: false, [F.proposedSms]: 'New reply', [F.proposedActions]: 'New action',
      [F.aiLog]: 'Earlier note\n\n[Nov 27, 2026 4:05 PM HST] Previous suggested reply (replaced by redraft, Gabe): Old reply\n\n[Nov 27, 2026 4:05 PM HST] Previous proposed actions (replaced by redraft, Gabe): Old action' });
  });
  it('actions only: the reply is untouched; unchanged actions keep no log entry', () => {
    expect(redraftResultFields(F, { proposedSms: 'R', proposedActions: 'A', aiLog: '' }, { actions: 'B' }, NOW, 'grok'))
      .toEqual({ [F.submitResponse]: false, [F.proposedActions]: 'B', [F.aiLog]: '[Nov 27, 2026 4:05 PM HST] Previous proposed actions (replaced by redraft, grok): A' });
    expect(redraftResultFields(F, { proposedSms: 'R', proposedActions: 'A', aiLog: 'x' }, { actions: 'A' }, NOW)).toEqual({ [F.submitResponse]: false, [F.proposedActions]: 'A' });
    expect(redraftResultFields(F, { proposedSms: 'R', aiLog: '' }, 'S', NOW)).toEqual({ [F.submitResponse]: false, [F.proposedSms]: 'S', [F.aiLog]: '[Nov 27, 2026 4:05 PM HST] Previous suggested reply (replaced by redraft): R' }); // v1.14.93 callers
  });
  it('the allowlist: reply and/or actions (+ log), Submit response false; nothing else, never Should bots act?', () => {
    const kind = (fields: Record<string, unknown>) => actionItemWriteKind({ typecast: false, fields }, ACTION_ITEMS_TEST);
    expect(kind({ [F.submitResponse]: false, [F.proposedActions]: 'B' })).toBe('redraft-result');
    expect(kind({ [F.submitResponse]: false, [F.proposedSms]: 'S', [F.proposedActions]: 'B', [F.aiLog]: 'log' })).toBe('redraft-result');
    expect(kind({ [F.submitResponse]: false, [F.aiLog]: 'log' })).toBeNull(); // neither reply nor actions
    expect(kind({ [F.submitResponse]: false, [F.proposedActions]: '  ' })).toBeNull();
    expect(kind({ [F.submitResponse]: false, [F.proposedActions]: 'x'.repeat(2001) })).toBeNull();
    expect(kind({ [F.submitResponse]: true, [F.proposedActions]: 'B' })).toBeNull();
    expect(kind({ [F.submitResponse]: false, [F.proposedActions]: 'B', [F.shouldAct]: 'Yes, complete the actions at left' })).toBeNull();
    expect(kind({ [F.submitResponse]: false, [F.proposedActions]: 'B', [F.status]: 'Closed' })).toBeNull();
  });
});

describe('the bot redrafts Proposed actions', () => {
  it('{actions}: Proposed actions replaced, old ones in the AI chat log, reply untouched, one PATCH, no text', async () => {
    const s = setup();
    const r = await s.bot({ actions: 'Move Finn to Tue 3:10 starting Dec 1' });
    expect(r.status).toBe(200);
    expect(s.patches).toHaveLength(1);
    expect(Object.keys(s.patches[0]).sort()).toEqual([F.aiLog, F.proposedActions, F.submitResponse].sort());
    expect(s.fields()[F.proposedActions]).toBe('Move Finn to Tue 3:10 starting Dec 1');
    expect(s.fields()[F.proposedSms]).toBe(OLD_SMS);
    expect(String(s.fields()[F.aiLog])).toMatch(/Bot: drafted\.\n\n\[Nov 27, 2026 4:05 PM HST\] Previous proposed actions \(replaced by redraft, grok\): Move Finn from Mon 3:10/);
    expect(s.calls.some((c) => /quo|openphone|\/sms|webhook|hooks\./i.test(c))).toBe(false);
  });
  it('{reply, actions} in one PATCH; any other key 400; empty actions 400', async () => {
    const s = setup();
    expect((await s.bot({ reply: 'Aloha Pat! Tuesday at 4.', actions: 'Move Finn to Tue' })).status).toBe(200);
    expect(Object.keys(s.patches[0]).sort()).toEqual([F.aiLog, F.proposedActions, F.proposedSms, F.submitResponse].sort());
    expect((await s.bot({ actions: 'x', act: true })).status).toBe(400);
    expect((await s.bot({ actions: '' })).status).toBe(400);
    expect(s.patches).toHaveLength(1);
  });
  it('LIVE: refused, nothing written', async () => {
    const s = setup({ profile: 'production' });
    expect((await s.bot({ actions: 'Move Finn' })).status).toBe(403);
    expect(s.patches).toHaveLength(0);
  });
});

describe('Redraft in the app also redrafts Proposed actions', () => {
  it('the reply and the actions are both rewritten with the instructions and applied in one redraft PATCH', async () => {
    const s = setup();
    const r = await s.redraft('Tuesday at 4 works, and start Dec 1.');
    expect(r.status).toBe(200);
    expect(r.json.redraft).toBe('applied');
    expect(r.json.message).toBeUndefined();
    const last = s.patches.at(-1)!;
    expect(last[F.proposedSms]).toBe('Aloha Pat! Tuesday at 4 works, starting Dec 1.');
    expect(last[F.proposedActions]).toBe('Move Finn to Tue 3:10 Mini Ninjas starting Dec 1');
    expect(String(last[F.aiLog])).toMatch(/Previous suggested reply \(replaced by redraft, Gabe\): Aloha Pat! Call us at[\s\S]*Previous proposed actions \(replaced by redraft, Gabe\): Move Finn from Mon/);
    expect(s.patches.some((p) => F.shouldAct in p)).toBe(false);
    expect(s.aiBodies).toHaveLength(2);
  });
  it('the rewrite starts from the record itself: a phone number in the old reply is kept (the detail view hides it)', async () => {
    const s = setup();
    await s.redraft('Shorter please.');
    const smsCall = s.aiBodies.find((b) => !/proposed staff actions/.test(b))!;
    expect(smsCall).toContain('(808) 555-0100');
    expect(String(s.patches.at(-1)![F.aiLog])).toContain('(808) 555-0100'); // the old reply is kept whole in the log
  });
  it('the actions AI fails: the reply is still applied and the app says the action was not changed', async () => {
    const s = setup({ ai: 'actions-fail' });
    const r = await s.redraft('Tuesday at 4.');
    expect(r.json.redraft).toBe('applied');
    expect(r.json.message).toMatch(/suggested action wasn't changed/);
    expect(s.fields()[F.proposedActions]).toBe(OLD_ACTIONS);
    expect(F.proposedActions in s.patches.at(-1)!).toBe(false);
  });
  it('no Proposed actions on the item: only the reply is rewritten (one AI call)', async () => {
    const s = setup({ actions: '' });
    const r = await s.redraft('Tuesday at 4.');
    expect(r.json.redraft).toBe('applied');
    expect(s.aiBodies).toHaveLength(1);
  });
});
