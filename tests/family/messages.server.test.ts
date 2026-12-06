// v1.14.117 (FAMILY_FLAG_MESSAGES: TEST on, LIVE off): Messages with the studio, IN THE APP ONLY. A family message is a "question"
// request with replyChannel 'app'; staff draft a reply and post it in the app. It is never in the text / email queue, can't be
// switched to text or email, and no email is sent at any step. Fixture families; mock email sender.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { createEmailAuth, createMockEmailSender, memoryCodeStore } from '../../server/family/emailAuth.mjs';

const SECRET = 'q'.repeat(48);
const STAFF = 's'.repeat(40);
const T0 = Date.parse('2026-11-25T18:00:00Z');
const bearer = { authorization: `Bearer ${STAFF}` };
type R = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

function setup(env: Record<string, string> = {}) {
  const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_TOKEN: STAFF, FAMILY_FLAG_EMAIL_REPLIES: '1', FAMILY_EMAIL_PROVIDER: 'mock', ...env });
  const mail = createMockEmailSender();
  const email = createEmailAuth(cfg, { store: memoryCodeStore(), siteUrl: 'https://family.test', mockSender: mail, now: () => T0 });
  const requests = memoryRequestStore();
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-25')), otp: createFakeOtp(), requests, email, siteUrl: 'https://family.test', now: () => T0, log: () => {} });
  const jar: Record<string, string> = {};
  let n = 1;
  async function call(method: string, path: string, body?: unknown, who = '', headers: Record<string, string> = {}): Promise<R> {
    const res = await h(new Request(`https://family.test${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined }), { ip: `198.51.100.${n++ % 250}` });
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }
  const staffSession = (who: string, name: string) => call('POST', '/family-api/staff/session', { name }, who, bearer);
  async function signInPhone(who: string, phone: string) {
    await call('POST', '/family-api/auth/phone/start', { phone }, who);
    return call('POST', '/family-api/auth/phone/verify', { phone, code: '246810' }, who);
  }
  return { cfg, call, mail, requests, staffSession, signInPhone };
}

describe('FAMILY_FLAG_MESSAGES', () => {
  it('unset: TEST on, production off; explicit wins', () => {
    const base = { FAMILY_SESSION_SECRET: SECRET, FAMILY_ENABLED: '1' };
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test' }).flags.messages).toBe(true);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'production', FAMILY_DIRECTORY: 'airtable', AIRTABLE_PAT: 'patFAKEmsg.' + 'a'.repeat(64), AIRTABLE_BASE_ID: LIVE_BASE_ID }).flags.messages).toBe(false);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test', FAMILY_FLAG_MESSAGES: '0' }).flags.messages).toBe(false);
  });
});

describe('messages with the studio, in the app only', () => {
  it('family writes; staff draft; post in app; the family sees the signed reply; nothing is texted or emailed', async () => {
    const s = setup();
    await s.signInPhone('leilani', '808-555-0142');
    const sent = await s.call('POST', '/family-api/messages', { text: 'Is there class on Thanksgiving?' }, 'leilani');
    expect(sent.status).toBe(201);
    expect(sent.body.message).toMatchObject({ text: 'Is there class on Thanksgiving?', reply: null, status: 'new' });
    const id = sent.body.message.id;
    // staff see it in the desk; it is NOT in the text / email reply queue
    await s.staffSession('renee', 'Renee');
    const desk = await s.call('GET', '/family-api/staff/requests', undefined, 'renee');
    expect(desk.body.requests.find((r: { id: string }) => r.id === id)).toMatchObject({ type: 'question', replyChannel: 'app' });
    await s.call('POST', `/family-api/staff/requests/${id}`, { replyDraft: 'Aloha! The studio is closed on Thanksgiving. See you Friday.' }, 'renee');
    for (const ch of ['sms', 'email', 'all']) expect((await s.call('GET', `/family-api/staff/replies?channel=${ch}`, undefined, 'renee')).body.replies.some((r: { requestId: string }) => r.requestId === id)).toBe(false);
    // it can't be switched to a text or an email
    expect((await s.call('POST', `/family-api/staff/requests/${id}`, { replyChannel: 'sms' }, 'renee')).status).toBe(409);
    expect((await s.call('POST', `/family-api/staff/requests/${id}`, { replyChannel: 'email' }, 'renee')).status).toBe(409);
    // before posting, the family sees no reply (drafts are never shown)
    expect((await s.call('GET', '/family-api/messages', undefined, 'leilani')).body.messages[0].reply).toBeNull();
    const posted = await s.call('POST', `/family-api/staff/messages/${id}/post`, { reviewedBy: 'Gabe' }, 'renee');
    expect(posted.status).toBe(200);
    expect((await s.call('POST', `/family-api/staff/messages/${id}/post`, { reviewedBy: 'Gabe' }, 'renee')).status).toBe(409); // once
    const mine = (await s.call('GET', '/family-api/messages', undefined, 'leilani')).body.messages;
    expect(mine).toHaveLength(1);
    expect(mine[0].reply.text).toMatch(/closed on Thanksgiving/);
    expect(mine[0].reply.text).toMatch(/reviewed by/); // the coach's sign-off
    expect(s.mail.outbox ?? []).toHaveLength(0);
    // the reply endpoint for texts refuses it too
    expect((await s.call('POST', `/family-api/staff/replies/${id}/sent`, { reviewedBy: 'Gabe', text: 'x'.repeat(20) }, 'renee')).status).not.toBe(200);
  });
  it('a family sees only its own messages; signed out 401; bad body 400; flag off 404 (and no post-in-app)', async () => {
    const s = setup();
    await s.signInPhone('leilani', '808-555-0142');
    await s.signInPhone('noa', '808-555-0199');
    await s.call('POST', '/family-api/messages', { text: 'Leilani asks' }, 'leilani');
    expect((await s.call('GET', '/family-api/messages', undefined, 'noa')).body.messages).toHaveLength(0);
    expect((await s.call('GET', '/family-api/messages')).status).toBe(401);
    expect((await s.call('POST', '/family-api/messages', { text: 'x', to: 'parent' }, 'noa')).status).toBe(400);
    expect((await s.call('POST', '/family-api/messages', { text: '' }, 'noa')).status).toBe(400);
    const off = setup({ FAMILY_FLAG_MESSAGES: '0' });
    await off.signInPhone('leilani', '808-555-0142');
    expect((await off.call('GET', '/family-api/messages', undefined, 'leilani')).status).toBe(404);
    expect((await off.call('POST', '/family-api/messages', { text: 'hi there' }, 'leilani')).status).toBe(404);
  });
});
