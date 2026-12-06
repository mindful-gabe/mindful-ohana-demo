// Phone confirmation codes behind one adapter.
//  fake          dev/tests/screenshots: never sends anything; the code is FAMILY_FAKE_OTP_CODE (default 246810).
//  twilio-verify production: Twilio Verify V2 keeps, sends and expires the code; we never store it.
//  quo           production: we make a 6-digit code, keep only its HMAC (10 min, 5 tries, single use) and text it from
//                the studio line through Quo's public API (POST {base}/v1/messages, same shape as the iPad app's quoSend).
//                MIMA_SMS_TEST_ALLOWLIST (comma list) limits sends to those numbers, e.g. on a test site.
// No real SMS is sent until Gabe adds the keys (masked form) and picks FAMILY_OTP_PROVIDER.
import crypto from 'node:crypto';

/** Any US number -> +1XXXXXXXXXX, or null. */
export function toE164US(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  if (d.length === 10 && /^[2-9]/.test(d)) return `+1${d}`;
  if (d.length === 11 && d[0] === '1' && /^[2-9]/.test(d[1])) return `+${d}`;
  return null;
}
export const last10 = (v) => String(v ?? '').replace(/\D/g, '').slice(-10);
export function maskPhone(e164) {
  const d = last10(e164);
  return d.length === 10 ? `(${d.slice(0, 3)}) •••-${d.slice(6)}` : '•••';
}
export function maskEmail(email) {
  const [u, h] = String(email).split('@');
  if (!h) return '•••';
  return `${u.slice(0, 1)}•••@${h}`;
}

export function createFakeOtp({ code = '246810', sent = [] } = {}) {
  return {
    name: 'fake',
    sent,
    async start(e164) {
      sent.push(e164); // test-only record of "would have sent"; the code itself is never logged
      return { ok: true };
    },
    async check(e164, input) {
      return { ok: String(input) === code };
    },
  };
}

export const TWILIO_VERIFY_HOST = 'https://verify.twilio.com';

export function createTwilioVerify({ accountSid, authToken, serviceSid, fetchImpl = globalThis.fetch }) {
  if (!accountSid || !authToken || !serviceSid) throw new Error('twilio_not_configured');
  const auth = 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  async function post(path, form) {
    if (fetchImpl === globalThis.fetch && process.env.VITEST) return { status: 503, body: { error: 'test_blocked' } };
    const res = await fetchImpl(`${TWILIO_VERIFY_HOST}/v2/Services/${encodeURIComponent(serviceSid)}/${path}`, {
      method: 'POST',
      headers: { authorization: auth, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    });
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* ignore */
    }
    return { status: res.status, body };
  }
  return {
    name: 'twilio-verify',
    async start(e164) {
      const r = await post('Verifications', { To: e164, Channel: 'sms' });
      return { ok: r.status >= 200 && r.status < 300 };
    },
    async check(e164, code) {
      const r = await post('VerificationCheck', { To: e164, Code: String(code) });
      return { ok: r.status >= 200 && r.status < 300 && r.body?.status === 'approved' };
    },
  };
}

export function createOtpProvider(cfg, { fetchImpl, store, now } = {}) {
  if (cfg.otpProvider === 'fake') return createFakeOtp({ code: cfg.fakeOtpCode });
  if (cfg.otpProvider === 'quo') {
    const q = cfg.quo || {};
    if (!q.apiKey || !q.from) return null; // keys not added yet -> phone sign-in shows "not set up"
    return createQuoOtp({ apiKey: q.apiKey, from: q.from, base: q.base, allowlist: q.allowlist, secret: cfg.secret, store, studio: cfg.studio?.name, fetchImpl, now });
  }
  if (cfg.otpProvider === 'twilio-verify') {
    if (cfg.testSite) return null; // Twilio has no allowlist: a test site never uses it
    const t = cfg.twilio || {};
    if (!t.accountSid || !t.authToken || !t.serviceSid) return null; // keys not added yet -> phone sign-in shows "not set up"
    return createTwilioVerify({ ...t, fetchImpl });
  }
  return null;
}

// ---------- Quo (formerly OpenPhone) ----------
export const QUO_API_HOSTS = Object.freeze(['api.openphone.com', 'api.quo.com']);
export const OTP_TTL_MS = 10 * 60_000;
export const OTP_MAX_TRIES = 5;
export const otpText = (code, studio = 'Mindful Martial Arts', appName = 'Mindful Ohana') => `${code} is your ${appName} code (${studio}). It expires in 10 minutes. If you didn't ask for it, you can ignore this text.`;

export function memoryOtpStore() {
  const m = new Map();
  return { async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async set(k, v) { m.set(k, structuredClone(v)); }, async del(k) { m.delete(k); }, _map: m };
}
/** Netlify Blobs store "family-otp" so a code sent by one function instance can be checked by another. */
export function blobsOtpStore(getStore) {
  const s = getStore({ name: 'family-otp', consistency: 'strong' });
  return { get: async (k) => (await s.get(k, { type: 'json' })) ?? null, set: (k, v) => s.setJSON(k, v), del: (k) => s.delete(k) };
}

export function createQuoOtp({ apiKey, from, base = 'https://api.openphone.com', secret, store = memoryOtpStore(), allowlist = [], studio, fetchImpl = globalThis.fetch, now = () => Date.now(), randomCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0') }) {
  if (!apiKey || !from || !secret) throw new Error('quo_not_configured');
  const u = new URL(base);
  if (u.protocol !== 'https:' || !QUO_API_HOSTS.includes(u.host)) throw new Error('quo_bad_base');
  const hmac = (v) => crypto.createHmac('sha256', secret).update(v).digest('base64url');
  const keyOf = (e164) => 'otp-' + hmac(`otp-key:${e164}`).slice(0, 32);
  return {
    name: 'quo',
    async start(e164) {
      if (allowlist.length && !allowlist.includes(e164)) return { ok: false, reason: 'not_allowlisted' };
      if (fetchImpl === globalThis.fetch && process.env.VITEST) return { ok: false, reason: 'test_blocked' };
      const code = randomCode();
      await store.set(keyOf(e164), { h: hmac(`otp:${e164}:${code}`), exp: now() + OTP_TTL_MS, tries: 0 });
      let r;
      try {
        r = await fetchImpl(`https://${u.host}/v1/messages`, { method: 'POST', headers: { Authorization: apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ content: otpText(code, studio), from, to: [e164] }) });
      } catch {
        return { ok: false, reason: 'network' };
      }
      return { ok: r.status >= 200 && r.status < 300 };
    },
    async check(e164, input) {
      const k = keyOf(e164);
      const rec = await store.get(k);
      if (!rec || rec.exp <= now() || rec.tries >= OTP_MAX_TRIES) return { ok: false };
      const want = Buffer.from(rec.h);
      const got = Buffer.from(hmac(`otp:${e164}:${String(input).replace(/\D/g, '')}`));
      if (want.length === got.length && crypto.timingSafeEqual(want, got)) {
        await store.del(k); // single use
        return { ok: true };
      }
      rec.tries += 1;
      await store.set(k, rec);
      return { ok: false };
    },
  };
}
