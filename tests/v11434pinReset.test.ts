// v1.14.34 (Gabe 22 Nov 2026, 2:22 PM, item 7): the head coach can reset any coach's PIN in Office > PINs and the coach must
// choose a new one at their next sign-in. v1.14.37 (Gabe 5:17 PM, numbers only): the reset is to a temporary 4-number PIN that
// Gabe or Renee types (no more letters starting PIN); Gabe/Renee confirm with the Admin PIN or their OWN PIN. A signed-in
// coach changes their own PIN (current, new, new again). PINs are never logged or returned. Throwaway PINs; fake Airtable.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const NOW = Date.parse('2026-11-23T02:00:00Z');
const ADMIN = '8642';
function setup() {
  const env: Record<string, string> = {
    AIRTABLE_PAT: 'patFAKEunitTestRST.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'),
    MIMA_ADMIN_PIN_HASH: hashPin(ADMIN), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production',
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee:Office:Renee,milo:Coach:Milo,sam:Coach:Sam', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('6281'), MIMA_REVIEWER_RENEE_PIN_HASH: hashPin('7394'), MIMA_REVIEWER_MILO_PIN_HASH: hashPin('5917'), MIMA_REVIEWER_SAM_PIN_HASH: hashPin('4062'),
  };
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg, { records: [] });
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { client: createAirtableClient(cfg, { fetchImpl: fake.fetch }), store: memoryStore(), now: () => NOW, log: (s: string) => logs.push(String(s)) });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: NOW, ...(sub ? { sub } : {}) }, env.SESSION_SECRET).token;
  const call = async (path: string, body: unknown, o: { coach?: string; device?: boolean } = {}) => {
    const res = await h(new Request(`http://x.test${path}`, {
      method: 'POST',
      headers: {
        Origin: 'http://x.test', 'Content-Type': 'application/json', 'X-Mima-Device': 'testdevice0000000001',
        ...(o.device ? { Authorization: `Bearer ${tok('device')}` } : {}), ...(o.coach ? { 'X-Coach-Token': o.coach } : {}),
      },
      body: JSON.stringify(body),
    }), { ip: '6.6.6.6' });
    return { status: res.status, text: await res.text() };
  };
  const json = (r: { text: string }) => JSON.parse(r.text);
  const TEMP = '3817';
  const reset = (key: string, pin = ADMIN, extra: Record<string, unknown> = { newPin: TEMP, confirmPin: TEMP }, coach = tok('admin')) => call('/api/admin/coaches', { action: 'reset', key, currentAdminPin: pin, ...extra }, { device: true, coach });
  const signIn = (coach: string, pin: string) => call('/api/auth/coach', { coach, pin });
  const changePin = (coach: string, currentPin: string, newPin: string, confirmPin = newPin) => call('/api/auth/coach-pin', { coach, currentPin, newPin, confirmPin });
  return { call, json, reset, signIn, changePin, logs, tok, TEMP };
}

