// v1.14.52 (CALAHR round 4, item 1): one gate for every request this device sends to /api/* and /admin-api/*.
// The 23 Nov review saw 429s across the app: opening Check-ins fired ~15 guardian reads at once, Office prefetched
// another ~10, and the beacon reported each failure. The server brakes are per device (200 / min) and per studio
// wifi (400 / min, every iPad shares one IP), and Airtable allows 5 requests a second, so a burst from one screen
// could trip them for everyone. The gate keeps this device well under that:
//   - at most MAX_ACTIVE reads at a time (writes never wait: a coach's tap goes out at once; the roster read goes first);
//   - at most RATE_PER_SEC starts a second after a BURST (a token bucket);
//   - two identical reads in flight at once share one request (dedupe).
// `busy` counts reads that are waiting to retry after a busy answer, so the app can show a quiet "Busy, retrying".
import { signal } from '@preact/signals';

export const GATE = { maxActive: 4, ratePerSec: 3, burst: 12 };
/** v1.14.82 (CALAHR item 4): a read the coach just asked for (opening Student details) goes ahead of background reads. */
const preferred = new Map<string, number>();
export function prefer(prefix: string, ms = 15_000): void {
  preferred.set(prefix, Date.now() + ms);
}
export function isPreferred(path: string, now = Date.now()): boolean {
  for (const [p, until] of preferred) {
    if (until < now) preferred.delete(p);
    else if (path.startsWith(p)) return true;
  }
  return false;
}
/** Reads waiting on a retry after a 429 / 503 (shown as a quiet "Busy, retrying" pill). */
export const busyRetrying = signal(0);

type Job = { run: () => void; write: boolean };
const queue: Job[] = [];
let active = 0;
let tokens = GATE.burst;
let lastRefill = Date.now();
let timer: ReturnType<typeof setTimeout> | null = null;
const inflight = new Map<string, Promise<unknown>>();

function refill(now: number) {
  const add = ((now - lastRefill) / 1000) * GATE.ratePerSec;
  if (add > 0) {
    tokens = Math.min(GATE.burst, tokens + add);
    lastRefill = now;
  }
}

function pump() {
  timer = null;
  const now = Date.now();
  refill(now);
  // v1.14.72 (CALAHR perf 6): a 'high' read (the roster) may use ONE extra slot, so it never waits behind four slow
  // background reads (card rates, retention, status...). Normal reads still stop at maxActive.
  const room = () => active < GATE.maxActive || (queue[0]?.write === true && active < GATE.maxActive + 1);
  while (queue.length && room() && tokens >= 1) {
    tokens -= 1;
    active += 1;
    queue.shift()!.run();
  }
  if (queue.length && room() && !timer) {
    const wait = Math.max(10, Math.ceil(((1 - tokens) / GATE.ratePerSec) * 1000));
    timer = setTimeout(pump, wait);
  }
}

/**
 * Run `fn` when the gate has room. `priority`: 'write' = never waits (marks, saves); 'high' = ahead of other queued reads
 * (the roster); 'normal' = in turn.
 */
export function gated<T>(fn: () => Promise<T>, priority: 'write' | 'high' | 'normal' | boolean = 'normal'): Promise<T> {
  const pr = priority === true ? 'high' : priority === false ? 'normal' : priority;
  if (pr === 'write') {
    try {
      return fn();
    } catch (e) {
      return Promise.reject(e);
    }
  }
  return new Promise<T>((resolve, reject) => {
    const job: Job = {
      write: pr === 'high',
      run: () => {
        let p: Promise<T>;
        try {
          p = fn();
        } catch (e) {
          p = Promise.reject(e);
        }
        p.then(resolve, reject).finally(() => {
          active -= 1;
          pump();
        });
      },
    };
    if (pr === 'high') {
      const firstNormal = queue.findIndex((j) => !j.write);
      if (firstNormal === -1) queue.push(job);
      else queue.splice(firstNormal, 0, job);
    } else queue.push(job);
    pump();
  });
}

/** Identical reads in flight at once share one request. `key` must include everything that changes the answer. */
export function dedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const have = inflight.get(key) as Promise<T> | undefined;
  if (have) return have;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Wait before a retry, counted in `busyRetrying` while it waits. */
export async function busyWait(ms: number): Promise<void> {
  busyRetrying.value = busyRetrying.value + 1;
  try {
    await new Promise((r) => setTimeout(r, ms));
  } finally {
    busyRetrying.value = Math.max(0, busyRetrying.value - 1);
  }
}

/** Tests: start fresh. */
export function resetGateForTests(opts: Partial<typeof GATE> = {}) {
  Object.assign(GATE, { maxActive: 4, ratePerSec: 3, burst: 12 }, opts);
  queue.length = 0;
  active = 0;
  tokens = GATE.burst;
  lastRefill = Date.now();
  if (timer) clearTimeout(timer);
  timer = null;
  inflight.clear();
  busyRetrying.value = 0;
}
export const gateStats = () => ({ active, queued: queue.length, inflight: inflight.size });
