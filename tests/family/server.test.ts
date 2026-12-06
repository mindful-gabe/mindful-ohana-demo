// Family app server: config guards, sessions, Google verification, phone OTP, strict authorization, requests.
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig, publicConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { signFamilySession, verifyFamilySession, familyIdOf } from '../../server/family/session.mjs';
// @ts-expect-error plain .mjs server module
import { createGoogleVerifier } from '../../server/family/google.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp, createTwilioVerify, toE164US, maskPhone, maskEmail } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { airtableDirectory, memoryDirectory, splitClassName } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture, FIXTURE_CLASSES } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore, publicRequest, reviewedSignOff, validateRequest, REQUEST_TYPES } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';

const SECRET = 'f'.repeat(48);
const NOW = Date.parse('2026-11-18T18:00:00Z'); // 8:00 AM HST, Wed
const TODAY = '2026-11-18';
const CLIENT_ID = 'demo-client.apps.googleusercontent.com';
const MIA = 'recDemoSTUmiaXXXX';
const KAI = 'recDemoSTUkaiXXXX';
const OTHER = 'recDemoSTUotherXX';
const cls = (code: string) => FIXTURE_CLASSES.find((c: { code: string }) => c.code === code).id;

function env(extra: Record<string, string> = {}) {
  return { FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_GOOGLE_CLIENT_ID: CLIENT_ID, ...extra };
}

// ---------- Google test keys ----------
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(claims: Record<string, unknown>, { kid = 'k1', key = privateKey } = {}) {
  const h = b64({ alg: 'RS256', kid, typ: 'JWT' });
  const p = b64({ iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(NOW / 1000) + 3600, iat: Math.floor(NOW / 1000), email_verified: true, sub: '123', ...claims });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url');
  return `${h}.${p}.${sig}`;
}
const jwksFetch = async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });

function setup(extra: Record<string, string> = {}) {
  const cfg = loadFamilyConfig(env({ FAMILY_FLAG_REQUESTS: '1', ...extra }));
  const logs: string[] = [];
  const otp = createFakeOtp({ code: '246810' });
  const requests = memoryRequestStore();
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture(TODAY)), otp, requests, now: () => NOW, fetchImpl: jwksFetch, log: (s: string) => logs.push(s) });
  let cookie = '';
  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await h(
      new Request(`https://family.test${path}`, {
        method,
        headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      { ip: '203.0.113.9' },
    );
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json(), headers: res.headers };
  }
  async function signInPhone(phone = '(808) 555-0142') {
    await call('POST', '/family-api/auth/phone/start', { phone });
    return call('POST', '/family-api/auth/phone/verify', { phone, code: '246810' });
  }
  return { cfg, h, call, logs, otp, requests, signInPhone, clearCookie: () => (cookie = '') };
}

describe('family config', () => {
  it('is off by default and refuses unsafe production settings', async () => {
    const off = loadFamilyConfig({ FAMILY_SESSION_SECRET: SECRET });
    expect(off.enabled).toBe(false);
    expect(() => loadFamilyConfig({ FAMILY_ENABLED: '1' })).toThrow(/FAMILY_SESSION_SECRET/);
    expect(() => loadFamilyConfig(env({ FAMILY_PROFILE: 'production', FAMILY_OTP_PROVIDER: 'fake' }))).toThrow(/fake OTP/);
    expect(() => loadFamilyConfig(env({ FAMILY_PROFILE: 'production', FAMILY_OTP_PROVIDER: 'twilio-verify', FAMILY_DIRECTORY: 'memory' }))).toThrow(/fixture/);
    const cfg = loadFamilyConfig(env({ TWILIO_AUTH_TOKEN: 'sekret-token-value' }));
    expect(JSON.stringify(cfg)).not.toContain(SECRET);
    expect(JSON.stringify(cfg)).not.toContain('sekret-token-value');
    expect(JSON.stringify(publicConfig(cfg))).not.toContain(SECRET);
    expect(cfg.flags).toEqual({ requests: false, passwordAuth: false, selfServeMakeups: false, profileChanges: false, applyChanges: false, selfServeContactPrefs: false, showBilling: false, community: false, kids: false, studioEvents: false, opportunities: false, invites: false, emailReplies: false, familyHome: false, kidTraining: false, attendanceHistory: false, calendarExport: false, calendarFeed: false, beltJourney: false, studioCalendar: false, welcome: false, childSchedule: false, messages: false, assisting: false, photos: false, kidPhotos: false, photoProfiles: false, photoDigest: false, ohanaFoundations: false }); // all non-v1 flags OFF by default
  });
  it('the disabled API answers 404 everywhere', async () => {
    const cfg = loadFamilyConfig({ FAMILY_SESSION_SECRET: SECRET });
    const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture()), otp: createFakeOtp(), requests: memoryRequestStore() });
    const r = await h(new Request('https://x/family-api/me'), {});
    expect(r.status).toBe(404);
  });
});

