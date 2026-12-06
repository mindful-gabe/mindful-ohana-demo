// Mindful Ohana email + password sign-in (SOP Rule 7,
// Behind FAMILY_FLAG_PASSWORD_AUTH (ON in TEST by default, OFF in LIVE/production).
// Rules:
//  - Accounts are existing guardians in the family directory (matched by email). No self sign-up for unknown emails.
//  - Set/reset password uses a one-time, 30-min, single-use, HMAC-signed link sent via the existing family email sender.
//  - Passwords >= 10 chars, reject common passwords, scrypt (N>=16384, random 16-byte salt, 32-byte key), constant-time compare.
//  - Hashes live ONLY in Netlify Blobs ('mima-family-passwords'), keyed by guardian id. Never in Airtable, logs, or responses.
//  - Changing or resetting a password increments sessionVersion (sv) for that guardian, invalidating older sessions.
import crypto from 'node:crypto';
import { normEmail } from './emailAuth.mjs';
import { maskEmail } from './otp.mjs';
import { LIMITS } from './ratelimit.mjs';

export const PASSWORD_MIN_LEN = 10;
export const PASSWORD_MAX_LEN = 128;
export const PASSWORD_SCRYPT = Object.freeze({ N: 16384, r: 8, p: 1, keylen: 32, maxmem: 64 * 1024 * 1024 });
export const PASSWORD_LINK_TTL_MS = 30 * 60_000;
export const PASSWORD_LINK_AUD = 'mima-family-pwreset';
export const PASSWORD_STORE_NAME = 'mima-family-passwords';

// Top 20+ most common passwords worldwide plus common 10+ char variants and studio-guessable phrases.
export const COMMON_PASSWORDS = Object.freeze(new Set([
  '123456',
  '123456789',
  '12345678',
  '1234567890',
  '12345550101',
  '123456789012',
  'password',
  'password1',
  'password12',
  'password123',
  'password1234',
  'password12345',
  'p@ssw0rd',
  'p@ssword123',
  'qwerty',
  'qwerty123',
  'qwerty1234',
  'qwertyuiop',
  '111111',
  '1111111111',
  '000000',
  '0000000000',
  '123123',
  '1231231234',
  '12345',
  '1234567',
  'abc123',
  'abc1234567',
  'abcdefghij',
  'iloveyou',
  'iloveyou12',
  'iloveyou123',
  'admin',
  'admin12345',
  'administrator',
  'welcome',
  'welcome123',
  'welcome1234',
  'letmein',
  'letmein123',
  'letmein1234',
  'monkey',
  'monkey1234',
  'dragon',
  'dragon1234',
  'baseball',
  'football',
  'football123',
  'basketball',
  'sunshine',
  'sunshine123',
  'princess',
  'princess123',
  'superman',
  'trustno1',
  'master',
  'shadow',
  'ashley',
  'michael',
  'charlie',
  'donald',
  'freedom',
  'whatever',
  'qazwsxedc',
  'zaq12wsx',
  'mindfulmartialarts',
  'mindfulohana',
  'martialarts',
  'jiujitsu123',
]));

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const DUMMY_CRED = Object.freeze({
  alg: 'scrypt',
  N: PASSWORD_SCRYPT.N,
  r: PASSWORD_SCRYPT.r,
  p: PASSWORD_SCRYPT.p,
  salt: 'mima-dummy-salt-constant',
  hash: Buffer.alloc(PASSWORD_SCRYPT.keylen).toString('base64url'),
});

function scryptAsync(password, salt, keylen, options) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derived) => (err ? reject(err) : resolve(derived)));
  });
}

/** Validate a candidate password. Returns a kind error string or null when acceptable. */
export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LEN) {
    return `Use at least ${PASSWORD_MIN_LEN} characters for your password.`;
  }
  if (password.length > PASSWORD_MAX_LEN) {
    return `Please keep your password under ${PASSWORD_MAX_LEN} characters.`;
  }
  if (/^([\s\S])\1+$/.test(password)) {
    return 'That password is too easy to guess. Try a phrase of a few words.';
  }
  const lower = password.trim().toLowerCase();
  const compact = lower.replace(/[^a-z0-9]/g, '');
  if (COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(compact)) {
    return 'That password is too common. Try a phrase of a few words instead.';
  }
  return null;
}

export async function hashPassword(password, salt = crypto.randomBytes(16).toString('base64url')) {
  const { N, r, p, keylen, maxmem } = PASSWORD_SCRYPT;
  const derived = await scryptAsync(String(password), salt, keylen, { N, r, p, maxmem });
  return { alg: 'scrypt', N, r, p, salt, hash: derived.toString('base64url') };
}

