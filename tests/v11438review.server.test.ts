// v1.14.38 review findings (server side), each verified first and then fixed. PINs here are random per run (never real values).
// R1 Coach/Admin dialog needs a device session; every refusal counts.  R3 per-coach count for Change PIN / login / review.
// R4 an Admin Save keeps a reset's must-change.  R5 Gabe's / Renee's own PIN confirms Passwords & PINs and Pay & hours.
// R8 a reset refuses trivial temporary PINs and signs the coach out of trusted devices and older sessions.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { trivialPin } from '../server/coachPins.mjs';

const NOW = Date.parse('2026-11-23T04:00:00Z');
const SECRET = 's'.repeat(48);
/** 4-digit PINs that are not trivial and differ from each other (random per run). */
function pins(n: number): string[] {
  const out = new Set<string>();
  while (out.size < n) {
    const p = String(1000 + Math.floor(Math.random() * 9000));
    if (!trivialPin(p)) out.add(p);
  }
  return [...out];
}
function setup() {
  const [studio, coach, gabe, renee, milo, temp, fresh] = pins(7);
  const admin = String(100000 + Math.floor(Math.random() * 900000)); // 6 digits, as an Admin PIN set in the app
  const env: Record<string, string> = {
    AIRTABLE_PAT: 'patFAKEunitTestREV.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin(studio), MIMA_COACH_PIN_HASH: hashPin(coach),
    MIMA_ADMIN_PIN_HASH: hashPin(admin), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production', MIMA_ADMIN_PINS: '1', MIMA_PAYROLL_CLOCK: '1',
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee:Office:Renee,milo:Coach:Milo',
    MIMA_REVIEWER_GABE_PIN_HASH: hashPin(gabe), MIMA_REVIEWER_RENEE_PIN_HASH: hashPin(renee), MIMA_REVIEWER_MILO_PIN_HASH: hashPin(milo),
  };
  const cfg = loadSecureConfig(env);
  const store = memoryStore();
  let t = NOW;
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { store, now: () => t, log: (s: string) => logs.push(String(s)) });
  const tok = (role: string, sub?: string, at = t) => signSession({ role, gymId: cfg.gymId, now: at, ...(sub ? { sub } : {}) }, SECRET).token;
  let n = 0;
  const call = async (method: string, path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await h(new Request(`http://x.test${path}`, {
      method, headers: { Origin: 'http://x.test', 'Content-Type': 'application/json', 'X-Mima-Device': `revdevice${String(++n).padStart(10, '0')}`, ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(body),
    }), { ip: '5.6.7.8' });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const dev = () => ({ Authorization: `Bearer ${tok('device')}` });
  return { cfg, store, call, tok, dev, logs, advance: (ms: number) => (t += ms), p: { studio, coach, gabe, renee, milo, temp, fresh, admin } };
}

describe('R1: the Coach / Admin dialogs need an unlocked device and count every refusal', () => {
  it('no device session: refused before any PIN check (even the right one)', async () => {
    const s = setup();
    for (const [role, pin] of [['admin', s.p.gabe], ['admin', s.p.admin], ['coach', s.p.coach], ['coach', s.p.milo]]) {
      expect((await s.call('POST', '/api/auth', { role, pin })).status).toBe(401);
    }
    expect((await s.call('POST', '/api/auth', { role: 'studio', pin: s.p.studio })).status).toBe(200); // the passcode screen itself
  });
  it('a right PIN in the wrong place never resets the count; 5 refusals lock the device', async () => {
    const s = setup();
    const one = { ...s.dev(), 'X-Mima-Device': 'onedevice000000001' };
    const admin = (pin: string) => s.call('POST', '/api/auth', { role: 'admin', pin }, one);
    expect((await admin(s.p.milo)).status).toBe(401); // a real coach PIN, not an Admin person: wrong here, counted
    expect((await admin(s.p.admin)).status).toBe(401); // the shared Admin PIN with nobody named: wrong here, counted
    expect((await admin('0000')).status).toBe(401);
    expect((await admin(s.p.milo)).status).toBe(401);
    expect((await admin(s.p.admin)).status).toBe(401);
    expect((await admin(s.p.gabe)).status).toBe(429); // locked: even Gabe's own PIN waits on this device
  });
  it('the shared Admin PIN never answers differently from a wrong PIN unless Gabe or Renee is signed in', async () => {
    const s = setup();
    const wrong = await s.call('POST', '/api/auth', { role: 'admin', pin: '0000' }, s.dev());
    const shared = await s.call('POST', '/api/auth', { role: 'admin', pin: s.p.admin }, s.dev());
    expect([wrong.status, shared.status]).toEqual([401, 401]);
    expect(shared.body).toEqual(wrong.body);
    const withGabe = await s.call('POST', '/api/auth', { role: 'admin', pin: s.p.admin }, { ...s.dev(), 'X-Reviewer-Token': s.tok('reviewer', 'gabe') });
    expect(withGabe.body.role).toBe('admin');
    // a known non-admin signed in: refused before the PIN is looked at (same answer for the right and a wrong PIN)
    const miloRight = await s.call('POST', '/api/auth', { role: 'admin', pin: s.p.admin }, { ...s.dev(), 'X-Reviewer-Token': s.tok('reviewer', 'milo') });
    const miloWrong = await s.call('POST', '/api/auth', { role: 'admin', pin: '0000' }, { ...s.dev(), 'X-Reviewer-Token': s.tok('reviewer', 'milo') });
    expect(miloRight).toEqual(miloWrong);
    expect(miloRight.body.error).toBe('admin_limited');
  });
});

describe('R3: Change my PIN (and the coach login) can\'t be guessed from many devices', () => {
  it('10 wrong current PINs for one coach from 10 different devices pause that coach; other coaches are fine', async () => {
    const s = setup();
    for (let i = 0; i < 10; i++) {
      const r = await s.call('POST', '/api/auth/coach-pin', { coach: 'milo', currentPin: '0000', newPin: s.p.fresh, confirmPin: s.p.fresh });
      expect(r.status).toBe(422);
    }
    const blocked = await s.call('POST', '/api/auth/coach-pin', { coach: 'milo', currentPin: s.p.milo, newPin: s.p.fresh, confirmPin: s.p.fresh });
    expect(blocked.status).toBe(429);
    expect(blocked.body.message).toMatch(/for this coach/);
    expect((await s.call('POST', '/api/auth/coach', { coach: 'milo', pin: s.p.milo })).status).toBe(429); // the login too
    expect((await s.call('POST', '/api/auth/coach', { coach: 'gabe', pin: s.p.gabe })).status).toBe(200);
    s.advance(2 * 60_000 + 1);
    expect((await s.call('POST', '/api/auth/coach', { coach: 'milo', pin: s.p.milo })).status).toBe(200);
  });
});

describe('R4 + R8: a reset stays a reset; a trivial temporary PIN is refused; the coach is signed out', () => {
  const resetEvan = (s: ReturnType<typeof setup>, pin: string) =>
    s.call('POST', '/api/admin/coaches', { action: 'reset', key: 'milo', newPin: pin, confirmPin: pin, currentAdminPin: s.p.admin }, { ...s.dev(), 'X-Coach-Token': s.tok('admin', 'gabe') });
  it('0000 / 1234 / 1212 are refused as temporary PINs', async () => {
    const s = setup();
    for (const pin of ['0000', '1234', '1212', '2580']) {
      const r = await resetEvan(s, pin);
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('too_simple');
    }
  });
  it('an Office > PINs Save after a reset keeps "must choose a new PIN" (the temporary PIN still opens nothing)', async () => {
    const s = setup();
    expect((await resetEvan(s, s.p.temp)).status).toBe(200);
    const save = await s.call('POST', '/api/admin/coaches', { action: 'save', key: 'milo', first: 'Milo', title: 'Assistant Coach', currentAdminPin: s.p.admin }, { ...s.dev(), 'X-Coach-Token': s.tok('admin', 'gabe') });
    expect(save.status).toBe(200);
    expect(save.body.coaches.find((c: { key: string }) => c.key === 'milo').mustChange).toBe(true);
    expect((await s.call('POST', '/api/auth/coach', { coach: 'milo', pin: s.p.temp })).status).toBe(409);
    expect((await s.call('POST', '/api/auth/coach-pin', { coach: 'milo', currentPin: s.p.temp, newPin: s.p.fresh, confirmPin: s.p.fresh })).status).toBe(200);
    expect((await s.call('POST', '/api/auth/coach', { coach: 'milo', pin: s.p.fresh })).status).toBe(200);
  });
  it('a reset signs the coach out of trusted phones and older personal / coach sessions', async () => {
    const s = setup();
    const phone = await s.call('POST', '/api/review/auth', { reviewer: 'milo', pin: s.p.milo, phone: true, remember: true }, s.dev());
    expect(phone.status).toBe(200);
    const trust = phone.body.coachTrust as string;
    expect((await s.call('POST', '/api/auth/coach-trusted', { trust }, s.dev())).status).toBe(200); // before: works
    const oldCoach = phone.body.coach.token as string;
    s.advance(1000);
    expect((await resetEvan(s, s.p.temp)).status).toBe(200);
    s.advance(1000);
    expect((await s.call('POST', '/api/auth/coach-trusted', { trust }, s.dev())).status).toBe(401); // after: signed out
    expect((await s.call('POST', '/api/session/refresh', {}, { ...s.dev(), 'X-Coach-Token': oldCoach })).status).toBe(401); // Job K: revoked coach tokens get 401 signed_out (was 403)
    // the old personal session no longer names Milo (review log needs a personal session)
    const oldPersonal = phone.body.token as string;
    expect((await s.call('GET', `/api/review/log?date=2026-11-23`, null, { ...s.dev(), 'X-Reviewer-Token': oldPersonal })).status).not.toBe(200);
  });
});

describe('R5: Gabe\'s and Renee\'s own PINs confirm Admin changes everywhere', () => {
  const asAdmin = (s: ReturnType<typeof setup>, who: string) => ({ ...s.dev(), 'X-Coach-Token': s.tok('admin', who) });
  it('Passwords & PINs: Renee confirms with her own PIN; Milo\'s PIN never does', async () => {
    const s = setup();
    const [newStudio] = pins(1).filter((p) => ![s.p.studio, s.p.coach].includes(p));
    const ok = await s.call('POST', '/api/admin/pins', { action: 'set', target: 'studio', newPin: newStudio, confirmPin: newStudio, currentAdminPin: s.p.renee }, asAdmin(s, 'renee'));
    expect(ok.status).toBe(200);
    const bad = await s.call('POST', '/api/admin/pins', { action: 'reset', target: 'studio', currentAdminPin: s.p.milo }, asAdmin(s, 'renee'));
    expect(bad.status).toBe(422);
    // Renee's PIN typed under Gabe's Admin session does not count (it must be the signed-in person's own)
    expect((await s.call('POST', '/api/admin/pins', { action: 'reset', target: 'studio', currentAdminPin: s.p.renee }, asAdmin(s, 'gabe'))).status).toBe(422);
  });
  it('Pay & hours: Gabe confirms a rate change with his own PIN', async () => {
    const s = setup();
    const r = await s.call('POST', '/api/payroll/admin', { action: 'saveRate', name: 'Standard', standard: '24.00', currentAdminPin: s.p.gabe }, asAdmin(s, 'gabe'));
    expect(r.status).toBe(200);
    const wrong = await s.call('POST', '/api/payroll/admin', { action: 'saveRate', name: 'Standard', standard: '24.00', currentAdminPin: s.p.milo }, asAdmin(s, 'gabe'));
    expect([wrong.status, wrong.body?.error]).toEqual([422, 'wrong_admin']);
  });
});

describe('no PIN in the server log', () => {
  it('none of the PINs used above appear in the log', async () => {
    const s = setup();
    await s.call('POST', '/api/auth', { role: 'admin', pin: s.p.gabe }, s.dev());
    await s.call('POST', '/api/auth/coach-pin', { coach: 'milo', currentPin: s.p.milo, newPin: s.p.fresh, confirmPin: s.p.fresh });
    const all = s.logs.join('\n');
    for (const pin of Object.values(s.p)) expect(all.includes(pin)).toBe(false);
  });
});
