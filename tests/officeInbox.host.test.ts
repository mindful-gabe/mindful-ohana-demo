// Office Inbox v1 glue: the real secure.mjs handler, not the module alone.
// Flag off = 404; bot tokens work only on /api/office-inbox/bot/*; sessions never work on bot routes. No Airtable writes.
import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';
import { officeInboxFakeStore } from './officeInbox.fake';

const NOW = Date.parse('2026-11-23T22:00:00Z'); // 12 PM HST

function setup(flag?: string) {
  const token = ['mimabot', 'chief', randomBytes(36).toString('base64url')].join('_');
  const hash = createHash('sha256').update(token).digest('hex');
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEunitTestINBX.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'),
    MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test',
    MIMA_INBOX_BOT_KEYS: `chief:${hash}`,
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee:Office:Renee,milo:Coach:Milo', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'),
    MIMA_REVIEWER_RENEE_PIN_HASH: hashPin('2837'), MIMA_REVIEWER_MILO_PIN_HASH: hashPin('3746'), ...(flag === undefined ? {} : { MIMA_OFFICE_INBOX: flag }) };
  const cfg = loadSecureConfig(e);
  const fake = createFakeAirtable(cfg, { records: [] });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW, fetchImpl: async () => new Response('{}', { status: 500 }),
    officeInboxDeps: { env: e, store: officeInboxFakeStore().store } });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: NOW, ...(sub ? { sub } : {}) }, e.SESSION_SECRET).token;
  const call = async (path: string, headers: Record<string, string>, method = 'GET', body?: unknown) => {
    const r = await h(new Request(`http://x.test${path}`, { method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined }), { ip: '4.4.4.4' });
    return { status: r.status, text: await r.text() };
  };
  const human = { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, 'X-Coach-Token': tok('admin', 'gabe'), 'X-Reviewer-Token': tok('reviewer', 'gabe') };
  const as = (key: string) => ({ ...human, 'X-Coach-Token': tok('admin', key), 'X-Reviewer-Token': tok('reviewer', key) });
  return { token, call, human, as, tok, fake, bot: { Authorization: `Bearer ${token}` } };
}

describe('Office Inbox host glue', () => {
  it('is 404 for humans and bots when MIMA_OFFICE_INBOX is unset (default) or 0', async () => {
    for (const flag of [undefined, '0']) {
      const s = setup(flag);
      expect((await s.call('/api/office-inbox/status', s.human)).status).toBe(404);
      expect((await s.call('/api/office-inbox/bot/threads', s.bot)).status).toBe(404);
    }
  });
  it('flag on: bot reads and writes the team thread with no Origin; author comes from the token', async () => {
    const s = setup('1');
    const list = await s.call('/api/office-inbox/bot/threads', s.bot);
    expect(list.status).toBe(200);
    const post = await s.call('/api/office-inbox/bot/threads/team/entries', s.bot, 'POST', { idempotencyKey: 'host-test-1', kind: 'note', body: 'Hi from a bot' });
    expect(post.status).toBe(201);
    expect(post.text).toContain('bot:chief');
    expect(post.text).not.toContain(s.token);
    expect(s.fake.calls.filter((c: { method: string }) => c.method !== 'GET')).toEqual([]);
  });
  it('a bot token is refused on every other API route', async () => {
    const s = setup('1');
    for (const path of ['/api/roster?date=2026-11-23', '/api/health', '/api/office-inbox/threads', '/api/office/status', '/api/sms/send']) {
      const r = await s.call(path, { ...s.bot, Origin: 'http://x.test' });
      expect(r.status, path).toBe(401);
    }
  });
  it('device / coach / reviewer sessions never work on bot routes', async () => {
    const s = setup('1');
    expect((await s.call('/api/office-inbox/bot/threads', s.human)).status).toBe(401);
  });
  it('human routes need the admin session and an allowed person; a plain coach is refused', async () => {
    const s = setup('1');
    { const r = await s.call('/api/office-inbox/status', s.human); expect(r.status, r.text).toBe(200); }
    const { 'X-Reviewer-Token': _r, ...noIdentity } = s.human;
    expect((await s.call('/api/office-inbox/status', noIdentity)).status).toBe(401);
    expect((await s.call('/api/office-inbox/status', s.as('renee'))).status).toBe(200);
    // v1.14.57: Office opened from Coach Mode sends a 'coach' session (with the person) plus the reviewer identity.
    const coachSession = { ...s.human, 'X-Coach-Token': s.tok('coach', 'gabe') };
    expect((await s.call('/api/office-inbox/status', coachSession)).status).toBe(200);
    expect((await s.call('/api/office-inbox/status', { ...s.human, 'X-Coach-Token': s.tok('coach', 'milo') })).status).toBe(403);
    expect((await s.call('/api/office-inbox/status', { ...s.human, 'X-Coach-Token': s.tok('device') })).status).toBe(401);
    expect((await s.call('/api/office-inbox/status', s.as('milo'))).status).toBe(403);
    expect((await s.call('/api/office-inbox/threads', s.human, 'DELETE')).status).toBeGreaterThanOrEqual(403);
  });
});