export async function verifyPasswordHash(password, record) {
  if (!record || record.alg !== 'scrypt' || typeof record.salt !== 'string' || typeof record.hash !== 'string') return false;
  const N = Math.max(PASSWORD_SCRYPT.N, Number(record.N) || PASSWORD_SCRYPT.N);
  const r = Number(record.r) || PASSWORD_SCRYPT.r;
  const p = Number(record.p) || PASSWORD_SCRYPT.p;
  const maxmem = Math.max(PASSWORD_SCRYPT.maxmem, 256 * N * r);
  const got = await scryptAsync(String(password), record.salt, PASSWORD_SCRYPT.keylen, { N, r, p, maxmem });
  let want;
  try {
    want = Buffer.from(record.hash, 'base64url');
  } catch {
    return false;
  }
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/** One-time HMAC-signed reset token: pw1.<base64url(json)>.<base64url(hmac-sha256)>. Carries no PII or guardian IDs. */
export function signResetToken({ jti, gym, now = Date.now(), ttlMs = PASSWORD_LINK_TTL_MS }, secret) {
  if (!secret || secret.length < 32) throw new Error('password reset secret missing');
  const payload = { aud: PASSWORD_LINK_AUD, gym, jti, iat: Math.floor(now / 1000), exp: Math.floor((now + ttlMs) / 1000) };
  const body = b64u(JSON.stringify(payload));
  const sig = b64u(crypto.createHmac('sha256', secret).update(`pw1.${body}`).digest());
  return `pw1.${body}.${sig}`;
}

export function verifyResetToken(token, secret, { now = Date.now(), gym } = {}) {
  if (typeof token !== 'string' || token.length > 512) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'pw1') return null;
  const expect = crypto.createHmac('sha256', secret).update(`pw1.${parts[1]}`).digest();
  let got;
  try {
    got = Buffer.from(parts[2], 'base64url');
  } catch {
    return null;
  }
  // Canonical base64url only: a changed last character can decode to the same bytes (unused low bits), so compare the re-encoding too.
  if (got.toString('base64url') !== parts[2]) return null;
  if (got.length !== expect.length || !crypto.timingSafeEqual(got, expect)) return null;
  let p;
  try {
    p = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!p || p.aud !== PASSWORD_LINK_AUD || typeof p.jti !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(p.jti)) return null;
  if (gym && p.gym !== gym) return null;
  if (typeof p.exp !== 'number' || p.exp * 1000 <= now) return null;
  return p;
}

export function passwordLinkMessage({ link, studio = 'Mindful Martial Arts', appName = 'Mindful Ohana' }) {
  return {
    subject: `Set your ${appName} password`,
    text: [
      'Aloha!',
      '',
      `Use this one-time link to set or reset your password for ${appName}:`,
      link,
      '',
      'This link works once and expires in 30 minutes.',
      '',
      "If you didn't ask for this, you can ignore this email — your password won't change.",
      '',
      `- ${studio}`,
    ].join('\n'),
  };
}

// ---------- stores: memory (dev/tests) and Netlify Blobs ('mima-family-passwords') ----------
export function memoryPasswordStore() {
  const creds = new Map();
  const tokens = new Map();
  return {
    async getCred(gid) {
      return creds.has(gid) ? structuredClone(creds.get(gid)) : null;
    },
    async setCred(gid, rec) {
      creds.set(gid, structuredClone(rec));
    },
    async getToken(jti) {
      return tokens.has(jti) ? structuredClone(tokens.get(jti)) : null;
    },
    async setToken(jti, rec) {
      tokens.set(jti, structuredClone(rec));
    },
    async delToken(jti) {
      tokens.delete(jti);
    },
    _creds: creds,
    _tokens: tokens,
  };
}

export function blobsPasswordStore(getStore, gym) {
  const s = getStore({ name: PASSWORD_STORE_NAME, consistency: 'strong' });
  const ck = (gid) => `${gym}/cred/${gid}`;
  const tk = (jti) => `${gym}/tok/${jti}`;
  return {
    getCred: async (gid) => (await s.get(ck(gid), { type: 'json' })) ?? null,
    setCred: (gid, rec) => s.setJSON(ck(gid), rec),
    getToken: async (jti) => (await s.get(tk(jti), { type: 'json' })) ?? null,
    setToken: (jti, rec) => s.setJSON(tk(jti), rec),
    delToken: (jti) => s.delete(tk(jti)),
  };
}

