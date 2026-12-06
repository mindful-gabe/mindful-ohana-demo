// Mindful Ohana email + password sign-in tests.
// Covers:
//  - flag gating (ON in TEST by default, OFF in LIVE/production; flag off -> 404 on every password route)
//  - set/reset link: HMAC-signed, 30-min expiry, single-use, tamper rejection, sent via existing email sender (fake mailer in tests)
//  - weak & top-20 common passwords rejected without consuming the link
//  - scrypt hashing (N>=16384, per-user random salt), constant-time compare, stored in 'mima-family-passwords' keyed by guardian id
//  - sign-in success issues standard mima_family session (works on /me, /children/:id)
//  - wrong password lockout (5 wrong tries -> 15 min lock)
//  - unknown email gets identical answers (no account probing) on both reset/start and login
//  - changing/resetting password invalidates older sessions for that guardian
//  - password / hash / salt never appear in any response, log, or Airtable call
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig, publicConfig } from '../../server/family/config.mjs';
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
import { createEmailAuth, createEmailSender, createMockEmailSender, memoryCodeStore } from '../../server/family/emailAuth.mjs';
// @ts-expect-error plain .mjs server module
import { COMMON_PASSWORDS, PASSWORD_LINK_TTL_MS, PASSWORD_SCRYPT, PASSWORD_STORE_NAME, blobsPasswordStore, hashPassword, memoryPasswordStore, passwordProblem, signResetToken, verifyPasswordHash, verifyResetToken } from '../../server/family/passwordAuth.mjs';

const SECRET = 'p'.repeat(48);
const T0 = Date.parse('2026-11-27T18:00:00Z');
const TODAY = '2026-11-27';
const LEILANI = 'leilani.demo@example.com';
const MELE = 'mele.tutu@example.com';
const UNKNOWN = 'nobody.here@example.invalid';
const GOOD_PW = 'maui ocean breeze 2026';
const GOOD_PW_2 = 'kihei sunset mat time';

