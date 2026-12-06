// v1.14.38 (review R10): LIVE did not keep lockouts or in-app PIN changes. The code part of the cause: when Netlify Blobs failed,
// the store quietly fell back to ONE function instance's memory, with no log and no sign anywhere. Now every fallback is recorded
// (error class only, never a value), logged once, and /api/health shows it; ?deep=1 writes then reads one key in Blobs itself.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { blobsErrorName, blobsStore, memoryFallbackStore, hashPin, loadSecureConfig, createSecureHandler } from '../server/secure.mjs';

const rnd = () => String(10000 + Math.floor(Math.random() * 89999)); // throwaway PINs, random per run
class BlobsConsistencyError extends Error {
  constructor() {
    super("Netlify Blobs has failed to perform a read using strong consistency because the environment has not been configured with a 'uncachedEdgeURL' property");
    this.name = 'BlobsConsistencyError';
  }
}
const failing = () => ({
  get: async () => { throw new BlobsConsistencyError(); },
  setJSON: async () => { throw new BlobsConsistencyError(); },
  delete: async () => undefined,
});
const working = () => {
  const m = new Map<string, unknown>();
  return { get: async (k: string) => m.get(k) ?? null, setJSON: async (k: string, v: unknown) => void m.set(k, v), delete: async (k: string) => void m.delete(k) };
};

describe('R10: a Blobs failure is no longer silent', () => {
  it('the error name (and HTTP status) only, never a value', () => {
    expect(blobsErrorName(new BlobsConsistencyError())).toBe('BlobsConsistencyError');
    expect(blobsErrorName(Object.assign(new Error('internal error (401 status code)'), { name: 'BlobsInternalError' }))).toBe('BlobsInternalError 401');
  });
  it('a failing store still answers (memory), but says so, once, and the probe reports the class', async () => {
    const logs: string[] = [];
    const s = blobsStore(() => failing(), { log: (m: string) => logs.push(m) });
    await s.set('ip-x', { fails: [1] });
    expect(await s.get('ip-x')).toEqual({ fails: [1] }); // memory copy keeps sign-in working
    await s.get('ip-x');
    expect(s.state).toMatchObject({ kind: 'blobs', lastError: 'BlobsConsistencyError' });
    expect(logs).toEqual([
      "store fallback: Blobs write failed (BlobsConsistencyError); using this instance's memory",
      "store fallback: Blobs read failed (BlobsConsistencyError); using this instance's memory",
    ]);
    expect(await s.probe()).toBe('BlobsConsistencyError');
  });
  it('a working store: probe ok, no fallback', async () => {
    const s = blobsStore(() => working());
    expect(await s.probe()).toBe('ok');
    expect(s.state.lastError).toBeNull();
  });
  it('/api/health shows it (and ?deep=1 probes Blobs)', async () => {
    const env = { AIRTABLE_PAT: 'patFAKEstore.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin(rnd()), MIMA_COACH_PIN_HASH: hashPin(rnd()), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production' };
    const cfg = loadSecureConfig(env);
    const store = blobsStore(() => failing());
    await store.get('x');
    const h = createSecureHandler(cfg, { store, client: { fields: cfg.fields, recordExists: async () => false } as never });
    const res = await h(new Request('http://x.test/api/health', { headers: { Origin: 'http://x.test' } }), { ip: '1.1.1.1' });
    const body = await res.json();
    expect(body.checks.store).toBe('falling back (BlobsConsistencyError)');
    const deep = await (await h(new Request('http://x.test/api/health?deep=1', { headers: { Origin: 'http://x.test' } }), { ip: '1.1.1.1' })).json();
    expect(deep.checks.storeProbe).toBe('BlobsConsistencyError');
    const mem = memoryFallbackStore('MissingBlobsEnvironmentError');
    const h2 = createSecureHandler(cfg, { store: mem, client: { fields: cfg.fields } as never });
    expect((await (await h2(new Request('http://x.test/api/health', { headers: { Origin: 'http://x.test' } }), { ip: '1.1.1.1' })).json()).checks.store).toBe('memory (MissingBlobsEnvironmentError)');
  });
});
