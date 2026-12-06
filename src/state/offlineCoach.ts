import { signal } from '@preact/signals';
import { get, update } from 'idb-keyval';
import { api, ApiError, type LoginCoaches, type OfflineCoachVerifier } from '../api';
import { readTrust } from './trustStore';

const KEY = `auth:${api.gymId}:offline-coaches-v1`;
const LIMIT = 5;
const VERIFIER_TIMEOUT_MS = 18_000;
export const OFFLINE_STUDIO_MESSAGE = 'Connect to wifi once to open this iPad.';
const OFFLINE_LOCKED_MESSAGE = 'Offline sign-in is locked. Connect to wifi and unlock with the studio passcode to clear it.';

interface Cache {
  coaches: OfflineCoachVerifier[];
  failures: number;
  reset: number;
  rejected?: Record<string, string>;
}

export const offlineCoachEnabled = signal(false);
export const offlineCoachPending = signal(false);
let refresh: Promise<void> | null = null;
let refreshGeneration = 0;

export function resetOfflineCoachFailures(): Promise<void> {
  return update<Cache | undefined>(KEY, (cache) => cache && { ...cache, failures: 0, reset: cache.reset + 1 }).catch(() => undefined);
}

export function rememberOfflineCoachEnabled(): Promise<void> {
  return update<Cache | undefined>(KEY, (cache) => cache ?? { coaches: [], failures: 0, reset: 0 }).catch(() => undefined);
}

export function clearOfflineCoachCopies(forgetFeature = false): Promise<void> {
  refreshGeneration++;
  return update<Cache | undefined>(KEY, (cache) => forgetFeature || !cache ? undefined : { ...cache, coaches: [] }).catch(() => undefined);
}

export async function readOfflineCoachList(): Promise<LoginCoaches | null> {
  const cache = await get<Cache>(KEY).catch(() => undefined);
  if (!cache) return null;
  return {
    coaches: cache.coaches.map(({ key, first, title }) => ({ key, first, title })),
    pinLength: 4, suggestChange: false, offlineCoachPasscodes: true,
  };
}

export function refreshOfflineCoachCopies({ studioUnlock = false, force = false } = {}): Promise<void> {
  if (!offlineCoachEnabled.value || !api.offlineCoaches) return Promise.resolve();
  if (refresh && !studioUnlock && !force) return refresh;
  const generation = ++refreshGeneration;
  const work = (async () => {
    if (studioUnlock) await resetOfflineCoachFailures();
    const trust = await readTrust('device');
    if (!trust || generation !== refreshGeneration) return;
    try {
      const { coaches } = await api.offlineCoaches!(trust);
      await update<Cache | undefined>(KEY, (cache) => {
        if (generation !== refreshGeneration) return cache;
        // A request that started before a rejection must never restore the rejected verifier.
        const rejected = Object.fromEntries(coaches.filter((coach) =>
          cache?.rejected?.[coach.key] === coach.verifier).map((coach) => [coach.key, coach.verifier]));
        return {
          coaches: coaches.filter((coach) => rejected[coach.key] !== coach.verifier),
          failures: cache?.failures ?? 0, reset: cache?.reset ?? 0, rejected,
        };
      });
    } catch (error) {
      if (generation === refreshGeneration && error instanceof ApiError && (error.status === 403 || error.status === 404)) {
        await clearOfflineCoachCopies();
      }
    }
  })();
  refresh = work;
  void work.then(() => { if (refresh === work) refresh = null; });
  return work;
}

export async function removeOfflineCoachCopy(key: string, rejected: OfflineCoachVerifier): Promise<void> {
  await update<Cache | undefined>(KEY, (cache) => cache && {
    ...cache,
    coaches: cache.coaches.filter((coach) => coach.key !== key || coach.verifier !== rejected.verifier),
    rejected: { ...cache.rejected, [key]: rejected.verifier },
  }).catch(() => undefined);
}

function verifyInWorker(pin: string, copy: OfflineCoachVerifier): Promise<boolean | null> {
  return new Promise((resolve) => {
    const worker = new Worker(new URL('../lib/offlineCoachVerifier.worker.ts', import.meta.url));
    let finished = false;
    const finish = (value: boolean | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      worker.terminate();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), VERIFIER_TIMEOUT_MS);
    worker.onmessage = ({ data }) => finish(data === true || data === false ? data : null);
    worker.onerror = () => finish(null);
    try {
      worker.postMessage({ pin, copy });
    } catch {
      finish(null);
    }
  });
}

export async function checkOfflineCoach(key: string, pin: string): Promise<{ copy?: OfflineCoachVerifier; message?: string }> {
  let attempt: { copy: OfflineCoachVerifier; reset: number } | undefined;
  let locked = false;
  try {
    // Reserve a try in one IndexedDB transaction, including when two tabs submit together.
    await update<Cache | undefined>(KEY, (cache) => {
      const copy = cache?.coaches.find((coach) => coach.key === key);
      locked = !!cache && cache.failures >= LIMIT;
      if (!cache || !copy || locked) return cache;
      attempt = { copy, reset: cache.reset };
      return { ...cache, failures: cache.failures + 1 };
    });
    if (!attempt) return { message: locked ? OFFLINE_LOCKED_MESSAGE : 'This coach needs an online sign-in on this iPad.' };
    const { copy, reset } = attempt;
    const valid = await verifyInWorker(pin, copy).catch(() => null);
    let current = false;
    let triesLeft: number | undefined;
    await update<Cache | undefined>(KEY, (cache) => {
      if (!cache) return cache;
      current = cache.coaches.some((coach) => coach.key === key && coach.verifier === copy.verifier);
      triesLeft = Math.max(0, LIMIT - cache.failures);
      // A local success or a crypto failure releases its reservation. Only online proof resets earlier misses.
      return valid !== false && cache.reset === reset ? { ...cache, failures: Math.max(0, cache.failures - 1) } : cache;
    });
    if (valid && current) return { copy };
    if (valid === null) return { message: 'Could not check the passcode offline.' };
    if (triesLeft === 0) return { message: OFFLINE_LOCKED_MESSAGE };
    if (valid === false && triesLeft !== undefined) {
      return { message: `Wrong passcode. ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left.` };
    }
    return { message: 'That passcode is not right for offline sign-in.' };
  } catch {
    return { message: 'Offline passcodes are unavailable on this iPad. Try again online.' };
  }
}
