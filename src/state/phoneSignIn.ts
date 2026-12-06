// v1.14.2 (Gabe t314u, 20 Nov 2026): "once a coach is signed in on the mobile phone app, don't ask for another PIN ... only
// coaches ever use the phone app." On a PHONE (isPhoneDevice: the device screen's short side <= 600 px) the coach signs in
// ONCE with their own personal PIN. That one sign-in:
//   * opens Coach mode (the server returns a coach session that carries the coach, so no shared coach PIN pad), and
//   * is the personal session used for reviews, parent texts, feedback and clock in/out (no second "Who are you?" PIN).
// While the coach keeps tapping, renewing the coach session also renews the personal one (server/secure.mjs
// /api/session/refresh). When Coach mode ends (the "Coach Mode" button or 5 idle minutes) the phone signs out completely,
// and the next coach action asks for the same single PIN again. iPads never call startPhoneSignIn: unchanged.
// v1.14.13 (Gabe: "tired of entering codes"): that single sign-in also leaves a COACH TRUST on the phone. From then on the
// phone never asks again: at every open, and whenever Coach mode or the personal session has timed out, it trades the
// trust for a fresh Coach-mode + personal session as that coach (server: /api/auth/coach-trusted). Without a trust the phone
// opens in Student mode (view + attendance) and asks for the PIN once, at the first coach-only or personal-PIN action.
import { effect, signal } from '@preact/signals';
import { api, ApiError, type AuthSession } from '../api';
import { askPhoneSignIn, setPersonalResume } from './personal';
import { endReview, reviewerSession, setPhoneSignInHook } from './review';
import { coachModeOn, isPhoneDevice, setCoachNeverTimesOut, setPhoneLaunchResume, startCoachSession } from './rosterMode';
import { deviceSession, elevation, isStudentPhotoUnlock, setPhoneCoachAsk } from './store';
import { clearTrust, readTrust } from './trustStore';

/** true on a phone once startPhoneSignIn ran. */
export const phoneSignInOn = signal(false);
let stopWatch: (() => void) | null = null;

export const PHONE_SIGN_IN_WHY = 'to sign in on this phone';

function applyCoach(coach: AuthSession) {
  elevation.value = coach;
  if (!isStudentPhotoUnlock()) startCoachSession(); // v1.14.58: a Student Mode photo PIN does not open Coach Mode
}

/** v1.14.13: sign back in silently as the remembered coach. true = Coach mode is on and the personal session is set. */
export async function resumeCoach(): Promise<boolean> {
  const t = await readTrust('coach');
  if (!t || !deviceSession.value) return false;
  try {
    const { coach, coachTrust: _ct, ...personal } = await api.coachTrusted(t);
    if (!coach?.token) return false;
    reviewerSession.value = personal;
    applyCoach(coach);
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) await clearTrust('coach'); // signed out elsewhere / PIN removed
    return false;
  }
}

/**
 * v1.14.19 (Gabe 21 Nov item 3d): "On mobile, each install is personal. Identify the coach once, right after install, then keep
 * them logged in permanently." At every phone open: the remembered coach signs back in silently; a phone that does not know
 * its coach yet asks "Who are you?" + that coach's PIN right away (remembered from then on; Cancel = Student mode for now).
 */
async function launch(): Promise<boolean> {
  if (await resumeCoach()) return true;
  return !!(await ask(PHONE_SIGN_IN_WHY));
}

async function ask(_lede: string): Promise<AuthSession | null> {
  if (await resumeCoach()) return elevation.value;
  const who = await askPhoneSignIn(PHONE_SIGN_IN_WHY);
  const e = elevation.value;
  return who && e && e.expiresAt > Date.now() ? e : null;
}

/** Turn the phone rules on (phones only). Returns true on a phone. */
export function startPhoneSignIn(scr?: { width: number; height: number }): boolean {
  if (!isPhoneDevice(scr ?? (typeof screen === 'undefined' ? undefined : screen))) return false;
  if (phoneSignInOn.value) return true;
  phoneSignInOn.value = true;
  setPhoneSignInHook(applyCoach);
  setPhoneCoachAsk(ask);
  setPhoneLaunchResume(launch);
  setCoachNeverTimesOut(true); // v1.14.19 (Gabe item 3b): Coach mode on a phone never ends after 5 idle minutes
  setPersonalResume(resumeCoach);
  let was = coachModeOn.value;
  stopWatch = effect(() => {
    const on = coachModeOn.value;
    if (was && !on) endReview(); // Coach mode ended -> the phone is signed out (one PIN to come back)
    was = on;
  });
  return true;
}

/** Tests only. */
export function stopPhoneSignIn() {
  stopWatch?.();
  stopWatch = null;
  phoneSignInOn.value = false;
  setPhoneSignInHook(null);
  setPhoneCoachAsk(null);
  setPhoneLaunchResume(null);
  setPersonalResume(null);
  setCoachNeverTimesOut(false);
}
