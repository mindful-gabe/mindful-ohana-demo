// Version checks and update-apply helpers for the in-app "new version" prompt.
// Pure enough to unit-test: a waiting service worker of the *same* version must
// not show the banner (that was the v1.4.2 bug).

export const DISMISS_STORAGE_KEY = 'mima.update.dismissedPublished';

export function parseVersionParts(v: string): number[] {
  // Only the dotted numeric prefix, so "1.4.2-phase1" is [1, 4, 2], not [1, 4, 2, 1].
  const core = v.trim().split('-')[0];
  return (core.match(/\d+/g) ?? []).map((n) => Number(n));
}

/** -1 if a < b, 0 if equal, 1 if a > b. Compares dotted numeric parts (1.4.3 > 1.4.2). */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function isNewerVersion(candidate: string, running: string): boolean {
  return compareVersions(candidate, running) > 0;
}

export type UpdateDecision = {
  show: boolean;
  reason: 'published-newer' | 'waiting-sw-newer' | 'same-or-older' | 'dismissed';
  targetVersion: string | null;
};

export function decideUpdatePrompt(input: {
  runningVersion: string;
  publishedVersion: string | null;
  waitingWorkerVersion: string | null;
  dismissedPublishedVersion: string | null;
}): UpdateDecision {
  const fromPublished =
    input.publishedVersion && isNewerVersion(input.publishedVersion, input.runningVersion)
      ? input.publishedVersion
      : null;
  // v1.14.25 (Gabe, LIVE update loop): when the published version is known and is NOT newer than the running one, there is
  // nothing to update to, whatever a waiting worker says. A waiting worker only counts when version.json can't be read.
  const fromWaiting =
    !input.publishedVersion && input.waitingWorkerVersion && isNewerVersion(input.waitingWorkerVersion, input.runningVersion)
      ? input.waitingWorkerVersion
      : null;
  const target = fromPublished ?? fromWaiting;
  if (!target) {
    return { show: false, reason: 'same-or-older', targetVersion: null };
  }
  if (
    input.dismissedPublishedVersion &&
    compareVersions(target, input.dismissedPublishedVersion) <= 0
  ) {
    return { show: false, reason: 'dismissed', targetVersion: target };
  }
  return {
    show: true,
    reason: fromPublished ? 'published-newer' : 'waiting-sw-newer',
    targetVersion: target,
  };
}