describe('family sessions', () => {
  it('round-trips, rejects tampering, expiry, other gyms and the iPad audience', () => {
    const { token } = signFamilySession({ fam: 'fam_a', gids: ['recDemoyZRGOzrBeI'], gym: 'mima', via: 'phone', now: NOW }, SECRET);
    expect(verifyFamilySession(token, SECRET, { now: NOW, gym: 'mima' })?.fam).toBe('fam_a');
    expect(verifyFamilySession(token, SECRET, { now: NOW + 31 * 86400_000, gym: 'mima' })).toBeNull();
    expect(verifyFamilySession(token, SECRET, { now: NOW, gym: 'other' })).toBeNull();
    expect(verifyFamilySession(token, 'x'.repeat(48), { now: NOW })).toBeNull();
    const [v, body, sig] = token.split('.');
    const forged = JSON.parse(Buffer.from(body, 'base64url').toString());
    forged.g = ['recDemoYOHTSDAQtN'];
    expect(verifyFamilySession(`${v}.${b64(forged)}.${sig}`, SECRET, { now: NOW })).toBeNull();
    const ipad = { ...forged, aud: 'mima-attendance' };
    const ipadBody = b64(ipad);
    const ipadSig = crypto.createHmac('sha256', SECRET).update(`v1.${ipadBody}`).digest('base64url');
    expect(verifyFamilySession(`v1.${ipadBody}.${ipadSig}`, SECRET, { now: NOW })).toBeNull();
  });
  it('family ids are stable, order-free and opaque', () => {
    expect(familyIdOf(['b', 'a'], SECRET)).toBe(familyIdOf(['a', 'b', 'a'], SECRET));
    expect(familyIdOf(['a'], SECRET)).not.toContain('a,');
  });
});

describe('Google ID token verification', () => {
  const verify = createGoogleVerifier({ clientId: CLIENT_ID, fetchImpl: jwksFetch, now: () => NOW });
  it('accepts a valid token and lowercases the email', async () => {
    expect(await verify(idToken({ email: 'Leilani.Demo@Example.com' }))).toMatchObject({ email: 'leilani.demo@example.com', sub: '123' });
  });
  it.each([
    ['wrong audience', { aud: 'someone-else' }, 'bad_audience'],
    ['wrong issuer', { iss: 'https://evil.example' }, 'bad_issuer'],
    ['expired', { exp: Math.floor(NOW / 1000) - 3600 }, 'expired'],
    ['unverified email', { email_verified: false }, 'email_not_verified'],
  ])('rejects %s', async (_n, claims, code) => {
    await expect(verify(idToken({ email: 'a@example.com', ...claims }))).rejects.toMatchObject({ code });
  });
  it('rejects a token signed by another key, an unknown kid and alg none', async () => {
    const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    await expect(verify(idToken({ email: 'a@example.com' }, { key: other }))).rejects.toMatchObject({ code: 'bad_signature' });
    await expect(verify(idToken({ email: 'a@example.com' }, { kid: 'nope' }))).rejects.toMatchObject({ code: 'unknown_key' });
    const none = `${b64({ alg: 'none' })}.${b64({ email: 'a@example.com' })}.`;
    await expect(verify(none)).rejects.toMatchObject({ code: 'bad_alg' });
  });
});

