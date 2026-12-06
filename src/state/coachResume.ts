// v1.14.52 (CALAHR round 4, item 7): the auto-update reload signed coaches out of Coach Mode mid-use (it happened in the
// Add student dialog). Office already comes back after a reload (the personal sign-in is kept), Coach Mode did not.
// Now, right before the APP reloads itself (update, stale build file), the Coach Mode session is put in sessionStorage
// (this tab only, gone when the tab closes) and taken back within 2 minutes after the reload, on the same studio (the
// device session itself is renewed on every open),
// if the server session has not run out. A coach who left Coach Mode, a lock or a sign-out never comes back this way.
// v1.14.103 (CALAHR on TEST 1.14.95, item 16: "a reload drops to Student Mode; keep Coach Mode within its session if that's safe"):
// a reload the coach does (pull-to-refresh, the browser's reload) now keeps Coach Mode too, but only within the session's OWN
// remaining time: it comes back with the same end time it had (never longer) and only while the server session is still valid.
// Safety: the copy lives only in this tab's sessionStorage (gone when the tab closes), is taken once, and is deleted the moment Coach
// Mode ends (exit, lock, sign-out, timeout) or the page comes back without reloading; so leaving Coach Mode can never be undone by a
// reload.
import { effect } from '@preact/signals';
import { deviceSession, elevation } from './store';
import { offlineCoachEnabled } from './offlineCoach';
import { coachModeOn, coachSessionUntil, resumeCoachSessionUntil, startCoachSession } from './rosterMode';
import type { AuthSession } from '../api';
import { resumedCoachFirst, signedInCoachFirst } from './coachName';

const KEY = 'mima:coach-resume';
export const RESUME_WINDOW_MS = 2 * 60_000;
export const BEFORE_RELOAD_EVENT = 'mima:before-reload';

type Saved = { e: AuthSession; device: string; at: number; until?: number; first?: string | null };

function store(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** Save Coach Mode for the reload that is about to happen (only when Coach Mode is on). */
export function saveCoachResume(now = Date.now()): boolean {
  const e = elevation.peek();
  const device = deviceSession.peek()?.gymId;
  const s = store();
  if (!s || !e || !device || !coachModeOn.peek() || e.role === 'device' || e.expiresAt <= now) return false;
  try {
    s.setItem(KEY, JSON.stringify({ e, device, at: now, until: coachSessionUntil.peek(), first: signedInCoachFirst.peek() } satisfies Saved));
    return true;
  } catch {
    return false;
  }
}

/** After a reload: bring Coach Mode back if it was saved in the last 2 minutes on this device session. Always clears it. */
export function restoreCoachResume(now = Date.now()): boolean {
  const s = store();
  if (!s) return false;
  let saved: Saved | null = null;
  try {
    const raw = s.getItem(KEY);
    s.removeItem(KEY);
    saved = raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    saved = null;
  }
  if (offlineCoachEnabled.value || !saved || !saved.e || typeof saved.at !== 'number') return false;
  if (now < saved.at - 5_000) return false;
  // v1.14.103: within the Coach Mode session's own end time (saved with it); an older copy without it keeps the 2-minute window
  if (typeof saved.until === 'number' ? now >= saved.until : now - saved.at > RESUME_WINDOW_MS) return false;
  if (saved.e.expiresAt <= now || saved.device !== deviceSession.peek()?.gymId || saved.e.gymId !== deviceSession.peek()?.gymId) return false;
  if (elevation.peek()) return false; // someone already signed in
  // v1.14.124: the header keeps "Coach Mode · <name>" after the reload (the personal session itself lives in memory only)
  const first = typeof saved.first === 'string' ? saved.first.trim().slice(0, 40) : '';
  resumedCoachFirst.value = first ? { token: saved.e.token, first } : null;
  elevation.value = saved.e;
  if (typeof saved.until === 'number') resumeCoachSessionUntil(Math.min(saved.until, saved.e.expiresAt));
  else startCoachSession();
  return true;
}

let installed = false;
/** The app's own reload paths fire BEFORE_RELOAD_EVENT (appUpdate.ts, staleChunk.ts). */
export function installCoachResume(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener(BEFORE_RELOAD_EVENT, () => void saveCoachResume());
  // v1.14.103 (item 16): the coach's own reload. pagehide also fires when the page is only put away (iPad app switch); then the
  // page comes back with pageshow and the copy is dropped, so only a real reload finds it.
  window.addEventListener('pagehide', () => void saveCoachResume());
  window.addEventListener('pageshow', (e) => { if ((e as PageTransitionEvent).persisted) clearCoachResume(); });
  // only when Coach Mode goes from on to off (at start-up it is off before the restore runs, and must not wipe the copy)
  let wasOn = coachModeOn.peek();
  effect(() => {
    const on = coachModeOn.value;
    if (wasOn && !on) clearCoachResume();
    wasOn = on;
  });
}

/** v1.14.103: drop any saved copy (Coach Mode ended, or the page came back without a reload). */
export function clearCoachResume(): void {
  try {
    store()?.removeItem(KEY);
  } catch {
    /* nothing saved */
  }
}
