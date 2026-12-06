// v1.10.4 (Gabe, 18 Nov 2026 12:35 PM HST): a big TEST / LIVE badge next to the version, bottom left. It comes from the
// SERVER (GET /api/health -> environment, which the server derives from its Airtable profile AND the base that profile
// is pinned to), never from the hostname. Until the server answers it shows nothing; an answer it can't read shows "?".
// Safari 12 safe: plain fetch + promises, no AbortSignal.timeout, no optional chaining in the output (build target).
import { signal } from '@preact/signals';
import { API_MODE } from '../api';

export type AppEnvironment = 'test' | 'live' | 'unknown';
export const appEnvironment = signal<AppEnvironment | null>(null);

export function parseEnvironment(body: unknown): AppEnvironment {
  const e = body && typeof body === 'object' ? (body as { environment?: unknown }).environment : undefined;
  return e === 'test' || e === 'live' ? e : 'unknown';
}

let started = false;
export function loadEnvironment(fetchFn: typeof fetch = (...a) => fetch(...a), retryMs = 30_000): Promise<void> {
  if (API_MODE !== 'production' && API_MODE !== 'test-proxy') return Promise.resolve();
  started = true;
  return fetchFn('/api/health', { cache: 'no-store', credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((b) => {
      appEnvironment.value = parseEnvironment(b);
    })
    .catch(() => {
      // offline or busy: keep what we had; try again later (never guess from the hostname)
      if (typeof setTimeout === 'function' && retryMs > 0) setTimeout(() => void loadEnvironment(fetchFn, retryMs * 2 > 600_000 ? 600_000 : retryMs * 2), retryMs);
    });
}
export function ensureEnvironmentLoaded() {
  if (!started) void loadEnvironment();
}
