import { showClockNotice } from './clockNotice';
// v1.14.25 (Gabe 22 Nov 2026, 10:01 + 10:04 AM): a coach signs in with their name and own 4-digit passcode.
// That one passcode signs into the app AND opens Coach
// Mode, so each coach knows ONE passcode. It replaces the shared Studio Passcode screen (the passcode stays as the fallback when a
// site has no personal passcodes set up). The Admin PIN stays separate. "Change my passcode" for every coach, at the login and in Coach
// Mode: the current passcode first, then 4 digits (never a trivial passcode). The "suggest changing your passcode" prompt
// exists behind MIMA_SUGGEST_PIN_CHANGE (server; OFF by default) and is never forced.
import { signal } from '@preact/signals';
import { api, ApiError, NetworkError, TEST_MODE, type AuthSession, type CoachLogin, type LoginCoaches, type OfflineCoachVerifier } from '../api';
import { setQueueCoach, wakeAll } from '../sync/syncEngine';
import { askCoachModeSignIn } from './personal';
import { coachListError, reviewerSession, setPhoneSignInHook } from './review';
import { isPhoneDevice, startCoachSession } from './rosterMode';
import { deviceSession, elevation, loadRoster, isStudentPhotoUnlock, lock, onLock, resumeTrustedDevice, runSignInHook, setPhoneCoachAsk } from './store';
import { readTrust, saveTrust } from './trustStore';
import {
  checkOfflineCoach, clearOfflineCoachCopies, OFFLINE_STUDIO_MESSAGE, offlineCoachEnabled, offlineCoachPending,
  readOfflineCoachList, refreshOfflineCoachCopies, rememberOfflineCoachEnabled, removeOfflineCoachCopy, resetOfflineCoachFailures,
} from './offlineCoach';


/** The names for the login picker (null = not loaded / no personal passcodes: the studio passcode pad is shown instead). */
export const loginCoaches = signal<LoginCoaches | null>(null);
/** v1.14.100 (CALAHR item 13): why the login's coach names could not load (null = loading, loaded, or none set up). */
export const loginCoachesError = signal<string | null>(null);
/**
 * The "Change my PIN" sheet: open with the coach to preselect (or '' = pick). v1.14.34 (Gabe item 7): after a head-coach reset,
 * `forced` holds the starting PIN the coach just typed (in memory only, never shown or logged): the sheet skips the "current"
 * step, can't be skipped into the app, and signs the coach in with the new PIN when it's done.
 */
export const changePinOpen = signal<{ coach: string; forced?: { current: string } } | null>(null);
/** v1.14.25: the optional suggestion (flag on AND still on the starting passcode): the coach it is for. Dismissable, never forced. */
export const pinSuggestion = signal<string | null>(null);

/** v1.14.133 (Gabe 28 Nov): coach photos for the sign-in picker (coach key -> URL). Only a trusted device gets them; else initials. */
export const loginCoachPhotos = signal<Record<string, string>>({});

export async function loadCoachPhotos(): Promise<void> {
  try {
    const t = await readTrust('device');
    if (!t) return;
    loginCoachPhotos.value = (await api.coachPhotos(t)).photos ?? {};
  } catch {
    /* no photos: the tiles show initials */
  }
}

export async function loadLoginCoaches(): Promise<LoginCoaches | null> {
  loginCoachesError.value = null;
  try {
    if (offlineCoachEnabled.value && typeof navigator !== 'undefined' && navigator.onLine === false) throw new NetworkError();
    const r = await api.loginCoaches();
    offlineCoachEnabled.value = r.offlineCoachPasscodes === true && !phone();
    if (offlineCoachEnabled.value) await rememberOfflineCoachEnabled();
    else if (!r.offlineCoachPasscodes) await clearOfflineCoachCopies(true);
    loginCoaches.value = r.coaches.length ? r : null;
    if (r.coaches.length) void loadCoachPhotos();
  } catch (e) {
    const cached = !phone() ? await readOfflineCoachList() : null;
    if (cached) offlineCoachEnabled.value = true;
    loginCoaches.value = cached?.coaches.length ? cached : null;
    // v1.14.100: a failed read is not "no coaches set up": say so (the lock screen offers Try again above the passcode pad)
    loginCoachesError.value = offlineCoachEnabled.value && !loginCoaches.value && e instanceof NetworkError && !e.timedOut
      ? OFFLINE_STUDIO_MESSAGE
      : coachListError(e);
  }
  return loginCoaches.value;
}