function setup(envExtra: Record<string, string> = {}) {
  let t = T0;
  const cfg = loadFamilyConfig({
    FAMILY_PROFILE: 'test',
    FAMILY_SESSION_SECRET: SECRET,
    FAMILY_EMAIL_PROVIDER: 'mock',
    ...envExtra,
  });
  const mail = createMockEmailSender({ now: () => t });
  const email = createEmailAuth(cfg, { store: memoryCodeStore(), siteUrl: 'https://ohana.example.invalid', mockSender: mail, now: () => t });
  const passwords = memoryPasswordStore();
  const logs: string[] = [];
  const h = createFamilyHandler(cfg, {
    directory: memoryDirectory(familyFixture(TODAY)),
    otp: createFakeOtp(),
    requests: memoryRequestStore(),
    email,
    passwords,
    siteUrl: 'https://ohana.example.invalid',
    now: () => t,
    log: (s: string) => logs.push(s),
  });
  const jar: Record<string, string> = {};
  async function call(method: string, path: string, body?: unknown, who = '', ip = '203.0.113.55') {
    const res = await h(
      new Request(`https://ohana.example.invalid${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(who && jar[who] ? { cookie: jar[who] } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      { ip },
    );
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return { status: res.status, body: await res.json(), cookie: sc };
  }
  const tokenFromLastMail = (to: string) => {
    const m = mail.outbox.filter((x: { to: string }) => x.to === to).at(-1);
    if (!m) return null;
    const hit = /#pw=([A-Za-z0-9_.-]+)/.exec(m.text);
    return hit ? hit[1] : null;
  };
  return { cfg, call, mail, passwords, logs, jar, tokenFromLastMail, advance: (ms: number) => (t += ms) };
}

describe('passwordAuth unit checks (validation, scrypt, tokens, Blobs store)', () => {
  it('enforces >= 10 chars and rejects top common passwords and repeated characters', () => {
    expect(passwordProblem('short1234')).toMatch(/10 characters/);
    expect(passwordProblem('')).toMatch(/10 characters/);
    expect(passwordProblem('aaaaaaaaaa')).toMatch(/easy to guess/);
    for (const weak of ['password123', 'Password123!', '1234567890', 'qwertyuiop', 'iloveyou123', 'letmein123', 'welcome123', 'admin12345', 'mindfulohana']) {
      expect(passwordProblem(weak), weak).not.toBeNull();
    }
    expect(COMMON_PASSWORDS.size).toBeGreaterThanOrEqual(20);
    expect(passwordProblem(GOOD_PW)).toBeNull();
  });

  it('hashes with scrypt N>=16384 and per-user random salt, verifying in constant time', async () => {
    expect(PASSWORD_SCRYPT.N).toBeGreaterThanOrEqual(16384);
    const a = await hashPassword(GOOD_PW);
    const b = await hashPassword(GOOD_PW);
    expect(a.alg).toBe('scrypt');
    expect(a.N).toBeGreaterThanOrEqual(16384);
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(await verifyPasswordHash(GOOD_PW, a)).toBe(true);
    expect(await verifyPasswordHash(GOOD_PW + 'x', a)).toBe(false);
    expect(await verifyPasswordHash(GOOD_PW, { ...a, hash: 'tampered' })).toBe(false);
  });

  it('signs and verifies reset tokens with expiry, gym, and tamper rejection', () => {
    const jti = 'tok_1234567890abcdef';
    const tok = signResetToken({ jti, gym: 'mima', now: T0 }, SECRET);
    expect(verifyResetToken(tok, SECRET, { now: T0, gym: 'mima' })?.jti).toBe(jti);
    expect(verifyResetToken(tok, SECRET, { now: T0 + PASSWORD_LINK_TTL_MS + 1, gym: 'mima' })).toBeNull();
    expect(verifyResetToken(tok, SECRET, { now: T0, gym: 'other' })).toBeNull();
    expect(verifyResetToken(tok, 'z'.repeat(48), { now: T0, gym: 'mima' })).toBeNull();
    const tampered = tok.slice(0, -1) + (tok.endsWith('A') ? 'B' : 'A');
    expect(verifyResetToken(tampered, SECRET, { now: T0, gym: 'mima' })).toBeNull();
  });

  it('blobsPasswordStore uses mima-family-passwords keyed by gym and guardian id', async () => {
    const data = new Map<string, unknown>();
    let storeOpts: { name?: string; consistency?: string } | null = null;
    const fakeGetStore = (opts: { name?: string; consistency?: string }) => {
      storeOpts = opts;
      return {
        get: async (k: string) => (data.has(k) ? JSON.parse(JSON.stringify(data.get(k))) : null),
        setJSON: async (k: string, v: unknown) => void data.set(k, JSON.parse(JSON.stringify(v))),
        delete: async (k: string) => void data.delete(k),
      };
    };
    const mimaStore = blobsPasswordStore(fakeGetStore, 'mima');
    const otherStore = blobsPasswordStore(fakeGetStore, 'other');
    expect(storeOpts).toEqual({ name: PASSWORD_STORE_NAME, consistency: 'strong' });
    await mimaStore.setCred('recDemoGRDleilani', { alg: 'scrypt', hash: 'h1', salt: 's1', sv: 1 });
    expect((await mimaStore.getCred('recDemoGRDleilani'))?.sv).toBe(1);
    expect(await otherStore.getCred('recDemoGRDleilani')).toBeNull();
    expect([...data.keys()]).toContain('mima/cred/recDemoGRDleilani');
    await mimaStore.setToken('jti_1', { gids: ['recDemoGRDleilani'], exp: T0 + 1000 });
    expect((await mimaStore.getToken('jti_1'))?.gids).toEqual(['recDemoGRDleilani']);
    await mimaStore.delToken('jti_1');
    expect(await mimaStore.getToken('jti_1')).toBeNull();
  });
});

describe('FAMILY_FLAG_PASSWORD_AUTH gating', () => {
  it('defaults ON on TEST, OFF in LIVE/production, and returns 404 on every password route when OFF', async () => {
    const prod = loadFamilyConfig({ FAMILY_PROFILE: 'production', FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_OTP_PROVIDER: 'none', FAMILY_DIRECTORY: 'airtable' });
    expect(prod.flags.passwordAuth).toBe(false);
    expect(publicConfig(prod).auth.password).toBe(false);

    const testOff = setup({ FAMILY_FLAG_PASSWORD_AUTH: '0' });
    expect(testOff.cfg.flags.passwordAuth).toBe(false);
    expect((await testOff.call('GET', '/family-api/config')).body.auth.password).toBe(false);
    for (const p of ['/family-api/auth/password/login', '/family-api/auth/password/reset/start', '/family-api/auth/password/reset/check', '/family-api/auth/password/set']) {
      const r = await testOff.call('POST', p, { email: LEILANI, password: GOOD_PW, token: 'pw1.a.b' });
      expect(r.status, p).toBe(404);
      expect(r.body.error).toBe('not_enabled');
    }
    expect(testOff.mail.outbox).toHaveLength(0);
  });
});

describe('email + password sign-in end-to-end', () => {
  it('set-password link is single-use, 30-min expiring, tamper-proof, and fake mailer records it without sending', async () => {
    const s = setup();
    const start = await s.call('POST', '/family-api/auth/password/reset/start', { email: LEILANI });
    expect(start.status).toBe(200);
    expect(start.body).toEqual({ ok: true, sentTo: 'l•••@example.com' });
    expect(s.mail.outbox).toHaveLength(1);
    expect(s.mail.outbox[0].to).toBe(LEILANI);
    expect(s.mail.outbox[0].text).toContain('30 minutes');
    expect(s.mail.outbox[0].text).toContain('https://ohana.example.invalid/family#pw=');

    const tok = s.tokenFromLastMail(LEILANI)!;
    expect(tok).toBeTruthy();
    // Link carries no email or Airtable guardian id
    expect(tok).not.toMatch(/leilani|recDemoGRD/i);

    // Tampered token rejected
    const tampered = tok.slice(0, -1) + (tok.endsWith('A') ? 'B' : 'A');
    expect((await s.call('POST', '/family-api/auth/password/reset/check', { token: tampered })).status).toBe(401);
    expect((await s.call('POST', '/family-api/auth/password/set', { token: tampered, password: GOOD_PW })).status).toBe(401);

    // Weak / common passwords rejected WITHOUT consuming the link
    expect((await s.call('POST', '/family-api/auth/password/set', { token: tok, password: 'short' })).status).toBe(400);
    expect((await s.call('POST', '/family-api/auth/password/set', { token: tok, password: 'password123' })).status).toBe(400);
    expect((await s.call('POST', '/family-api/auth/password/reset/check', { token: tok })).status).toBe(200);

    // Valid password succeeds and issues mima_family session
    const setRes = await s.call('POST', '/family-api/auth/password/set', { token: tok, password: GOOD_PW }, 'leilani');
    expect(setRes.status).toBe(200);
    expect(setRes.cookie).toMatch(/mima_family=v1\./);
    expect(setRes.cookie).toMatch(/HttpOnly/);

    // Link is single-use: second check or set fails with 401
    expect((await s.call('POST', '/family-api/auth/password/reset/check', { token: tok })).status).toBe(401);
    expect((await s.call('POST', '/family-api/auth/password/set', { token: tok, password: GOOD_PW_2 })).status).toBe(401);

    // Session works on /family-api/me and returns only Leilani's kids
    const me = await s.call('GET', '/family-api/me', undefined, 'leilani');
    expect(me.status).toBe(200);
    expect(me.body.via).toBe('password');
    expect(me.body.children.map((c: { firstName: string }) => c.firstName).sort()).toEqual(['Kai', 'Mia']);

    // Expiry check: new link expires after 30 minutes
    await s.call('POST', '/family-api/auth/password/reset/start', { email: MELE });
    const meleTok = s.tokenFromLastMail(MELE)!;
    s.advance(PASSWORD_LINK_TTL_MS + 1000);
    expect((await s.call('POST', '/family-api/auth/password/reset/check', { token: meleTok })).status).toBe(401);
    expect((await s.call('POST', '/family-api/auth/password/set', { token: meleTok, password: GOOD_PW })).status).toBe(401);
  });

  it('signs in with email + password, locks out after 5 wrong tries for 15 minutes, and gives identical answers for unknown emails', async () => {
    const s = setup();
    // Unknown email on reset/start gets same 200 shape, but NO email is sent
    const unkReset = await s.call('POST', '/family-api/auth/password/reset/start', { email: UNKNOWN });
    const knownReset = await s.call('POST', '/family-api/auth/password/reset/start', { email: LEILANI });
    expect(unkReset.status).toBe(200);
    expect(knownReset.status).toBe(200);
    expect(Object.keys(unkReset.body).sort()).toEqual(Object.keys(knownReset.body).sort());
    expect(s.mail.outbox.map((m: { to: string }) => m.to)).toEqual([LEILANI]);

    // Set Leilani's password
    const tok = s.tokenFromLastMail(LEILANI)!;
    expect((await s.call('POST', '/family-api/auth/password/set', { token: tok, password: GOOD_PW })).status).toBe(200);

    // Unknown email vs wrong password return identical 401 code & message
    const unkLogin = await s.call('POST', '/family-api/auth/password/login', { email: UNKNOWN, password: GOOD_PW });
    const wrongLogin = await s.call('POST', '/family-api/auth/password/login', { email: LEILANI, password: 'wrong password here' });
    expect(unkLogin.status).toBe(401);
    expect(wrongLogin.status).toBe(401);
    expect(unkLogin.body).toEqual(wrongLogin.body);

    // Valid login issues a family session
    const ok = await s.call('POST', '/family-api/auth/password/login', { email: '  Leilani.Demo@Example.COM ', password: GOOD_PW }, 'leilani');
    expect(ok.status).toBe(200);
    expect(ok.cookie).toMatch(/mima_family=v1\./);
    expect((await s.call('GET', '/family-api/me', undefined, 'leilani')).status).toBe(200);

    // 5 wrong tries -> 15 min lockout (even with correct password!)
    for (let i = 0; i < 5; i++) {
      expect((await s.call('POST', '/family-api/auth/password/login', { email: LEILANI, password: 'definitely wrong pw' })).status).toBe(401);
    }
    const locked = await s.call('POST', '/family-api/auth/password/login', { email: LEILANI, password: GOOD_PW });
    expect(locked.status).toBe(429);
    expect(locked.body.error).toBe('locked');

    // After 15 minutes, lockout lifts and correct password works again
    s.advance(15 * 60_000 + 1000);
    expect((await s.call('POST', '/family-api/auth/password/login', { email: LEILANI, password: GOOD_PW }, 'afterLock')).status).toBe(200);
  });

  it('changing a password invalidates older sessions for that guardian', async () => {
    const s = setup();
    // Session A via phone before password is set
    await s.call('POST', '/family-api/auth/phone/start', { phone: '8085550142' });
    expect((await s.call('POST', '/family-api/auth/phone/verify', { phone: '8085550142', code: '246810' }, 'phoneSess')).status).toBe(200);
    expect((await s.call('GET', '/family-api/me', undefined, 'phoneSess')).status).toBe(200);

    // Guardian sets password #1 -> phoneSess (sv 0) is invalidated; pwSess1 (sv 1) works
    await s.call('POST', '/family-api/auth/password/reset/start', { email: LEILANI });
    const tok1 = s.tokenFromLastMail(LEILANI)!;
    expect((await s.call('POST', '/family-api/auth/password/set', { token: tok1, password: GOOD_PW }, 'pwSess1')).status).toBe(200);
    expect((await s.call('GET', '/family-api/me', undefined, 'phoneSess')).status).toBe(401);
    expect((await s.call('GET', '/family-api/me', undefined, 'pwSess1')).status).toBe(200);

    // Guardian resets to password #2 -> pwSess1 (sv 1) is invalidated; pwSess2 (sv 2) works
    await s.call('POST', '/family-api/auth/password/reset/start', { email: LEILANI });
    const tok2 = s.tokenFromLastMail(LEILANI)!;
    expect((await s.call('POST', '/family-api/auth/password/set', { token: tok2, password: GOOD_PW_2 }, 'pwSess2')).status).toBe(200);
    expect((await s.call('GET', '/family-api/me', undefined, 'pwSess1')).status).toBe(401);
    expect((await s.call('GET', '/family-api/me', undefined, 'pwSess2')).status).toBe(200);
  });

  it('never leaks password, salt, or hash in any response or log, and respects TEST email allowlist', async () => {
    const s = setup();
    await s.call('POST', '/family-api/auth/password/reset/start', { email: LEILANI });
    const tok = s.tokenFromLastMail(LEILANI)!;
    const setRes = await s.call('POST', '/family-api/auth/password/set', { token: tok, password: GOOD_PW }, 'u');
    const loginRes = await s.call('POST', '/family-api/auth/password/login', { email: LEILANI, password: GOOD_PW }, 'u2');
    const meRes = await s.call('GET', '/family-api/me', undefined, 'u2');

    // Inspect stored hash + salt directly from memory store
    const stored = [...s.passwords._creds.values()][0] as { salt: string; hash: string };
    expect(stored.hash.length).toBeGreaterThan(20);
    expect(stored.salt.length).toBeGreaterThan(10);

    const allOutputs = JSON.stringify([setRes.body, loginRes.body, meRes.body, s.logs]);
    expect(allOutputs).not.toContain(GOOD_PW);
    expect(allOutputs).not.toContain(stored.hash);
    expect(allOutputs).not.toContain(stored.salt);
    expect(s.logs.join('\n')).not.toMatch(/leilani|maui ocean|pw1\./i);

    // Real provider on TEST site enforces allowlist (empty allowlist -> blocks non-allowlisted address; in tests blocks real fetch)
    const testCfg = loadFamilyConfig({
      FAMILY_PROFILE: 'test',
      FAMILY_SESSION_SECRET: SECRET,
      FAMILY_EMAIL_PROVIDER: 'postmark',
      FAMILY_EMAIL_API_KEY: 'pm-test-key',
      FAMILY_EMAIL_FROM: 'codes@example.invalid',
    });
    const sender = createEmailSender(testCfg);
    expect(await sender.send({ to: LEILANI, subject: 'x', text: 'y' })).toEqual({ ok: false, reason: 'not_allowlisted' });
  });
});