describe('phone helpers and Twilio Verify adapter', () => {
  it('normalises and masks', () => {
    expect(toE164US('(808) 555-0142')).toBe('+18085550142');
    expect(toE164US('1-808-555-0142')).toBe('+18085550142');
    expect(toE164US('555-0142')).toBeNull();
    expect(maskPhone('+18085550142')).toBe('(808) •••-0142');
    expect(maskEmail('leilani@example.com')).toBe('l•••@example.com');
  });
  it('calls Verify V2 with basic auth and treats only "approved" as success', async () => {
    const calls: { url: string; body: string; auth: string }[] = [];
    const fetchImpl = async (url: string, init: { body: string; headers: Record<string, string> }) => {
      calls.push({ url, body: init.body, auth: init.headers.authorization });
      return new Response(JSON.stringify({ status: url.endsWith('VerificationCheck') ? 'pending' : 'pending' }), { status: 201 });
    };
    const t = createTwilioVerify({ accountSid: 'ACdemo', authToken: 'tok', serviceSid: 'VAdemo', fetchImpl });
    expect((await t.start('+18085550142')).ok).toBe(true);
    expect((await t.check('+18085550142', '123456')).ok).toBe(false);
    expect(calls[0].url).toBe('https://verify.twilio.com/v2/Services/VAdemo/Verifications');
    expect(calls[0].body).toContain('Channel=sms');
    expect(calls[0].auth).toMatch(/^Basic /);
  });
});

describe('family API: sign-in', () => {
  it('phone: same answer for known and unknown numbers; only known numbers get a code', async () => {
    const { call, otp } = setup();
    const a = await call('POST', '/family-api/auth/phone/start', { phone: '808-555-0142' });
    const b = await call('POST', '/family-api/auth/phone/start', { phone: '808-555-0100' });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(Object.keys(a.body)).toEqual(Object.keys(b.body));
    expect(otp.sent).toEqual(['+18085550142']);
  });
  it('phone: right code signs in with an HttpOnly cookie; wrong code does not', async () => {
    const { call } = setup();
    await call('POST', '/family-api/auth/phone/start', { phone: '8085550142' });
    expect((await call('POST', '/family-api/auth/phone/verify', { phone: '8085550142', code: '111111' })).status).toBe(401);
    const ok = await call('POST', '/family-api/auth/phone/verify', { phone: '8085550142', code: '246810' });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    expect(JSON.stringify(ok.body)).not.toMatch(/v1\./); // token never in the body
    const me = await call('GET', '/family-api/me');
    expect(me.body.children.map((c: { firstName: string }) => c.firstName).sort()).toEqual(['Kai', 'Mia']);
  });
  it('phone: locks after 5 wrong codes', async () => {
    const { call } = setup();
    const statuses = [];
    for (let i = 0; i < 7; i++) statuses.push((await call('POST', '/family-api/auth/phone/verify', { phone: '8085550142', code: '000000' })).status);
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[5]).toBe(429);
    expect((await call('POST', '/family-api/auth/phone/verify', { phone: '8085550142', code: '246810' })).status).toBe(429);
  });
  it('phone: at most 3 codes per number per 15 minutes', async () => {
    const { call } = setup();
    const s = [];
    for (let i = 0; i < 4; i++) s.push((await call('POST', '/family-api/auth/phone/start', { phone: '8085550142' })).status);
    expect(s).toEqual([200, 200, 200, 429]);
  });
  it('Google: matches the guardian email; unknown email gets no_match and no session', async () => {
    const { call } = setup();
    const miss = await call('POST', '/family-api/auth/google', { credential: idToken({ email: 'nobody@example.com' }) });
    expect(miss.body).toEqual({ ok: false, reason: 'no_match' });
    expect((await call('GET', '/family-api/me')).status).toBe(401);
    const hit = await call('POST', '/family-api/auth/google', { credential: idToken({ email: 'NOA.demo@example.com' }) });
    expect(hit.body.ok).toBe(true);
    expect(hit.body.display).toBe('n•••@example.com');
    const me = await call('GET', '/family-api/me');
    expect(me.body.children.map((c: { firstName: string }) => c.firstName)).toEqual(['Noa']);
  });
  it('never logs names, phones, emails or codes', async () => {
    const { call, logs, signInPhone } = setup();
    await signInPhone();
    await call('POST', '/family-api/auth/google', { credential: idToken({ email: 'leilani.demo@example.com' }) });
    await call('GET', '/family-api/me');
    const all = logs.join('\n');
    for (const pii of ['555', '0142', 'leilani', 'Leilani', 'Mia', 'Meadow', '246810', MIA]) expect(all).not.toContain(pii);
  });
});

