// v1.14.2 (Gabe t314u, 20 Nov 2026): a phone signs in ONCE with the coach's own PIN; that sign-in opens Coach mode and is the
// identity for reviews, texts, feedback and clock in/out. No second PIN on the phone. iPads unchanged. Mock API only.
/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setTestTool } from '../src/testTools';
import { coachModeOn, coachSessionUntil, endCoachSession, enterCoachModeOnPhoneLaunch } from '../src/state/rosterMode';
import { elevation, pinPrompt, requestPin } from '../src/state/store';
import { activeReviewer, reviewerSession, signInReviewer } from '../src/state/review';
import { finishPersonalAsk, personalPinAsk, requirePersonalCoach } from '../src/state/personal';
import { phoneSignInOn, startPhoneSignIn, stopPhoneSignIn } from '../src/state/phoneSignIn';

const PHONE = { width: 390, height: 844 };
const IPAD = { width: 1180, height: 820 };
const tick = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
/** What the "Sign in" sheet does: pick yourself, type your PIN. */
async function signInAs(key: string, pin: string) {
  const r = await signInReviewer(key, pin);
  expect(r.ok).toBe(true);
  finishPersonalAsk(activeReviewer.value);
  await tick();
}

beforeEach(() => setTestTool('latencyMs', 0));
afterEach(() => {
  stopPhoneSignIn();
  pinPrompt.value = null;
  personalPinAsk.value = null;
  coachSessionUntil.value = 0;
  elevation.value = null;
  reviewerSession.value = null;
});

describe('v1.14.2 phone sign-in carries the coach', () => {
  it('iPad: startPhoneSignIn does nothing; coach actions still show the shared coach PIN pad', async () => {
    expect(startPhoneSignIn(IPAD)).toBe(false);
    expect(phoneSignInOn.value).toBe(false);
    void requestPin('coach', 'Coach notes need the coach PIN.');
    expect(pinPrompt.value?.role).toBe('coach');
    expect(personalPinAsk.value).toBeNull();
  });

  it('phone launch: ONE sign-in with the coach own PIN opens Coach mode and the personal session together (no coach PIN pad)', async () => {
    expect(startPhoneSignIn(PHONE)).toBe(true);
    // v1.14.19 (Gabe item 3d): a phone that does not know its coach asks right at launch (one personal PIN, remembered).
    const p = enterCoachModeOnPhoneLaunch(PHONE);
    await tick();
    expect(pinPrompt.value).toBeNull(); // no shared coach PIN pad
    expect(personalPinAsk.value).toMatchObject({ phone: true });
    await signInAs('milo', '2222');
    expect(await p).toBe(true);
    expect(coachModeOn.value).toBe(true);
    expect(elevation.value).toMatchObject({ role: 'coach', token: 'demo-coach-milo' });
    expect(activeReviewer.value?.key).toBe('milo');
  });

  it('after signing in, nothing asks again: personal actions (texts, reviews, clock in) and "fresh" coach PIN checks pass straight through', async () => {
    startPhoneSignIn(PHONE);
    const p = enterCoachModeOnPhoneLaunch(PHONE);
    await tick();
    await signInAs('thea', '3333');
    await p;
    const me = await requirePersonalCoach('to clock in');
    expect(me).toMatchObject({ coach: { key: 'thea' }, token: 'demo-reviewer-thea' });
    const s = await requestPin('coach', 'Changing the type needs the coach PIN.', { fresh: true });
    expect(s?.token).toBe('demo-coach-thea');
    expect(pinPrompt.value).toBeNull();
    expect(personalPinAsk.value).toBeNull();
  });

  it('Admin-only actions still ask for the Admin PIN on the phone', async () => {
    startPhoneSignIn(PHONE);
    const p = enterCoachModeOnPhoneLaunch(PHONE);
    await tick();
    await signInAs('gabe', '1111');
    await p;
    void requestPin('admin', 'Office needs the Admin PIN.');
    expect(pinPrompt.value?.role).toBe('admin');
  });

  it('leaving Coach mode signs the phone out; the next coach action asks for the same single PIN (Cancel = nothing happens)', async () => {
    startPhoneSignIn(PHONE);
    const p = enterCoachModeOnPhoneLaunch(PHONE);
    await tick();
    await signInAs('milo', '2222');
    await p;
    endCoachSession('exit');
    await tick();
    expect(coachModeOn.value).toBe(false);
    expect(reviewerSession.value).toBeNull();
    const again = requestPin('coach', 'Coach notes need the coach PIN.');
    await tick();
    expect(personalPinAsk.value).toMatchObject({ phone: true });
    expect(pinPrompt.value).toBeNull();
    finishPersonalAsk(null);
    expect(await again).toBeNull();
  });

  it('a review sign-in on the phone (Messages) is the phone sign-in too: it also opens Coach mode', async () => {
    startPhoneSignIn(PHONE);
    await signInReviewer('milo', '2222');
    expect(coachModeOn.value).toBe(true);
    expect(elevation.value?.token).toBe('demo-coach-milo');
  });
});
