/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { del, get, set } from 'idb-keyval';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { api, ApiError, NetworkError, type CoachLogin, type OfflineCoachVerifier, type RosterRow } from '../src/api';
import { fixturePins } from './jobH.fixture';
import { browserOnline, clearQueue, enqueue, heldCoachWrites, queue, setSyncSessionCheck, startSync, stopSyncForTests, wakeAll } from '../src/sync/syncEngine';
import { loginCoaches, loginCoachesError, openWithDeviceTrust, recheckOfflineCoach, signInCoach } from '../src/state/coachLogin';
import { checkOfflineCoach, clearOfflineCoachCopies, offlineCoachEnabled, offlineCoachPending, refreshOfflineCoachCopies, rememberOfflineCoachEnabled } from '../src/state/offlineCoach';
import { deviceSession, elevation, lock, unlockWithPin } from '../src/state/store';
import { clearTrust, saveTrust } from '../src/state/trustStore';
import { reviewerSession } from '../src/state/review';
import { CoachLoginPanel } from '../src/ui/CoachLogin';
import { CoachModeButton } from '../src/ui/Header';

const [right, wrong] = fixturePins(2);
const coach = { key: 'first', first: 'First', title: 'Coach' };
const otherCoach = { key: 'second', first: 'Second', title: 'Coach' };
const localVerifierKey = `auth:${api.gymId}:local-verifier`;
const copy: OfflineCoachVerifier = { ...coach, N: 1 << 15, r: 8, p: 1, length: 32, salt: '', deviceSalt: '', verifier: '' };
const offlineCoaches = vi.fn(async () => ({ coaches: [copy] }));
const setDeviceToken = vi.fn();
function loginResult(who: typeof coach): CoachLogin {
  const session = { token: 'fixture-session', gymId: api.gymId, expiresAt: Date.now() + 60_000 };
  return {
    ...session, role: 'device',
    coach: { ...session, token: `fixture-coach-session-${who.key}`, role: 'coach' },
    personal: { ...session, reviewer: { ...who, head: false, label: who.first } },
    defaultPin: false, suggestChange: false,
  };
}
const connect = (online: boolean) => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
  browserOnline.value = online;
};

// The server suite checks the actual scrypt implementation against Node. This fake runs the UI's worker protocol.
class TestWorker {
  onmessage?: (message: { data: boolean }) => void;
  postMessage({ pin }: { pin: string }) { queueMicrotask(() => this.onmessage?.({ data: pin === right })); }
  terminate() {}
}

beforeEach(async () => {
  vi.stubGlobal('Worker', TestWorker);
  Object.assign(api, { offlineCoaches, setDeviceToken });
  offlineCoachEnabled.value = true;
  await clearTrust();
  await clearOfflineCoachCopies(true);
  await saveTrust('device', 'fixture-only');
  await refreshOfflineCoachCopies();
});
afterEach(async () => {
  lock();
  stopSyncForTests();
  setSyncSessionCheck(() => true);
  await clearQueue();
  await del(localVerifierKey);
  offlineCoachEnabled.value = false;
  await clearOfflineCoachCopies(true);
  await clearTrust();
  delete api.offlineCoaches;
  delete api.setDeviceToken;
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('retains the five-try lockout across refresh, and a studio unlock resets it', async () => {
  for (let attempt = 0; attempt < 5; attempt++) expect((await checkOfflineCoach(coach.key, wrong)).copy).toBeUndefined();
  await refreshOfflineCoachCopies();
  expect((await checkOfflineCoach(coach.key, right)).message).toMatch(/locked/);
  await refreshOfflineCoachCopies({ studioUnlock: true });
  expect(!!(await checkOfflineCoach(coach.key, right)).copy).toBe(true);
});

it('shows the remaining offline tries and then the studio unlock instructions on the coach pad', async () => {
  connect(false);
  await openWithDeviceTrust();
  const host = document.createElement('div');
  try {
    await act(async () => render(h(CoachLoginPanel, {}), host));
    await act(async () => host.querySelector<HTMLElement>('.coach-tile')!.click());
    const messages = [4, 3, 2, 1].map((tries) => `Wrong passcode. ${tries} ${tries === 1 ? 'try' : 'tries'} left.`);
    messages.push('Offline sign-in is locked. Connect to wifi and unlock with the studio passcode to clear it.');
    for (const message of messages) {
      await act(async () => {
        for (const digit of wrong) host.querySelector<HTMLElement>(`button[aria-label="${digit}"]`)!.click();
      });
      await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toBe(message));
    }
  } finally {
    render(null, host);
    loginCoaches.value = null;
  }
});

it('keeps access on a network failure, then locks on a definitive rejection and preserves queued marks', async () => {
  connect(false);
  const login = vi.spyOn(api, 'coachLogin').mockRejectedValue(new NetworkError());
  expect((await signInCoach(coach.key, right)).ok).toBe(true);
  await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(1));
  expect(deviceSession.value?.token).toBe('offline');
  const mark = { kind: 'mark', rowId: 'fixture-row', value: 'present' } as const;
  queue.value = [{ key: 'fixture-mark', version: 1, seq: 1, createdAt: Date.now(), state: 'pending', attempts: 0, nextAttemptAt: 0, op: mark }];
  login.mockRejectedValue(new ApiError(401, 'bad_pin', 'Passcode changed'));
  connect(true);
  await recheckOfflineCoach();
  expect(deviceSession.value).toBeNull();
  expect(queue.value.map((entry) => entry.op)).toEqual([mark]);
  await refreshOfflineCoachCopies();
  expect((await checkOfflineCoach(coach.key, right)).copy).toBeUndefined();
});

