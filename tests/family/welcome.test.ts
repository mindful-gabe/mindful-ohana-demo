// Mindful Ohana — First-run guardian welcome server tests (FAMILY_FLAG_WELCOME).
// Verifies TEST-on / LIVE-off defaults, auth/method/payload validation, per-family isolation,
// pure state transitions, zero PII in storage/responses/logs, and zero Airtable reads/writes.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig, publicConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { applyWelcomeAction, blobsWelcomeStore, isDeployedNetlify, memoryWelcomeStore, normalizeWelcomeState, welcomeStoreFor } from '../../server/family/welcome.mjs';
// @ts-expect-error plain .mjs Netlify function module
import { createNetlifyFamilyHandler } from '../../netlify/functions/family.mjs';

const SECRET = 'w'.repeat(48);
const NOW = Date.parse('2026-11-28T18:00:00Z'); // 8:00 AM HST
const TODAY = '2026-11-28';

function setup(env: Record<string, string> = {}, store?: unknown) {
  const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET, ...env });
  const logs: string[] = [];
  const welcomeKeys: string[] = [];
  const inner = memoryWelcomeStore();
  const welcome = store ?? {
    get: (k: string) => inner.get(k),
    put: async (k: string, v: unknown) => {
      welcomeKeys.push(k);
      return inner.put(k, v);
    },
  };
  const dir = memoryDirectory(familyFixture(TODAY));
  let dirCalls = 0;
  const wrappedDir = {
    ...dir,
    loadFamily: (...args: unknown[]) => {
      dirCalls++;
      return dir.loadFamily(...args);
    },
    listClasses: (...args: unknown[]) => {
      dirCalls++;
      return dir.listClasses(...args);
    },
  };
  const h = createFamilyHandler(cfg, {
    directory: wrappedDir,
    otp: createFakeOtp({ code: '246810' }),
    requests: memoryRequestStore(),
    welcome,
    now: () => NOW,
    log: (line: string) => logs.push(line),
  });

  const cookies = new Map<string, string>();
  async function call(method: string, path: string, body?: unknown, who = 'leilani') {
    const cookie = cookies.get(who) || '';
    const res = await h(
      new Request(`https://ohana.example.invalid${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(cookie ? { cookie } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      { ip: '203.0.113.55' },
    );
    const sc = res.headers.get('set-cookie');
    if (sc && who) cookies.set(who, sc.split(';')[0]);
    return { status: res.status, body: await res.json() };
  }

  async function signIn(phone: string, who: string) {
    await call('POST', '/family-api/auth/phone/start', { phone }, who);
    const r = await call('POST', '/family-api/auth/phone/verify', { phone, code: '246810' }, who);
    expect(r.status).toBe(200);
  }

  return { cfg, call, signIn, logs, welcomeKeys, getDirCalls: () => dirCalls };
}

describe('FAMILY_FLAG_WELCOME gating & defaults', () => {
  it('defaults ON in TEST, OFF in LIVE/production and local dev, and respects explicit overrides', () => {
    const testCfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET });
    expect(testCfg.flags.welcome).toBe(true);
    expect(publicConfig(testCfg).flags.welcome).toBe(true);

    const airtableTestCfg = loadFamilyConfig({ AIRTABLE_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET });
    expect(airtableTestCfg.flags.welcome).toBe(true);

    const prodCfg = loadFamilyConfig({ FAMILY_PROFILE: 'production' });
    expect(prodCfg.flags.welcome).toBe(false);

    const prodExplicitOn = loadFamilyConfig({
      FAMILY_PROFILE: 'production',
      FAMILY_ENABLED: '1',
      FAMILY_FLAG_WELCOME: '1',
      FAMILY_SESSION_SECRET: SECRET,
      FAMILY_DIRECTORY: 'airtable',
      FAMILY_AIRTABLE_BASE_ID: LIVE_BASE_ID,
      FAMILY_AIRTABLE_PAT: 'patFAKEwelcome.' + 'a'.repeat(40),
      FAMILY_OTP_PROVIDER: 'none',
    });
    expect(prodExplicitOn.flags.welcome).toBe(true);

    const devCfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET });
    expect(devCfg.flags.welcome).toBe(false);

    expect(loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_FLAG_WELCOME: '0', FAMILY_SESSION_SECRET: SECRET }).flags.welcome).toBe(false);
    expect(loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_ENABLED: '1', MIMA_FLAG_DEFAULTS: '0', FAMILY_SESSION_SECRET: SECRET }).flags.welcome).toBe(false);
  });

  it('answers 404 on GET and POST /family-api/welcome when flag is OFF', async () => {
    const s = setup({ FAMILY_FLAG_WELCOME: '0' });
    expect((await s.call('GET', '/family-api/welcome', undefined, 'anon')).status).toBe(404);
    await s.signIn('808-555-0142', 'leilani');
    const g = await s.call('GET', '/family-api/welcome', undefined, 'leilani');
    expect(g.status).toBe(404);
    expect(g.body.error).toBe('not_enabled');
    const p = await s.call('POST', '/family-api/welcome', { action: 'complete' }, 'leilani');
    expect(p.status).toBe(404);
    expect(p.body.error).toBe('not_enabled');
  });

  it('Netlify function handler wires welcome on TEST and answers 404 on production', async () => {
    const prodFn = await createNetlifyFamilyHandler({ FAMILY_PROFILE: 'production' });
    expect((await prodFn(new Request('https://ohana.example.invalid/family-api/welcome'), { ip: '203.0.113.1' })).status).toBe(404);

    const testFn = await createNetlifyFamilyHandler({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET });
    // Signed out on TEST -> 401 (route is active)
    expect((await testFn(new Request('https://ohana.example.invalid/family-api/welcome'), { ip: '203.0.113.1' })).status).toBe(401);
  });
});

describe('GET / POST /family-api/welcome auth, validation, state machine & privacy', () => {
  it('enforces auth (401), HTTP methods (405), and strict payload validation (400)', async () => {
    const s = setup();
    expect((await s.call('GET', '/family-api/welcome', undefined, 'anon')).status).toBe(401);
    expect((await s.call('POST', '/family-api/welcome', { action: 'dismiss' }, 'anon')).status).toBe(401);

    await s.signIn('808-555-0142', 'leilani');
    expect((await s.call('PUT', '/family-api/welcome', { action: 'dismiss' }, 'leilani')).status).toBe(405);
    expect((await s.call('DELETE', '/family-api/welcome', undefined, 'leilani')).status).toBe(405);
    expect((await s.call('PATCH', '/family-api/welcome', undefined, 'leilani')).status).toBe(405);

    // Unknown fields rejected
    expect((await s.call('POST', '/family-api/welcome', { action: 'complete', extra: 'nope' }, 'leilani')).status).toBe(400);
    // Invalid action rejected
    expect((await s.call('POST', '/family-api/welcome', { action: 'reset' }, 'leilani')).status).toBe(400);
    // Missing or invalid step rejected
    expect((await s.call('POST', '/family-api/welcome', { action: 'step' }, 'leilani')).status).toBe(400);
    expect((await s.call('POST', '/family-api/welcome', { action: 'step', step: 'billing' }, 'leilani')).status).toBe(400);
    expect((await s.call('POST', '/family-api/welcome', { action: 'complete', step: 'bogus' }, 'leilani')).status).toBe(400);
  });

  it('tracks per-family progress, isolates families, never touches directory/Airtable, and logs zero PII', async () => {
    const s = setup();
    await s.signIn('808-555-0142', 'leilani');
    await s.signIn('808-555-0199', 'noa');
    const dirCallsBefore = s.getDirCalls();

    // Both families start pending
    const l0 = await s.call('GET', '/family-api/welcome', undefined, 'leilani');
    expect(l0.status).toBe(200);
    expect(l0.body).toEqual({
      version: 1,
      rev: 0,
      status: 'pending',
      completedAt: null,
      dismissedAt: null,
      stepsSeen: [],
      replayCount: 0,
    });

    // Leilani records steps and completes
    const l1 = await s.call('POST', '/family-api/welcome', { action: 'step', step: 'keiki' }, 'leilani');
    expect(l1.status).toBe(200);
    expect(l1.body.status).toBe('pending');
    expect(l1.body.stepsSeen).toEqual(['keiki']);

    const l2 = await s.call('POST', '/family-api/welcome', { action: 'step', step: 'tour' }, 'leilani');
    expect(l2.body.stepsSeen).toEqual(['keiki', 'tour']);

    const lDone = await s.call('POST', '/family-api/welcome', { action: 'complete', step: 'privacy' }, 'leilani');
    expect(lDone.status).toBe(200);
    expect(lDone.body.status).toBe('completed');
    expect(lDone.body.completedAt).toBe('2026-11-28T18:00:00.000Z');
    expect(lDone.body.stepsSeen).toEqual(['keiki', 'tour', 'privacy']);

    // Dismissing after completion never downgrades status
    const lAfterDismiss = await s.call('POST', '/family-api/welcome', { action: 'dismiss' }, 'leilani');
    expect(lAfterDismiss.body.status).toBe('completed');

    // Replaying increments replayCount and preserves completed status
    const lReplay = await s.call('POST', '/family-api/welcome', { action: 'replay' }, 'leilani');
    expect(lReplay.body.status).toBe('completed');
    expect(lReplay.body.replayCount).toBe(1);

    // Second family (Noa's family) is completely unaffected — still pending
    const n0 = await s.call('GET', '/family-api/welcome', undefined, 'noa');
    expect(n0.body.status).toBe('pending');
    expect(n0.body.stepsSeen).toEqual([]);

    // Second family dismisses
    const nDismiss = await s.call('POST', '/family-api/welcome', { action: 'dismiss' }, 'noa');
    expect(nDismiss.body.status).toBe('dismissed');
    expect(nDismiss.body.dismissedAt).toBe('2026-11-28T18:00:00.000Z');

    // Welcome endpoints never called directory / Airtable
    expect(s.getDirCalls()).toBe(dirCallsBefore);

    // Zero PII in responses, stored keys, or logs
    const dump = JSON.stringify({ l0, lDone, nDismiss, keys: s.welcomeKeys, logs: s.logs });
    expect(dump).not.toMatch(/Leilani|Mia|Kai|Meadow|Noa|Silva|555-0142|555-0199|example\.com|recDemoGRD|recDemoSTU/);
  });

  it('pure normalizeWelcomeState and applyWelcomeAction stay deterministic and safe', () => {
    expect(normalizeWelcomeState(null)).toEqual({
      version: 1,
      rev: 0,
      status: 'pending',
      completedAt: null,
      dismissedAt: null,
      stepsSeen: [],
      replayCount: 0,
    });
    const completed = applyWelcomeAction(null, { action: 'complete' }, '2026-11-28T18:00:00.000Z');
    expect(completed.status).toBe('completed');
    expect(completed.stepsSeen).toEqual(['keiki', 'tour', 'privacy']);
    const dismissedThenCompleted = applyWelcomeAction(
      applyWelcomeAction(null, { action: 'dismiss' }, '2026-11-28T18:00:00.000Z'),
      { action: 'complete', step: 'privacy' },
      '2026-11-28T18:05:00.000Z',
    );
    expect(dismissedThenCompleted.status).toBe('completed');
    expect(dismissedThenCompleted.completedAt).toBe('2026-11-28T18:05:00.000Z');
    expect(dismissedThenCompleted.dismissedAt).toBe('2026-11-28T18:00:00.000Z');
  });
});

// Pre-merge review (High): concurrent welcome actions must not undo completion/dismissal or lose progress.
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** get/put store (no update()) whose writes can be held, to replay the reviewed race: step reads, complete runs, step writes. */
function heldWriteStore() {
  const inner = memoryWelcomeStore();
  const held: (() => void)[] = [];
  let holdNext = false;
  return {
    holdNextWrite() { holdNext = true; },
    release() { held.splice(0).forEach((go) => go()); },
    pending: () => held.length,
    raw: inner,
    get: (k: string) => inner.get(k),
    async put(k: string, v: unknown) {
      if (holdNext) {
        holdNext = false;
        await new Promise<void>((go) => held.push(go));
      }
      return inner.put(k, v);
    },
  };
}

/** A fake Netlify Blobs backend with etags and onlyIfMatch / onlyIfNew, shared by several "instances". */
function fakeBlobsBackend() {
  const data = new Map<string, { value: string; etag: string }>();
  let n = 0;
  let readDelay = 0;
  const getStore = () => ({
    async get(key: string) { const e = data.get(key); return e ? JSON.parse(e.value) : null; },
    async getWithMetadata(key: string) {
      const e = data.get(key);
      const snap = e ? { data: JSON.parse(e.value), etag: e.etag, metadata: {} } : null;
      if (readDelay) await tick(readDelay);
      return snap;
    },
    async setJSON(key: string, value: unknown, opts: { onlyIfMatch?: string; onlyIfNew?: boolean } = {}) {
      const e = data.get(key);
      if (opts.onlyIfNew && e) return { modified: false };
      if (opts.onlyIfMatch && (!e || e.etag !== opts.onlyIfMatch)) return { modified: false };
      const etag = `"e${++n}"`;
      data.set(key, { value: JSON.stringify(value), etag });
      return { modified: true, etag };
    },
  });
  return { getStore, data, slowReads(ms: number) { readDelay = ms; } };
}

describe('welcome updates are atomic and never downgrade (pre-merge review)', () => {
  it('a delayed step write can no longer persist pending after complete (the reviewed reproduction)', async () => {
    const store = heldWriteStore();
    const s = setup({}, store);
    await s.signIn('808-555-0142', 'leilani');
    store.holdNextWrite();
    const step = s.call('POST', '/family-api/welcome', { action: 'step', step: 'tour' }, 'leilani');
    await tick(5);
    expect(store.pending()).toBe(1); // the step write is held mid-flight
    const complete = s.call('POST', '/family-api/welcome', { action: 'complete', step: 'privacy' }, 'leilani');
    await tick(5);
    store.release();
    const [stepRes, completeRes] = await Promise.all([step, complete]);
    expect(stepRes.body.status).toBe('pending');
    expect(completeRes.body.status).toBe('completed');
    expect(completeRes.body.rev).toBeGreaterThan(stepRes.body.rev);
    const after = await s.call('GET', '/family-api/welcome', undefined, 'leilani');
    expect(after.body.status).toBe('completed');
    expect(after.body.stepsSeen).toEqual(['tour', 'privacy']);
  });

  it('two concurrent requests (step + complete, step + dismiss) keep the terminal state and every step', async () => {
    for (const terminal of ['complete', 'dismiss'] as const) {
      const s = setup();
      await s.signIn('808-555-0142', 'leilani');
      const results = await Promise.all([
        s.call('POST', '/family-api/welcome', { action: 'step', step: 'keiki' }, 'leilani'),
        s.call('POST', '/family-api/welcome', { action: terminal }, 'leilani'),
        s.call('POST', '/family-api/welcome', { action: 'step', step: 'tour' }, 'leilani'),
        s.call('POST', '/family-api/welcome', { action: 'replay' }, 'leilani'),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      const after = (await s.call('GET', '/family-api/welcome', undefined, 'leilani')).body;
      expect(after.status).toBe(terminal === 'complete' ? 'completed' : 'dismissed');
      expect(after.stepsSeen).toEqual(expect.arrayContaining(['keiki', 'tour']));
      expect(after.replayCount).toBe(1);
      expect(after.rev).toBe(4);
      expect(new Set(results.map((r) => r.body.rev)).size).toBe(4); // each reply carries its own revision
    }
  });

  it('two Blobs "instances" racing on one family use conditional writes: nothing overwrites a newer state', async () => {
    const backend = fakeBlobsBackend();
    const a = blobsWelcomeStore(backend.getStore, 'mima');
    const b = blobsWelcomeStore(backend.getStore, 'mima'); // separate in-process queues, like two function instances
    const step = (cur: unknown) => ({ ...applyWelcomeAction(cur, { action: 'step', step: 'keiki' }, 'T1'), rev: normalizeWelcomeState(cur).rev + 1 });
    const done = (cur: unknown) => ({ ...applyWelcomeAction(cur, { action: 'complete' }, 'T2'), rev: normalizeWelcomeState(cur).rev + 1 });
    backend.slowReads(5); // both read the same etag first, so one CAS write must conflict and retry
    await Promise.all([a.update('fam', step), b.update('fam', done)]);
    const stored = normalizeWelcomeState(await a.get('fam'));
    expect(stored.status).toBe('completed');
    expect(stored.rev).toBe(2);
    expect(stored.stepsSeen).toContain('keiki');
    // A late step after completion still can't downgrade it.
    await a.update('fam', step);
    expect(normalizeWelcomeState(await b.get('fam'))).toMatchObject({ status: 'completed', rev: 3 });
  });
});

/**
 * A fake Netlify Blobs backend whose default (eventually consistent) reads stay stale: they return the value from
 * before the latest write. Strong reads see the latest value, or throw when `strongFails` is set.
 */
function staleBlobsBackend() {
  const data = new Map<string, { value: string; etag: string; previous: string | null }>();
  let n = 0;
  const reads = { strong: 0, default: 0 };
  let strongFails = false;
  const read = (key: string, consistency?: string) => {
    if (consistency === 'strong') {
      reads.strong++;
      if (strongFails) throw Object.assign(new Error('strong read unavailable'), { name: 'BlobsConsistencyError' });
      const e = data.get(key);
      return e ? { data: JSON.parse(e.value), etag: e.etag } : null;
    }
    reads.default++;
    const e = data.get(key);
    return e?.previous ? { data: JSON.parse(e.previous), etag: `"stale-${e.etag}"` } : null;
  };
  const getStore = () => ({
    async get(key: string, opts: { consistency?: string } = {}) { return read(key, opts.consistency)?.data ?? null; },
    async getWithMetadata(key: string, opts: { consistency?: string } = {}) { return read(key, opts.consistency); },
    async setJSON(key: string, value: unknown, opts: { onlyIfMatch?: string; onlyIfNew?: boolean } = {}) {
      const e = data.get(key);
      if (opts.onlyIfNew && e) return { modified: false };
      if (opts.onlyIfMatch && (!e || e.etag !== opts.onlyIfMatch)) return { modified: false };
      const etag = `"e${++n}"`;
      data.set(key, { value: JSON.stringify(value), etag, previous: e?.value ?? null });
      return { modified: true, etag };
    },
  });
  return { getStore, data, reads, failStrong() { strongFails = true; } };
}

describe('welcome GET reads the latest state with a strong read (re-review)', () => {
  for (const action of ['complete', 'dismiss'] as const) {
    it(`a separate reader instance never serves the stale pending revision after another instance's ${action}`, async () => {
      const backend = staleBlobsBackend();
      const writer = setup({}, blobsWelcomeStore(backend.getStore, 'mima'));
      const reader = setup({}, blobsWelcomeStore(backend.getStore, 'mima')); // another function instance / a fresh browser
      await writer.signIn('808-555-0142', 'leilani');
      await reader.signIn('808-555-0142', 'leilani');
      expect((await writer.call('POST', '/family-api/welcome', { action: 'step', step: 'keiki' }, 'leilani')).body).toMatchObject({ status: 'pending', rev: 1 });
      const terminal = await writer.call('POST', '/family-api/welcome', { action }, 'leilani');
      expect(terminal.status).toBe(200);
      expect(terminal.body).toMatchObject({ status: action === 'complete' ? 'completed' : 'dismissed', rev: 2 });

      // The default read really is stale: it still has the pending revision from before the terminal write.
      const [key] = [...backend.data.keys()];
      expect(await backend.getStore().get(key)).toMatchObject({ status: 'pending', rev: 1 });

      const defaultReadsBefore = backend.reads.default;
      const got = await reader.call('GET', '/family-api/welcome', undefined, 'leilani');
      expect(got.status).toBe(200);
      expect(got.body.status).toBe(terminal.body.status);
      expect(got.body.rev).toBe(2);
      expect(got.body.stepsSeen).toContain('keiki');
      expect(backend.reads.default).toBe(defaultReadsBefore); // GET used no default (eventually consistent) read
    });
  }

  it('if the strong read fails, GET answers 503 and never falls back to a weaker read', async () => {
    const backend = staleBlobsBackend();
    const s = setup({}, blobsWelcomeStore(backend.getStore, 'mima'));
    await s.signIn('808-555-0142', 'leilani');
    expect((await s.call('POST', '/family-api/welcome', { action: 'complete' }, 'leilani')).status).toBe(200);
    backend.failStrong();
    const defaultReadsBefore = backend.reads.default;
    const got = await s.call('GET', '/family-api/welcome', undefined, 'leilani');
    expect(got.status).toBe(503);
    expect(got.body.error).toBe('storage_unavailable');
    expect(JSON.stringify(got.body)).not.toMatch(/pending|completed/);
    expect(backend.reads.default).toBe(defaultReadsBefore);
    expect(s.logs.some((l) => l.includes('503 welcome_storage WelcomeStorageError'))).toBe(true);
  });

  it('a family with nothing saved yet still gets the pending default (strong read of a missing key)', async () => {
    const backend = staleBlobsBackend();
    const s = setup({}, blobsWelcomeStore(backend.getStore, 'mima'));
    await s.signIn('808-555-0142', 'leilani');
    const got = await s.call('GET', '/family-api/welcome', undefined, 'leilani');
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ status: 'pending', rev: 0 });
    expect(backend.reads).toMatchObject({ default: 0 });
  });
});

