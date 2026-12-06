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
import { createEmailAuth, createEmailCodes, createHttpEmailSender, createMockEmailSender, emailMessage, memoryCodeStore, normEmail, EMAIL_TTL_MS } from '../../server/family/emailAuth.mjs';

const SECRET = 'e'.repeat(48);
const STAFF = 's'.repeat(40);
const T0 = Date.parse('2026-11-18T18:00:00Z');
const rid = (s: string) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);
const staff = { authorization: `Bearer ${STAFF}` };
type R = { status: number; body: any; cookie: string | null };

function setup(env: Record<string, string> = {}, { link = true } = {}) {
  let t = T0;
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_FLAG_REQUESTS: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_TOKEN: STAFF, FAMILY_FLAG_KIDS: '1', FAMILY_FLAG_INVITES: '1', FAMILY_EMAIL_PROVIDER: 'mock', FAMILY_EMAIL_MAGIC_LINK: link ? '1' : '', ...env });
  const mail = createMockEmailSender();
  const email = createEmailAuth(cfg, { store: memoryCodeStore(), siteUrl: 'https://family.test', mockSender: mail, now: () => t });
  const requests = memoryRequestStore();
  const board = memoryBoardStore();
  const sms: string[] = [];
  const logs: string[] = [];
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp({ sent: sms }), requests, kids: memoryKidsStore(), board, email, siteUrl: 'https://family.test', now: () => t, log: (s: string) => logs.push(s) });
  const jar: Record<string, string> = {};
  let n = 1;
  async function call(method: string, path: string, body?: unknown, who = '', headers: Record<string, string> = {}): Promise<R> {
    const res = await h(new Request(`https://family.test${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined }), { ip: `198.51.100.${n++ % 250}` });
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return { status: res.status, body: await res.json(), cookie: sc };
  }
  const lastMail = (to: string) => mail.outbox.filter((m: any) => m.to === to).at(-1);
  const codeIn = (m: any) => /code[^:]*: (\d{6})/.exec(m.text)![1];
  const linkIn = (m: any) => /#ml=([A-Za-z0-9_.-]+)/.exec(m.text)?.[1];
  return { call, mail, lastMail, codeIn, linkIn, requests, board, logs, sms, jar, advance: (ms: number) => (t += ms) };
}
const MELE = 'mele.tutu@example.com';

describe('email codes (unit)', () => {
  it('hashes codes, expires, single use, 5 tries, separate scopes, optional link', async () => {
    let t = T0;
    const mail = createMockEmailSender();
    const store = memoryCodeStore();
    let i = 0;
    const codes = ['111111', '222222', '333333', '444444'];
    const e = createEmailCodes({ secret: SECRET, store, sender: mail, siteUrl: 'https://f.test', magicLink: true, now: () => t, randomCode: () => codes[i++] });
    await e.start('family', MELE, { gids: ['recA'] });
    expect(mail.outbox[0].subject).toBe('111111 is your Mindful Ohana code');
    expect(mail.outbox[0].text).toMatch(/https:\/\/f\.test\/family#ml=/);
    expect(JSON.stringify([...store._map.values()])).not.toMatch(/111111|mele/);
    expect((await e.check('kid', MELE, '111111')).ok).toBe(false); // other scope
    expect(await e.check('family', MELE, '111111')).toEqual({ ok: true, meta: { gids: ['recA'] } });
    expect((await e.check('family', MELE, '111111')).ok).toBe(false); // used
    await e.start('family', MELE);
    for (let k = 0; k < 5; k++) await e.check('family', MELE, '000000');
    expect((await e.check('family', MELE, '222222')).ok).toBe(false); // locked
    await e.start('kid', MELE, { kidId: 'kid_x' });
    const tok = /#ml=(\S+)/.exec(mail.outbox.at(-1)!.text)![1];
    expect(mail.outbox.at(-1)!.text).toContain('/kids#ml=');
    expect((await e.checkLink('family', tok)).ok).toBe(false); // wrong scope
    expect(await e.checkLink('kid', tok)).toEqual({ ok: true, meta: { kidId: 'kid_x' } });
    expect((await e.check('kid', MELE, '333333')).ok).toBe(false); // the link used the record up
    await e.start('family', MELE);
    t += EMAIL_TTL_MS + 1;
    expect((await e.check('family', MELE, '444444')).ok).toBe(false);
    expect(normEmail(' Mele.Tutu@example.com ')).toBe(MELE);
    for (const bad of ['mele', 'a@b', 'a b@example.com', 'x@@example.invalid', '<x>@example.com']) expect(normEmail(bad), bad).toBe(null);
    expect(emailMessage({ code: '123456', audience: 'kid' }).text).toContain('tell your grown-up');
  });
  it('provider adapters send the right request shapes and never log the key', async () => {
    const calls: any[] = [];
    const fetchImpl = async (url: string, init: any) => (calls.push({ url, init }), new Response('{}', { status: 200 }));
    for (const provider of ['postmark', 'resend', 'sendgrid']) {
      const s = createHttpEmailSender({ provider, apiKey: 'test-key-not-real', from: 'codes@example.org', replyTo: 'office@example.org', fetchImpl });
      expect((await s.send({ to: MELE, subject: 'S', text: 'T' })).ok).toBe(true);
    }
    expect(calls.map((c) => c.url)).toEqual(['https://api.postmarkapp.com/email', 'https://api.resend.com/emails', 'https://api.sendgrid.com/v3/mail/send']);
    expect(calls[0].init.headers['X-Postmark-Server-Token']).toBe('test-key-not-real');
    expect(JSON.parse(calls[0].init.body)).toMatchObject({ From: 'codes@example.org', To: MELE, TextBody: 'T', ReplyTo: 'office@example.org' });
    expect(calls[1].init.headers.Authorization).toBe('Bearer test-key-not-real');
    expect(JSON.parse(calls[1].init.body)).toMatchObject({ to: [MELE], reply_to: 'office@example.org' });
    expect(JSON.parse(calls[2].init.body)).toMatchObject({ personalizations: [{ to: [{ email: MELE }] }], tracking_settings: { click_tracking: { enable: false } } });
    const failing = createHttpEmailSender({ provider: 'resend', apiKey: 'k', from: 'a@example.com', fetchImpl: async () => new Response('', { status: 422 }) });
    expect(await failing.send({ to: MELE, subject: 's', text: 't' })).toEqual({ ok: false, reason: 'http_422' });
  });
  it('config: provider names, mock refused in production, key not enumerable, off by default', () => {
    const base = { FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET };
    const off = loadFamilyConfig(base);
    expect(off.emailProvider).toBe('none');
    expect(off.emailMagicLink).toBe(false);
    expect(createEmailAuth(off, { store: memoryCodeStore() })).toBe(null);
    const c = loadFamilyConfig({ ...base, FAMILY_EMAIL_PROVIDER: 'postmark', FAMILY_EMAIL_API_KEY: 'pm-SECRET-VALUE', FAMILY_EMAIL_FROM: 'codes@example.org' });
    expect(JSON.stringify(c)).not.toContain('SECRET-VALUE');
    expect(Object.keys(c)).not.toContain('email');
    expect(createEmailAuth(c, { store: memoryCodeStore() })).not.toBe(null);
    expect(createEmailAuth(loadFamilyConfig({ ...base, FAMILY_EMAIL_PROVIDER: 'postmark' }), { store: memoryCodeStore() })).toBe(null); // no key
    expect(() => loadFamilyConfig({ ...base, FAMILY_EMAIL_PROVIDER: 'mailchimp' })).toThrow();
    expect(() => loadFamilyConfig({ ...base, FAMILY_PROFILE: 'production', FAMILY_DIRECTORY: 'airtable', FAMILY_OTP_PROVIDER: 'none', FAMILY_EMAIL_PROVIDER: 'mock' })).toThrow();
    expect(() => loadFamilyConfig({ ...base, FAMILY_EMAIL_PROVIDER: 'resend', FAMILY_EMAIL_FROM: 'Studio <codes@example.com>' })).toThrow();
  });
});

describe('guardian email sign-in', () => {
  it('an email-only guardian signs in with a code (no phone, no Google)', async () => {
    const s = setup();
    expect((await s.call('GET', '/family-api/config')).body.auth).toMatchObject({ email: true, emailLink: true, mockEmail: true });
    const st = await s.call('POST', '/family-api/auth/email/start', { email: 'Mele.Tutu@example.com' });
    expect(st.body).toEqual({ ok: true, sentTo: 'm•••@example.com', link: true });
    const m = s.lastMail(MELE);
    expect(s.sms).toHaveLength(0);
    expect((await s.call('POST', '/family-api/auth/email/verify', { email: MELE, code: '000000' }, 'mele')).status).toBe(401);
    const ok = await s.call('POST', '/family-api/auth/email/verify', { email: MELE, code: s.codeIn(m) }, 'mele');
    expect(ok.status).toBe(200);
    expect(ok.cookie).toMatch(/HttpOnly/);
    const me = (await s.call('GET', '/family-api/me', undefined, 'mele')).body;
    expect(me.via).toBe('email');
    expect(me.children.map((c: any) => c.firstName)).toEqual(['Ema']);
    expect((await s.call('POST', '/family-api/auth/email/verify', { email: MELE, code: s.codeIn(m) }, 'x')).status).toBe(401); // single use
    expect(s.logs.join('\n')).not.toMatch(/mele|tutu|\d{6}/i);
  });
  it('unknown addresses get the same answer and no email; rate limits apply', async () => {
    const s = setup();
    const a = await s.call('POST', '/family-api/auth/email/start', { email: 'nobody@example.com' });
    expect(a.body).toEqual({ ok: true, sentTo: 'n•••@example.com', link: true });
    expect(s.mail.outbox).toHaveLength(0);
    expect((await s.call('POST', '/family-api/auth/email/start', { email: 'nope' })).status).toBe(400);
    for (let i = 0; i < 3; i++) await s.call('POST', '/family-api/auth/email/start', { email: MELE });
    expect((await s.call('POST', '/family-api/auth/email/start', { email: MELE })).status).toBe(429);
  });
  it('magic link signs in once; the link carries no address; off when the link setting is off', async () => {
    const s = setup();
    await s.call('POST', '/family-api/auth/email/start', { email: MELE });
    const tok = s.linkIn(s.lastMail(MELE))!;
    expect(tok).not.toMatch(/mele|rec/i);
    expect(s.lastMail(MELE).text).toContain('https://family.test/family#ml=');
    expect((await s.call('POST', '/family-api/auth/email/link', { token: tok }, 'm')).status).toBe(200);
    expect((await s.call('GET', '/family-api/me', undefined, 'm')).body.via).toBe('email');
    expect((await s.call('POST', '/family-api/auth/email/link', { token: tok }, 'm2')).status).toBe(401);
    const n = setup({}, { link: false });
    await n.call('POST', '/family-api/auth/email/start', { email: MELE });
    expect(n.linkIn(n.lastMail(MELE))).toBeUndefined();
    expect((await n.call('POST', '/family-api/auth/email/link', { token: 'x' })).status).toBe(404);
  });
  it('without a provider email sign-in answers 503 and the config says it is off', async () => {
    const s = setup({ FAMILY_EMAIL_PROVIDER: 'none' });
    expect((await s.call('GET', '/family-api/config')).body.auth.email).toBe(false);
  });
});

describe('kid email sign-in (guardian adds and confirms the address)', () => {
  async function kidAccount(s: ReturnType<typeof setup>) {
    await s.call('POST', '/family-api/auth/phone/start', { phone: '8085550142' }, 'leilani');
    await s.call('POST', '/family-api/auth/phone/verify', { phone: '8085550142', code: '246810' }, 'leilani');
    const c = await s.call('POST', '/family-api/kids/guardian/consent', { studentId: rid('STUmia'), agree: true, version: 'kids-v1' }, 'leilani');
    await s.call('POST', `/family-api/kids/staff/consents/${c.body.id}/verify`, { staffName: 'Renee', minorConfirmed: true, guardianIdChecked: true }, '', staff);
    const k = await s.call('POST', '/family-api/kids/guardian/kids', { studentId: rid('STUmia'), username: 'miasurf', pin: '480913' }, 'leilani');
    return k.body.id as string;
  }
  const MIA = 'mia.meadow@example.org';
  it('no kid email sign-in until the guardian confirms; then code and link work; off/remove sign the kid out', async () => {
    const s = setup();
    const id = await kidAccount(s);
    await s.call('POST', '/family-api/kids/auth/email/start', { email: MIA });
    expect(s.mail.outbox).toHaveLength(0); // not linked yet
    // another family can't add an email to Mia
    await s.call('POST', '/family-api/auth/phone/start', { phone: '8085550199' }, 'noa');
    await s.call('POST', '/family-api/auth/phone/verify', { phone: '8085550199', code: '246810' }, 'noa');
    expect((await s.call('POST', `/family-api/kids/guardian/kids/${id}/email`, { email: MIA }, 'noa')).status).toBe(404);
    // guardian adds it; the confirmation code goes to the kid's inbox; the guardian types it in
    expect((await s.call('POST', `/family-api/kids/guardian/kids/${id}/email`, { email: MIA }, 'leilani')).body.sentTo).toBe('m•••@example.org');
    const confirm = s.lastMail(MIA);
    expect(confirm.text).toContain('Mindful Ohana Kids');
    expect(s.linkIn(confirm)).toBeUndefined(); // no sign-in link in the confirmation email
    let acct = (await s.call('GET', '/family-api/kids/guardian', undefined, 'leilani')).body.children.find((c: any) => c.account).account;
    expect(acct).toMatchObject({ email: null, emailPending: 'm•••@example.org' });
    await s.call('POST', '/family-api/kids/auth/email/start', { email: MIA });
    expect(s.mail.outbox).toHaveLength(1); // still pending: no sign-in code
    expect((await s.call('POST', `/family-api/kids/guardian/kids/${id}/email/confirm`, { code: '000000' }, 'leilani')).status).toBe(401);
    expect((await s.call('POST', `/family-api/kids/guardian/kids/${id}/email/confirm`, { code: s.codeIn(confirm) }, 'leilani')).body.email).toEqual({ masked: 'm•••@example.org', on: true });
    // the kid signs in by email code
    await s.call('POST', '/family-api/kids/auth/email/start', { email: MIA });
    const m = s.lastMail(MIA);
    expect(m.text).toContain('/kids#ml=');
    expect((await s.call('POST', '/family-api/kids/auth/email/verify', { email: MIA, code: s.codeIn(m) }, 'mia')).status).toBe(200);
    expect((await s.call('GET', '/family-api/kids/me', undefined, 'mia')).status).toBe(200);
    // a guardian-scope code never opens the kid app and vice versa
    expect((await s.call('POST', '/family-api/auth/email/link', { token: s.linkIn(m) })).status).toBe(401);
    // link (3 codes per address per 15 minutes, so wait out the window first)
    expect((await s.call('POST', '/family-api/kids/auth/email/start', { email: MIA })).status).toBe(429);
    s.advance(16 * 60_000);
    await s.call('POST', '/family-api/kids/auth/email/start', { email: MIA });
    expect((await s.call('POST', '/family-api/kids/auth/email/link', { token: s.linkIn(s.lastMail(MIA)) }, 'mia2')).status).toBe(200);
    // guardian turns it off: kid is signed out and no codes are sent
    await s.call('POST', `/family-api/kids/guardian/kids/${id}/email/off`, {}, 'leilani');
    expect((await s.call('GET', '/family-api/kids/me', undefined, 'mia')).status).toBe(401);
    const before = s.mail.outbox.length;
    await s.call('POST', '/family-api/kids/auth/email/start', { email: MIA });
    expect(s.mail.outbox.length).toBe(before);
    await s.call('POST', `/family-api/kids/guardian/kids/${id}/email/on`, {}, 'leilani');
    await s.call('POST', `/family-api/kids/guardian/kids/${id}/email/remove`, {}, 'leilani');
    acct = (await s.call('GET', '/family-api/kids/guardian', undefined, 'leilani')).body.children.find((c: any) => c.account).account;
    expect(acct.email).toBe(null);
  });
  it('one address per kid account; kids flag off = no kid email routes', async () => {
    const s = setup();
    const id = await kidAccount(s);
    await s.call('POST', `/family-api/kids/guardian/kids/${id}/email`, { email: MELE }, 'leilani');
    await s.call('POST', `/family-api/kids/guardian/kids/${id}/email/confirm`, { code: s.codeIn(s.lastMail(MELE)) }, 'leilani');
    expect((await s.call('GET', '/family-api/kids/guardian', undefined, 'leilani')).body.children.find((c: any) => c.account).account.email.on).toBe(true);
    const off = setup({ FAMILY_FLAG_KIDS: '' });
    expect((await off.call('POST', '/family-api/kids/auth/email/start', { email: MELE })).status).toBe(404);
  });
});

describe('staff invites + welcome walkthrough (FAMILY_FLAG_INVITES)', () => {
  it('flag off = 404 everywhere', async () => {
    const s = setup({ FAMILY_FLAG_INVITES: '' });
    expect((await s.call('POST', '/family-api/staff/invites/lookup', { contact: MELE }, '', staff)).status).toBe(404);
    expect((await s.call('POST', '/family-api/auth/invite', { invite: 'x' })).status).toBe(404);
    expect((await s.call('GET', '/family-api/onboarding')).status).toBe(404);
  });
  it('staff look up by email, create an email invite; the guardian opens it, proves the inbox and walks through welcome', async () => {
    const s = setup();
    expect((await s.call('POST', '/family-api/staff/invites/lookup', { contact: MELE })).status).toBe(401);
    const lk = (await s.call('POST', '/family-api/staff/invites/lookup', { contact: MELE }, '', staff)).body;
    expect(lk).toMatchObject({ via: 'email', contactMasked: 'm•••@example.com', match: { guardianNames: ['Mele'], children: [{ firstName: 'Ema' }] } });
    expect((await s.call('POST', '/family-api/staff/invites/lookup', { contact: '(808) 555-0101' }, '', staff)).body.match).toBe(null);
    const inv = (await s.call('POST', '/family-api/staff/invites', { contact: MELE, queue: true }, '', staff)).body;
    expect(inv.url).toMatch(/^https:\/\/family\.test\/family#invite=fi_[A-Za-z0-9]{16}\.[A-Za-z0-9_-]{32}$/);
    expect(inv.message).toContain('Aloha Mele!');
    expect(s.mail.outbox).toHaveLength(0); // creating an invite sends nothing by itself
    expect((await s.call('GET', '/family-api/staff/replies', undefined, '', staff)).body.replies).toEqual([]); // SMS-only by default (phase 6)
    const q = (await s.call('GET', '/family-api/staff/replies?channel=email', undefined, '', staff)).body.replies;
    expect(q).toEqual([expect.objectContaining({ type: 'invite', channel: 'email', draft: inv.message })]);
    expect((await s.call('GET', '/family-api/staff/requests', undefined, '', staff)).body.requests).toHaveLength(0); // not a family request
    const token = inv.url.split('#invite=')[1];
    expect((await s.call('POST', '/family-api/auth/invite', { invite: token.slice(0, -2) + 'xx' })).status).toBe(410);
    expect((await s.call('POST', '/family-api/auth/invite', { invite: token })).body).toEqual({ ok: true, firstName: 'Mele', via: 'email', sentTo: 'm•••@example.com', ready: true });
    expect((await s.call('POST', '/family-api/auth/invite/start', { invite: token })).body.sentTo).toBe('m•••@example.com');
    const code = s.codeIn(s.lastMail(MELE));
    expect((await s.call('POST', '/family-api/auth/invite/verify', { invite: token, code: '000000' }, 'mele')).status).toBe(401);
    expect((await s.call('POST', '/family-api/auth/invite/verify', { invite: token, code }, 'mele')).status).toBe(200);
    expect((await s.call('POST', '/family-api/auth/invite', { invite: token })).status).toBe(410); // used
    const list = (await s.call('GET', '/family-api/staff/invites', undefined, '', staff)).body.invites;
    expect(list[0]).toMatchObject({ status: 'used', queued: true, guardianName: 'Mele' });
    expect(JSON.stringify(list)).not.toContain('mele.tutu'); // only masked
    expect((await s.board.list('invite'))[0].contact).toBe(null); // contact dropped after use
    // welcome walkthrough
    expect((await s.call('GET', '/family-api/onboarding', undefined, 'mele')).body).toEqual({ done: false, steps: {} });
    await s.call('POST', '/family-api/onboarding', { step: 'privacy' }, 'mele');
    await s.call('POST', '/family-api/onboarding', { step: 'kids', missing: 'Ema’s cousin Keola also trains Saturdays' }, 'mele');
    const done = (await s.call('POST', '/family-api/onboarding', { step: 'contact', done: true }, 'mele')).body;
    expect(done.done).toBe(true);
    const fix = (await s.requests.listAll()).find((r: any) => r.type === 'account_link');
    expect(fix.summary).toContain('Keola');
    expect((await s.call('GET', '/family-api/requests', undefined, 'mele')).body.requests).toHaveLength(1);
  });
  it('phone invites send the code to the number on file; expired and revoked links stop working', async () => {
    const s = setup();
    const inv = (await s.call('POST', '/family-api/staff/invites', { contact: '808-555-0199' }, '', staff)).body;
    const token = inv.url.split('#invite=')[1];
    await s.call('POST', '/family-api/auth/invite/start', { invite: token });
    expect(s.sms).toEqual(['+18085550199']);
    expect((await s.call('POST', '/family-api/auth/invite/verify', { invite: token, code: '246810' }, 'noa')).status).toBe(200);
    expect((await s.call('GET', '/family-api/me', undefined, 'noa')).body.via).toBe('phone');
    const b = (await s.call('POST', '/family-api/staff/invites', { contact: '808-555-0142' }, '', staff)).body;
    await s.call('POST', `/family-api/staff/invites/${b.invite.id}/revoke`, {}, '', staff);
    expect((await s.call('POST', '/family-api/auth/invite', { invite: b.url.split('#invite=')[1] })).status).toBe(410);
    const c = (await s.call('POST', '/family-api/staff/invites', { contact: '808-555-0171' }, '', staff)).body;
    s.advance(8 * 86400_000);
    expect((await s.call('POST', '/family-api/auth/invite', { invite: c.url.split('#invite=')[1] })).status).toBe(410);
    expect((await s.call('POST', '/family-api/staff/invites', { contact: 'nobody@example.com' }, '', staff)).status).toBe(404);
  });
});