export function readDismissedPublished(storage: Pick<Storage, 'getItem'> | null | undefined): string | null {
  try {
    return storage?.getItem(DISMISS_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeDismissedPublished(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  version: string,
): void {
  try {
    storage?.setItem(DISMISS_STORAGE_KEY, version);
  } catch {
    /* sessionStorage can be unavailable */
  }
}

export async function fetchPublishedVersion(
  fetcher: typeof fetch,
  versionUrl = '/version.json',
): Promise<string | null> {
  try {
    const sep = versionUrl.includes('?') ? '&' : '?';
    const r = await fetcher(`${versionUrl}${sep}t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return null;
    const data = (await r.json()) as { version?: unknown };
    return typeof data.version === 'string' && data.version.trim() ? data.version.trim() : null;
  } catch {
    return null;
  }
}

export function queryWorkerVersion(
  worker: { postMessage: (message: unknown, transfer: Transferable[]) => void },
  timeoutMs = 800,
): Promise<string | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), timeoutMs);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      const version = (event.data as { version?: unknown } | null)?.version;
      resolve(typeof version === 'string' && version.trim() ? version.trim() : null);
    };
    try {
      worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

export type ApplyUpdateResult = 'reloaded-on-controllerchange' | 'fallback-reload';

/**
 * Tell a waiting worker to activate (SKIP_WAITING), reload when it takes
 * control, and fall back to a hard reload if that never happens.
 */
export async function applyWaitingUpdate(opts: {
  registration?: { waiting?: { postMessage: (message: unknown) => void } | null } | null;
  reload: () => void;
  addControllerChangeListener?: (handler: () => void) => () => void;
  wait?: (ms: number) => Promise<void>;
  fallbackMs?: number;
  /** v1.14.25: what to do when the new worker never takes control (default: a plain reload). */
  fallback?: () => void;
  /**
   * v1.14.25: one request through the OLD worker right after SKIP_WAITING. Chromium defers a skip-waiting activation until the
   * old worker finishes its next event, so an idle page could wait forever (found with real service workers, 22 Nov 2026).
   */
  poke?: () => void;
}): Promise<ApplyUpdateResult> {
  const fallbackMs = opts.fallbackMs ?? 1500;
  let reloaded = false;
  const reloadOnce = () => {
    if (reloaded) return;
    reloaded = true;
    opts.reload();
  };

  const waiting = opts.registration?.waiting;
  if (waiting) {
    waiting.postMessage({ type: 'SKIP_WAITING' });
    try {
      opts.poke?.();
    } catch {
      /* offline: the fallback still runs */
    }
  }

  let unlisten = () => {};
  if (opts.addControllerChangeListener) {
    unlisten = opts.addControllerChangeListener(() => {
      unlisten();
      reloadOnce();
    });
  }

  const wait = opts.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  await wait(fallbackMs);
  if (!reloaded) {
    unlisten();
    if (opts.fallback) {
      reloaded = true;
      opts.fallback();
    } else reloadOnce();
    return 'fallback-reload';
  }
  return 'reloaded-on-controllerchange';
}

/**
 * v1.12.8 (t289u: Gabe's phone still said v1.8.6 when LIVE was v1.12.7). The old apply path waited only 2 s for
 * reg.update(); a phone on mobile data is still downloading the new precache then, so there was no waiting worker,
 * the fallback reload re-served the OLD precached index.html, and the dismiss guard written before the reload then
 * hid the banner for the rest of the session: stuck on the old version. Now:
 *   - wait for an installing worker to finish (up to 30 s) before deciding;
 *   - a waiting worker: activate it (SKIP_WAITING) and reload, as before;
 *   - no service worker in control: a plain reload already loads the new files from the network;
 *   - a service worker in control but nothing waiting: do NOT reload (it would only show the old copy again) and do
 *     NOT write the dismiss guard; keep the banner up so the next 5-minute / on-focus check can finish the job.
 */
export type ApplyPlan = 'activate-waiting' | 'plain-reload' | 'hard-reset';
/**
 * v1.14.12: workers now activate by themselves (skipWaiting), so a page can be controlled by a worker that ALREADY serves
 * the newer build with nothing waiting: a plain reload then loads it (`activeVersion` = what the active worker answers to
 * GET_VERSION; unknown = the old behaviour).
 */
export function planUpdate(input: { hasWaiting: boolean; controlled: boolean; activeVersion?: string | null; target?: string | null }): ApplyPlan {
  if (input.hasWaiting) return 'activate-waiting';
  if (!input.controlled) return 'plain-reload';
  if (input.activeVersion && input.target && !isNewerVersion(input.target, input.activeVersion)) return 'plain-reload';
  // v1.14.25 (Gabe 22 Nov, LIVE loop "Updating…" -> the same banner): a worker in control that is NOT the newer build and
  // nothing newer waiting = the stuck case. Keeping the banner up looped forever; now the hard reset (no worker, no caches,
  // fresh page from the network) always lands on the published version.
  return 'hard-reset';
}

/** v1.14.25: hard-reset attempts per target version, this tab (sessionStorage); the automatic path stops after 2. */
export const HARD_RESET_KEY = 'mima.update.hardReset';
export const MAX_AUTO_HARD_RESETS = 2;
export function readHardResets(storage: Pick<Storage, 'getItem'> | null | undefined, target: string): number {
  try {
    const r = JSON.parse(storage?.getItem(HARD_RESET_KEY) || 'null') as { target?: string; tries?: number } | null;
    return r && r.target === target && typeof r.tries === 'number' ? r.tries : 0;
  } catch {
    return 0;
  }
}
/** After a load: clear the record once the running version has reached the target (the reset worked). */
export function settleHardResets(storage: Pick<Storage, 'getItem' | 'removeItem'> | null | undefined, running: string): 'none' | 'done' | 'behind' {
  try {
    const r = JSON.parse(storage?.getItem(HARD_RESET_KEY) || 'null') as { target?: string } | null;
    if (!r?.target) return 'none';
    if (!isNewerVersion(r.target, running)) {
      storage?.removeItem(HARD_RESET_KEY);
      return 'done';
    }
    return 'behind';
  } catch {
    return 'none';
  }
}

/**
 * v1.14.25 (Gabe 22 Nov: LIVE stuck on an old cached bundle): the update that cannot loop. Unregisters EVERY service worker
 * of this site, deletes EVERY Cache Storage cache (the app keeps no data there: the offline queue and photos live in
 * IndexedDB, which is untouched), then opens the page again with a cache-busting query. With no worker in control the
 * browser asks the network, and index.html / sw.js / version.json are served no-cache, so it is the published build.
 */
export async function hardReset(opts: {
  target: string;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  getRegistrations?: () => Promise<readonly { unregister: () => Promise<boolean> }[]>;
  cacheKeys?: () => Promise<string[]>;
  deleteCache?: (key: string) => Promise<boolean>;
  navigate: (url: string) => void;
  path?: string;
  now?: number;
}): Promise<{ unregistered: number; cachesDeleted: number; url: string }> {
  const tries = readHardResets(opts.storage, opts.target) + 1;
  try {
    opts.storage?.setItem(HARD_RESET_KEY, JSON.stringify({ target: opts.target, tries }));
  } catch {
    /* sessionStorage can be unavailable */
  }
  let unregistered = 0;
  let cachesDeleted = 0;
  try {
    for (const r of (await opts.getRegistrations?.()) ?? []) if (await r.unregister().catch(() => false)) unregistered++;
  } catch {
    /* no service worker support */
  }
  try {
    for (const k of (await opts.cacheKeys?.()) ?? []) if (await opts.deleteCache?.(k).catch(() => false)) cachesDeleted++;
  } catch {
    /* no Cache Storage */
  }
  const url = `${opts.path || '/'}?v=${encodeURIComponent(opts.target)}&t=${opts.now ?? Date.now()}`;
  opts.navigate(url);
  return { unregistered, cachesDeleted, url };
}

type InstallingWorker = { state: string; addEventListener: (t: 'statechange', h: () => void) => void; removeEventListener?: (t: 'statechange', h: () => void) => void };
/** Resolves once the installing worker is installed (or gave up), or after timeoutMs. */
export function waitForInstalled(worker: InstallingWorker | null | undefined, timeoutMs = 30_000): Promise<void> {
  if (!worker) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      worker.removeEventListener?.('statechange', onChange);
      resolve();
    };
    const onChange = () => {
      if (worker.state !== 'installing') done();
    };
    const timer = setTimeout(done, timeoutMs);
    worker.addEventListener('statechange', onChange);
    if (worker.state !== 'installing') done();
  });
}

export function latestVersionLabel(runningVersion: string): string {
  return `You're on the latest (v${runningVersion})`;
}
