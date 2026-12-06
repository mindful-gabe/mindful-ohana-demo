// Email sign-in: a 6-digit code plus an optional one-tap magic link, for guardians AND (guardian-approved) kids.
// Same rules as the Quo phone codes: crypto.randomInt code, only an HMAC is stored, 10 minutes, single use, 5 tries.
// Senders: a mock outbox (dev/tests; nothing leaves the box) or one of three transactional providers
// (Postmark, Resend, SendGrid) through plain fetch. No provider is chosen or configured on any site yet.
import crypto from 'node:crypto';

export const EMAIL_TTL_MS = 10 * 60_000;
export const EMAIL_MAX_TRIES = 5;
export const EMAIL_PROVIDERS = Object.freeze(['none', 'mock', 'postmark', 'resend', 'sendgrid']);
export const EMAIL_API = Object.freeze({
  postmark: 'https://api.postmarkapp.com/email',
  resend: 'https://api.resend.com/emails',
  sendgrid: 'https://api.sendgrid.com/v3/mail/send',
});

export function normEmail(v) {
  const e = String(v ?? '').trim().toLowerCase();
  return /^[^@\s<>"',;]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/.test(e) && !e.includes('..') ? e : null;
}

/** Wording kept short and plain; kid emails never include anything but the code and the link. */
export function emailMessage({ code, link, audience = 'family', studio = 'Mindful Martial Arts', appName = 'Mindful Ohana', kidsAppName = 'Mindful Ohana Kids' }) {
  // Mindful Ohana D1: the user-facing app names (studio config appName / kidsAppName).
  const who = audience === 'kid' || audience === 'kidlink' ? kidsAppName : appName;
  if (audience === 'kidlink') {
    return {
      subject: `${code}: give this code to your grown-up`,
      text: [`Aloha!`, ``, `Your grown-up is turning on email sign-in for your ${who}.`, `Give them this code: ${code}`, `It works once and expires in 10 minutes.`, ``, `If you don't know what this is, tell your grown-up.`, ``, `- ${studio}`].join('\n'),
    };
  }
  const subject = `${code} is your ${who} code`;
  const lines = [
    `Aloha!`,
    ``,
    `Your sign-in code for the ${who} is: ${code}`,
    `It works once and expires in 10 minutes.`,
  ];
  if (link) lines.push(``, `Or tap this link on the device you're signing in on:`, link);
  lines.push(``, audience === 'kid' ? `If you didn't ask for this, tell your grown-up.` : `If you didn't ask for this, you can ignore this email.`, ``, `- ${studio}`);
  return { subject, text: lines.join('\n') };
}

export function createMockEmailSender({ now = () => Date.now() } = {}) {
  const outbox = [];
  return { name: 'mock', outbox, async send({ to, subject, text }) {
    outbox.push({ to, subject, text, at: new Date(now()).toISOString() });
    return { ok: true };
  } };
}

/** One small adapter for each provider. Only the API key, from address and optional reply-to are needed. */
export function createHttpEmailSender({ provider, apiKey, from, replyTo = null, fetchImpl = globalThis.fetch }) {
  if (!EMAIL_API[provider]) throw new Error('email_bad_provider');
  if (!apiKey || !from) throw new Error('email_not_configured');
  const url = EMAIL_API[provider];
  function request({ to, subject, text }) {
    if (provider === 'postmark') return { headers: { 'X-Postmark-Server-Token': apiKey, Accept: 'application/json' }, body: { From: from, To: to, Subject: subject, TextBody: text, MessageStream: 'outbound', ...(replyTo ? { ReplyTo: replyTo } : {}) } };
    if (provider === 'resend') return { headers: { Authorization: `Bearer ${apiKey}` }, body: { from, to: [to], subject, text, ...(replyTo ? { reply_to: replyTo } : {}) } };
    return { headers: { Authorization: `Bearer ${apiKey}` }, body: { personalizations: [{ to: [{ email: to }] }], from: { email: from }, subject, content: [{ type: 'text/plain', value: text }], ...(replyTo ? { reply_to: { email: replyTo } } : {}), tracking_settings: { click_tracking: { enable: false }, open_tracking: { enable: false } } } };
  }
  return { name: provider, async send(msg) {
    if (fetchImpl === globalThis.fetch && process.env.VITEST) return { ok: false, reason: 'test_blocked' };
    const r = request(msg);
    try {
      const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...r.headers }, body: JSON.stringify(r.body) });
      return { ok: res.status >= 200 && res.status < 300, reason: res.status >= 300 ? `http_${res.status}` : undefined };
    } catch {
      return { ok: false, reason: 'network' };
    }
  } };
}

