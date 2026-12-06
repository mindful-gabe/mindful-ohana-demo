// Platform reliability: older iPad Safari. The build targets Safari 15 for SYNTAX (vite.config.ts build.target), but
// browser APIs are not polyfilled, so this checks the ones the app leans on and reports what an iPad is missing.
// Nothing here changes behaviour on a current iPad; on an old one the error beacon tells us exactly what failed.
export interface CompatReport {
  ok: boolean;
  /** Missing features that stop the app working properly. */
  missing: string[];
  /** Missing features the app works around (fallbacks exist). */
  degraded: string[];
}

type G = typeof globalThis & Record<string, unknown>;

export function checkCompat(g: G = globalThis as G): CompatReport {
  const missing: string[] = [];
  const degraded: string[] = [];
  const nav = (g.navigator ?? {}) as Navigator & Record<string, unknown>;
  if (typeof g.Promise !== 'function') missing.push('Promise');
  if (typeof g.fetch !== 'function') missing.push('fetch');
  if (typeof g.Intl === 'undefined' || typeof (g.Intl as typeof Intl).DateTimeFormat !== 'function') missing.push('Intl.DateTimeFormat');
  else {
    try {
      new (g.Intl as typeof Intl).DateTimeFormat('en-US', { timeZone: 'Pacific/Honolulu' }).format(0);
    } catch {
      missing.push('Intl time zones');
    }
  }
  if (!g.crypto || !(g.crypto as Crypto).subtle) degraded.push('crypto.subtle');
  if (typeof g.indexedDB === 'undefined') degraded.push('IndexedDB (using localStorage)');
  try {
    const s = g.localStorage as Storage | undefined;
    if (!s) degraded.push('localStorage');
    else {
      s.setItem('mima.compat.probe', '1');
      s.removeItem('mima.compat.probe');
    }
  } catch {
    degraded.push('localStorage (blocked or full)');
  }
  if (!('serviceWorker' in nav)) degraded.push('service worker (no offline app shell)');
  if (!nav.locks) degraded.push('Web Locks (using a storage lease)');
  if (typeof g.AbortController !== 'function') degraded.push('AbortController');
  const css = g.CSS as { supports?: (p: string, v?: string) => boolean } | undefined;
  if (css?.supports) {
    if (!css.supports('aspect-ratio', '1 / 1')) degraded.push('CSS aspect-ratio (photo sizes)');
    if (!css.supports('inset', '0')) degraded.push('CSS inset (overlays)');
    if (!css.supports('selector(:has(a))')) degraded.push('CSS :has (cosmetic)');
    if (!css.supports('container-type', 'inline-size')) degraded.push('CSS container queries (cosmetic)');
  }
  return { ok: missing.length === 0, missing, degraded };
}
