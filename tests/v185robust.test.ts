// v1.8.5 robustness pass (front desk): a hung request becomes a normal "no wifi" retry instead of blocking the queue.
// (Offline taps, double taps, server errors with backoff and an expired session are covered in tests/v151sync.test.ts.)
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '../src/api/contract';
import { HttpProxyAdapter } from '../src/api/http/httpAdapter';

afterEach(() => {
  vi.unstubAllGlobals();
  HttpProxyAdapter.TIMEOUT_MS = 25_000;
});

describe('v1.8.5 hung requests', () => {
  it('a request that never answers gives up and throws NetworkError (so the write stays queued and retries)', async () => {
    vi.stubGlobal('fetch', (_u: string, init: { signal?: AbortSignal }) => new Promise((_res, rej) => init.signal?.addEventListener('abort', () => rej(new Error('aborted')))));
    HttpProxyAdapter.TIMEOUT_MS = 30;
    const http = new HttpProxyAdapter('', 'mima');
    await expect(http.patchAttendance('recDemoRWluMXfUsr', { present: true })).rejects.toBeInstanceOf(NetworkError);
  });

  it('a normal answer is unaffected', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ id: 'recDemoRWluMXfUsr', present: true }), { status: 200 }));
    const http = new HttpProxyAdapter('', 'mima');
    await expect(http.patchAttendance('recDemoRWluMXfUsr', { present: true })).resolves.toMatchObject({ present: true });
  });
});

describe('v1.8.5 approved Add student design', () => {
  it('the stale "Proposal - for Gabe to confirm" pill is gone; new students still default to Make-up (v1.4.3 rule)', () => {
    const src = readFileSync(new URL('../src/ui/AddStudentSheet.tsx', import.meta.url), 'utf8');
    expect(src).not.toMatch(/Proposal — for Gabe to confirm/);
    expect(src).toMatch(/useState<string>\(DETAIL\.MAKE_UP\)/);
  });
});
