import { describe, expect, it } from 'vitest';
import { secureFixture } from './jobH.fixture';
// @ts-expect-error plain .mjs server module
import { hashPin } from '../server/secure.mjs';

function setup() {
  const s = secureFixture();
  const reset = (extra: Record<string, unknown> = {}, actor = 'gabe') => s.call('/api/admin/coaches', {
    action: 'reset', key: 'milo', newPin: s.pins.temporary, confirmPin: s.pins.temporary,
    currentAdminPin: s.pins[actor as 'gabe' | 'renee'], ...extra,
  }, { Authorization: `Bearer ${s.token('device')}`, 'X-Coach-Token': s.token('admin', actor) });
  const login = (pin: string) => s.call('/api/auth/coach', { coach: 'milo', pin });
  const change = (newPin: string, extra: Record<string, unknown> = {}) => s.call('/api/auth/coach-pin', {
    coach: 'milo', currentPin: s.pins.temporary, newPin, confirmPin: newPin, ...extra,
  });
  return { ...s, reset, login, change };
}

describe('v1.14.37 numeric personal PIN reset/change contracts', { timeout: 90_000 }, () => {
  // server/coachPins.mjs:138-144; server/coachSignIn.mjs:130-150: validate before writing.
  it.each(['letters', 'mixed', 'short', 'long', 'unicode'])('rejects %s on reset AND change without clearing mustChange', async (kind) => {
    const s = setup();
    const malformed: Record<string, string> = {
      letters: 'milo', mixed: 'x' + s.pins.next.slice(1), short: s.pins.next.slice(1),
      long: s.pins.next + s.pins.next[0], unicode: s.pins.next.replace(/\d/g, '１'),
    };
    expect((await s.reset({ newPin: malformed[kind], confirmPin: malformed[kind] }))).toMatchObject({ status: 400, body: { error: 'bad_format' } });
    expect((await s.login(s.pins.milo)).status).toBe(200);
    expect((await s.reset()).status).toBe(200);
    expect(await s.change(malformed[kind])).toMatchObject({ status: 400, body: { error: 'bad_format' } });
    expect(await s.login(s.pins.temporary)).toMatchObject({ status: 409, body: { error: 'must_change' } });
  });

  // server/coachPins.mjs:133-144: no fallback to first name; explicit matching temporary PIN required.
  // server/coachSignIn.mjs:85-89,101-105: letters cannot sign in, temporary PIN yields no session.
  it('requires a typed temporary PIN twice, never resets to the coach name or returns credentials', async () => {
    const s = setup();
    expect(await s.reset({ newPin: undefined, confirmPin: undefined })).toMatchObject({ status: 400, body: { error: 'reset_pin_needed' } });
    expect(await s.reset({ newPin: 'milo', confirmPin: 'milo' })).toMatchObject({ status: 400, body: { error: 'bad_format' } });
    expect(await s.reset({ confirmPin: s.pins.next })).toMatchObject({ status: 400, body: { error: 'mismatch' } });
    expect((await s.login(s.pins.milo)).status).toBe(200);
    const reset = await s.reset();
    expect(reset.status).toBe(200);
    expect(reset.body.coaches.find((c: { key: string }) => c.key === 'milo').mustChange).toBe(true);
    expect(JSON.stringify(reset.body).includes(s.pins.temporary)).toBe(false);
    expect(JSON.stringify(reset.body)).not.toMatch(/scrypt|"hash"/);
    expect((await s.login('milo')).status).toBe(401);
    expect((await s.login(s.pins.milo)).status).toBe(401);
    const forced = await s.login(s.pins.temporary);
    expect(forced).toMatchObject({ status: 409, body: { error: 'must_change' } });
    for (const key of ['token', 'personal', 'trust', 'coachTrust']) expect(forced.body).not.toHaveProperty(key);
    expect(forced.body.coach).toBe('milo');
  });

  // server/coachPins.mjs:122-130: shared Admin PIN OR session actor's own PIN, not another admin's.
  it.each(['gabe', 'renee'])('%s confirms with their own PIN; missing, wrong and another admin PIN fail', async (actor) => {
    const s = setup();
    const other = actor === 'gabe' ? s.pins.renee : s.pins.gabe;
    for (const currentAdminPin of [undefined, s.pins.wrong, other]) {
      expect(await s.reset({ currentAdminPin }, actor)).toMatchObject({ status: 422, body: { error: 'wrong_admin' } });
      expect((await s.login(s.pins.milo)).status).toBe(200);
    }
    expect((await s.reset({}, actor)).status).toBe(200);
    expect(await s.login(s.pins.temporary)).toMatchObject({ status: 409, body: { error: 'must_change' } });
  });

  // server/coachSignIn.mjs:130-150: failures preserve reset state, equality refused, valid self-change replaces it.
  it('keeps mustChange through invalid changes and clears it after a distinct valid change', async () => {
    const s = setup();
    expect((await s.reset()).status).toBe(200);
    for (const [newPin, extra, error, status] of [
      [s.pins.temporary, {}, 'same_as_now', 400],
      [s.pins.next, { confirmPin: s.pins.wrong }, 'mismatch', 400],
      [s.pins.next, { currentPin: s.pins.wrong }, 'wrong_current', 422],
    ] as const) {
      expect(await s.change(newPin, extra)).toMatchObject({ status, body: { error } });
      expect(await s.login(s.pins.temporary)).toMatchObject({ status: 409, body: { error: 'must_change' } });
    }
    expect((await s.change(s.pins.next)).status).toBe(200);
    const ok = await s.login(s.pins.next);
    expect(ok.status).toBe(200);
    expect(ok.body.personal.reviewer.key).toBe('milo');
    expect((await s.login(s.pins.temporary)).status).toBe(401);
    const list = await s.call('/api/admin/coaches', undefined, {
      Authorization: `Bearer ${s.token('device')}`, 'X-Coach-Token': s.token('admin', 'gabe'),
    }, 'GET');
    expect(list.status).toBe(200);
    expect(list.body.coaches.find((c: { key: string }) => c.key === 'milo').mustChange).not.toBe(true);
  });

  // server/coachSignIn.mjs:85-89; server/secure.mjs:909-942,1959-1974:
  // legacy alphabetic hashes cannot re-enable name-derived login on any authentication surface.
  it('refuses a legacy first-name hash on coach login, personal sign-in and Coach/Admin dialogs', async () => {
    const first = 'Fixture';
    const legacy = first.toLowerCase().slice(0, 4);
    const s = secureFixture({ MIMA_REVIEWERS: `fixture:Coach:${first}`, MIMA_REVIEWER_FIXTURE_PIN_HASH: hashPin(legacy) });
    expect((await s.call('/api/auth/coach', { coach: 'fixture', pin: legacy })).status).toBe(401);
    expect((await s.call('/api/review/auth', { reviewer: 'fixture', pin: legacy }, {
      Authorization: `Bearer ${s.token('device')}`,
    })).status).toBe(401);
    for (const role of ['coach', 'admin']) expect((await s.call('/api/auth', { role, pin: legacy })).status).toBe(401);
  });

  // GAP server/coachPins.mjs:156-169: Admin Save reconstructs the entry without mustChange,
  // even on a metadata-only save. It can clear the forced-change marker without a coach self-change.
  // Was it.todo: metadata-only Admin Save after a reset must keep mustChange. Fixed and tested in v1.14.38
  // (tests/v11438review.server.test.ts, "R4 + R8").
});