export function createPasswordAuth({ secret, gym = 'mima', store = memoryPasswordStore(), now = () => Date.now() }) {
  return {
    store,
    /** Highest sessionVersion across the matched guardian IDs (0 when no password has been set). */
    async sessionVersion(gids) {
      if (!Array.isArray(gids) || !gids.length) return 0;
      const recs = await Promise.all(gids.map((id) => store.getCred(id)));
      return recs.reduce((max, r) => (r && typeof r.sv === 'number' && r.sv > max ? r.sv : max), 0);
    },
    /** Set or replace password for all matched guardian IDs, incrementing sessionVersion to invalidate older sessions. */
    async setPassword(gids, password) {
      const list = [...new Set(gids)].filter((x) => typeof x === 'string' && x.length > 0);
      const prevSv = await this.sessionVersion(list);
      const nextSv = prevSv + 1;
      const updatedAt = new Date(now()).toISOString();
      for (const gid of list) {
        const hashed = await hashPassword(password);
        await store.setCred(gid, { ...hashed, sv: nextSv, updatedAt });
      }
      return { sv: nextSv };
    },
    /** Verify email+password against guardian IDs. Always runs scrypt (dummy on miss) to keep timing uniform. */
    async verifyPassword(gids, password) {
      const list = Array.isArray(gids) ? gids.filter((x) => typeof x === 'string' && x.length > 0) : [];
      const recs = list.length ? (await Promise.all(list.map((id) => store.getCred(id)))).filter(Boolean) : [];
      if (!recs.length) {
        await verifyPasswordHash(password, DUMMY_CRED);
        return false;
      }
      let matched = false;
      for (const rec of recs) {
        if (await verifyPasswordHash(password, rec)) matched = true;
      }
      return matched;
    },
    /** Mint a one-time, 30-min, HMAC-signed set/reset link (in URL fragment so it never enters server logs). */
    async createLink(gids, { ek = null, siteUrl = '' } = {}) {
      const jti = crypto.randomBytes(18).toString('base64url');
      const t = now();
      const exp = t + PASSWORD_LINK_TTL_MS;
      const token = signResetToken({ jti, gym, now: t, ttlMs: PASSWORD_LINK_TTL_MS }, secret);
      await store.setToken(jti, { gids: [...new Set(gids)], ek, exp, createdAt: new Date(t).toISOString() });
      const base = String(siteUrl || '').replace(/\/$/, '');
      return { token, url: `${base}/family#pw=${token}`, expiresAt: new Date(exp).toISOString() };
    },
    /** Non-consuming validation of a reset link token. */
    async checkLink(token) {
      const p = verifyResetToken(token, secret, { now: now(), gym });
      if (!p) return { ok: false };
      const rec = await store.getToken(p.jti);
      if (!rec || rec.exp <= now() || !Array.isArray(rec.gids) || !rec.gids.length) return { ok: false };
      return { ok: true, jti: p.jti, gids: rec.gids, ek: rec.ek || null };
    },
    /** Single-use consumption of a reset link token. */
    async consumeLink(token) {
      const c = await this.checkLink(token);
      if (!c.ok) return { ok: false };
      await store.delToken(c.jti);
      return c;
    },
  };
}