describe('welcome storage failures (pre-merge review)', () => {
  const brokenBlobs = () => { throw new Error('blobs not configured'); };

  it('detects a deployed Netlify site vs local dev, the harness and tests', () => {
    expect(isDeployedNetlify({})).toBe(false);
    expect(isDeployedNetlify({ NETLIFY_DEV: 'true', NETLIFY: 'true' })).toBe(false);
    expect(isDeployedNetlify({ SITE_ID: 'x', MIMA_LOCAL_HARNESS: '1' })).toBe(false);
    expect(isDeployedNetlify({ CONTEXT: 'dev' })).toBe(false);
    expect(isDeployedNetlify({ NETLIFY: 'true' })).toBe(true);
    expect(isDeployedNetlify({ SITE_ID: 'x' })).toBe(true);
    expect(isDeployedNetlify({ CONTEXT: 'production' })).toBe(true);
    expect(isDeployedNetlify({ CONTEXT: 'deploy-preview' })).toBe(true);
  });

  it('locally a Blobs setup failure falls back to memory and saves', async () => {
    const s = setup({}, welcomeStoreFor({}, brokenBlobs));
    await s.signIn('808-555-0142', 'leilani');
    const r = await s.call('POST', '/family-api/welcome', { action: 'dismiss' }, 'leilani');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('dismissed');
    expect((await s.call('GET', '/family-api/welcome', undefined, 'leilani')).body.status).toBe('dismissed');
  });

  it('on a deployed site a Blobs setup failure answers 503 for reads and writes, never a fake save', async () => {
    const lines: string[] = [];
    const s = setup({}, welcomeStoreFor({ NETLIFY: 'true', CONTEXT: 'production' }, brokenBlobs, 'mima', (l: string) => lines.push(l)));
    await s.signIn('808-555-0142', 'leilani');
    const w = await s.call('POST', '/family-api/welcome', { action: 'dismiss' }, 'leilani');
    expect(w.status).toBe(503);
    expect(w.body.error).toBe('storage_unavailable');
    expect((await s.call('GET', '/family-api/welcome', undefined, 'leilani')).status).toBe(503);
    expect(lines.join(' ')).toContain('Blobs setup failed');
  });

  it('a Blobs write that fails at request time answers 503 (on any site), not 200', async () => {
    const failing = { get: async () => null, put: async () => { throw new Error('blob write failed'); } };
    const s = setup({}, failing);
    await s.signIn('808-555-0142', 'leilani');
    const r = await s.call('POST', '/family-api/welcome', { action: 'complete' }, 'leilani');
    expect(r.status).toBe(503);
    expect(JSON.stringify(r.body)).not.toContain('completed');
    expect(s.logs.some((l) => l.includes('503 welcome_storage'))).toBe(true);
  });
});
