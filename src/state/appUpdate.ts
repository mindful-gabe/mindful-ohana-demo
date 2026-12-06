// App-wide "is a newer version published?" state. The footer (and lock
// screen) read this; Test tools can check on demand.
import { signal } from '@preact/signals';
import { registerSW } from 'virtual:pwa-register';
import { APP_VERSION } from '../config';
import {
  applyWaitingUpdate,
  decideUpdatePrompt,
  fetchPublishedVersion,
  hardReset,
  isNewerVersion,
  latestVersionLabel,
  MAX_AUTO_HARD_RESETS,
  readHardResets,
  settleHardResets,
  planUpdate,
  queryWorkerVersion,
  readDismissedPublished,
  waitForInstalled,
  writeDismissedPublished,
} from '../lib/appUpdate';

export type UpdateUiStatus =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'latest' }
  | { kind: 'available'; publishedVersion: string }
  | { kind: 'applying' };

export const updateStatus = signal<UpdateUiStatus>({ kind: 'idle' });

export { latestVersionLabel };

/**
 * v1.7.8: a newer version activates on its own when it is safe: nothing waiting to sync,
 * no PIN pad / sheet open, on the roster. App.tsx supplies the check (it can see the queue and the UI).
 * Until then the "Update available" pill still shows, and the 5-minute / on-focus checks try again.
 */
let autoUpdateSafe: () => boolean = () => false;
/** v1.14.52 (CALAHR round 4, item 7): tell the app a reload is coming (Coach Mode is saved for after it). */
export function announceReload() {
  try {
    window.dispatchEvent(new Event('mima:before-reload'));
  } catch {
    /* no window */
  }
}
export function setAutoUpdateGuard(fn: () => boolean) {
  autoUpdateSafe = fn;
}

export async function checkForAppUpdate(opts?: { ignoreDismiss?: boolean }): Promise<UpdateUiStatus> {
  updateStatus.value = { kind: 'checking' };
  const published = await fetchPublishedVersion(fetch);
  let waitingWorkerVersion: string | null = null;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.waiting) waitingWorkerVersion = await queryWorkerVersion(reg.waiting);
  } catch {
    /* no service worker, or the waiting worker does not answer GET_VERSION */
  }
  const decision = decideUpdatePrompt({
    runningVersion: APP_VERSION,
    publishedVersion: published,
    waitingWorkerVersion,
    dismissedPublishedVersion: opts?.ignoreDismiss ? null : readDismissedPublished(sessionStorage),
  });
  const next: UpdateUiStatus =
    decision.show && decision.targetVersion
      ? { kind: 'available', publishedVersion: decision.targetVersion }
      : { kind: 'latest' };
  updateStatus.value = next;
  if (next.kind === 'available' && !opts?.ignoreDismiss) {
    let safe = false;
    try {
      safe = autoUpdateSafe();
    } catch {
      safe = false;
    }
    if (safe) void applyAppUpdate({ manual: false });
  }
  return next;
}

/** v1.14.25: the hard reset (no worker, no caches, cache-busted page). A tap always may; the automatic path at most twice. */
async function hardResetTo(target: string, manual: boolean): Promise<void> {
  if (!manual && readHardResets(sessionStorage, target) >= MAX_AUTO_HARD_RESETS) {
    updateStatus.value = { kind: 'available', publishedVersion: target };
    return;
  }
  await hardReset({
    target,
    storage: sessionStorage,
    getRegistrations: navigator.serviceWorker ? () => navigator.serviceWorker.getRegistrations() : undefined,
    cacheKeys: typeof caches !== 'undefined' ? () => caches.keys() : undefined,
    deleteCache: typeof caches !== 'undefined' ? (k) => caches.delete(k) : undefined,
    navigate: (url) => window.location.replace(url),
    path: window.location.pathname,
  });
}

/**
 * v1.14.25 (Gabe 22 Nov, LIVE: "Updating…" then the same banner, forever): every path now ends on the published version.
 * A waiting worker is activated and must take control within 4 s; if it does not, or nothing newer is waiting while an older
 * worker is in control, the hard reset runs. `manual` = a person tapped (always allowed); the automatic path stops after 2.
 */
