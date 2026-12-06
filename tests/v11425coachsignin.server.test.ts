// v1.14.25 (Gabe 22 Nov 10:01 + 10:04 AM): the login is the coach's name + their own personal PIN (the existing one, the first
// 4 letters of their name by default); that same PIN signs into the app AND opens Coach Mode. "Change my PIN" for every coach
// (any 4 letters/digits, never trivial, current PIN first). The "suggest changing" prompt is behind MIMA_SUGGEST_PIN_CHANGE
// (OFF by default). The Admin PIN stays separate. Made-up coaches and PINs; nothing calls out.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
import { randomInt } from 'node:crypto';
import { fixturePins } from './jobH.fixture';
// @ts-expect-error plain .mjs server module
import { createSecureHandler, hashPin, loadSecureConfig, memoryStore, signSession, verifySession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { defaultPinFor, trivialPin } from '../server/coachSignIn.mjs';

const ADMIN = '739182';
const SECRET = 's'.repeat(48);
function setup(extra: Record<string, string> = {}) {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEsignin.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_ADMIN_PIN_HASH: hashPin(ADMIN), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE_BASE_ID, ...extra };
  const cfg = loadSecureConfig(e);
  const t = Date.parse('2026-11-22T20:00:00Z');
  const fetchImpl = async () => { throw new Error('must not call out'); };
  const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const store = memoryStore();
  const h = createSecureHandler(cfg, { client, store, now: () => t, fetchImpl: fetchImpl as never, log: () => {} });
  const req = async (path: string, o: { method?: string; body?: unknown; auth?: string; coach?: string } = {}) => {
    const r = await h(new Request(`http://x.test${path}`, { method: o.method || 'GET', headers: { Origin: 'http://x.test', ...(o.auth ? { Authorization: `Bearer ${o.auth}` } : {}), ...(o.coach ? { 'X-Coach-Token': o.coach } : {}), ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }));
    const text = await r.text();
    return { status: r.status, json: text ? JSON.parse(text) : null };
  };
  const admin = signSession({ role: 'admin', gymId: cfg.gymId, now: t }, SECRET).token;
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: t }, SECRET).token;
  const addCoach = async (key: string, first: string, pin: string) => {
    const r = await req('/api/admin/coaches', { method: 'POST', auth: device, coach: admin, body: { action: 'save', key, first, title: key === 'gabe' ? 'Head Coach' : 'Coach', newPin: pin, confirmPin: pin, currentAdminPin: ADMIN } });
    expect(r.status).toBe(200);
  };
  return { cfg, req, addCoach, now: t, device };
}

describe('coach login: name + own PIN = the app + Coach Mode (no session needed)', () => {
  it('lists coaches by name only (never PINs or hashes)', async () => {
    const s = setup();
    await s.addCoach('gabe', 'Gabe', '6281');
    await s.addCoach('milo', 'Milo', '5917');
    const r = await s.req('/api/auth/coaches');
    expect(r.status).toBe(200);
    expect(r.json.coaches).toEqual([{ key: 'gabe', first: 'Gabe', title: 'Head Coach' }, { key: 'milo', first: 'Milo', title: 'Coach' }]);
    expect(JSON.stringify(r.json)).not.toMatch(/hash|scrypt|pin":"/i);
    expect(r.json.suggestChange).toBe(false); // flag OFF by default
  });
  it('the existing personal PIN signs in: a device session, a Coach-mode session AND the personal session, all as that coach', async () => {
    const s = setup();
    await s.addCoach('milo', 'Milo', '5917');
    const r = await s.req('/api/auth/coach', { method: 'POST', body: { coach: 'milo', pin: '5917', remember: true } });
    expect(r.status).toBe(200);
    expect(verifySession(r.json.token, SECRET, { now: s.now, gymId: s.cfg.gymId })).toMatchObject({ r: 'device' });
    expect(verifySession(r.json.coach.token, SECRET, { now: s.now, gymId: s.cfg.gymId })).toMatchObject({ r: 'coach', s: 'milo' });
    expect(verifySession(r.json.personal.token, SECRET, { now: s.now, gymId: s.cfg.gymId })).toMatchObject({ r: 'reviewer', s: 'milo' });
    expect(r.json.personal.reviewer).toMatchObject({ key: 'milo', first: 'Milo' });
    expect(typeof r.json.trust).toBe('string'); // this device is remembered
    expect(typeof r.json.coachTrust).toBe('string');
    expect(r.json.defaultPin).toBe(false); // v1.14.37: numbers only, there is no letters starting PIN any more
    expect(r.json.suggestChange).toBe(false); // ...but the prompt flag is OFF
  });
  it('a wrong PIN, an unknown coach, the shared coach PIN or the Admin PIN get nothing', async () => {
    const s = setup();
    await s.addCoach('milo', 'Milo', '5917');
    for (const body of [{ coach: 'milo', pin: '9990' }, { coach: 'nobody', pin: '5917' }, { coach: 'milo', pin: '5826' }, { coach: 'milo', pin: ADMIN }]) {
      const r = await s.req('/api/auth/coach', { method: 'POST', body });
      expect(r.status).toBe(401);
      expect(r.json.token).toBeUndefined();
    }
    expect((await s.req('/api/auth/coach', { method: 'POST', body: { coach: 'milo', pin: '5917', extra: 1 } })).status).toBe(400);
  });
  it('the Admin PIN stays separate: a coach sign-in is never an admin session', async () => {
    const s = setup();
    await s.addCoach('gabe', 'Gabe', '6281');
    const r = await s.req('/api/auth/coach', { method: 'POST', body: { coach: 'gabe', pin: '6281' } });
    expect(verifySession(r.json.coach.token, SECRET, { now: s.now, gymId: s.cfg.gymId }).r).toBe('coach');
    // v1.14.35 (Gabe item 9): Admin is Gabe and Renee only: the shared Admin PIN alone (nobody signed in) is refused; Gabe's own PIN opens it
    const shared = await s.req('/api/auth', { method: 'POST', auth: s.device, body: { role: 'admin', pin: ADMIN } });
    expect(shared.status).toBe(401); // v1.14.38 (R1): nobody named = a wrong PIN here (counted), never a hint that it was right
    expect((await s.req('/api/auth', { method: 'POST', auth: s.device, body: { role: 'admin', pin: '6281' } })).json.role).toBe('admin');
  });
  it('MIMA_SUGGEST_PIN_CHANGE=1: no letters starting PIN since v1.14.37, so no suggestion', async () => {
    const s = setup({ MIMA_SUGGEST_PIN_CHANGE: '1' });
    await s.addCoach('milo', 'Milo', '5917');
    await s.addCoach('kami', 'Kamili', '3058');
    // v1.14.37 (numbers only): there is no letters starting PIN any more, so nobody is on it and nothing is suggested
    expect((await s.req('/api/auth/coach', { method: 'POST', body: { coach: 'milo', pin: '5917' } })).json.suggestChange).toBe(false);
    expect((await s.req('/api/auth/coach', { method: 'POST', body: { coach: 'kami', pin: '3058' } })).json.suggestChange).toBe(false);
  });
});