/** Route handler for /family-api/auth/password/*. Returns null for non-matching paths. */
export function createPasswordRoutes({ cfg, directory, passwordAuth, sender = null, limiter, now = () => Date.now(), tag, json, err, body, issue, signedIn, siteUrl = '', log = () => {} }) {
  const BAD_LINK_MSG = 'This password link has expired or was already used. Ask for a new one.';
  const BAD_CRED_MSG = "That email or password didn't match. Check them and try again, or set a new password.";

  return async function routePassword(route, req, ip) {
    const path = new URL(req.url).pathname.replace(/\/+$/, '');
    if (!path.startsWith('/family-api/auth/password/')) return null;
    if (!cfg.flags.passwordAuth) return err(404, 'not_enabled', 'Password sign-in is not turned on yet.');
    const ipKey = tag(`ip:${ip}`);

    if (route === 'POST /family-api/auth/password/login') {
      if (!limiter.hit(`pwli:${ipKey}`, LIMITS.passwordLoginPerIp.limit, LIMITS.passwordLoginPerIp.windowMs)) {
        return err(429, 'slow_down', 'Too many sign-in tries. Please wait 15 minutes.');
      }
      const b = await body(req);
      const e = normEmail(b.email);
      const pw = typeof b.password === 'string' ? b.password : '';
      if (!e) return err(400, 'bad_email', 'Enter an email address like name@example.com.');
      if (!pw || pw.length > PASSWORD_MAX_LEN) return err(400, 'bad_password', 'Enter your password.');
      const ek = tag(`e:${e}`);
      if (limiter.locked(`pwl:${ek}`)) {
        return err(429, 'locked', 'Too many wrong tries. Please wait 15 minutes or reset your password.');
      }
      const gids = await directory.findGuardiansByEmail(e);
      const ok = await passwordAuth.verifyPassword(gids, pw);
      if (!ok) {
        limiter.hit(`pwf:${ek}`, LIMITS.passwordLoginPerEmail.limit + 10, LIMITS.passwordLoginPerEmail.windowMs);
        if (limiter.count(`pwf:${ek}`, LIMITS.passwordLoginPerEmail.windowMs) >= LIMITS.passwordLoginPerEmail.limit) {
          limiter.lock(`pwl:${ek}`, LIMITS.passwordLoginPerEmail.lockMs);
        }
        log(`${route} 401 e=${ek}`);
        return err(401, 'bad_credentials', BAD_CRED_MSG);
      }
      limiter.reset(`pwf:${ek}`);
      limiter.reset(`pwl:${ek}`);
      const sess = await issue(gids, 'password');
      log(`${route} 200 e=${ek}`);
      return signedIn(sess, maskEmail(e));
    }

    if (route === 'POST /family-api/auth/password/reset/start') {
      if (!sender) return err(503, 'email_not_ready', 'Password reset emails are not set up yet. Please contact the studio or use another sign-in option.');
      const b = await body(req);
      const e = normEmail(b.email);
      if (!e) return err(400, 'bad_email', 'Enter an email address like name@example.com.');
      const ek = tag(`e:${e}`);
      if (
        !limiter.hit(`pwrs:${ipKey}`, LIMITS.passwordResetPerIp.limit, LIMITS.passwordResetPerIp.windowMs) ||
        !limiter.hit(`pwrp:${ek}`, LIMITS.passwordResetPerEmail.limit, LIMITS.passwordResetPerEmail.windowMs)
      ) {
        return err(429, 'slow_down', 'Too many password emails. Please wait 15 minutes.');
      }
      // Same answer whether or not the email is in the directory (no account probing).
      const gids = await directory.findGuardiansByEmail(e);
      let sent = null;
      if (gids.length) {
        const { url } = await passwordAuth.createLink(gids, { ek, siteUrl });
        sent = await sender.send({ to: e, ...passwordLinkMessage({ link: url, studio: cfg.studio?.name, appName: cfg.studio?.appName }) });
      }
      log(`${route} sent=${sent?.ok ? 1 : 0}${sent && !sent.ok ? ` fail=${sent.reason || 'provider'}` : ''} e=${ek}`);
      return json(200, { ok: true, sentTo: maskEmail(e) });
    }

    if (route === 'POST /family-api/auth/password/reset/check') {
      if (!limiter.hit(`pws:${ipKey}`, LIMITS.passwordSetPerIp.limit, LIMITS.passwordSetPerIp.windowMs)) {
        return err(429, 'slow_down', 'Too many tries. Please wait 15 minutes.');
      }
      const b = await body(req);
      const check = await passwordAuth.checkLink(b.token);
      if (!check.ok) return err(401, 'bad_link', BAD_LINK_MSG);
      return json(200, { ok: true });
    }

    if (route === 'POST /family-api/auth/password/set') {
      if (!limiter.hit(`pws:${ipKey}`, LIMITS.passwordSetPerIp.limit, LIMITS.passwordSetPerIp.windowMs)) {
        return err(429, 'slow_down', 'Too many tries. Please wait 15 minutes.');
      }
      const b = await body(req);
      const check = await passwordAuth.checkLink(b.token);
      if (!check.ok) return err(401, 'bad_link', BAD_LINK_MSG);
      const problem = passwordProblem(b.password);
      if (problem) return err(400, 'bad_password', problem);
      const fam = await directory.loadFamily(check.gids);
      if (!fam.guardians.length) return err(401, 'bad_link', BAD_LINK_MSG);
      const consumed = await passwordAuth.consumeLink(b.token);
      if (!consumed.ok) return err(401, 'bad_link', BAD_LINK_MSG);
      await passwordAuth.setPassword(consumed.gids, b.password);
      if (consumed.ek) {
        limiter.reset(`pwf:${consumed.ek}`);
        limiter.reset(`pwl:${consumed.ek}`);
      }
      const sess = await issue(consumed.gids, 'password');
      log(`${route} 200`);
      return signedIn(sess, 'your email');
    }

    return err(404, 'not_found', 'Not found.');
  };
}
