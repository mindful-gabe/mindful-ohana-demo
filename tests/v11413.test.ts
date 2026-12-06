/** @vitest-environment happy-dom */
// v1.14.13 (Gabe: "tired of entering codes"): a code once per device, ever. iPad: the studio passcode once, then the app opens
// straight into Student mode on every open (and renews at midnight). Phone: the coach's own PIN once (at the first coach
// action), then it is remembered as that coach after every reload / app update. Mock API (demo PINs) only.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setTestTool } from '../src/testTools';
import { coachModeOn, coachSessionUntil, enterCoachModeOnPhoneLaunch } from '../src/state/rosterMode';
import { deviceSession, elevation, pinPrompt, requestPin, resumeTrustedDevice, signOutThisDevice, unlockWithPin } from '../src/state/store';
import { activeReviewer, reviewerSession, signInReviewer } from '../src/state/review';
import { finishPersonalAsk, personalPinAsk, requirePersonalCoach } from '../src/state/personal';
import { startPhoneSignIn, stopPhoneSignIn } from '../src/state/phoneSignIn';
import { clearTrust, readTrust } from '../src/state/trustStore';
import { api } from '../src/api';

// v1.14.27: open access is removed (SECURITY), so the studio passcode is always on; these tests cover the trusted-device path.

const PHONE = { width: 390, height: 844 };
const tick = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
/** What a reload / app restart does to memory: every session is gone, only localStorage / IndexedDB survive. */
function reload() {
  stopPhoneSignIn();
  deviceSession.value = null;
  elevation.value = null;
  reviewerSession.value = null;
  coachSessionUntil.value = 0;
  pinPrompt.value = null;
  personalPinAsk.value = null;
}
beforeEach(async () => {
  setTestTool('latencyMs', 0);
  reload();
  await clearTrust();
});
afterEach(() => {
  reload();
});

describe('v1.14.13 trusted device: the studio passcode once, ever', () => {
  it('the first passcode is remembered; after a reload the device opens with no passcode', async () => {
    expect(await resumeTrustedDevice()).toBe('none'); // never trusted: the passcode screen shows
    const u = await unlockWithPin('1234');
    expect(u.message ?? 'ok').toBe('ok');
    expect(await readTrust('device')).toBeTruthy();
    expect(localStorage.getItem('auth:mima:trust-device') || (await readTrust('device'))).toBeTruthy();
    reload();
    expect(deviceSession.value).toBeNull();
    expect(await resumeTrustedDevice()).toBe('ok');
    expect(deviceSession.value?.role).toBe('device');
  });
  it('a wrong passcode never trusts the device', async () => {
    expect((await unlockWithPin('0000')).ok).toBe(false);
    expect(await readTrust('device')).toBeNull();
  });
  it('Sign out this device forgets it: the next open asks for the passcode again', async () => {
    await unlockWithPin('1234');
    await signOutThisDevice();
    expect(deviceSession.value).toBeNull();
    expect(await readTrust('device')).toBeNull();
    expect(await resumeTrustedDevice()).toBe('none');
  });
  it('a token the server no longer knows is dropped (passcode again), never retried forever', async () => {
    localStorage.setItem('auth:mima:trust-device', 'trust_forged');
    expect(await resumeTrustedDevice()).toBe('invalid');
    expect(await readTrust('device')).toBeNull();
  });
});

