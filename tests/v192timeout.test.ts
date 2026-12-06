/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
// v1.9.2: a request that times out is "the server took too long", not "No wifi". It is still a NetworkError, so the
// queue and the roster retry treat it exactly as before (backoff, writes stay queued).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '../src/api/contract';
import { HttpProxyAdapter } from '../src/api/http/httpAdapter';
import { rosterLoadMessage } from '../src/state/store';
import { isRetryableLoadError } from '../src/platform/backoff';

afterEach(() => {
  vi.unstubAllGlobals();
  HttpProxyAdapter.TIMEOUT_MS = 25_000;
});

describe('v1.9.2 timeout vs no wifi', () => {
  it('our timeout -> NetworkError with timedOut=true; a failed fetch -> timedOut=false', async () => {
    vi.stubGlobal('fetch', (_u: string, init: { signal?: AbortSignal }) => new Promise((_r, rej) => init.signal?.addEventListener('abort', () => rej(new Error('aborted')))));
    HttpProxyAdapter.TIMEOUT_MS = 30;
    const err = await new HttpProxyAdapter('', 'mima').getRoster('2026-11-18').catch((e) => e);
    expect(err).toBeInstanceOf(NetworkError);
    expect(err.timedOut).toBe(true);
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Load failed');
    });
    const off = await new HttpProxyAdapter('', 'mima').getRoster('2026-11-18').catch((e) => e);
    expect(off).toBeInstanceOf(NetworkError);
    expect(off.timedOut).toBe(false);
  });
  it('messages: timeout does not say No wifi; real offline still does; both still retry', () => {
    const t = new NetworkError('Request timed out', true);
    expect(rosterLoadMessage(t)).toMatch(/took too long/);
    expect(rosterLoadMessage(t)).not.toMatch(/wifi/i);
    expect(rosterLoadMessage(new NetworkError())).toMatch(/^No wifi/);
    expect(rosterLoadMessage(new ApiError(503, 'unavailable', 'x'))).toMatch(/503/);
    expect(isRetryableLoadError(t)).toBe(true);
    expect(isRetryableLoadError(new NetworkError())).toBe(true);
  });
  it('the roster banner reason for a timeout is "server / timeout" (store.ts), not "offline"', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/state/store.ts', 'utf8');
    expect(src).toMatch(/err instanceof NetworkError && err\.timedOut \? \{ reason: 'server' as const, code: 'timeout' \}/);
  });
});
