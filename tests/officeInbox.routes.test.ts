import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createOfficeInboxRoutes, maskInboxPhones } from '../server/officeInbox.mjs';
import { createOfficeInboxStore } from '../server/officeInboxStore.mjs';
import { officeInboxFakeStore } from './officeInbox.fake';

function setup(flag: string | undefined = '1') {
  const token = ['mimabot', 'sample', randomBytes(36).toString('base64url')].join('_');
  const hash = createHash('sha256').update(token).digest('hex');
  const sessions = new Map<string, { r: string; s?: string }>();
  const session = (r: string, s?: string) => { const id = randomBytes(24).toString('base64url'); sessions.set(id, { r, s }); return id; };
  const device = session('device'), coach = session('admin'), reviewer = session('reviewer', 'renee');
  const human = { Authorization: `Bearer ${device}`, 'X-Coach-Token': coach, 'X-Reviewer-Token': reviewer };
  const bot = { Authorization: `Bearer ${token}` };
  const notifications = { put: vi.fn(async () => {}) }, log = vi.fn(), send = vi.fn();
  const repo = createOfficeInboxStore(officeInboxFakeStore().store);
  const env = { MIMA_OFFICE_INBOX: flag, MIMA_INBOX_BOT_KEYS: `sample:${hash}` };
  const ctx = { cfg: { baseId: 'appTESTOFFICE00000' }, env, repo, notifications, log, send,
    verifySession: (t: string) => sessions.get(t) || null };
  const handler = createOfficeInboxRoutes(ctx);
  const request = async (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = human) => {
    const req = new Request(`https://example.invalid${path}`, { method, headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const response = await handler(req);
    return { status: response?.status, body: response ? await response.json() : null };
  };
  return { token, hash, device, coach, reviewer, human, bot, repo, env, handler, request, session, notifications, log, send };
}
const root = '/api/office-inbox';
describe('Office Inbox routes', () => {
  it.each([undefined, '0', 'false', 'on'])('is inert unless explicitly on (%s)', async (flag) => {
    const s = setup(flag);
    // setup's default argument is deliberately bypassed for an unset flag.
    (s.env as Record<string, string | undefined>).MIMA_OFFICE_INBOX = flag;
    for (const path of ['', '/threads', '/threads/team', '/badge', '/contacts', '/bot/threads', '/bot/contacts', '/unknown']) {
      expect((await s.request(root + path)).status).toBe(404);
      expect((await s.request(root + path, 'POST', {}, s.bot)).status).toBe(404);
    }
  });
  it('accepts bot auth only inside the bot namespace, never human or unrelated APIs', async () => {
    const s = setup();
    expect((await s.request(`${root}/bot/threads`, 'GET', undefined, s.bot)).status).toBe(200);
    expect((await s.request(`${root}/threads`, 'GET', undefined, s.bot)).status).toBe(401);
    for (const path of ['/api/roster', '/api/attendance', '/api/auth', '/api/review/send', '/admin-api/students'])
      expect((await s.request(path, 'GET', undefined, s.bot)).status).toBe(401);
    expect(await s.handler(new Request('https://example.invalid/api/roster'))).toBeNull();
  });
  it('rejects every human session and PIN input on bot routes and requires three human sessions', async () => {
    const s = setup();
    for (const token of [s.device, s.coach, s.reviewer, s.session('coach'), s.session('pin')])
      expect((await s.request(`${root}/bot/threads`, 'GET', undefined, { Authorization: `Bearer ${token}` })).status).toBe(401);
    expect((await s.request(`${root}/bot/threads`, 'POST', { pin: randomBytes(2).toString('hex') }, s.human)).status).toBe(401);
    expect((await s.request(`${root}/threads`)).status).toBe(200);
    expect((await s.request(`${root}/threads`, 'GET', undefined, { Authorization: s.human.Authorization })).status).toBe(401);
    expect((await s.request(`${root}/threads`, 'GET', undefined, { ...s.human, 'X-Reviewer-Token': s.session('reviewer', 'other') })).status).toBe(403);
    // v1.14.57: a Coach-mode session is accepted like the Office reads (the reviewer identity still has to be an admin person).
    expect((await s.request(`${root}/threads`, 'GET', undefined, { ...s.human, 'X-Coach-Token': s.session('coach') })).status).toBe(200);
    expect((await s.request(`${root}/threads`, 'GET', undefined, { ...s.human, 'X-Coach-Token': s.session('pin') })).status).toBe(401);
  });
  it('keeps only configured digests, forces authors, replays idempotency, and does not leak credentials', async () => {
    const s = setup();
    expect(s.env.MIMA_INBOX_BOT_KEYS).not.toContain(s.token);
    const input = { idempotencyKey: 'page-one', kind: 'note', body: 'Sample note' };
    const first = await s.request(`${root}/bot/threads/team/entries`, 'POST', input, s.bot);
    const second = await s.request(`${root}/bot/threads/team/entries`, 'POST', input, s.bot);
    expect(first.status).toBe(201); expect(first.body.entry.author).toBe('bot:sample');
    expect(second.status).toBe(200); expect(second.body.duplicate).toBe(true); expect(second.body.entry.id).toBe(first.body.entry.id);
    expect((await s.request(`${root}/bot/threads/team/entries`, 'POST', { ...input, author: 'gabe' }, s.bot)).status).toBe(400);
    const output = JSON.stringify([first.body, second.body, s.log.mock.calls]);
    expect(output).not.toContain(s.token); expect(output).not.toContain(s.hash);
    s.env.MIMA_INBOX_BOT_KEYS = `sample:${s.token}`;
    expect((await s.request(`${root}/bot/threads`, 'GET', undefined, s.bot)).status).toBe(401);
    expect(maskInboxPhones('Call 555-0101')).toBe('Call ***0101');
  });
  it('has no delete endpoint and prohibits bot approval, sent markers and hiding', async () => {
    const s = setup();
    for (const suffix of ['/threads/team', '/contacts', '/threads/team/entries/entry'])
      expect([404, 405]).toContain((await s.request(root + suffix, 'DELETE')).status);
    for (const suffix of ['/threads/team/hide', '/threads/team/entries/fake/approve', '/threads/team/entries/fake/mark-sent', '/threads/team/entries/fake/hide'])
      expect((await s.request(`${root}/bot${suffix}`, 'POST', {}, s.bot)).status).toBe(403);
    for (const extra of [{ hidden: true }, { approvedBy: 'renee' }, { sentMarkedAt: new Date().toISOString() }])
      expect((await s.request(`${root}/bot/threads/team`, 'PATCH', extra, s.bot)).status).toBe(400);
  });
  it('validates enrollment/base links before saving, and keeps unresolved labels', async () => {
    const s = setup(), path = `${root}/bot/threads/team/entries`;
    const input = { idempotencyKey: 'links', kind: 'note', body: 'Linked note' };
    const enrollment = { type: 'enrollment', ref: 'recDemojAQPYJaQhN', label: 'Sample class', baseId: s.env ? 'appTESTOFFICE00000' : '' };
    expect((await s.request(path, 'POST', { ...input, links: [enrollment] }, s.bot)).status).toBe(400);
    expect((await s.request(path, 'POST', { ...input, links: [{ ...enrollment, studentId: 'recDemoSWXkakKHgK', baseId: 'appDemoGfIfOJXLwD' }] }, s.bot)).status).toBe(400);
    expect((await s.request(path, 'POST', { ...input, links: [{ ...enrollment, studentId: 'recDemoSWXkakKHgK' }] }, s.bot)).status).toBe(201);
    const detail = await s.request(`${root}/threads/team`);
    expect(detail.body.links.some((l: { notFound: boolean }) => l.notFound)).toBe(true);
  });
  it('pins team first, produces person-specific badges, and notifies only in-app', async () => {
    const s = setup();
    expect((await s.request(`${root}/bot/threads`, 'POST', { title: 'Action', actionBy: 'renee', urgency: 'critical', idempotencyKey: 'item' }, s.bot)).status).toBe(201);
    await s.request(`${root}/bot/threads/team/entries`, 'POST', { kind: 'note', body: 'For the team', idempotencyKey: 'team' }, s.bot);
    const list = await s.request(`${root}/threads`);
    expect(list.body.threads[0].id).toBe('team');
    expect((await s.request(`${root}/badge`)).body.total).toBe(2);
    await s.request(`${root}/threads/team/read`, 'POST', {});
    expect((await s.request(`${root}/badge`)).body.total).toBe(1);
    expect(s.notifications.put).toHaveBeenCalledWith('renee', expect.objectContaining({ type: 'office_inbox' }));
    expect(s.send).not.toHaveBeenCalled();
  });
  it('records approval and marked sent as separate revisions without calling send', async () => {
    const s = setup();
    const draft = await s.request(`${root}/threads/team/entries`, 'POST', { kind: 'draft', body: 'Sample draft', idempotencyKey: 'draft' });
    const approved = await s.request(`${root}/threads/team/entries/${draft.body.entry.id}/approve`, 'POST', { idempotencyKey: 'approve' });
    expect(approved.body.entry.approvedBy).toBe('renee'); expect(approved.body.entry.sentMarkedAt).toBeUndefined();
    const sent = await s.request(`${root}/threads/team/entries/${approved.body.entry.id}/mark-sent`, 'POST', { idempotencyKey: 'sent' });
    expect(sent.body.entry.sentMarkedBy).toBe('renee'); expect(s.send).not.toHaveBeenCalled();
  });
  it('caps UTF-8 request bodies and enforces both minute and daily bot limits', async () => {
    const s = setup();
    expect((await s.request(`${root}/bot/threads/team/entries`, 'POST', { idempotencyKey: 'large', kind: 'note', body: '🌺'.repeat(3000) }, s.bot)).status).toBe(413);
    const path = `${root}/bot/threads`;
    for (let i = 0; i < 59; i++) expect((await s.request(path, 'GET', undefined, s.bot)).status).toBe(200);
    expect((await s.request(path, 'GET', undefined, s.bot)).status).toBe(429);
    let now = Date.now();
    const daily = createOfficeInboxRoutes({ cfg: { baseId: 'test' }, env: s.env, repo: s.repo, now: () => now });
    for (let i = 0; i < 600; i++) {
      if (i % 60 === 0) now += 61000;
      expect((await daily(new Request(`https://example.invalid${path}`, { headers: s.bot })))?.status).toBe(200);
    }
    now += 61000;
    expect((await daily(new Request(`https://example.invalid${path}`, { headers: s.bot })))?.status).toBe(429);
  });
});