export async function applyAppUpdate(opts: { manual?: boolean } = {}): Promise<void> {
  const manual = opts.manual !== false;
  const current = updateStatus.value;
  const target =
    current.kind === 'available' ? current.publishedVersion : ((await fetchPublishedVersion(fetch)) ?? APP_VERSION);
  updateStatus.value = { kind: 'applying' };
  announceReload();

  const getReg = () => navigator.serviceWorker?.getRegistration();
  try {
    let reg = await getReg();
    if (reg && !reg.waiting) {
      try {
        await Promise.race([reg.update(), new Promise<void>((r) => setTimeout(r, 5000))]);
      } catch {
        /* offline or no update found */
      }
      reg = (await getReg()) ?? reg;
      // v1.12.8: let a new worker that is still downloading the precache finish first (see planUpdate).
      if (!reg.waiting) await waitForInstalled(reg.installing);
      reg = (await getReg()) ?? reg;
    }
    // v1.14.12: a worker that activated by itself may already serve the newer build (ask it; 0.8 s at most).
    let activeVersion: string | null = null;
    if (!reg?.waiting && reg?.active) {
      try {
        activeVersion = await queryWorkerVersion(reg.active);
      } catch {
        activeVersion = null;
      }
    }
    const plan = planUpdate({ hasWaiting: !!reg?.waiting, controlled: !!navigator.serviceWorker?.controller, activeVersion, target });
    if (plan === 'hard-reset') {
      await hardResetTo(target, manual);
      return;
    }
    writeDismissedPublished(sessionStorage, target);
    if (plan === 'plain-reload') {
      // No worker in control, or the active one already serves the newer build: a fresh (cache-busted) load is the update.
      window.location.replace(`${window.location.pathname}?v=${encodeURIComponent(target)}&t=${Date.now()}`);
      return;
    }
    await applyWaitingUpdate({
      registration: reg,
      reload: () => window.location.reload(),
      fallbackMs: 4000,
      poke: () => void fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' }).catch(() => undefined),
      fallback: () => void hardResetTo(target, manual),
      addControllerChangeListener: (handler) => {
        const sw = navigator.serviceWorker;
        if (!sw) return () => {};
        sw.addEventListener('controllerchange', handler);
        return () => sw.removeEventListener('controllerchange', handler);
      },
    });
  } catch {
    await hardResetTo(target, manual);
  }
}

/**
 * v1.14: at sign-in a newer version is applied straight away, with no "Tap to update" prompt. The offline
 * queue is saved first (it lives in IndexedDB and is sent after the reload), so nothing is lost. The once-per-version dismiss
 * guard still applies, so a version that did not take can never cause a reload loop.
 */
export async function updateAtSignIn(persistQueue: () => Promise<void>): Promise<'applied' | 'none'> {
  const s = await checkForAppUpdate();
  if (updateStatus.peek().kind === 'applying') return 'applied'; // the automatic path already took it
  if (s.kind !== 'available') return 'none';
  try {
    await persistQueue();
  } catch {
    /* the queue is written on every change anyway */
  }
  await applyAppUpdate({ manual: false });
  return 'applied';
}

let started = false;

/** Register the service worker and poll for a *newer* published version. Idempotent. */
export function startUpdateListener(): void {
  if (started) return;
  started = true;

  // v1.14.25: after a hard reset, tidy the address bar (?v=…&t=…) and clear the attempt record once we are on the target.
  try {
    settleHardResets(sessionStorage, APP_VERSION);
    const u = new URL(window.location.href);
    if (u.searchParams.has('v') && u.searchParams.has('t')) {
      u.searchParams.delete('v');
      u.searchParams.delete('t');
      window.history.replaceState(window.history.state, '', u.pathname + (u.search === '?' ? '' : u.search) + u.hash);
    }
  } catch {
    /* no sessionStorage / history */
  }
  // v1.14.25: a newly activated service worker asks every open page what it runs (scripts/append-sw-version.mjs). Pages that
  // answer handle the update themselves (banner / safe auto-update); pages that DON'T answer are old builds whose own update
  // code may be broken, and the worker reloads them. So this page answers, and checks for the newer version.
  try {
    navigator.serviceWorker?.addEventListener('message', (event) => {
      const data = event.data as { type?: string; version?: string } | null;
      if (data?.type !== 'MIMA_SW_ACTIVATED') return;
      event.ports?.[0]?.postMessage({ version: APP_VERSION });
      if (typeof data.version === 'string' && isNewerVersion(data.version, APP_VERSION)) void checkForAppUpdate();
    });
  } catch {
    /* no service worker support */
  }

  void checkForAppUpdate();

  registerSW({
    immediate: true,
    onNeedRefresh() {
      // A waiting worker alone is not enough — confirm it is actually newer.
      void checkForAppUpdate();
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      const look = () => {
        void registration.update();
        void checkForAppUpdate();
      };
      const onVis = () => {
        if (document.visibilityState === 'visible') look();
      };
      document.addEventListener('visibilitychange', onVis);
      window.addEventListener('focus', look);
      window.setInterval(look, 5 * 60_000);
    },
  });
}