export function createEmailSender(cfg, { fetchImpl, mock } = {}) {
  const e = cfg.email;
  if (!e || e.provider === 'none') return null;
  if (e.provider === 'mock') return mock || createMockEmailSender();
  if (!e.apiKey || !e.from) return null;
  const real = createHttpEmailSender({ provider: e.provider, apiKey: e.apiKey, from: e.from, replyTo: e.replyTo, fetchImpl });
  // A test site may only email addresses on FAMILY_EMAIL_TEST_ALLOWLIST (see config.mjs; empty on a test site = nobody).
  if (e.allowlist && e.allowlist.length) return { ...real, async send(m) { return e.allowlist.includes(String(m.to).trim().toLowerCase()) ? real.send(m) : { ok: false, reason: 'not_allowlisted' }; } };
  return real;
}

export function memoryCodeStore() {
  const m = new Map();
  return { async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async set(k, v) { m.set(k, structuredClone(v)); }, async del(k) { m.delete(k); }, _map: m };
}

/**
 * Email codes. `scope` keeps guardian and kid codes apart ("family" | "kid"), so a code for one never signs in the other.
 * start(scope, email, meta) returns { ok } and, when links are on, puts a link token in the message: `<keyId>.<random>` (keyId is an HMAC,
 * never the address). check() takes the code; checkLink() takes the token. Both are single use and share the 5 tries.
 */
export function createEmailCodes({ secret, store = memoryCodeStore(), sender, siteUrl = '', studio, appName = 'Mindful Ohana', kidsAppName = 'Mindful Ohana Kids', magicLink = false, now = () => Date.now(), randomCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0') }) {
  if (!secret || !sender) throw new Error('email_codes_not_configured');
  const hmac = (v) => crypto.createHmac('sha256', secret).update(v).digest('base64url');
  const keyId = (scope, email) => hmac(`eml-key:${scope}:${email}`).slice(0, 32);
  const linkPath = (scope) => (scope === 'kid' ? '/kids' : '/family');
  return {
    magicLink,
    /** The same sender, for coach-approved reply emails (server/family/emailQueue.mjs). Never exposed to clients. */
    sender,
    async start(scope, email, meta = null) {
      const code = randomCode();
      const kid = keyId(scope, email);
      const r = magicLink && scope !== 'kidlink' ? crypto.randomBytes(24).toString('base64url') : null;
      await store.set(`eml-${kid}`, { scope, h: hmac(`eml:${scope}:${email}:${code}`), lh: r ? hmac(`eml-link:${kid}:${r}`) : null, meta, exp: now() + EMAIL_TTL_MS, tries: 0 });
      const link = r ? `${siteUrl}${linkPath(scope)}#ml=${kid}.${r}` : null;
      return sender.send({ to: email, ...emailMessage({ code, link: scope === 'kidlink' ? null : link, audience: scope === 'family' ? 'family' : scope, studio, appName, kidsAppName }) });
    },
    async check(scope, email, input) {
      const k = `eml-${keyId(scope, email)}`;
      const rec = await store.get(k);
      if (!rec || rec.scope !== scope || rec.exp <= now() || rec.tries >= EMAIL_MAX_TRIES) return { ok: false };
      const want = Buffer.from(rec.h);
      const got = Buffer.from(hmac(`eml:${scope}:${email}:${String(input).replace(/\D/g, '')}`));
      if (want.length === got.length && crypto.timingSafeEqual(want, got)) {
        await store.del(k);
        return { ok: true, meta: rec.meta || null };
      }
      rec.tries += 1;
      await store.set(k, rec);
      return { ok: false };
    },
    /** Magic link: returns { ok, meta }. `meta` is what start() was given (guardian ids or a kid id), so the link never
     *  carries the address or an account id. */
    async checkLink(scope, token) {
      const m = /^([A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{32})$/.exec(String(token || ''));
      if (!m) return { ok: false };
      const k = `eml-${m[1]}`;
      const rec = await store.get(k);
      if (!rec || rec.scope !== scope || !rec.lh || rec.exp <= now() || rec.tries >= EMAIL_MAX_TRIES) return { ok: false };
      const want = Buffer.from(rec.lh);
      const got = Buffer.from(hmac(`eml-link:${m[1]}:${m[2]}`));
      if (want.length === got.length && crypto.timingSafeEqual(want, got)) {
        await store.del(k);
        return { ok: true, meta: rec.meta || null };
      }
      rec.tries += 1;
      await store.set(k, rec);
      return { ok: false };
    },
  };
}

/** Wire-up used by the Netlify function and the dev server: null unless FAMILY_EMAIL_PROVIDER is set up. */
export function createEmailAuth(cfg, { store, siteUrl = '', fetchImpl, mockSender, now } = {}) {
  const sender = createEmailSender(cfg, { fetchImpl, mock: mockSender });
  if (!sender) return null;
  return createEmailCodes({ secret: cfg.secret, store, sender, siteUrl, studio: cfg.studio?.name || 'Mindful Martial Arts', appName: cfg.studio?.appName || 'Mindful Ohana', kidsAppName: cfg.studio?.kidsAppName || 'Mindful Ohana Kids', magicLink: !!cfg.emailMagicLink, ...(now ? { now } : {}) });
}