describe('v1.14.34 / v1.14.37 head coach resets a coach PIN (Office > PINs)', () => {
  it('reset -> the temporary number PIN only lets the coach choose a new one; then the new PIN signs in', async () => {
    const s = setup();
    expect((await s.signIn('milo', '5917')).status).toBe(200);
    const r = await s.reset('milo');
    expect(r.status).toBe(200);
    const body = s.json(r);
    expect(body.coaches.find((c: { key: string }) => c.key === 'milo').mustChange).toBe(true);
    expect(r.text).not.toMatch(/scrypt|3817/);
    expect((await s.signIn('milo', '5917')).status).toBe(401); // the old PIN is gone
    const forced = await s.signIn('milo', s.TEMP);
    expect(forced.status).toBe(409);
    expect(s.json(forced)).toMatchObject({ error: 'must_change', coach: 'milo' });
    expect((await s.changePin('milo', s.TEMP, s.TEMP)).status).toBe(400); // same as now
    expect((await s.changePin('milo', s.TEMP, '4k8q')).status).toBe(400); // numbers only
    expect((await s.changePin('milo', s.TEMP, '2946')).status).toBe(200);
    const ok = await s.signIn('milo', '2946');
    expect(ok.status).toBe(200);
    expect(s.json(ok).personal.reviewer.key).toBe('milo');
    expect((await s.signIn('milo', s.TEMP)).status).toBe(401);
  });
  it('a reset PIN can\'t open Coach Mode or a personal session either (Coach PIN dialog, review sign-in)', async () => {
    const s = setup();
    await s.reset('milo');
    expect((await s.call('/api/auth', { pin: s.TEMP, role: 'coach' }, { device: true })).status).toBe(409);
    expect((await s.call('/api/review/auth', { reviewer: 'milo', pin: s.TEMP }, { device: true })).status).toBe(409);
  });
  it('needs the Admin PIN; a wrong one changes nothing', async () => {
    const s = setup();
    const r = await s.reset('milo', '0000');
    expect(r.status).toBe(422);
    expect((await s.signIn('milo', '5917')).status).toBe(200);
  });
  it('v1.14.37: the temporary PIN is required, numbers only, typed twice', async () => {
    const s = setup();
    expect(s.json(await s.reset('milo', ADMIN, {})).error).toBe('reset_pin_needed');
    expect(s.json(await s.reset('milo', ADMIN, { newPin: 'milo', confirmPin: 'milo' })).error).toBe('bad_format');
    expect(s.json(await s.reset('milo', ADMIN, { newPin: '3817', confirmPin: '3818' })).error).toBe('mismatch');
    expect((await s.signIn('milo', '5917')).status).toBe(200); // nothing changed
  });
  it('v1.14.37: Renee (Admin, signed in with her own PIN) can reset with her OWN PIN; a coach key cannot use theirs', async () => {
    const s = setup();
    expect((await s.reset('sam', '7394', undefined, s.tok('admin', 'renee'))).status).toBe(200);
    expect(s.json(await s.signIn('sam', s.TEMP)).error).toBe('must_change');
    // Milo's own PIN is not an Admin PIN, even inside a (forged) Admin session naming him
    expect((await s.reset('gabe', '5917', undefined, s.tok('admin', 'milo'))).status).toBe(422);
  });
  it('v1.14.37: Office > PINs "Save" takes a 4-number PIN only (letters, 3 or 5 digits refused)', async () => {
    const s = setup();
    for (const pin of ['milo', 'e5x9', '123', '12345']) {
      const r = await s.call('/api/admin/coaches', { action: 'save', key: 'milo', first: 'Milo', title: 'Coach', newPin: pin, confirmPin: pin, currentAdminPin: ADMIN }, { device: true, coach: s.tok('admin') });
      expect(s.json(r).error, pin).toBe('bad_format');
    }
    const ok = await s.call('/api/admin/coaches', { action: 'save', key: 'milo', first: 'Milo', title: 'Coach', newPin: '2946', confirmPin: '2946', currentAdminPin: ADMIN }, { device: true, coach: s.tok('admin') });
    expect(ok.status).toBe(200);
    expect((await s.signIn('milo', '2946')).status).toBe(200);
  });
  it('only an Admin session can reset (a coach session cannot)', async () => {
    const s = setup();
    const r = await s.call('/api/admin/coaches', { action: 'reset', key: 'milo', currentAdminPin: ADMIN, newPin: s.TEMP, confirmPin: s.TEMP }, { device: true, coach: s.tok('coach') });
    expect(r.status).toBe(403);
  });
  it('no PIN ever appears in the server log', async () => {
    const s = setup();
    await s.reset('milo');
    await s.signIn('milo', s.TEMP);
    await s.changePin('milo', s.TEMP, '2946');
    await s.signIn('milo', '2946');
    const all = s.logs.join('\n');
    for (const pin of [s.TEMP, '2946', '5917', ADMIN]) expect(all.includes(pin)).toBe(false);
    expect(all).toMatch(/must_change/);
  });
});