describe('family API: strict authorization', () => {
  it('a family only ever sees its own children', async () => {
    const { call, signInPhone } = setup();
    await signInPhone();
    const me = await call('GET', '/family-api/me');
    const ids = me.body.children.map((c: { id: string }) => c.id);
    expect(ids).toContain(MIA);
    expect(ids).not.toContain(OTHER);
    expect(JSON.stringify(me.body)).not.toMatch(/555|@example|recDemoGRD/);
  });
  it("a request for another family's child is refused and stores nothing", async () => {
    const { call, signInPhone, requests } = setup();
    await signInPhone();
    const r = await call('POST', '/family-api/requests', { type: 'pause', studentId: OTHER, payload: { startDate: '2026-12-01', endDate: '2026-12-20', reason: 'trip' } });
    expect(r.status).toBe(403);
    expect(await requests.listAll()).toHaveLength(0);
  });
  it('signed-out and forged tokens get 401', async () => {
    const { call } = setup();
    expect((await call('GET', '/family-api/me')).status).toBe(401);
    expect((await call('GET', '/family-api/me', undefined, { authorization: 'Bearer v1.e30.AAAA' })).status).toBe(401);
  });
  it("can't withdraw another family's request", async () => {
    const a = setup();
    await a.signInPhone();
    const made = await a.call('POST', '/family-api/requests', { type: 'card_update', payload: {} });
    a.clearCookie();
    await a.signInPhone('(808) 555-0199');
    expect((await a.call('POST', `/family-api/requests/${made.body.request.id}/withdraw`, {})).status).toBe(404);
  });
});

