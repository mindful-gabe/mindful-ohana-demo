// Gabe 23 Nov 2026 (6:45 AM, "on test it won't even log in"): the TEST deploy finished at 6:44:57 AM and Gabe opened the
// app 10 seconds later. The service worker activates a new build at once (skipWaiting) and deletes the old build's files,
// so a page still running the old build can ask for a file that no longer exists (Admin is loaded on demand). Before this,
// Netlify answered that request with index.html, the import failed and the screen did nothing. Now a missing build file is
// a real 404 (netlify.toml) and the app reloads itself ONCE onto the new build. A second failure within a minute shows
// the normal error instead of looping.

const KEY = 'mima-stale-chunk-reload';
const WINDOW_MS = 60_000;

/** True for the errors browsers give when a lazily loaded build file is missing (Chrome, Safari, Firefox). */
export function isStaleChunkError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError|Expected a JavaScript(-or-Wasm)? module script/i.test(msg);
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
type NameHolder = { name: string };

// Gemini review of v1.14.41 (H2): in Private Browsing (or with storage blocked / full) the "already reloaded" marker could
// not be saved, so a page that kept failing would reload for ever. The marker now falls back to window.name (it survives
// a reload of the same tab); if neither can be written the app does NOT reload and shows the normal error instead.
// It also never reloads while marks are waiting to sync or being sent (the queue is saved on the iPad, but we never
// reload with work outstanding, same rule as updateGuard.ts).
const NAME_PREFIX = 'mima-stale-chunk-reload:';

let unsyncedWork: () => boolean = () => false;
/** The store registers "are any marks queued or being sent?" (src/state/store.ts startApp). */
export function setStaleReloadBlocker(fn: () => boolean) {
  unsyncedWork = fn;
}

function defaultStorage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}
function defaultNameHolder(): NameHolder | null {
  try {
    return typeof window !== 'undefined' ? window : null;
  } catch {
    return null;
  }
}
function readMarker(storage: Storage | null, holder: NameHolder | null): number {
  let fromStorage = 0;
  try {
    fromStorage = Number(storage?.getItem(KEY) ?? 0) || 0;
  } catch {
    fromStorage = 0;
  }
  let fromName = 0;
  try {
    const n = holder?.name ?? '';
    if (n.startsWith(NAME_PREFIX)) fromName = Number(n.slice(NAME_PREFIX.length)) || 0;
  } catch {
    fromName = 0;
  }
  return Math.max(fromStorage, fromName);
}
/** True when at least one place now holds the marker (checked by reading it back). */
function writeMarker(storage: Storage | null, holder: NameHolder | null, now: number): boolean {
  let ok = false;
  try {
    storage?.setItem(KEY, String(now));
    ok = Number(storage?.getItem(KEY) ?? 0) === now;
  } catch {
    /* private mode / blocked storage */
  }
  try {
    if (holder && (!holder.name || holder.name.startsWith(NAME_PREFIX))) {
      holder.name = NAME_PREFIX + String(now);
      ok = ok || holder.name === NAME_PREFIX + String(now);
    }
  } catch {
    /* ignore */
  }
  return ok;
}

export interface StaleReloadOptions {
  storage?: Storage | null;
  nameHolder?: NameHolder | null;
  now?: number;
  reload?: () => void;
  hasUnsyncedWork?: () => boolean;
}

/**
 * Reload once onto the newest build. Returns false (no reload) when it already reloaded in the last minute, when the
 * "reloaded" marker cannot be saved anywhere (so it could loop), or when marks are still waiting to sync.
 */
export function reloadForStaleChunk(opts: StaleReloadOptions = {}): boolean {
  const storage = opts.storage !== undefined ? opts.storage : defaultStorage();
  const holder = opts.nameHolder !== undefined ? opts.nameHolder : defaultNameHolder();
  const now = opts.now ?? Date.now();
  let busy = true;
  try {
    busy = (opts.hasUnsyncedWork ?? unsyncedWork)();
  } catch {
    busy = true; // unsure: don't reload
  }
  if (busy) return false;
  const last = readMarker(storage, holder);
  if (last && now - last < WINDOW_MS) return false;
  if (!writeMarker(storage, holder, now)) return false;
  try {
    globalThis.dispatchEvent?.(new Event('mima:before-reload')); // v1.14.52: Coach Mode comes back after the reload
  } catch {
    /* no window */
  }
  (opts.reload ?? (() => globalThis.location?.reload()))();
  return true;
}

/** Vite fires vite:preloadError when a lazy import's files are missing: reload once instead of failing silently.
 *  The optional screenshot library (Feedback) is skipped: a missing copy of it is not worth a reload. */
export function installStaleChunkReload(target: Pick<Window, 'addEventListener'> | undefined = typeof window !== 'undefined' ? window : undefined) {
  target?.addEventListener('vite:preloadError', (event: Event) => {
    const payload = (event as Event & { payload?: unknown }).payload;
    const msg = payload instanceof Error ? payload.message : String(payload ?? '');
    if (/html2canvas/i.test(msg)) return;
    if (reloadForStaleChunk()) event.preventDefault();
  });
}
