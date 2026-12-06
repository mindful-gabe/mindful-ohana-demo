// v1.8.2: POST /api/students/:id/photo appends a profile photo to Students.main_photo (content API only).
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';

const NOW = Date.parse('2026-11-16T22:00:00Z');
const KID = 'recDemoyytSKwhCHc';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);

function setup() {
  const env = { AIRTABLE_PAT: 'patFAKEunitTest182.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test' };
  const cfg = loadSecureConfig(env);
  const calls: { method: string; url: string; body?: string }[] = [];
  const fetchImpl = async (url: string, init: { method?: string; body?: string } = {}) => {
    calls.push({ method: init.method || 'GET', url, body: init.body });
    if (url.startsWith('https://content.airtable.com/')) {
      return new Response(JSON.stringify({ id: KID, fields: { fldDemotSFyTotrZn: [{ id: 'attOLD', url: 'https://x/old.jpg' }, { id: 'attNEW', url: 'https://x/new.jpg', filename: 'ipad-ph1.jpg' }] } }), { status: 200 });
    }
    const known = url.includes(`RECORD_ID%28%29%3D%27${KID}%27`) || url.includes(`RECORD_ID()='${KID}'`);
    return new Response(JSON.stringify({ records: known ? [{ id: KID, fields: {} }] : [] }), { status: 200 });
  };
  const client = createAirtableClient(cfg, { fetchImpl, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const post = (id: string, body: Uint8Array, headers: Record<string, string> = {}) =>
    h(new Request(`http://x.test/api/students/${id}/photo`, { method: 'POST', body: new Blob([body as BlobPart]), headers: { Origin: 'http://x.test', Authorization: `Bearer ${device}`, 'Content-Type': 'image/jpeg', 'X-Filename': 'ipad-ph1.jpg', ...headers } }), { ip: '1.1.1.1' });
  return { post, coach, calls };
}

describe('v1.8.2 profile photo route', () => {
  it('appends to Students.main_photo via the content API and returns the newest attachment', async () => {
    const { post, coach, calls } = setup();
    const r = await post(KID, JPEG, { 'X-Coach-Token': coach });
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ id: 'attNEW', url: 'https://x/new.jpg', filename: 'ipad-ph1.jpg', archived: 'none' });
    const up = calls.find((c) => c.url.startsWith('https://content.airtable.com/'))!;
    expect(up.method).toBe('POST');
    expect(up.url).toBe(`https://content.airtable.com/v0/appDemoQQnVtsJJwI/${KID}/fldDemotSFyTotrZn/uploadAttachment`);
    expect(JSON.parse(up.body!)).toEqual({ contentType: 'image/jpeg', file: Buffer.from(JPEG).toString('base64'), filename: 'ipad-ph1.jpg' });
    // never a PATCH or DELETE anywhere
    expect(calls.every((c) => c.method === 'GET' || c.url.startsWith('https://content.airtable.com/'))).toBe(true);
  });

  it('needs the coach session, a real student, and real JPEG/PNG bytes', async () => {
    const { post, coach, calls } = setup();
    expect((await post(KID, JPEG)).status).toBe(403);
    expect((await post('recDemocetQVPjiDA', JPEG, { 'X-Coach-Token': coach })).status).toBe(400);
    expect((await post('nope', JPEG, { 'X-Coach-Token': coach })).status).toBe(400);
    expect((await post(KID, new TextEncoder().encode('<svg>hello</svg>'), { 'X-Coach-Token': coach })).status).toBe(415);
    expect((await post(KID, JPEG, { 'X-Coach-Token': coach, 'Content-Type': 'image/gif' })).status).toBe(415);
    expect((await post(KID, new Uint8Array(3 * 1024 * 1024 + 10).fill(0xff), { 'X-Coach-Token': coach })).status).toBe(413);
    expect(calls.some((c) => c.url.startsWith('https://content.airtable.com/'))).toBe(false);
  });
});