describe('Change my PIN (every coach, Gabe included)', () => {
  it('needs the current PIN first; the new PIN then signs in and the old one stops', async () => {
    const s = setup();
    await s.addCoach('gabe', 'Gabe', '6281');
    const wrong = await s.req('/api/auth/coach-pin', { method: 'POST', body: { coach: 'gabe', currentPin: '9990', newPin: '4729', confirmPin: '4729' } });
    expect(wrong).toMatchObject({ status: 422, json: { error: 'wrong_current' } });
    const ok = await s.req('/api/auth/coach-pin', { method: 'POST', body: { coach: 'gabe', currentPin: '6281', newPin: '4729', confirmPin: '4729' } });
    expect(ok).toMatchObject({ status: 200, json: { ok: true, coach: 'gabe' } });
    expect((await s.req('/api/auth/coach', { method: 'POST', body: { coach: 'gabe', pin: '4729' } })).status).toBe(200);
    expect((await s.req('/api/auth/coach', { method: 'POST', body: { coach: 'gabe', pin: '6281' } })).status).toBe(401);
  });
  it.each(['simple', 'format', 'mismatch', 'same', 'shared', 'coach', 'valid'])('refuses invalid changes and gives generic clashes: %s', async (kind) => {
    // Fresh fixture per case: refusals now consume lockout instead of being cleared by a correct current PIN.
    const [studio, shared, admin, own, other, next] = fixturePins(6);
    const s = setup({ MIMA_STUDIO_PIN_HASH: hashPin(studio), MIMA_COACH_PIN_HASH: hashPin(shared), MIMA_ADMIN_PIN_HASH: hashPin(admin),
      MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,milo:Coach:Milo', MIMA_REVIEWER_GABE_PIN_HASH: hashPin(own), MIMA_REVIEWER_MILO_PIN_HASH: hashPin(other) });
    const cases: Record<string, [string, string, string | null]> = {
      simple: [String(randomInt(10)).repeat(4), '', 'too_simple'], format: [next.slice(1), '', 'bad_format'],
      mismatch: [next, other, 'mismatch'], same: [own, '', 'same_as_now'],
      shared: [shared, '', 'pick_another'], coach: [other, '', 'pick_another'], valid: [next, '', null],
    };
    const [newPin, confirm, error] = cases[kind];
    const result = await s.req('/api/auth/coach-pin', { method: 'POST', body: {
      coach: 'gabe', currentPin: own, newPin, confirmPin: confirm || newPin,
    } });
    if (error) expect(result).toMatchObject({ status: 400, json: { error } });
    else expect(result.status).toBe(200);
  });
  it('trivialPin / defaultPinFor', () => {
    expect(defaultPinFor('Kamili')).toBe('kami');
    expect(defaultPinFor("O'Neil")).toBe('onei');
    for (const p of ['1234', '4321', '0000', '1111', '1212', '1221', '2580', '9876', '7890', '0852']) expect(trivialPin(p), p).toBe(true);
    expect(trivialPin('12345')).toBe(false); // wrong length: refused as bad_format instead
    for (const p of ['abcd', 'pass', '7k2q']) expect(trivialPin(p), p).toBe(false); // v1.14.37: letters are bad_format, not "trivial"
    for (const p of ['4826', '7428', '3058']) expect(trivialPin(p), p).toBe(false);
  });
});
