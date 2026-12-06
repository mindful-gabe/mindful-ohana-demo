// v1.12.x (Gabe t267u, 18 Nov 2026 5:16 PM HST): "every coach should have their own pin ... so the message will come from
// them. And that's the same thing for giving app feedback." Anything that SENDS a parent text, charges a family or gives
// app feedback asks for the coach's PERSONAL PIN first (the same personal session the end-of-day review uses, 30 minutes,
// memory only). The shared coach PIN still opens Coach mode.
import { signal } from '@preact/signals';
import type { Reviewer } from '../api';
import { activeReviewer, loadReviewers, reviewerToken } from './review';

/** The open personal-PIN sheet: why it's asked ("to send this text"), and who is waiting for the answer. */
export const personalPinAsk = signal<{ why: string; phone?: boolean; coachMode?: boolean; /** v1.14.59: Student Mode photo unlock */ photo?: boolean; clockAction?: 'in' | 'out' | 'identify'; coachKey?: string } | null>(null);
let waiting: ((r: Reviewer | null) => void)[] = [];

/** Resolve everyone waiting (signed in -> the coach; cancelled -> null). Called by PersonalPinSheet. */
export function finishPersonalAsk(r: Reviewer | null) {
  personalPinAsk.value = null;
  const w = waiting;
  waiting = [];
  for (const f of w) f(r);
}

/**
 * The signed-in coach and their token, asking for the personal PIN if nobody is signed in (or the 30 minutes ran out).
 * Returns null if the coach cancels.
 */
/** v1.14.2 (Gabe t314u): the phone sign-in sheet (always shown; signing in opens Coach mode as that coach). */
/** v1.14.25 (Gabe 22 Nov): on the iPad, Coach Mode asks "Who are you?" + the coach's OWN PIN (one PIN per coach). */
export async function askCoachModeSignIn(why: string, opts: { photo?: boolean } = {}): Promise<Reviewer | null> {
  void loadReviewers();
  personalPinAsk.value = { why, coachMode: true, ...(opts.photo ? { photo: true } : {}) };
  return new Promise<Reviewer | null>((res) => waiting.push(res));
}

export async function askPhoneSignIn(why: string): Promise<Reviewer | null> {
  void loadReviewers();
  personalPinAsk.value = { why, phone: true };
  return new Promise<Reviewer | null>((res) => waiting.push(res));
}

/** v1.14.13: on a phone that remembers its coach, the personal session is renewed silently (state/phoneSignIn.ts). */
let personalResume: (() => Promise<boolean>) | null = null;
export function setPersonalResume(fn: (() => Promise<boolean>) | null) {
  personalResume = fn;
}

export async function requirePersonalCoach(why: string): Promise<{ coach: Reviewer; token: string } | null> {
  const t = reviewerToken();
  const who = activeReviewer.value;
  if (t && who) return { coach: who, token: t };
  if (personalResume && (await personalResume())) {
    const t1 = reviewerToken();
    const w1 = activeReviewer.value;
    if (t1 && w1) return { coach: w1, token: t1 };
  }
  // v1.14.13: on a phone with no remembered coach yet, the first personal-PIN action is the one phone sign-in (remembered).
  if (personalResume) {
    const r0 = await askPhoneSignIn(why);
    const t0 = reviewerToken();
    return r0 && t0 ? { coach: r0, token: t0 } : null;
  }
  void loadReviewers();
  personalPinAsk.value = { why };
  const r = await new Promise<Reviewer | null>((res) => waiting.push(res));
  const t2 = reviewerToken();
  return r && t2 ? { coach: r, token: t2 } : null;
}

/** Shared iPad clock actions always identify afresh, even when another coach has a personal session. */
export async function identifyForClock(action: 'in' | 'out' | 'identify', coachKey?: string, why?: string) {
  if (personalPinAsk.value) return null;
  void loadReviewers();
  clockIdentity = null;
  personalPinAsk.value = { why: why ?? (action === 'identify' ? 'to open your notification' : `to clock ${action}`), clockAction: action, coachKey };
  const r = await new Promise<Reviewer | null>((res) => waiting.push(res));
  // v1.14.64 (MIMA_ANY_COACH_CLOCK): the clock-only identify kept its own token (Coach Mode and the signed-in
  // coach are unchanged); otherwise the older path signed the coach in.
  const own = clockIdentity as { coach: Reviewer; token: string } | null;
  clockIdentity = null;
  if (r && own && own.coach.key === r.key) return own;
  const token = reviewerToken();
  return r && token ? { coach: r, token } : null;
}

/** v1.14.64: the person a clock-only identify proved (never stored as the signed-in coach). Set by PersonalPinSheet. */
let clockIdentity: { coach: Reviewer; token: string } | null = null;
export function setClockIdentity(p: { coach: Reviewer; token: string } | null) {
  clockIdentity = p;
}