describe('family API: requests', () => {
  it('billing requests always land as "new" for Renee, even with every flag on', async () => {
    const { call, signInPhone, requests } = setup({ FAMILY_FLAG_SELF_SERVE_MAKEUPS: '1', FAMILY_FLAG_SELF_SERVE_CONTACT_PREFS: '1' });
    await signInPhone();
    const bodies = [
      { type: 'pause', studentId: MIA, payload: { startDate: '2026-12-15', endDate: '2027-01-05', reason: 'Family trip to Oahu' } },
      { type: 'class_switch', studentId: KAI, payload: { fromEnrollmentId: 'recDemoENRkai08XX', toClassId: cls('ID_05'), startDate: '2026-12-01' } },
      { type: 'class_add', studentId: MIA, payload: { toClassId: cls('ID_11'), startDate: '2026-12-03' } },
      { type: 'class_drop', studentId: KAI, payload: { enrollmentId: 'recDemoENRkai11XX', lastDate: '2026-11-26' } },
      { type: 'cancel', studentId: MIA, payload: { lastDate: '2026-12-31', reason: 'Moving', triedPause: true } },
      { type: 'card_update', payload: {} },
    ];
    for (const b of bodies) {
      const r = await call('POST', '/family-api/requests', b);
      expect(r.status, b.type).toBe(201);
      expect(r.body.request.risk).toBe('billing');
      expect(r.body.request.status).toBe('new');
    }
    const stored = await requests.listAll();
    expect(stored.every((r: { guardianIds: string[] }) => r.guardianIds.length === 1)).toBe(true);
  });
  it('make-ups: request by default; instant only with the flag AND open spots', async () => {
    const off = setup();
    await off.signInPhone();
    const a = await off.call('POST', '/family-api/requests', { type: 'makeup', studentId: MIA, payload: { classId: cls('ID_11'), date: '2026-11-19' } });
    expect(a.body.request.status).toBe('new');
    const on = setup({ FAMILY_FLAG_SELF_SERVE_MAKEUPS: '1' });
    await on.signInPhone();
    const b = await on.call('POST', '/family-api/requests', { type: 'makeup', studentId: MIA, payload: { classId: cls('ID_11'), date: '2026-11-19' } });
    expect(b.body.request.status).toBe('done');
    const full = await on.call('POST', '/family-api/requests', { type: 'makeup', studentId: MIA, payload: { classId: cls('ID_10'), date: '2026-11-19' } });
    expect(full.body.request.status).toBe('new');
  });
  it('validates dates, class days and unexpected fields', async () => {
    const { call, signInPhone } = setup();
    await signInPhone();
    const bad = async (b: unknown) => (await call('POST', '/family-api/requests', b)).body.error;
    expect(await bad({ type: 'makeup', studentId: MIA, payload: { classId: cls('ID_11'), date: '2026-11-20' } })).toBe('bad_date'); // Thu class on a Friday
    expect(await bad({ type: 'pause', studentId: MIA, payload: { startDate: '2026-11-01', endDate: '2026-11-30', reason: '' } })).toBe('bad_date');
    expect(await bad({ type: 'pause', studentId: MIA, payload: { startDate: '2026-12-01', endDate: '2027-04-01', reason: '' } })).toBe('bad_date');
    expect(await bad({ type: 'pause', studentId: MIA, payload: { startDate: '2026-12-01', endDate: '2026-12-10', admin: true } })).toBe('bad_payload');
    expect(await bad({ type: 'refund_me', studentId: MIA, payload: {} })).toBe('bad_type');
    expect(await bad({ type: 'class_add', studentId: MIA, payload: { toClassId: cls('ID_05'), startDate: '2026-12-01' } })).toBe('bad_class');
    expect(await bad({ type: 'pause', payload: { startDate: '2026-12-01', endDate: '2026-12-10' } })).toBe('need_child');
  });
  it('lists own requests and can withdraw a new one', async () => {
    const { call, signInPhone } = setup();
    await signInPhone();
    const r = await call('POST', '/family-api/requests', { type: 'absence', studentId: MIA, payload: { date: '2026-11-24', reason: 'sick' } });
    const w = await call('POST', `/family-api/requests/${r.body.request.id}/withdraw`, {});
    expect(w.body.request.status).toBe('withdrawn');
    const list = await call('GET', '/family-api/requests');
    expect(list.body.requests).toHaveLength(1);
    expect(list.body.requests[0]).not.toHaveProperty('guardianIds');
  });
  it('shows a reply only after a coach approved and sent it', () => {
    const base = { id: 'frq_x', reply: 'Mahalo!', replyDraft: 'draft', adminNote: 'secret' };
    expect(publicRequest(base).reply).toBeNull();
    expect(publicRequest({ ...base, replyReview: { reviewedBy: 'Coach Milo', sentAt: '2026-11-18T20:00:00Z' } }).reply).toBe('Mahalo!');
    expect(JSON.stringify(publicRequest(base))).not.toMatch(/draft|secret/);
    expect(reviewedSignOff('Milo')).toBe('- Mindful Martial Arts Team (message reviewed by Coach Milo for accuracy)');
    expect(reviewedSignOff('Coach Gabe')).toBe('- Mindful Martial Arts Team (message reviewed by Coach Gabe for accuracy)');
  });
  it('every type in the schema doc is handled', () => {
    expect(Object.keys(REQUEST_TYPES).sort()).toEqual(['absence', 'account_link', 'cancel', 'card_update', 'class_add', 'class_drop', 'class_switch', 'contact_prefs', 'gi_order', 'makeup', 'pause', 'profile_change', 'question', 'trial'].sort());
    const ctx = { child: null, classes: [], today: TODAY, flags: {} };
    expect(validateRequest('question', { text: 'What time is the holiday party?' }, ctx).risk).toBe('info');
  });
  it('hides the trial/makeup bucket and non-class series from the schedule', async () => {
    const { call, signInPhone } = setup();
    await signInPhone();
    const r = await call('GET', '/family-api/classes');
    expect(r.body.classes.map((c: { name: string }) => c.name)).not.toContain('Trial or Makeup');
    expect(r.body.classes).toHaveLength(12);
  });
});