describe('v1.14.13 phone: the coach PIN once, then remembered as that coach', () => {
  async function firstTime() {
    await unlockWithPin('1234');
    startPhoneSignIn(PHONE);
    // v1.14.19 (Gabe item 3d): the phone asks who the coach is right at the first open (not at the first coach action)
    const p = enterCoachModeOnPhoneLaunch(PHONE);
    await tick();
    expect(personalPinAsk.value).toMatchObject({ phone: true });
    expect((await signInReviewer('gabe', '1111')).ok).toBe(true);
    finishPersonalAsk(activeReviewer.value);
    expect(await p).toBe(true);
    expect(coachModeOn.value).toBe(true);
    expect(elevation.value?.token).toBe('demo-coach-gabe');
    expect(await readTrust('coach')).toBeTruthy();
  }
  it('after a reload (and after an app update) the phone opens in Coach mode as Gabe with NO prompt', async () => {
    await firstTime();
    for (let i = 0; i < 2; i++) {
      reload();
      expect(await resumeTrustedDevice()).toBe('ok');
      startPhoneSignIn(PHONE);
      expect(await enterCoachModeOnPhoneLaunch(PHONE)).toBe(true);
      expect(coachModeOn.value).toBe(true);
      expect(activeReviewer.value?.key).toBe('gabe');
      expect(pinPrompt.value).toBeNull();
      expect(personalPinAsk.value).toBeNull();
    }
  });
  it('sending a text later (personal session timed out) renews silently as Gabe: no PIN', async () => {
    await firstTime();
    reviewerSession.value = null; // 30 minutes later
    elevation.value = null;
    const me = await requirePersonalCoach('to send this text');
    expect(me).toMatchObject({ coach: { key: 'gabe' }, token: 'demo-reviewer-gabe' });
    expect(personalPinAsk.value).toBeNull();
  });
  it('a phone with no remembered coach: the first text asks the one phone sign-in, which is then remembered', async () => {
    await unlockWithPin('1234');
    startPhoneSignIn(PHONE);
    const p = requirePersonalCoach('to send this text');
    await tick();
    expect(personalPinAsk.value).toMatchObject({ phone: true });
    expect((await signInReviewer('gabe', '1111')).ok).toBe(true);
    finishPersonalAsk(activeReviewer.value);
    expect(await p).toMatchObject({ coach: { key: 'gabe' } });
    expect(await readTrust('coach')).toBeTruthy();
  });
  it('Sign out this device forgets the coach too', async () => {
    await firstTime();
    await signOutThisDevice();
    expect(await readTrust('coach')).toBeNull();
    reload();
    await unlockWithPin('1234');
    startPhoneSignIn(PHONE);
    const p = enterCoachModeOnPhoneLaunch(PHONE); // forgotten: it asks who the coach is again
    await tick();
    expect(personalPinAsk.value).toMatchObject({ phone: true });
    finishPersonalAsk(null); // Cancel: Student mode for now
    expect(await p).toBe(false);
  });
});

describe('v1.14.27 SECURITY (Gabe 22 Nov 2:19 PM): a fresh device ALWAYS gets the passcode screen', () => {
  it('a brand-new device (a fresh Chrome Guest window) gets no session: the passcode screen shows', async () => {
    expect(await readTrust('device')).toBeNull();
    expect(await resumeTrustedDevice()).toBe('none');
    expect(deviceSession.value).toBeNull();
    expect(elevation.value).toBeNull();
  });
  it('a brand-new device with no wifi gets no offline way in either', async () => {
    setTestTool('offline', true);
    try {
      expect(await resumeTrustedDevice()).toBe('none');
      expect(deviceSession.value).toBeNull();
    } finally {
      setTestTool('offline', false);
    }
  });
  it('the client has no no-passcode call left', () => {
    expect('authOpen' in (api as object)).toBe(false);
  });
  it('phone: after the passcode, Gabe\'s PIN once; after reloads it is Gabe with no PIN', async () => {
    expect((await unlockWithPin('1234')).ok).toBe(true);
    startPhoneSignIn(PHONE);
    const p = enterCoachModeOnPhoneLaunch(PHONE);
    await tick();
    expect(personalPinAsk.value).toMatchObject({ phone: true });
    expect((await signInReviewer('gabe', '1111')).ok).toBe(true);
    finishPersonalAsk(activeReviewer.value);
    expect(await p).toBe(true);
    for (let i = 0; i < 2; i++) {
      reload();
      expect(await resumeTrustedDevice()).toBe('ok');
      startPhoneSignIn(PHONE);
      expect(await enterCoachModeOnPhoneLaunch(PHONE)).toBe(true);
      expect(activeReviewer.value?.key).toBe('gabe');
      expect(personalPinAsk.value).toBeNull();
    }
  });
  it('the coach PIN still guards Coach mode on an iPad: the coach PIN pad shows', async () => {
    expect((await unlockWithPin('1234')).ok).toBe(true);
    void requestPin('coach', 'Coach mode needs the coach PIN.');
    await tick();
    expect(pinPrompt.value?.role).toBe('coach');
  });
  it('Sign out this device: the passcode screen shows, and the next open asks for it too', async () => {
    expect((await unlockWithPin('1234')).ok).toBe(true);
    await signOutThisDevice();
    expect(await readTrust('device')).toBeNull();
    expect(deviceSession.value).toBeNull();
    expect(await resumeTrustedDevice()).toBe('none');
  });
});
