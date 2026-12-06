// Retry with backoff for reads that failed (roster). Pure, so it is easy to test.
// 5 s, 10 s, 20 s, 40 s, 80 s, then every 2 minutes, each with up to 20% jitter so several studio iPads on one wifi
// don't retry in lock-step (the 17 Nov incident's likely cause was a shared-IP rate limit).
export interface BackoffOptions {
  baseMs: number;
  capMs: number;
  jitter: number; // 0..1, fraction of the delay
}

export const ROSTER_BACKOFF: BackoffOptions = { baseMs: 5_000, capMs: 120_000, jitter: 0.2 };

/** Delay before retry number `attempt` (1 = first retry). `rand` is injectable for tests. */
export function backoffDelayMs(attempt: number, opts: BackoffOptions = ROSTER_BACKOFF, rand: () => number = Math.random): number {
  const n = Math.max(1, Math.floor(attempt));
  const raw = Math.min(opts.capMs, opts.baseMs * 2 ** (n - 1));
  const j = raw * opts.jitter * (rand() * 2 - 1);
  return Math.max(opts.baseMs / 2, Math.round(raw + j));
}

/** Which errors are worth retrying automatically: no wifi, rate limits, server/Airtable trouble. Not 4xx/app bugs. */
export function isRetryableLoadError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; status?: number };
  if (e.name === 'NetworkError') return true;
  if (e.name === 'BadResponseError') return true; // v1.10.2: an HTML/empty answer is usually a passing server hiccup
  if (e.name === 'ApiError' && typeof e.status === 'number') return e.status === 429 || e.status === 408 || e.status >= 500;
  return false;
}
