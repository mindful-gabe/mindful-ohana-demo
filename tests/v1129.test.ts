// v1.12.9 (Gabe t290u, 19 Nov 2026): phones open in Coach mode, behind the same fresh coach PIN; iPads unchanged.
/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { coachModeOn, coachSessionUntil, enterCoachModeOnPhoneLaunch, isPhoneDevice } from '../src/state/rosterMode';
import { pinPrompt } from '../src/state/store';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PHONE = { width: 390, height: 844 };

afterEach(() => {
  pinPrompt.value = null;
  coachSessionUntil.value = 0;
});

describe('v1.12.9 phone launch in Coach mode', () => {
  it('phones by device screen; every iPad size (and its Slide Over) is not a phone', () => {
    expect(isPhoneDevice(PHONE)).toBe(true);
    expect(isPhoneDevice({ width: 932, height: 430 })).toBe(true); // phone held sideways
    expect(isPhoneDevice({ width: 744, height: 1133 })).toBe(false); // iPad mini
    expect(isPhoneDevice({ width: 1180, height: 820 })).toBe(false);
    expect(isPhoneDevice({ width: 1024, height: 768 })).toBe(false);
    expect(isPhoneDevice(undefined)).toBe(false);
  });
  it('iPad: no prompt, nothing changes', async () => {
    expect(await enterCoachModeOnPhoneLaunch({ width: 1180, height: 820 })).toBe(false);
    expect(pinPrompt.value).toBeNull();
    expect(coachModeOn.value).toBe(false);
  });
  it('phone: asks for the COACH PIN (no bypass); Cancel stays in Student mode', async () => {
    const p = enterCoachModeOnPhoneLaunch(PHONE);
    expect(pinPrompt.value?.role).toBe('coach');
    expect(coachModeOn.value).toBe(false); // not on until the PIN is right
    pinPrompt.value!.resolve(null);
    expect(await p).toBe(false);
    expect(coachModeOn.value).toBe(false);
  });
  it('phone: a correct PIN (a server session) turns Coach mode on', async () => {
    const p = enterCoachModeOnPhoneLaunch(PHONE);
    pinPrompt.value!.resolve({ role: 'coach', token: 'x', expiresAt: Date.now() + 60_000 } as never);
    expect(await p).toBe(true);
    expect(coachModeOn.value).toBe(true);
    // Already in Coach mode: no second prompt.
    expect(await enterCoachModeOnPhoneLaunch(PHONE)).toBe(true);
    expect(pinPrompt.value).toBeNull();
  });
  it('never stacks a second PIN pad', async () => {
    pinPrompt.value = { role: 'admin', title: 'Admin PIN', lede: '', resolve: () => {} } as unknown as typeof pinPrompt.value;
    expect(await enterCoachModeOnPhoneLaunch(PHONE)).toBe(false);
    expect(pinPrompt.peek()?.role).toBe('admin');
  });
  it('App calls it on every open, right after Student check-in is set up', () => {
    const app = readFileSync(join(root, 'src/ui/App.tsx'), 'utf8');
    expect(app.indexOf('enterCoachModeOnPhoneLaunch()')).toBeGreaterThan(app.indexOf('enterStudentCheckInOnSignIn();'));
  });
});