const phone = () => isPhoneDevice(typeof screen === 'undefined' ? undefined : screen);
/**
 * v1.14.57 (Gabe): the mode after sign-in. Phone -> Coach Mode; iPad -> Student Mode; can't tell -> Student Mode.
 * Detection: the physical screen's shorter side is 600 CSS px or less (iPhones 375-440, iPad mini 744+), and the browser does not
 * report a mouse/trackpad as its main pointer. No screen info = not a phone. The user agent is not used (iPadOS Safari says "Mac").
 */
export function signInOpensCoachMode(): boolean {
  if (!phone()) return false;
  try {
    const mm = typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia('(pointer: fine)') : null;
    if (mm && typeof mm.matches === 'boolean' && mm.matches && !globalThis.matchMedia('(pointer: coarse)').matches) return false;
  } catch { return false; }
  return true;
}

/** Shared iPads with offline coach sign-in still ask the coach to identify themselves on launch. */
export async function openWithDeviceTrust(): Promise<void> {
  if (!phone()) {
    const [saved, trust] = await Promise.all([readOfflineCoachList(), readTrust('device')]);
    if (saved) offlineCoachEnabled.value = true;
    if (trust || saved) await loadLoginCoaches();
    if (offlineCoachEnabled.value) {
      void refreshOfflineCoachCopies();
      return;
    }
  }
  await resumeTrustedDevice();
}

export const offlineCoachSignInNotice = signal<string | null>(null);
interface PendingCheck {
  key: string;
  pin: string;
  copy: OfflineCoachVerifier;
}
let pending: PendingCheck | null = null;
let checking: PendingCheck | null = null;
onLock(() => {
  pending = null;
  setQueueCoach();
});

async function acceptCoachLogin(out: CoachLogin, key: string, { offlineOn = false, recheck = false } = {}): Promise<void> {
  const { trust, coach, personal, coachTrust, defaultPin: _d, suggestChange, clockNotice: notice, ...session } = out;
  if (trust) await saveTrust('device', trust);
  // A phone remembers its coach. A shared iPad always asks.
  if (coachTrust && phone()) await saveTrust('coach', coachTrust);
  if (offlineOn) api.setDeviceToken?.(out.token);
  setQueueCoach(offlineOn ? { key, name: personal.reviewer.first } : undefined, offlineOn ? coach : undefined);
  deviceSession.value = session;
  if (recheck) {
    offlineCoachPending.value = false;
    wakeAll();
    return;
  }
  showClockNotice(notice, key, personal?.reviewer ? { coach: personal.reviewer, token: personal.token } : null, { signIn: true });
  if (signInOpensCoachMode() || out.coachMode === true) {
    reviewerSession.value = personal;
    elevation.value = coach;
    if (!signInOpensCoachMode() && !isStudentPhotoUnlock()) startCoachSession();
  } else {
    reviewerSession.value = null;
    elevation.value = null;
  }
  if (suggestChange && !notice) pinSuggestion.value = key;
  if (offlineOn || !TEST_MODE) wakeAll();
  runSignInHook();
}

export async function recheckOfflineCoach(): Promise<void> {
  const attempt = pending;
  if (!attempt || checking === attempt) return;
  checking = attempt;
  try {
    const out = await api.coachLogin(attempt.key, attempt.pin, { remember: false, activate: false });
    if (pending !== attempt) return;
    pending = null;
    await acceptCoachLogin(out, attempt.key, { offlineOn: true, recheck: true });
    void loadRoster({ quiet: true });
    await resetOfflineCoachFailures();
  } catch (error) {
    // Timeouts, rate limits, and temporary server errors leave the local session open for another check.
    if (pending !== attempt || !(error instanceof ApiError) || !['bad_pin', 'must_change'].includes(error.code)) return;
    const discard = removeOfflineCoachCopy(attempt.key, attempt.copy);
    lock();
    offlineCoachSignInNotice.value = 'The studio server could not verify that passcode. Sign in again with your current passcode.';
    await discard;
    void loadLoginCoaches();
  } finally {
    if (checking === attempt) checking = null;
  }
}

