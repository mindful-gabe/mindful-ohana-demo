/** @vitest-environment happy-dom */
// v1.14.25 (Gabe 22 Nov 2026, 10:01 + 10:04 AM): the login is "Who's coaching?" + the coach's own PIN; the same PIN signs into
// the app and opens Coach Mode. "Change my PIN" (current PIN first; never trivial), an ABC letters toggle on the keypad, and
// the "suggest changing" prompt behind a server flag that is OFF by default. Mock API, made-up coaches.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mockApi } from '../src/api';
import { changeMyPin, changePinOpen, loadLoginCoaches, loginCoaches, pinSuggestion, signInCoach, startIpadCoachSignIn, stopIpadCoachSignIn } from '../src/state/coachLogin';
import { reviewerSession } from '../src/state/review';
import { offlineCoachEnabled } from '../src/state/offlineCoach';
import { deviceSession, elevation } from '../src/state/store';
import { LockScreen } from '../src/ui/App';
import { ChangePinSheet, CoachLoginPanel, PinSuggestion } from '../src/ui/CoachLogin';
import { PinPad } from '../src/ui/PinPad';

const m = mockApi as unknown as { suggestPinChange: boolean };
let host: HTMLElement;
const tick = async () => {
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => { (el as HTMLElement).click(); });
  await tick();
};
const byText = (t: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim().includes(t));
const press = async (keys: string) => {
  for (const k of keys) await click(host.querySelector(`button[aria-label="${/\d/.test(k) ? k : k.toUpperCase()}"]`));
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  deviceSession.value = null;
  elevation.value = null;
  reviewerSession.value = null;
  pinSuggestion.value = null;
  changePinOpen.value = null;
  m.suggestPinChange = false;
});
afterEach(() => {
  render(null, host);
  host.remove();
  offlineCoachEnabled.value = false;
  stopIpadCoachSignIn();
});