it('asks for the coach on a previously configured shared iPad even when no copies have been provisioned', async () => {
  connect(false);
  await clearOfflineCoachCopies();
  await rememberOfflineCoachEnabled();
  offlineCoachEnabled.value = false;
  vi.spyOn(api, 'loginCoaches').mockRejectedValue(new NetworkError());
  const resume = vi.spyOn(api, 'authTrusted');
  await openWithDeviceTrust();
  expect(resume).not.toHaveBeenCalled();
  expect(deviceSession.value).toBeNull();
  expect(loginCoachesError.value).toBe('Connect to wifi once to open this iPad.');
  await set(localVerifierKey, { salt: 'legacy', hash: 'fixture-verifier' });
  vi.spyOn(api, 'auth').mockRejectedValue(new NetworkError());
  expect(await unlockWithPin(right)).toEqual({ ok: false, message: 'Connect to wifi once to open this iPad.' });
  expect(deviceSession.value).toBeNull();
  expect(await get(localVerifierKey)).toBeUndefined();
});

it('deletes the legacy studio verifier on a successful studio unlock with the feature on', async () => {
  await set(localVerifierKey, { salt: 'legacy', hash: 'fixture-verifier' });
  offlineCoachEnabled.value = false;
  vi.spyOn(api, 'auth').mockResolvedValue({ ...loginResult(coach), offlineCoachPasscodes: true });
  expect((await unlockWithPin(right)).ok).toBe(true);
  expect(offlineCoachEnabled.value).toBe(true);
  expect(await get(localVerifierKey)).toBeUndefined();
});

it('lets a correct online coach passcode clear the offline lockout', async () => {
  for (let attempt = 0; attempt < 5; attempt++) await checkOfflineCoach(coach.key, wrong);
  connect(true);
  vi.spyOn(api, 'coachLogin').mockResolvedValue(loginResult(coach));
  expect((await signInCoach(coach.key, right)).ok).toBe(true);
  expect(!!(await checkOfflineCoach(coach.key, right)).copy).toBe(true);
});

it('releases a reserved try and terminates a verifier worker that does not answer', async () => {
  for (let attempt = 0; attempt < 4; attempt++) await checkOfflineCoach(coach.key, wrong);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const terminate = vi.fn();
  let started!: () => void;
  const workerStarted = new Promise<void>((resolve) => { started = resolve; });
  vi.stubGlobal('Worker', class {
    postMessage() { started(); }
    terminate = terminate;
  });
  const check = checkOfflineCoach(coach.key, right);
  await workerStarted;
  await vi.advanceTimersByTimeAsync(18_000);
  expect(await check).toEqual({ message: 'Could not check the passcode offline.' });
  expect(terminate).toHaveBeenCalledTimes(1);
  vi.stubGlobal('Worker', TestWorker);
  expect((await checkOfflineCoach(coach.key, right)).copy).toEqual(copy);
  await checkOfflineCoach(coach.key, wrong);
  expect((await checkOfflineCoach(coach.key, right)).message).toMatch(/locked/);
});