export function startOfflineCoachRefresh(): () => void {
  const sync = () => {
    if (navigator.onLine === false) return;
    void recheckOfflineCoach();
    void refreshOfflineCoachCopies();
  };
  const onVisible = () => { if (document.visibilityState === 'visible') sync(); };
  const timer = setInterval(onVisible, 60_000);
  window.addEventListener('online', sync);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    clearInterval(timer);
    window.removeEventListener('online', sync);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

async function signInOffline(key: string, pin: string): Promise<{ ok: boolean; message?: string }> {
  const result = await checkOfflineCoach(key, pin);
  if (!result.copy) return { ok: false, message: result.message };
  pending = { key, pin, copy: result.copy };
  offlineCoachPending.value = true;
  setQueueCoach({ key, name: result.copy.first });
  api.setDeviceToken?.(null);
  reviewerSession.value = null;
  elevation.value = null;
  startCoachSession(result.copy.first);
  deviceSession.value = { token: 'offline', role: 'device', gymId: api.gymId, expiresAt: Date.now() + 12 * 3600_000 };
  void recheckOfflineCoach();
  return { ok: true };
}

/** Sign in with the server whenever it can be reached. */
export async function signInCoach(key: string, pin: string): Promise<{ ok: boolean; message?: string }> {
  offlineCoachSignInNotice.value = null;
  const offlineOn = offlineCoachEnabled.value && !phone();
  if (offlineOn && typeof navigator !== 'undefined' && navigator.onLine === false) return signInOffline(key, pin);
  try {
    // Keep the studio-issued trust when this iPad signs in as a coach.
    const out = await api.coachLogin(key, pin, { remember: !offlineOn || !(await readTrust('device')), ...(offlineOn ? { activate: false } : {}) });
    await acceptCoachLogin(out, key, { offlineOn });
    if (offlineOn) {
      await resetOfflineCoachFailures();
      void refreshOfflineCoachCopies();
    }
    return { ok: true };
  } catch (e) {
    if (offlineOn && e instanceof ApiError && ['bad_pin', 'must_change'].includes(e.code)) void refreshOfflineCoachCopies();
    if (e instanceof ApiError && e.code === 'must_change') {
      changePinOpen.value = { coach: key, forced: { current: pin } };
      return { ok: false, message: e.message || 'Your PIN was reset. Choose a new PIN to continue.' };
    }
    if (offlineOn && (e instanceof NetworkError || (e instanceof ApiError && e.status >= 500))) return signInOffline(key, pin);
    if (e instanceof NetworkError) return { ok: false, message: e.timedOut ? 'The server took too long to answer (the wifi may be fine). Try again in a moment.' : 'No wifi. Signing in needs the internet the first time.' };
    if (e instanceof ApiError && e.message) return { ok: false, message: e.message };
    return { ok: false, message: 'Could not check the passcode. Try again.' };
  }
}

/** "Change my passcode": current passcode, new passcode twice. Server messages (too simple, mismatch, ...) are shown as they are. */
export async function changeMyPin(coach: string, currentPin: string, newPin: string, confirmPin: string): Promise<{ ok: boolean; message?: string; error?: string }> {
  try {
    await api.changeMyPin({ coach, currentPin, newPin, confirmPin });
    void refreshOfflineCoachCopies({ force: true });
    if (pinSuggestion.value === coach) pinSuggestion.value = null;
    window.dispatchEvent(new Event('mima:notifications-changed'));
    return { ok: true };
  } catch (e) {
    if (e instanceof NetworkError) return { ok: false, message: 'No wifi. Changing your passcode needs the internet.' };
    if (e instanceof ApiError) return { ok: false, message: e.message || 'Could not change the passcode.', error: e.code };
    return { ok: false, message: 'Could not change the passcode. Try again.' };
  }
}

let ipadOn = false;
/**
 * v1.14.25: on an iPad, Coach Mode asks "Who are you?" + that coach's own passcode (the phone already works this way), instead of
 * the shared coach passcode. Nothing is remembered on a shared iPad. Phones keep their own sign-in (state/phoneSignIn.ts).
 */
export async function startIpadCoachSignIn(): Promise<boolean> {
  if (phone() || ipadOn) return false;
  // Only with personal coach passcodes set up; otherwise the shared coach passcode keeps opening Coach Mode (never locked out).
  const info = loginCoaches.value ?? (await loadLoginCoaches());
  if (!info?.coaches.length || ipadOn) return false;
  ipadOn = true;
  setPhoneSignInHook((coach: AuthSession) => {
    elevation.value = coach;
    if (!isStudentPhotoUnlock()) startCoachSession(); // v1.14.58: a Student Mode photo PIN does not open Coach Mode
  }, { remember: false });
  setPhoneCoachAsk(async (lede: string) => {
    const who = await askCoachModeSignIn(lede || 'to open Coach Mode', { photo: isStudentPhotoUnlock() }); // v1.14.59: own title
    const e = elevation.value;
    return who && e && e.expiresAt > Date.now() ? e : null;
  });
  return true;
}
/** Tests only. */
export function stopIpadCoachSignIn() {
  ipadOn = false;
  setPhoneSignInHook(null);
  setPhoneCoachAsk(null);
}
