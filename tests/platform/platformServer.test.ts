// Platform reliability, server side: GET /api/health (+ ?deep=1) and POST /api/beacon (server/platform.mjs, wired into
// server/secure.mjs). No network: a fake Airtable fetch records every upstream call.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore } from '../../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../../server/airtable.mjs';
// @ts-expect-error plain .mjs script module
import { createFakeAirtable } from '../../scripts/fake-airtable.mjs';
// @ts-expect-error plain .mjs server module
import { beaconLine, scrubText, BEACON_MAX_BYTES } from '../../server/platform.mjs';
import { scrub } from '../../src/platform/beacon';

const env = {
  AIRTABLE_PAT: 'patFAKEunitTest001.' + 'a'.repeat(64),
  SESSION_SECRET: 's'.repeat(48),
  MIMA_STUDIO_PIN_HASH: hashPin('4321'),
  MIMA_COACH_PIN_HASH: hashPin('5555'),
  MIMA_LOCAL_HARNESS: '1',
};
const noWait = (fn: () => unknown) => Promise.resolve().then(fn);

function setup({ failAirtable = false } = {}) {
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg);
  let upstream = 0;
  const fetchImpl = async (url: string, init: RequestInit) => {
    upstream++;
    if (failAirtable) return new Response(JSON.stringify({ error: { type: 'SERVER_ERROR' } }), { status: 500 });
    return fake.fetch(url, init);
  };
  const client = createAirtableClient(cfg, { fetchImpl, limiter: noWait });
  const logs: string[] = [];
  let t = 1_763_400_000_000;
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => t, log: (s: string) => logs.push(s) });
  const req = (method: string, p: string, { body, raw, origin = 'http://x.test', type = 'application/json', ip = '9.9.9.9' }: { body?: unknown; raw?: string; origin?: string | null; type?: string; ip?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (origin) headers.Origin = origin;
    if (body !== undefined || raw !== undefined) headers['Content-Type'] = type;
    return h(new Request('http://x.test' + p, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }), { ip });
  };
  return { req, logs, upstream: () => upstream, advance: (ms: number) => (t += ms) };
}

const good = { v: 1, kind: 'roster_load_failed', code: '503 unavailable', app: '1.9.0', route: 'roster', online: true, ua: 'iPad iOS 15.7 Safari 15.6' };

describe('GET /api/health', () => {
  it('answers without a session or Airtable call: version, time, studio', async () => {
    const s = setup();
    const r = await s.req('GET', '/api/health');
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ ok: true, checks: { config: 'ok' } });
    expect(j.studio).toMatch(/^mima/); // the server's GYM_ID (default 'mima-honolulu')
    expect(typeof j.version).toBe('string');
    expect(j.time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(s.upstream()).toBe(0);
    expect(JSON.stringify(j)).not.toMatch(/\bapp[A-Za-z0-9]{14}\b|pat[A-Za-z0-9]{14}/);
  });

  it('?deep=1 makes ONE tiny Airtable read, cached 60 s; Airtable failing -> 503 with the upstream status', async () => {
    const s = setup();
    const a = await (await s.req('GET', '/api/health?deep=1')).json();
    expect(a.checks).toMatchObject({ airtable: 'ok' });
    await s.req('GET', '/api/health?deep=1');
    expect(s.upstream()).toBe(1);
    s.advance(61_000);
    await s.req('GET', '/api/health?deep=1');
    expect(s.upstream()).toBe(2);

    const f = setup({ failAirtable: true });
    const r = await f.req('GET', '/api/health?deep=1');
    expect(r.status).toBe(503);
    expect((await r.json()).checks).toMatchObject({ airtable: 'failing', upstream: 502 });
  });

  it('refuses other methods and unknown query keys; deep checks are rate-limited per IP', async () => {
    const s = setup();
    expect((await s.req('POST', '/api/health', { body: {} })).status).toBe(405);
    expect((await s.req('GET', '/api/health?x=1')).status).toBe(400);
    const codes = [];
    for (let i = 0; i < 8; i++) codes.push((await s.req('GET', '/api/health?deep=1')).status);
    expect(codes.slice(0, 6).every((c) => c === 200)).toBe(true);
    expect(codes[7]).toBe(429);
  });
});

describe('POST /api/beacon', () => {
  it('writes one scrubbed line to the function log and answers 204', async () => {
    const s = setup();
    const r = await s.req('POST', '/api/beacon', { body: { ...good, msg: 'Kid recAbCdEfGhIjKlMn1 phone +1 808 555 0134 x@example.com token=abc https://e.x/a' } });
    expect(r.status).toBe(204);
    const line = s.logs.find((l) => l.startsWith('beacon '))!;
    expect(line).toContain('kind=roster_load_failed');
    expect(line).toContain('code="503 unavailable"');
    expect(line).toContain('ua="iPad iOS 15.7 Safari 15.6"');
    expect(line).not.toMatch(/recAbCdEfGhIjKlMn1|808 555|x@y\.com|abc|https:/);
  });

  it('refuses: other origins, no origin, not JSON, too big, unknown keys or kinds; 20 per minute per IP', async () => {
    const s = setup();
    expect((await s.req('POST', '/api/beacon', { body: good, origin: 'https://evil.example' })).status).toBe(403);
    expect((await s.req('POST', '/api/beacon', { body: good, origin: null })).status).toBe(403);
    expect((await s.req('POST', '/api/beacon', { raw: JSON.stringify(good), type: 'text/plain' })).status).toBe(415);
    expect((await s.req('POST', '/api/beacon', { body: { ...good, msg: 'x'.repeat(BEACON_MAX_BYTES) } })).status).toBe(413);
    expect((await s.req('POST', '/api/beacon', { body: { ...good, name: 'Kai' } })).status).toBe(400);
    expect((await s.req('POST', '/api/beacon', { body: { ...good, kind: 'anything' } })).status).toBe(400);
    expect((await s.req('GET', '/api/beacon')).status).toBe(405);
    const t = setup();
    const codes = [];
    for (let i = 0; i < 22; i++) codes.push((await t.req('POST', '/api/beacon', { body: good, ip: '7.7.7.7' })).status);
    expect(codes.filter((c) => c === 204)).toHaveLength(20);
    expect(codes[21]).toBe(429);
  });

  it('the iPad and the server scrub the same way', () => {
    const sample = 'TypeError at recAbCdEfGhIjKlMn1 for kai@example.com (808) 555-0134 pin 1234';
    expect(scrub(sample)).toBe(scrubText(sample));
    expect(beaconLine({ v: 2, kind: 'compat', code: 'x' })).toBeNull();
  });
});
