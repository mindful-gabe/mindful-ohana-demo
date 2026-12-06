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
import { memoryKidsStore } from '../../server/family/kids.mjs';
// @ts-expect-error plain .mjs server module
import { memoryBoardStore } from '../../server/family/board.mjs';
// @ts-expect-error plain .mjs server module
import { createEmailAuth, createMockEmailSender, memoryCodeStore } from '../../server/family/emailAuth.mjs';

// Phase 6: the email channel for invites and request replies. Coach approves each message; nothing is sent on draft.
const SECRET = 'q'.repeat(48);
const STAFF = 's'.repeat(40);
const T0 = Date.parse('2026-11-18T18:00:00Z');
const rid = (s: string) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);
const bearer = { authorization: `Bearer ${STAFF}` };
const MELE = 'mele.tutu@example.com';
type R = { status: number; body: any };

function setup(env: Record<string, string> = {}, { noSender = false } = {}) {
  let t = T0;
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_FLAG_REQUESTS: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_TOKEN: STAFF, FAMILY_FLAG_INVITES: '1', FAMILY_FLAG_EMAIL_REPLIES: '1', FAMILY_EMAIL_PROVIDER: 'mock', ...env });
  const mail = createMockEmailSender();
  const email = noSender ? null : createEmailAuth(cfg, { store: memoryCodeStore(), siteUrl: 'https://family.test', mockSender: mail, now: () => t });
  const requests = memoryRequestStore();
  const board = memoryBoardStore();
  const logs: string[] = [];
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests, kids: memoryKidsStore(), board, email, siteUrl: 'https://family.test', now: () => t, log: (s: string) => logs.push(s) });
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
  return { call, mail, requests, board, logs, staffSession, signInPhone, advance: (ms: number) => (t += ms) };
}

async function questionWithEmailDraft(s: ReturnType<typeof setup>) {
  // Olin asks from his phone; the reply goes to the guardian(s) on the request (his email is on file too).
  await s.signInPhone('olin', '(808) 555-0114');
  const made = await s.call('POST', '/family-api/requests', { type: 'question', studentId: rid('STUema'), payload: { topic: 'general', text: 'Is there class on Thanksgiving?' } }, 'olin');
  expect(made.status).toBe(201);
  const id = made.body.request.id;
  await s.staffSession('renee', 'Renee');
  const c = await s.call('GET', `/family-api/staff/requests/${id}/contact`, undefined, 'renee');
  expect(c.body).toMatchObject({ sms: true, email: true, emailMasked: ['e•••@example.com'], channel: 'sms', emailReady: true });
  const d = await s.call('POST', `/family-api/staff/requests/${id}`, { replyChannel: 'email', replyDraft: 'Aloha! No class on Thanksgiving Day. See you Friday.' }, 'renee');
  expect(d.status).toBe(200);
  return id;
}

