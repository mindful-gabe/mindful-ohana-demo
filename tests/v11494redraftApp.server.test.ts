// v1.14.94 (MIMA_ACTION_ITEMS_REDRAFT): tapping Redraft in the app redrafts at once. The request is saved (Submit response = true), the
// reply is rewritten by the server's AI rewrite following the coach's instructions, and applied with the one redraft PATCH (new reply
// in, old reply into the AI chat log, Submit response = false). No AI key or an AI failure: the request stays for the bot. TEST base
// only; nothing is texted. Fake Airtable + a fake AI endpoint; made-up item; the AI key is a fixture value.
// @ts-expect-error plain .mjs server module
import { PROFILES } from '../server/config.mjs';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { ACTION_ITEMS_TEST } from '../server/actionItems.mjs';

const F = ACTION_ITEMS_TEST.fields as Record<string, string>;
const ID = 'recDemolnJaOeXWwl';
const NOW = Date.parse('2026-11-28T02:05:00Z');
const SECRET = 's'.repeat(48);

function setup(env: Record<string, string> = {}, ai: 'ok' | 'fail' = 'ok') {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEredraft94.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'),
    MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', AIRTABLE_BASE_ID: PROFILES.test.baseId, MIMA_ACTION_ITEMS: '1', MIMA_ACTION_ITEMS_WRITES: '1',
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('5150'), ANTHROPIC_API_KEY: 'fixture-ai-key-for-tests', ...env };
  const cfg = loadSecureConfig(e);
  let fields: Record<string, unknown> = { [F.shortTitle]: 'Call back about Tuesday', [F.status]: 'Open', [F.proposedSms]: 'Aloha Pat! Tuesday works.', [F.aiLog]: 'Bot: drafted.', [F.submitResponse]: false };
  const patches: Record<string, unknown>[] = [];
  const aiCalls: string[] = [];
  const fetchImpl = vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method || 'GET';
    if (String(url).includes('anthropic.com')) {
      aiCalls.push(init.body!);
      return ai === 'ok' ? new Response(JSON.stringify({ content: [{ type: 'text', text: 'Aloha Pat! Tuesday at 4 works. See you then!' }] }), { status: 200 }) : new Response('{}', { status: 500 });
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
  return { redraft, patches, aiCalls, fields: () => fields };
}

describe('Redraft in the app (TEST)', () => {
  it('saves the request, rewrites with the instructions, applies the redraft: new reply in, old one in the AI chat log', async () => {
    const s = setup();
    const r = await s.redraft('Say Tuesday at 4 works.');
    expect(r.status).toBe(200);
    expect(r.json.redraft).toBe('applied');
    expect(s.patches).toHaveLength(2);
    expect(s.patches[0]).toEqual({ [F.addResponse]: 'Say Tuesday at 4 works.', [F.submitResponse]: true });
    expect(s.patches[1][F.proposedSms]).toBe('Aloha Pat! Tuesday at 4 works. See you then!');
    expect(s.patches[1][F.submitResponse]).toBe(false);
    expect(String(s.patches[1][F.aiLog])).toMatch(/^Bot: drafted\.\n\n\[Nov 27, 2026 4:05 PM HST\] Previous suggested reply \(replaced by redraft, Gabe\): Aloha Pat! Tuesday works\.$/);
    expect(s.aiCalls[0]).toContain('Say Tuesday at 4 works.');
    expect(s.aiCalls[0]).toContain('Aloha Pat! Tuesday works.');
    expect(r.json.item.proposedSms).toBe('Aloha Pat! Tuesday at 4 works. See you then!');
  });
  it('the AI fails: the request stays for the bot (Submit response true), nothing else written', async () => {
    const s = setup({}, 'fail');
    const r = await s.redraft('Say Tuesday at 4 works.');
    expect(r.json).toMatchObject({ redraft: 'requested' });
    expect(r.json.message).toMatch(/saved for the bot/);
    expect(s.patches).toHaveLength(1);
    expect(s.fields()[F.submitResponse]).toBe(true);
  });
  it('no AI key, or the flag off: the old behaviour (request only, no AI call)', async () => {
    for (const env of [{ ANTHROPIC_API_KEY: '' }, { MIMA_ACTION_ITEMS_REDRAFT: '0' }] as Record<string, string>[]) {
      const s = setup(env);
      const r = await s.redraft('Say Tuesday at 4 works.');
      expect(r.json.redraft).toBe('requested');
      expect(s.patches).toHaveLength(1);
      expect(s.aiCalls).toHaveLength(0);
    }
  });
});
