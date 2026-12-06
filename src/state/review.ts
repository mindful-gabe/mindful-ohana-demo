import { showClockNotice } from './clockNotice';
// v1.9.0: who is reviewing the end-of-day messages.
// The reviewer signs in with a PERSONAL PIN (not the shared studio passcode / coach PIN). The session lives in memory
// only (a reload signs them out) and lasts 30 minutes; "Done reviewing" ends it at once.
import { computed, signal } from '@preact/signals';
import { api, ApiError, NetworkError, type AuthSession, type Reviewer, type ReviewersInfo, type ReviewerSession } from '../api';
import { saveTrust } from './trustStore';
import { isStudentPhotoUnlock } from './store';

export const reviewersInfo = signal<ReviewersInfo | null>(null);
export const reviewerSession = signal<ReviewerSession | null>(null);
/** The sign-in sheet (pick yourself, then your PIN). */
export const reviewSignInOpen = signal(false);
/** v1.9.0: after the day's last class, a banner invites the coach to review (one per day). */
export const endOfDayPrompt = signal<{ date: string; count: number } | null>(null);

export const activeReviewer = computed<Reviewer | null>(() => {
  const s = reviewerSession.value;
  return s && s.expiresAt > Date.now() ? s.reviewer : null;
});

export function reviewerToken(now = Date.now()): string | null {
  const s = reviewerSession.value;
  if (!s) return null;
  if (s.expiresAt <= now) {
    reviewerSession.value = null;
    return null;
  }
  return s.token;
}

/** v1.14.100 (CALAHR item 13): why the coach list could not load (null = loading or loaded). The picker shows it with Try again. */
export const reviewersError = signal<string | null>(null);
/** Plain words for a coach list that could not load. */
export function coachListError(e: unknown): string {
  if (e instanceof NetworkError) return e.timedOut ? "The coach list didn't load: the server took too long to answer (the wifi may be fine)." : "The coach list didn't load: no wifi.";
  return "The coach list didn't load. The server may be busy.";
}

export async function loadReviewers(): Promise<ReviewersInfo | null> {
  if (!reviewersInfo.value) reviewersError.value = null;
  try {
    reviewersInfo.value = await api.getReviewers();
    reviewersError.value = null;
  } catch (e) {
    reviewersInfo.value = reviewersInfo.value ?? null;
    // v1.14.100: never "Loading coaches…" forever: with no list yet, say why (the picker offers Try again)
    if (!reviewersInfo.value) reviewersError.value = coachListError(e);
  }
  return reviewersInfo.value;
}

/**
 * v1.14.2 (Gabe t314u): on a phone, every personal sign-in is the phone sign-in: the server also returns a Coach-mode
 * session for the same coach, which this hook applies (state/phoneSignIn.ts). null on iPads (unchanged).
 */
let phoneSignInHook: ((coach: AuthSession) => void) | null = null;
/** v1.14.25: a phone remembers its coach (trust); a shared iPad does not (its Coach Mode sign-in uses the same hook). */
let rememberCoach = true;
export function setPhoneSignInHook(fn: ((coach: AuthSession) => void) | null, opts: { remember?: boolean } = {}) {
  phoneSignInHook = fn;
  rememberCoach = opts.remember !== false;
}

export async function signInReviewer(key: string, pin: string, clockAction?: 'in' | 'out' | 'identify'): Promise<{ ok: boolean; message?: string }> {
  try {
    const hook = phoneSignInHook;
    // v1.14.13 (Gabe): on the phone, remember this coach (a coach trust kept on the phone): the PIN is asked once, ever.
    const r = hook ? await api.reviewerAuth(key, pin, rememberCoach ? { phone: true, remember: true, ...(clockAction ? { clockAction } : {}) } : { phone: true, ...(clockAction ? { clockAction } : {}) }) : await api.reviewerAuth(key, pin, clockAction ? { clockAction } : undefined);
    const { coach, coachTrust, clockNotice: notice, ...personal } = r;
    if (hook && coachTrust) await saveTrust('coach', coachTrust);
    reviewerSession.value = personal;
    // v1.14.65: the clock prompt follows a SIGN-IN only. The server already asks only when this coach is
    // NOT clocked in (an open shift comes back as "already clocked in", shown once per app session); a Student Mode photo unlock
    // is not a sign-in, so it never brings up the Clock in window.
    if (!isStudentPhotoUnlock()) showClockNotice(notice, key, personal.reviewer ? { coach: personal.reviewer, token: personal.token } : null);
    if (hook && coach?.token) hook(coach);
    reviewSignInOpen.value = false;
    return { ok: true };
  } catch (e) {
    if (e instanceof NetworkError) return { ok: false, message: e.timedOut ? 'The server took too long to answer (the wifi may be fine). Try again in a moment.' : 'No wifi: signing in to review needs the internet.' }; // v1.14.90
    if (e instanceof ApiError && e.message) return { ok: false, message: e.message };
    return { ok: false, message: 'Could not check the passcode. Try again.' };
  }
}

/**
 * v1.14.64 (MIMA_ANY_COACH_CLOCK): prove who is clocking in or out with their OWN PIN, and nothing else: no
 * sign-in, no Coach-mode session, no phone hook, no remembered coach. The signed-in coach (if any) stays signed in.
 */
export async function identifyClockOnly(key: string, pin: string, clockAction: 'in' | 'out' | 'identify'): Promise<{ ok: boolean; message?: string; person?: { coach: Reviewer; token: string } }> {
  try {
    const r = await api.reviewerAuth(key, pin, { clockAction });
    if (!r.reviewer || !r.token) return { ok: false, message: 'Could not check the passcode. Try again.' };
    return { ok: true, person: { coach: r.reviewer, token: r.token } };
  } catch (e) {
    if (e instanceof NetworkError) return { ok: false, message: 'No wifi: clocking in or out needs the internet.' };
    if (e instanceof ApiError && e.message) return { ok: false, message: e.message };
    return { ok: false, message: 'Could not check the passcode. Try again.' };
  }
}

export function endReview() {
  reviewerSession.value = null;
}