describe('Airtable directory adapter (read-only)', () => {
  it('only ever issues GET requests with field ids, and maps a family', async () => {
    const methods: string[] = [];
    const urls: string[] = [];
    const fetchImpl = async (url: string, init: { method: string }) => {
      methods.push(init.method);
      urls.push(url);
      const u = new URL(url);
      const table = u.pathname.split('/').pop();
      const rec = (id: string, fields: Record<string, unknown>) => ({ id, fields });
      const data: Record<string, unknown[]> = {
        tblDemoYzEzPfdHry: [rec('recDemoyZRGOzrBeI', { fldDemoGuUXsqqGPT: 'Leilani', fldDemoBCujxVWrJU: ['recDemoLMSTZTbKnG'], fldDemogCIEpiDBGI: { name: 'Yes' } })],
        tblDemoYbCKcAQWGf: [rec('recDemoLMSTZTbKnG', { fldDemoGBkxrkzESK: 'Mia', fldDemoDfDwqWDFou: 'K', fldDemoKTfdDOUabq: 'White Belt, 1 Yellow Stripe', fldDemoofxtKcmxeY: ['recDemorsxKInMkAc'] })],
        tblDemouxUHCNlnbX: [rec('recDemorsxKInMkAc', { fldDemoqJSITiVjfF: { name: 'Enrolled!' }, fldDemoeFWHxbNLBq: ['recDemoQzLVPsLSoN'], fldDemomgEDiquecf: '2024-08-12', fldDemonnbtCOfEkO: 14 })],
        tblDemoSCRuFZWgTH: [rec('recDemoQzLVPsLSoN', { fldDemoTlTjehkjWX: 'ID_05 - Tue 4pm - Samurai Squad', fldDemoewNvrcSVQW: 3 })],
      };
      return new Response(JSON.stringify({ records: data[table!] || [] }), { status: 200 });
    };
    const d = airtableDirectory({ baseId: 'appDemohSDeqkOvhL', pat: 'patFAKE.' + 'a'.repeat(40), fetchImpl, today: () => TODAY });
    expect(await d.findGuardiansByPhone('(808) 555-0142')).toEqual(['recDemoyZRGOzrBeI']);
    expect(await d.findGuardiansByEmail('bad"email')).toEqual([]);
    const fam = await d.loadFamily(['recDemoyZRGOzrBeI']);
    expect(fam.children[0]).toMatchObject({ firstName: 'Mia', firstDay: '2024-08-12', classes60: 14 });
    expect(fam.guardians[0].smsPromos).toBe(true);
    const classes = await d.listClasses();
    expect(classes[0]).toMatchObject({ code: 'ID_05', name: 'Tue 4pm Samurai Squad', day: 'Tue', time: '4pm', spotsOpen: 3 });
    expect(new Set(methods)).toEqual(new Set(['GET']));
    expect(urls.every((u) => u.includes('returnFieldsByFieldId=true'))).toBe(true);
  });
  it('splits class names', () => {
    expect(splitClassName('Thu 3:10pm Mini Ninjas')).toEqual({ day: 'Thu', time: '3:10pm', title: 'Mini Ninjas' });
  });
});
