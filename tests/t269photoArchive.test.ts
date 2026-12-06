// t269u (Gabe 18 Nov 2026): before a new or re-cropped profile photo is saved, the CURRENT photo is appended to
// Students.old_photos (fldDemoqBaKfmNDSX) through the content API. Once per attachment; if the copy fails the new
// photo is not saved. Never a PATCH or DELETE. Plus the coach-only GET of the current photo for "Crop this photo".
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';

const NOW = Date.parse('2026-11-16T22:00:00Z');
const KID = 'recDemoyytSKwhCHc';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
const OLD_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 1, 2, 3, 4]);
const CUR = { id: 'attCURRENT00001', url: 'https://v5.airtableusercontent.com/v3/u/cur.jpg', filename: 'Wiley 2021.jpg', size: OLD_BYTES.length, type: 'image/jpeg' };

function setup(opts: { photos?: unknown[]; downloadOk?: boolean; evilHost?: boolean } = {}) {
  const env = { AIRTABLE_PAT: 'patFAKEunitTest269.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test' };
  const cfg = loadSecureConfig(env);
  const calls: { method: string; url: string; body?: string }[] = [];
  const photos = opts.photos ?? [CUR];
  const fetchImpl = async (url: string, init: { method?: string; body?: string } = {}) => {
    calls.push({ method: init.method || 'GET', url, body: init.body });
    if (url.startsWith('https://v5.airtableusercontent.com/')) {
      if (opts.downloadOk === false) return new Response('', { status: 410 });
      return new Response(OLD_BYTES, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }
    if (url.startsWith('https://content.airtable.com/')) {
      const field = url.split('/')[6];
      return new Response(JSON.stringify({ id: KID, fields: { [field]: [{ id: field === 'fldDemotSFyTotrZn' ? 'attNEW' : 'attARCH', url: 'https://x/new.jpg', filename: 'f.jpg' }] } }), { status: 200 });
    }
    const known = url.includes(`RECORD_ID%28%29%3D%27${KID}%27`);
    return new Response(JSON.stringify({ records: known ? [{ id: KID, fields: { fldDemotSFyTotrZn: photos } }] : [] }), { status: 200 });
  };
  const client = createAirtableClient(cfg, { fetchImpl, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const base = { Origin: 'http://x.test', Authorization: `Bearer ${device}` };
  const post = (headers: Record<string, string> = {}) =>
    h(new Request(`http://x.test/api/students/${KID}/photo`, { method: 'POST', body: new Blob([JPEG as BlobPart]), headers: { ...base, 'Content-Type': 'image/jpeg', 'X-Filename': 'ipad-ph1.jpg', ...headers } }), { ip: '1.1.1.1' });
  const getCurrent = (headers: Record<string, string> = {}) => h(new Request(`http://x.test/api/students/${KID}/photo/current`, { method: 'GET', headers: { ...base, ...headers } }), { ip: '1.1.1.1' });
  const uploads = () => calls.filter((c) => c.url.startsWith('https://content.airtable.com/')).map((c) => c.url.split('/')[6]);
  return { post, getCurrent, coach, calls, uploads };
}

describe('t269u old photos', () => {
  it('copies the current photo to old_photos FIRST, then appends the new one; once per attachment', async () => {
    const { post, coach, calls, uploads } = setup();
    const r = await post({ 'X-Coach-Token': coach });
    expect(r.status).toBe(201);
    expect((await r.json()).archived).toBe('copied');
    expect(uploads()).toEqual(['fldDemoqBaKfmNDSX', 'fldDemotSFyTotrZn']);
    const arch = calls.find((c) => c.url.includes('/fldDemoqBaKfmNDSX/'))!;
    expect(arch.method).toBe('POST');
    expect(arch.url).toBe(`https://content.airtable.com/v0/appDemoQQnVtsJJwI/${KID}/fldDemoqBaKfmNDSX/uploadAttachment`);
    expect(JSON.parse(arch.body!)).toEqual({ contentType: 'image/jpeg', file: Buffer.from(OLD_BYTES).toString('base64'), filename: 'old-Wiley_2021.jpg' });
    // the same current photo again (e.g. two saves before a reload): not copied twice
    const r2 = await post({ 'X-Coach-Token': coach });
    expect((await r2.json()).archived).toBe('already');
    expect(uploads()).toEqual(['fldDemoqBaKfmNDSX', 'fldDemotSFyTotrZn', 'fldDemotSFyTotrZn']);
    // never a PATCH / DELETE / PUT
    expect(calls.every((c) => c.method === 'GET' || c.url.startsWith('https://content.airtable.com/'))).toBe(true);
  });

  it('if the copy fails, the new photo is NOT saved (nothing can be lost)', async () => {
    const { post, coach, uploads } = setup({ downloadOk: false });
    const r = await post({ 'X-Coach-Token': coach });
    expect(r.status).toBe(502);
    expect((await r.json()).error).toBe('archive_failed');
    expect(uploads()).toEqual([]);
  });

  it('refuses to download from a non-Airtable host', async () => {
    const { post, coach, uploads, calls } = setup({ photos: [{ ...CUR, url: 'https://evil.example/x.jpg' }] });
    expect((await post({ 'X-Coach-Token': coach })).status).toBe(502);
    expect(uploads()).toEqual([]);
    expect(calls.some((c) => c.url.includes('evil.example'))).toBe(false);
  });

  it('no current photo: nothing to copy, the new photo is saved', async () => {
    const { post, coach, uploads } = setup({ photos: [] });
    const r = await post({ 'X-Coach-Token': coach });
    expect(r.status).toBe(201);
    expect((await r.json()).archived).toBe('none');
    expect(uploads()).toEqual(['fldDemotSFyTotrZn']);
  });

  it('GET /photo/current: coach only, returns the newest photo bytes, read only', async () => {
    const { getCurrent, coach, uploads } = setup({ photos: [{ ...CUR, id: 'attA' }, CUR] });
    expect((await getCurrent()).status).toBe(403);
    const r = await getCurrent({ 'X-Coach-Token': coach });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/jpeg');
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(OLD_BYTES);
    expect(uploads()).toEqual([]);
    const none = setup({ photos: [] });
    expect((await none.getCurrent({ 'X-Coach-Token': none.coach })).status).toBe(404);
  });
});