it('uses the replacement verifier after the client refreshes its saved copies', async () => {
  const replacement = { ...copy, verifier: 'updated-fixture-verifier' };
  expect((await checkOfflineCoach(coach.key, right)).copy).toEqual(copy);
  offlineCoaches.mockResolvedValueOnce({ coaches: [replacement] });
  await refreshOfflineCoachCopies();
  expect((await checkOfflineCoach(coach.key, right)).copy).toEqual(replacement);
});

it('keeps a coach’s saved mark across restart and sends it only when that coach signs back in', async () => {
  connect(false);
  const signIn = vi.spyOn(api, 'coachLogin').mockRejectedValue(new NetworkError());
  const patch = vi.spyOn(api, 'patchAttendance').mockResolvedValue({} as RosterRow);
  setSyncSessionCheck(() => !!deviceSession.value && !offlineCoachPending.value);
  expect((await signInCoach(coach.key, right)).ok).toBe(true);
  const rowId = 'fixture-row';
  await enqueue({ kind: 'mark', rowId, value: 'present' });
  expect(queue.value[0]?.coach).toEqual({ key: coach.key, name: coach.first });

  lock();
  queue.value = [];
  connect(true);
  const otherSession = loginResult(otherCoach);
  signIn.mockResolvedValue(otherSession);
  expect((await signInCoach(otherCoach.key, right)).ok).toBe(true);
  const saved = vi.fn();
  await startSync({ onRowSaved: saved, onPhotoSaved: vi.fn(), onDropped: vi.fn() });
  expect(heldCoachWrites.value).toEqual([{ key: coach.key, name: coach.first, marks: 1, changes: 0 }]);
  await enqueue({ kind: 'mark', rowId, value: 'absent' });
  wakeAll();
  await vi.waitFor(() => expect(queue.value).toHaveLength(1));
  expect(patch).toHaveBeenCalledExactlyOnceWith(rowId, { present: false, absent: true }, otherSession.coach.token);
  expect(queue.value[0]?.op).toEqual({ kind: 'mark', rowId, value: 'present' });

  lock();
  const originalSession = loginResult(coach);
  signIn.mockResolvedValue(originalSession);
  expect((await signInCoach(coach.key, right)).ok).toBe(true);
  await vi.waitFor(() => expect(queue.value).toHaveLength(0));
  expect(patch).toHaveBeenNthCalledWith(2, rowId, { present: true, absent: false }, originalSession.coach.token);
  expect(heldCoachWrites.value).toEqual([]);
});

it('shows the named Coach Mode after offline sign-in without granting online elevation', async () => {
  connect(false);
  const signIn = vi.spyOn(api, 'coachLogin').mockRejectedValue(new NetworkError());
  expect((await signInCoach(coach.key, right)).ok).toBe(true);
  const host = document.createElement('div');
  try {
    await act(async () => render(h(CoachModeButton, {}), host));
    const badge = `[aria-label="Coach Mode · ${coach.first} is on."]`;
    expect(host.querySelector(badge)).toBeTruthy();
    expect(elevation.value).toBeNull();
    expect(reviewerSession.value).toBeNull();
    signIn.mockResolvedValue({ ...loginResult(coach), coachMode: true });
    connect(true);
    await act(async () => recheckOfflineCoach());
    expect(offlineCoachPending.value).toBe(false);
    expect(elevation.value).toBeNull();
    expect(reviewerSession.value).toBeNull();
    expect(host.querySelector(badge)).toBeTruthy();
    await act(async () => host.querySelector<HTMLElement>(badge)!.click());
    expect(host.querySelector(badge)).toBeNull();
  } finally {
    render(null, host);
  }
});