describe('the login: "Who\'s coaching?" + your own PIN', () => {
  it('lists the coaches by name; picking one opens the NUMBER pad only (v1.14.37, Gabe 5:17 PM: PINs are just numbers)', async () => {
    await loadLoginCoaches();
    await act(async () => render(h(CoachLoginPanel, {}), host));
    expect(host.textContent).toContain("Who's coaching?");
    expect([...host.querySelectorAll('.coach-tile__name')].map((b) => b.textContent)).toEqual(['Gabe', 'Milo', 'Thea', 'Sam']);
    await click(byText('Gabe'));
    expect(host.textContent).toContain('Gabe: your passcode');
    expect(host.querySelector('.pin-text')).toBeNull(); // the on-screen keypad, not the system keyboard
    expect(host.querySelectorAll('.pin-keys--abc, .pin-key--letter')).toHaveLength(0);
    expect(host.querySelector('button[aria-label="Letters (ABC)"]')).toBeNull();
    expect([...host.querySelectorAll('button.pin-key')].map((b) => b.getAttribute('aria-label')).filter((l) => /^\d$/.test(l || '')).sort()).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(host.textContent).not.toMatch(/letters/i);
  });
  it('v1.14.57 (Gabe 23 Nov 2:51 PM, replaces v1.14.43): on a shared iPad sign-in opens Student Mode', async () => {
    const r = await signInCoach('milo', '2222');
    expect(r.ok).toBe(true);
    expect(deviceSession.value?.role).toBe('device');
    expect(elevation.value).toBeNull(); // Student Mode; Coach Mode asks "who are you?" + PIN
    expect(reviewerSession.value).toBeNull();
    expect(pinSuggestion.value).toBeNull(); // flag OFF
  });
  it('v1.14.57: the mode after sign-in: phone-size touch screen -> Coach Mode; iPad, mouse or unknown -> Student Mode', async () => {
    const { signInOpensCoachMode } = await import('../src/state/coachLogin');
    const realScreen = globalThis.screen; const realMM = globalThis.matchMedia;
    const set = (w: number, h: number, fine: boolean | null) => {
      Object.defineProperty(globalThis, 'screen', { value: { width: w, height: h }, configurable: true });
      Object.defineProperty(globalThis, 'matchMedia', { value: fine === null ? undefined : (q: string) => ({ matches: q.includes('fine') ? fine : !fine }), configurable: true });
    };
    try {
      set(390, 844, false); expect(signInOpensCoachMode()).toBe(true); // iPhone
      set(390, 844, null); expect(signInOpensCoachMode()).toBe(true); // phone size, no pointer info
      set(820, 1180, false); expect(signInOpensCoachMode()).toBe(false); // iPad
      set(744, 1133, false); expect(signInOpensCoachMode()).toBe(false); // iPad mini
      set(390, 844, true); expect(signInOpensCoachMode()).toBe(false); // small screen with a mouse
      set(0, 0, false); expect(signInOpensCoachMode()).toBe(false); // can't tell
    } finally {
      Object.defineProperty(globalThis, 'screen', { value: realScreen, configurable: true });
      Object.defineProperty(globalThis, 'matchMedia', { value: realMM, configurable: true });
    }
  });
  it('a wrong PIN signs in nothing and says so', async () => {
    const r = await signInCoach('milo', '9999');
    expect(r).toMatchObject({ ok: false });
    expect(r.message).toMatch(/isn't right/);
    expect(deviceSession.value).toBeNull();
  });
  it('v1.14.37: even with the old alpha/keypad props the pad is digits only (no ABC, no letters keyboard)', async () => {
    let got = '';
    await act(async () => render(h(PinPad, { title: 'PIN', alpha: true, keypad: true, lettersFirst: true, onSubmit: async (p: string) => { got = p; return { ok: true }; } }), host));
    expect(host.querySelector('button[aria-label="Letters (ABC)"]')).toBeNull();
    expect(host.querySelector('.pin-text')).toBeNull();
    expect(byText('Use letters')).toBeUndefined();
    await act(async () => { for (const k of 'gab') window.dispatchEvent(new KeyboardEvent('keydown', { key: k })); });
    await press('5823');
    expect(got).toBe('5823');
  });
  it('puts both coach-pad actions in one row and shows four coach dots or six studio dots', async () => {
    await loadLoginCoaches();
    offlineCoachEnabled.value = true;
    await act(async () => render(h(LockScreen, {}), host));
    await click(byText('Gabe'));
    expect(host.querySelectorAll('.pin-dots i')).toHaveLength(4);
    const studio = byText('Use studio passcode');
    expect(studio?.parentElement).toBe(byText('Change my passcode')?.parentElement);
    await click(studio);
    expect(host.querySelector('[aria-label="Enter Studio Passcode"]')).toBeTruthy();
    expect(host.querySelectorAll('.pin-dots i')).toHaveLength(6);
    expect(host.querySelector('button[aria-label="Delete"]')).toBeTruthy();
    await click(host.querySelector('button[aria-label="Cancel"]'));
    expect(host.textContent).toContain("Who's coaching?");
  });
});

describe('Change my PIN (every coach; at the login and in Coach Mode)', () => {
  it('current PIN first; then the new PIN signs in and the old one does not; trivial PINs are refused', async () => {
    expect((await changeMyPin('sam', '0000', '7428', '7428')).error).toBe('wrong_current');
    expect((await changeMyPin('sam', '4444', '1234', '1234')).error).toBe('too_simple');
    expect((await changeMyPin('sam', '4444', 'k7m2', 'k7m2')).error).toBe('bad_format'); // v1.14.37: numbers only
    expect((await changeMyPin('sam', '4444', '7428', '7429')).error).toBe('mismatch');
    expect((await changeMyPin('sam', '4444', '7428', '7428')).ok).toBe(true);
    expect((await signInCoach('sam', '7428')).ok).toBe(true);
    expect((await signInCoach('sam', '4444')).ok).toBe(false);
  });
  it('the sheet walks current -> new -> again -> "PIN changed"', async () => {
    await loadLoginCoaches();
    changePinOpen.value = { coach: 'thea' };
    await act(async () => render(h(ChangePinSheet, {}), host));
    expect(host.textContent).toContain('Thea: your current PIN');
    await press('3333');
    expect(host.textContent).toContain('Your new PIN');
    await press('5829');
    expect(host.textContent).toContain('Your new PIN again');
    await press('5829');
    for (let i = 0; i < 20 && !host.textContent?.includes('PIN changed'); i++) await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(host.textContent, host.textContent ?? '').toContain('PIN changed');
    expect((await signInCoach('thea', '5829')).ok).toBe(true);
  });
  it('Coach Mode has a "Change my PIN" tile for the signed-in coach', () => {
    const menu = readFileSync('src/ui/CoachMenu.tsx', 'utf8');
    expect(menu).toMatch(/data-testid="change-my-pin"/);
    expect(menu).toMatch(/changePinOpen\.value = \{ coach: activeReviewer\.value\?\.key \?\? '' \}/);
  });
});

describe('"Suggest changing your PIN" is behind a flag that is OFF by default, and never forced', () => {
  it('flag on: the dismissable suggestion still works; a number PIN is never a "starting PIN" (v1.14.37)', async () => {
    m.suggestPinChange = true;
    await signInCoach('gabe', '1111');
    expect(pinSuggestion.value).toBeNull(); // no letters starting PIN any more
    pinSuggestion.value = 'gabe';
    await act(async () => render(h(PinSuggestion, {}), host));
    expect(host.textContent).toContain('Want your own passcode?');
    await click(byText('Not now'));
    expect(pinSuggestion.value).toBeNull();
    expect(deviceSession.value?.role).toBe('device'); // signed in either way
  });
  it('flag off (the default): no suggestion even on the starting PIN', async () => {
    await signInCoach('gabe', '1111');
    expect(pinSuggestion.value).toBeNull();
  });
});

describe('iPad Coach Mode = "Who are you?" + the coach\'s own PIN (only with personal PINs set up)', () => {
  it('turns on when coaches exist; never on a phone; the shared coach PIN stays when there are none', async () => {
    loginCoaches.value = null;
    expect(await startIpadCoachSignIn()).toBe(true); // mock has coaches
    stopIpadCoachSignIn();
    const src = readFileSync('src/state/coachLogin.ts', 'utf8');
    expect(src).toMatch(/if \(!info\?\.coaches\.length \|\| ipadOn\) return false;/);
    expect(src).toMatch(/if \(phone\(\) \|\| ipadOn\) return false;/);
    expect(src).toMatch(/\{ remember: false \}/); // a shared iPad never remembers a coach
  });
});
