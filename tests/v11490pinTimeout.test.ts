/** @vitest-environment happy-dom */
// v1.14.90 (CALAHR item 12: the first PIN showed "Checking…" for ~40 s, then "No wifi"; a retry worked). A PIN check gives up after
// 12 s (was 25 s) and is sent once more right away; only a timeout is retried (a wrong PIN answers at once and is never re-sent);
// a timeout says the server was slow, not "No wifi". No network: fetch is a stub.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpProxyAdapter } from '../src/api/http/httpAdapter';
import { api, NetworkError } from '../src/api';
import { signInCoach } from '../src/state/coachLogin';

const login = { token: 'device-fixture', role: 'device', gymId: 'mima', expiresAt: Date.now() + 3600_000, coach: { token: 'c', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 },
  personal: { token: 'p', expiresAt: Date.now() + 600_000, reviewer: { key: 'milo', label: 'Milo', first: 'Milo', title: 'Coach', head: false } }, defaultPin: false, suggestChange: false };
const hang = (init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
const saved = HttpProxyAdapter.PIN_TIMEOUT_MS;
afterEach(() => { HttpProxyAdapter.PIN_TIMEOUT_MS = saved; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('item 12: the PIN check never hangs', () => {
  it('a PIN check with no answer in time is sent once more and then succeeds', async () => {
    HttpProxyAdapter.PIN_TIMEOUT_MS = 30;
    const fetchStub = vi.fn().mockImplementationOnce((_u: string, init?: RequestInit) => hang(init)).mockResolvedValueOnce(new Response(JSON.stringify(login), { status: 200 }));
    vi.stubGlobal('fetch', fetchStub);
    const a = new HttpProxyAdapter('', 'mima');
    const out = await a.coachLogin('milo', '5917');
    expect(out.token).toBe('device-fixture');
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });
  it('a wrong PIN answers at once and is never re-sent (no extra failed try counted)', async () => {
    const fetchStub = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'bad_pin', message: "That passcode isn't right." }), { status: 401 }));
    vi.stubGlobal('fetch', fetchStub);
    await expect(new HttpProxyAdapter('', 'mima').coachLogin('milo', '0000')).rejects.toMatchObject({ status: 401 });
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });
  it('the PIN checks have their own shorter timeout; other writes are not retried', () => {
    expect(HttpProxyAdapter.PIN_TIMEOUT_MS).toBeLessThan(HttpProxyAdapter.TIMEOUT_MS);
    for (const p of ['/api/auth', '/api/auth/coach', '/api/review/auth']) expect(HttpProxyAdapter.isPinCheck(p)).toBe(true);
    for (const p of ['/api/attendance/recX', '/api/auth/coach-pin', '/api/sms/send']) expect(HttpProxyAdapter.isPinCheck(p)).toBe(false);
  });
  it('a timeout says the server was slow, not "No wifi"', async () => {
    vi.spyOn(api, 'coachLogin').mockRejectedValue(new NetworkError('Request timed out', true));
    const r = await signInCoach('milo', '5917');
    expect(r.message).toMatch(/took too long to answer/);
    expect(r.message).not.toMatch(/No wifi/);
  });
});