describe('email replies + invites: coach-approved, per message (phase 6)', () => {
  it('flag off: every email-queue route is 404 and replies cannot be set to email', async () => {
    const s = setup({ FAMILY_FLAG_EMAIL_REPLIES: '' });
    await s.signInPhone('olin', '(808) 555-0114');
    const made = await s.call('POST', '/family-api/requests', { type: 'question', studentId: rid('STUema'), payload: { topic: 'general', text: 'Hi there, a question' } }, 'olin');
    const id = made.body.request.id;
    for (const [m, p] of [['GET', '/family-api/staff/email-queue'], ['GET', `/family-api/staff/requests/${id}/contact`], ['POST', `/family-api/staff/email-queue/${id}/approve`], ['POST', `/family-api/staff/replies/${id}/send-email`]]) {
      expect((await s.call(m, p, m === 'POST' ? {} : undefined, '', bearer)).status, p).toBe(404);
    }
    expect((await s.call('POST', `/family-api/staff/requests/${id}`, { replyChannel: 'email' }, '', bearer)).status).toBe(400);
    expect((await s.call('GET', '/family-api/staff/summary', undefined, '', bearer)).body.emailQueue).toBeUndefined();
  });

  it('a request reply drafted for email waits for a coach; approval adds the sign-off and sends once', async () => {
    const s = setup();
    const id = await questionWithEmailDraft(s);
    expect(s.mail.outbox).toHaveLength(0); // drafting sends nothing
    expect((await s.call('GET', '/family-api/staff/replies', undefined, '', bearer)).body.replies).toEqual([]); // the SMS queue never sees it
    await s.staffSession('milo', 'Milo');
    const q = (await s.call('GET', '/family-api/staff/email-queue', undefined, 'milo')).body;
    expect(q).toMatchObject({ emailReady: true, coach: 'Milo' });
    expect(q.items).toEqual([expect.objectContaining({ requestId: id, to: ['e•••@example.com'], subject: 'A message from Mindful Martial Arts about Ema', signOff: '- Mindful Martial Arts Team (message reviewed by Coach Milo for accuracy)', draftedBy: 'Renee', problem: null })]);
    expect(JSON.stringify(q)).not.toContain('ema.demo');
    expect((await s.call('GET', '/family-api/staff/summary', undefined, 'milo')).body.emailQueue).toBe(1);
    // per-message confirmation is required
    expect((await s.call('POST', `/family-api/staff/email-queue/${id}/approve`, {}, 'milo')).body.error).toBe('confirm_needed');
    const ok = await s.call('POST', `/family-api/staff/email-queue/${id}/approve`, { confirm: true, text: 'Aloha! No class on Thanksgiving Day. See you Friday!\n- Mindful Martial Arts Team (message reviewed by Coach Someone for accuracy)' }, 'milo');
    expect(ok.status).toBe(200);
    expect(ok.body.recipients).toBe(1);
    expect(s.mail.outbox.map((m: any) => m.to)).toEqual(['ema.demo@example.com']);
    const text = s.mail.outbox[0].text;
    expect(text).toBe('Aloha! No class on Thanksgiving Day. See you Friday!\n\n- Mindful Martial Arts Team (message reviewed by Coach Milo for accuracy)'); // old sign-off replaced by the approver's
    expect((await s.call('POST', `/family-api/staff/email-queue/${id}/approve`, { confirm: true }, 'milo')).status).toBe(409);
    const r = await s.requests.get(id);
    expect(r.replyReview).toMatchObject({ reviewedBy: 'Milo', channel: 'email', recipients: 1 });
    expect(r.reply).toBe(text);
    expect((await s.call('GET', '/family-api/staff/email-queue', undefined, 'milo')).body.items).toEqual([]);
    expect(s.logs.join('\n')).not.toMatch(/@|Thanksgiving/); // no addresses or message text in logs
  });

  it('a coach can send a draft back; a new draft from Renee puts it back in the queue', async () => {
    const s = setup();
    const id = await questionWithEmailDraft(s);
    await s.staffSession('milo', 'Milo');
    expect((await s.call('POST', `/family-api/staff/email-queue/${id}/return`, { note: 'Mention the Friday schedule' }, 'milo')).status).toBe(200);
    expect((await s.call('GET', '/family-api/staff/email-queue', undefined, 'milo')).body.items).toEqual([]);
    expect((await s.requests.get(id)).replyReturned).toMatchObject({ by: 'Milo', note: 'Mention the Friday schedule' });
    s.advance(60_000);
    await s.call('POST', `/family-api/staff/requests/${id}`, { replyDraft: 'Aloha! No class Thursday; Friday is the normal schedule.' }, 'renee');
    expect((await s.call('GET', '/family-api/staff/email-queue', undefined, 'milo')).body.items).toHaveLength(1);
    expect(s.mail.outbox).toHaveLength(0);
  });

  it('email invites go through the same queue; the link must stay; ended invites are refused', async () => {
    const s = setup();
    await s.staffSession('renee', 'Renee');
    const inv = (await s.call('POST', '/family-api/staff/invites', { contact: MELE, queue: true }, 'renee')).body;
    const other = (await s.call('POST', '/family-api/staff/invites', { contact: 'lucas.demo@example.com', queue: true }, 'renee')).body;
    expect(s.mail.outbox).toHaveLength(0);
    await s.staffSession('milo', 'Milo');
    const items = (await s.call('GET', '/family-api/staff/email-queue', undefined, 'milo')).body.items;
    expect(items.map((i: any) => i.type)).toEqual(['invite', 'invite']);
    expect(items[0]).toMatchObject({ subject: 'Mindful Ohana is ready', to: ['m•••@example.com'], draftedBy: 'Renee' });
    const rid0 = items.find((i: any) => i.to[0] === 'm•••@example.com').requestId;
    expect((await s.call('POST', `/family-api/staff/email-queue/${rid0}/approve`, { confirm: true, text: 'Aloha Mele! Your app is ready, ask the front desk for the link.' }, 'milo')).body.error).toBe('link_removed');
    expect((await s.call('POST', `/family-api/staff/email-queue/${rid0}/approve`, { confirm: true }, 'milo')).status).toBe(200);
    expect(s.mail.outbox[0]).toMatchObject({ to: MELE, subject: 'Mindful Ohana is ready' });
    expect(s.mail.outbox[0].text).toContain(inv.url);
    expect(s.mail.outbox[0].text).toMatch(/reviewed by Coach Milo for accuracy\)$/);
    // the second invite is cancelled before anyone approves it → 410, nothing sent
    await s.call('POST', `/family-api/staff/invites/${other.invite.id}/revoke`, {}, 'renee');
    const rid1 = items.find((i: any) => i.requestId !== rid0).requestId;
    expect((await s.call('POST', `/family-api/staff/email-queue/${rid1}/approve`, { confirm: true }, 'milo')).status).toBe(410);
    expect(s.mail.outbox).toHaveLength(1);
  });

  it('contract for the test-branch queue: /sent refuses email items; send-email needs the coach name and sends here', async () => {
    const s = setup();
    const id = await questionWithEmailDraft(s);
    const listed = (await s.call('GET', '/family-api/staff/replies?channel=all', undefined, '', bearer)).body.replies;
    expect(listed).toEqual([expect.objectContaining({ requestId: id, channel: 'email' })]);
    expect((await s.call('POST', `/family-api/staff/replies/${id}/sent`, { reviewedBy: 'Milo', text: 'x'.repeat(20) }, '', bearer)).body.error).toBe('email_channel');
    expect((await s.call('POST', `/family-api/staff/replies/${id}/send-email`, {}, '', bearer)).status).toBe(400); // token caller must name the coach
    const ok = await s.call('POST', `/family-api/staff/replies/${id}/send-email`, { reviewedBy: 'Milo' }, '', bearer);
    expect(ok.status).toBe(200);
    expect(s.mail.outbox[0].text).toMatch(/\n\n- Mindful Martial Arts Team \(message reviewed by Coach Milo for accuracy\)$/);
  });

  it('with no email provider the approval is refused and the draft stays queued', async () => {
    const s = setup({}, { noSender: true });
    const id = await (async () => {
      await s.signInPhone('olin', '(808) 555-0114');
      const made = await s.call('POST', '/family-api/requests', { type: 'question', studentId: rid('STUema'), payload: { topic: 'general', text: 'Question here please' } }, 'olin');
      await s.call('POST', `/family-api/staff/requests/${made.body.request.id}`, { replyChannel: 'email', replyDraft: 'Aloha! Here is the answer to your question.' }, '', bearer);
      return made.body.request.id;
    })();
    await s.staffSession('milo', 'Milo');
    expect((await s.call('GET', '/family-api/staff/email-queue', undefined, 'milo')).body.emailReady).toBe(false);
    expect((await s.call('POST', `/family-api/staff/email-queue/${id}/approve`, { confirm: true }, 'milo')).status).toBe(503);
    expect((await s.call('GET', '/family-api/staff/email-queue', undefined, 'milo')).body.items).toHaveLength(1);
  });

  it('Postmark is the default provider only once an API key is set; it is ready only with a from address', () => {
    const base = { FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET };
    expect(loadFamilyConfig(base).emailProvider).toBe('none');
    const keyOnly = loadFamilyConfig({ ...base, FAMILY_EMAIL_API_KEY: 'k'.repeat(30) });
    expect(keyOnly.emailProvider).toBe('postmark');
    expect(keyOnly.emailReady).toBe(false);
    const ready = loadFamilyConfig({ ...base, FAMILY_EMAIL_API_KEY: 'k'.repeat(30), FAMILY_EMAIL_FROM: 'no-reply@example.org' });
    expect(ready.emailReady).toBe(true);
    expect(JSON.stringify(ready)).not.toContain('kkkkkkkk');
    expect(loadFamilyConfig({ ...base, FAMILY_EMAIL_PROVIDER: 'resend', FAMILY_EMAIL_API_KEY: 'k'.repeat(30), FAMILY_EMAIL_FROM: 'a@example.com' }).emailProvider).toBe('resend');
  });
});
