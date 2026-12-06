// v1.14.27 (Gabe 22 Nov 2026, item 4): "Coach Mode · Gabe": the signed-in coach's first name for the Coach Mode badge on every
// screen. From the coach's personal session (coach login, phone sign-in, "Who are you?"), else from the Coach passcode dialog
// when the coach typed their OWN passcode there (v1.14.29). The shared numeric coach PIN names nobody: plain "Coach Mode".
import { computed, signal } from '@preact/signals';
import { activeReviewer } from './review';
import { offlineSignedInCoachFirst } from './rosterMode';
import { elevation } from './store';

/** v1.14.124 (review: "after a reload the header says 'Coach Mode' without the name"): the first name saved with a Coach Mode
 *  session that came back after a reload (coachResume.ts). Display only, and only for that exact session token. */
export const resumedCoachFirst = signal<{ token: string; first: string } | null>(null);

export const signedInCoachFirst = computed<string | null>(() => {
  const r = String(activeReviewer.value?.first ?? '').trim();
  if (r) return r;
  const e = elevation.value;
  const w = e && e.expiresAt > Date.now() ? String(e.who?.first ?? '').trim() : '';
  if (w) return w;
  const saved = resumedCoachFirst.value;
  if (e && e.expiresAt > Date.now() && saved && saved.token === e.token) return saved.first;
  return offlineSignedInCoachFirst.value;
});

/** "Coach Mode · Gabe", or "Coach Mode" when the app does not know who it is. */
export function coachModeLabel(first: string | null | undefined): string {
  const f = String(first ?? '').trim();
  return f ? `Coach Mode · ${f}` : 'Coach Mode';
}
