/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
// v1.14.43 (CALAHR 23 Nov A/B): busy answers on reads are retried, bare 429/5xx get words, and the studio wifi's shared IP no
// longer trips the per-IP brake while one iPad marks a class. PINs here are random per run (never real values).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api/contract';
import { HttpProxyAdapter } from '../src/api/http/httpAdapter';
// @ts-expect-error plain .mjs server module
import { createIpLimiter, IP_LIMIT, hashPin, loadSecureConfig, createSecureHandler, memoryStore } from '../server/secure.mjs';

afterEach(() => {
  vi.unstubAllGlobals();
  HttpProxyAdapter.BUSY_RETRY_MS = [1_200, 3_000];
});

describe('A: reads retry a busy answer; errors always have words', () => {
  it('a GET answered 429 then 200 succeeds without the screen seeing an error', async () => {
    HttpProxyAdapter.BUSY_RETRY_MS = [1, 1];
    let n = 0;
    vi.stubGlobal('fetch', async () => (++n === 1 ? new Response('{"error":"rate"}', { status: 429, statusText: '' }) : new Response('{"items":[],"publicPath":"/lost","keepDays":60}', { status: 200 })));
    const out = await new HttpProxyAdapter('', 'mima').listLostItems('tok');
    expect(out.items).toEqual([]);
    expect(n).toBe(2);
  });
  it('gives up after two retries and the error says the app is busy (HTTP/2 has no status text)', async () => {
    HttpProxyAdapter.BUSY_RETRY_MS = [1, 1];
    let n = 0;
    vi.stubGlobal('fetch', async () => (n++, new Response('{"error":"rate"}', { status: 429, statusText: '' })));
    const err = await new HttpProxyAdapter('', 'mima').listLostItems('tok').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(n).toBe(3);
    expect(err.message).toMatch(/busy/);
  });
  it('a write (POST) is never retried here', async () => {
    HttpProxyAdapter.BUSY_RETRY_MS = [1, 1];
    let n = 0;
    vi.stubGlobal('fetch', async () => (n++, new Response('{}', { status: 429, statusText: '' })));
    await new HttpProxyAdapter('', 'mima').setLostStatus('lf_x', 'donated', null, 'tok').catch(() => null);
    expect(n).toBe(1);
  });
  it('a lockout 429 is not retried (the wait is real)', async () => {
    HttpProxyAdapter.BUSY_RETRY_MS = [1, 1];
    let n = 0;
    vi.stubGlobal('fetch', async () => (n++, new Response('{"error":"locked_out","message":"Too many wrong tries"}', { status: 429 })));
    await new HttpProxyAdapter('', 'mima').listLostItems('tok').catch(() => null);
    expect(n).toBe(1);
  });
});

describe('B: the studio wifi does not hit the request brake', () => {
  it('limits: 400/min per IP, 200/min per device; PIN tries unchanged', () => {
    expect(IP_LIMIT.perMinute).toBe(400);
    expect(IP_LIMIT.perDevicePerMinute).toBe(200);
    expect(IP_LIMIT.authPerMinute).toBe(40);
    const allow = createIpLimiter({ now: () => 1 });
    let ok = 0;
    for (let i = 0; i < 450; i++) if (allow('all:1.2.3.4')) ok++;
    expect(ok).toBe(400);
  });
  it('one iPad doing 150 requests in a minute is fine; two iPads at 150 each on the same wifi are fine', async () => {
    const pin = String(1000 + Math.floor(Math.random() * 9000));
    const cfg = loadSecureConfig({ AIRTABLE_PAT: 'patFAKEunitTestAB.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin(pin), MIMA_COACH_PIN_HASH: hashPin(pin + '7'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production' });
    const h = createSecureHandler(cfg, { store: memoryStore(), now: () => 1_000_000, log: () => {} });
    const hit = async (dev: string) => (await h(new Request('http://x.test/api/health', { headers: { Origin: 'http://x.test', 'X-Mima-Device': dev } }), { ip: '9.9.9.9' })).status;
    const statuses: number[] = [];
    for (let i = 0; i < 150; i++) statuses.push(await hit('ipadoneipadone0001'), await hit('ipadtwoipadtwo0002'));
    expect(statuses.filter((s) => s === 429)).toHaveLength(0);
    // one device alone flooding is still braked
    let last = 0;
    for (let i = 0; i < 60; i++) last = await hit('ipadoneipadone0001');
    expect(last).toBe(429);
  });
});
