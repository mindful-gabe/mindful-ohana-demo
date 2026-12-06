// Family photos P1. Fixture families only (made-up names); a memory photo store
// and a fake fetch for R2. No real R2 or AWS call is made anywhere in these tests.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';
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
import { mintStaffHandoff } from '../../server/family/staff.mjs';
// @ts-expect-error plain .mjs server module
import { canSee, checkJpegHead, memoryPhotoMetaStore, PAGE_SIZE } from '../../server/family/photos.mjs';
// @ts-expect-error plain .mjs server module
import { memoryPhotoStore, r2PhotoStore, GET_THUMB_SECONDS, PUT_SECONDS } from '../../server/family/photoStore.mjs';
// @ts-expect-error plain .mjs server module
import { memoryKidsStore, signKidSession } from '../../server/family/kids.mjs';

const SECRET = 'b'.repeat(48);
const HANDOFF = 'h'.repeat(40);
const T0 = Date.parse('2026-11-19T20:00:00Z');
const rid = (s: string) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);
const MIA = rid('STUmia');
const KAI = rid('STUkai');
const NOA = rid('STUnoa');
const PHONES: Record<string, string> = { leilani: '8085550142', noa: '8085550199' };

// A minimal clean JPEG: SOI, APP0 JFIF, then SOS (header ends). Padded to a believable size.
const JFIF = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
const clean = (size = 4000) => Buffer.concat([Buffer.from([0xff, 0xd8, ...JFIF, 0xff, 0xda, 0x00, 0x02]), Buffer.alloc(size)]);
const exif = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10]), Buffer.from('Exif\0\0GPSInfo..', 'latin1'), Buffer.from([0xff, 0xda, 0x00, 0x02]), Buffer.alloc(4000)]);

function setup(env: Record<string, string> = { FAMILY_FLAG_PHOTOS: '1' }, kids: unknown = undefined) {
  const t = T0;
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_HANDOFF_SECRET: HANDOFF, ...env });
  const meta = memoryPhotoMetaStore();
  const store = memoryPhotoStore({ now: () => t });
  const logs: string[] = [];
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-19')), otp: createFakeOtp(), requests: memoryRequestStore(), now: () => t, log: (s: string) => logs.push(s), photoMeta: meta, photoStore: store, ...(kids ? { kids } : {}) });
  const jar: Record<string, string> = {};
  let ipN = 1;
  async function call(method: string, path: string, body?: unknown, who = '') {
    const res = await h(new Request(`https://family.test${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }), { ip: `198.51.100.${ipN++ % 200}` });
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    const text = await res.text();
    let parsed: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text; // the digest unsubscribe page is HTML
    }
    return { status: res.status, body: parsed };
  }
  async function guardian(who: string) {
    await call('POST', '/family-api/auth/phone/start', { phone: PHONES[who] }, who);
    expect((await call('POST', '/family-api/auth/phone/verify', { phone: PHONES[who], code: '246810' }, who)).status).toBe(200);
  }
  async function staff(who: string, personal: boolean) {
    const handoff = mintStaffHandoff({ staffName: 'Gabe', secret: HANDOFF, now: t, personal });
    expect((await call('POST', '/family-api/staff/session', { handoff }, who)).status).toBe(200);
  }
  /** Coach upload of n photos tagged with childIds; the "browser" PUTs clean JPEGs; finalize. */
  async function upload(childIds: string[], n = 1, bytes = clean) {
    const u = await call('POST', '/family-api/staff/photos/uploads', { count: n, takenOn: '2026-11-19', childIds }, 'coach');
    expect(u.status).toBe(200);
    for (const p of u.body.photos) {
      store.upload(`mima/${p.id}/thumb.jpg`, bytes(2000));
      store.upload(`mima/${p.id}/display.jpg`, bytes(40000));
      expect((await call('POST', `/family-api/staff/photos/${p.id}/finalize`, {}, 'coach')).status).toBe(200);
    }
    return u.body.photos.map((p: { id: string }) => p.id);
  }
  const release = async (...ids: string[]) => {
    for (const id of ids) await call('POST', '/family-api/staff/photos/consents', { childId: id, releaseOnFile: '2026-09-01' }, 'coach');
  };
  async function kidCall(path: string, tok: string | null) {
    const res = await h(new Request(`https://family.test${path}`, { method: 'GET', headers: tok ? { cookie: `mima_kid=${tok}` } : {} }), { ip: `10.9.9.${ipN++ % 250}` });
    return { status: res.status, body: await res.json() };
  }
  return { cfg, call, guardian, staff, upload, release, store, meta, logs, kidCall };
}

describe('flag OFF (the default): every photo route is 404', () => {
  it('family, bell and staff photo routes', async () => {
    const s = setup({});
    expect(s.cfg.flags.photos).toBe(false);
    expect(s.cfg.flags.kidPhotos).toBe(false);
    expect(s.cfg.flags.photoProfiles).toBe(false);
    await s.guardian('leilani');
    for (const [m, p] of [['GET', '/family-api/photos/me'], ['GET', `/family-api/photos/profile/${MIA}`], ['GET', '/family-api/notifications'], ['POST', '/family-api/staff/photos/uploads']]) {
      expect((await s.call(m, p, m === 'POST' ? {} : undefined, 'leilani')).status, p).toBe(404);
    }
  });
});

describe('the visibility rule (one function)', () => {
  const ctx = (release: string[], optOut: string[] = []) => ({ releaseOnFile: (c: string) => release.includes(c), settingsOf: (c: string) => ({ profileVisible: false, academyPhotoOptOut: optOut.includes(c), allowParentUploadsOfMyChild: false }) });
  const photo = (tags: string[], over: Record<string, unknown> = {}) => ({ id: 'ph_x', status: 'live', uploadedBy: { role: 'coach', staffName: 'Gabe' }, tags: tags.map((c) => ({ childId: c, state: 'confirmed' })), ...over });
  const leilani = { kind: 'family', ftag: 'fL', childIds: new Set([MIA, KAI]) };
  const noa = { kind: 'family', ftag: 'fN', childIds: new Set([NOA]) };
  const all = [MIA, KAI, NOA];
  it.each([
    ['own child tagged', leilani, photo([MIA]), ctx(all), true],
    ['untagged academy photo -> every family', noa, photo([]), ctx(all), true],
    ['academy photo of another child with release -> every family', noa, photo([MIA]), ctx(all), true],
    ['tagged child has no release -> staff only', leilani, photo([MIA]), ctx([KAI, NOA]), false],
    ['mixed group photo, one other child opted out -> hidden from others', noa, photo([NOA, MIA]), ctx(all, [MIA]), false],
    ['opted-out child: own family still sees it', leilani, photo([MIA]), ctx(all, [MIA]), true],
    ['unfinished upload', leilani, photo([MIA], { status: 'uploading' }), ctx(all), false],
    ['reported', leilani, photo([MIA], { status: 'reported' }), ctx(all), false],
    ['deleted (even staff)', { kind: 'staff' }, photo([MIA], { status: 'deleted' }), ctx(all), false],
    ['staff see unfinished / no-release photos', { kind: 'staff' }, photo([MIA], { status: 'uploading' }), ctx([]), true],
    ['kid: own tagged photo', { kind: 'kid', childId: MIA }, photo([MIA]), ctx(all), true],
    ['kid: academy photo of others -> no (own photos only in P1)', { kind: 'kid', childId: MIA }, photo([NOA]), ctx(all), false],
    ['another family\'s parent upload -> no (P2 sharing)', noa, photo([], { uploadedBy: { role: 'guardian', ftag: 'fL' } }), ctx(all), false],
  ])('%s', (_n, viewer, p, c, want) => {
    expect(canSee(viewer, p, c)).toBe(want);
  });
});

describe('finalize: JPEG only, no EXIF / XMP / GPS, sizes; a refused photo is deleted', () => {
  it('checkJpegHead', () => {
    expect(checkJpegHead(clean())).toEqual({ ok: true });
    expect(checkJpegHead(exif()).reason).toBe('exif');
    expect(checkJpegHead(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')).reason).toBe('not_jpeg');
    const xmp = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x24]), Buffer.from('http://ns.adobe.com/xap/1.0/\0.....', 'latin1'), Buffer.from([0xff, 0xda])]);
    expect(checkJpegHead(xmp).reason).toBe('xmp');
  });
  it('rejects EXIF, non-JPEG and oversized files and deletes both renditions; reads only the first 64 KB', async () => {
    const s = setup();
    await s.staff('coach', true);
    for (const [name, thumb, display] of [
      ['exif', exif(), clean(40000)],
      ['png', Buffer.from('\x89PNG\r\n\x1a\n' + 'x'.repeat(3000), 'latin1'), clean(40000)],
      ['big', clean(2000), clean(3_000_000)],
    ] as const) {
      const u = await s.call('POST', '/family-api/staff/photos/uploads', { count: 1, takenOn: '2026-11-19', childIds: [MIA] }, 'coach');
      const id = u.body.photos[0].id;
      s.store.upload(`mima/${id}/thumb.jpg`, thumb);
      s.store.upload(`mima/${id}/display.jpg`, display);
      const f = await s.call('POST', `/family-api/staff/photos/${id}/finalize`, {}, 'coach');
      expect(f.status, name).toBe(422);
      expect(s.store.has(`mima/${id}/thumb.jpg`) || s.store.has(`mima/${id}/display.jpg`), name).toBe(false);
      expect((await s.meta.get('photo', id)).status).toBe('deleted');
    }
    expect(s.store.stats.bytesRead).toBeLessThanOrEqual(6 * 65536);
  });
});

describe('coach upload and the family profile', () => {
  it('uploads need the PERSONAL coach PIN handoff (shared PIN -> 403); presigned PUTs live 5 minutes, GETs at most 10', async () => {
    const s = setup();
    await s.staff('shared', false);
    expect((await s.call('POST', '/family-api/staff/photos/uploads', { count: 1, takenOn: '2026-11-19' }, 'shared')).status).toBe(403);
    await s.staff('coach', true);
    const u = await s.call('POST', '/family-api/staff/photos/uploads', { count: 2, takenOn: '2026-11-19', childIds: [MIA] }, 'coach');
    expect(u.status).toBe(200);
    expect(u.body.photos[0].put.display.expiresIn).toBe(PUT_SECONDS);
    expect(PUT_SECONDS).toBe(300);
    expect(GET_THUMB_SECONDS).toBeLessThanOrEqual(600);
    expect((await s.call('POST', '/family-api/staff/photos/uploads', { count: 201, takenOn: '2026-11-19' }, 'coach')).status).toBe(400);
    expect((await s.call('POST', '/family-api/staff/photos/uploads', { count: 1, takenOn: '2026-11-19', childIds: [rid('STUnobody')] }, 'coach')).status).toBe(400);
  });

  it('own profile: tagged block for own child, academy block for everyone; another family\'s child = 404; 24 per page with Older', async () => {
    const s = setup();
    await s.staff('coach', true);
    await s.release(MIA, KAI, NOA);
    await s.upload([MIA], 26);
    await s.upload([NOA], 1);
    await s.upload([], 1);
    await s.guardian('leilani');
    const me = await s.call('GET', '/family-api/photos/me', undefined, 'leilani');
    expect(me.body.landing).toBe(MIA);
    const p0 = await s.call('GET', `/family-api/photos/profile/${MIA}?block=tagged`, undefined, 'leilani');
    expect(p0.body.items).toHaveLength(PAGE_SIZE);
    expect(p0.body.older).toBe(true);
    expect(p0.body.newer).toBe(false);
    const p1 = await s.call('GET', `/family-api/photos/profile/${MIA}?block=tagged&page=1`, undefined, 'leilani');
    expect(p1.body.items).toHaveLength(2);
    expect(p1.body.items[0]).toMatchObject({ uploader: 'Gabe', likes: null, liked: false, takenOn: '2026-11-19' }); // Ohana D2.8: no public count
    expect(p1.body.items[0].thumb).toMatch(/^memory:\/\/photos\/mima\/ph_.+\/thumb\.jpg\?verb=GET&exp=/);
    // academy block: Noa's tagged photo (release on file) + the untagged one; Mia's own photos are in "tagged"
    const ac = await s.call('GET', `/family-api/photos/profile/${MIA}?block=academy`, undefined, 'leilani');
    expect(ac.body.items).toHaveLength(2);
    expect((await s.call('GET', `/family-api/photos/profile/${NOA}`, undefined, 'leilani')).status).toBe(404);
    // a photo view: other children appear as "a classmate", download only for own child
    const noaPhoto = (await s.meta.list('photo')).find((p: { tags: { childId: string }[] }) => p.tags.some((t) => t.childId === NOA));
    const v = await s.call('GET', `/family-api/photos/${noaPhoto.id}`, undefined, 'leilani');
    expect(v.body.tags).toEqual(['a classmate']);
    expect(v.body.canDownload).toBe(false);
    expect(v.body.display).toMatch(/verb=GET/);
  });

  it('no release on file -> staff only; opting out hides the child from other families at once; settings are audited with hashed ids', async () => {
    const s = setup();
    await s.staff('coach', true);
    const [id] = await s.upload([MIA], 1);
    await s.guardian('leilani');
    await s.guardian('noa');
    expect((await s.call('GET', `/family-api/photos/${id}`, undefined, 'leilani')).status).toBe(404); // no release yet
    await s.release(MIA);
    expect((await s.call('GET', `/family-api/photos/${id}`, undefined, 'leilani')).status).toBe(200);
    expect((await s.call('GET', `/family-api/photos/${id}`, undefined, 'noa')).status).toBe(200); // academy photo
    expect((await s.call('PUT', `/family-api/photos/settings/${MIA}`, { academyPhotoOptOut: true }, 'leilani')).status).toBe(200);
    expect((await s.call('GET', `/family-api/photos/${id}`, undefined, 'noa')).status).toBe(404);
    expect((await s.call('GET', `/family-api/photos/${id}`, undefined, 'leilani')).status).toBe(200);
    expect((await s.call('PUT', `/family-api/photos/settings/${NOA}`, { academyPhotoOptOut: true }, 'leilani')).status).toBe(404);
    expect((await s.call('PUT', `/family-api/photos/settings/${MIA}`, { faceTagging: true }, 'leilani')).status).toBe(400);
    const a = (await s.meta.list('audit')).find((x: { action: string }) => x.action === 'photo_settings');
    expect(JSON.stringify(a)).not.toMatch(/Mia|Leilani|rec/);
     // Mindful Ohana D2.3: stored in the ONE shared per-child settings record (opaque key, enum values), with the shared audit line.
    const shared = await s.meta.list('childSettings');
    expect(shared).toHaveLength(1);
    expect(shared[0].id).toMatch(/^stu_/);
    expect(shared[0].values).toMatchObject({ academyPhotoOptOut: true, profileVisible: 'off', parentUploadsOfMyChild: 'off', canPost: 'off' });
    expect(JSON.stringify(shared)).not.toMatch(/rec[A-Za-z0-9]{14}|Mia|Leilani/);
    const line = (await s.meta.list('ohanaAudit')).find((x: { action: string }) => x.action === 'settings.set');
    expect(line).toMatchObject({ before: { academyPhotoOptOut: false }, after: { academyPhotoOptOut: true } });
  });

  it('likes: one per family; private (Ohana D2.8): only the uploading family would see a count, others see only their own liked state', async () => {
    const s = setup();
    await s.staff('coach', true);
    await s.release(MIA);
    const [id] = await s.upload([MIA], 1);
    await s.guardian('leilani');
    await s.guardian('noa');
    await s.call('POST', `/family-api/photos/${id}/like`, {}, 'leilani');
    await s.call('POST', `/family-api/photos/${id}/like`, {}, 'leilani');
    const r = await s.call('POST', `/family-api/photos/${id}/like`, {}, 'noa');
    expect(r.body).toEqual({ likes: null, liked: true }); // a coach upload: no family sees a count
    expect((await s.call('DELETE', `/family-api/photos/${id}/like`, undefined, 'noa')).body).toEqual({ likes: null, liked: false });
    expect((await s.meta.get('photo', id)).likes).toHaveLength(1); // still counted (one per family), just not shown
  });
});

describe('the bell', () => {
  it('batched photos_added per child, read / unread, mark all read, never another child; 90-day purge', async () => {
    const s = setup();
    await s.staff('coach', true);
    await s.release(MIA, KAI, NOA);
    await s.upload([MIA], 3);
    await s.upload([NOA], 1);
    await s.guardian('leilani');
    const n = await s.call('GET', '/family-api/notifications', undefined, 'leilani');
    expect(n.body.unread).toBe(true); // Ohana D2.9: a dot, never a number
    expect(n.body.items[0].text).toBe('Gabe added 3 photos of Mia');
    expect(JSON.stringify(n.body)).not.toMatch(/Noa/);
    expect((await s.call('POST', '/family-api/notifications/read', { all: true }, 'leilani')).body.marked).toBe(1);
    expect((await s.call('GET', '/family-api/notifications', undefined, 'leilani')).body.unread).toBe(false);
    // 91 days old -> purged on the next read
    const it = (await s.meta.list('notify'))[0];
    await s.meta.put('notify', { ...it, createdAt: new Date(T0 - 91 * 86_400_000).toISOString() });
    await s.call('GET', '/family-api/notifications', undefined, 'leilani');
    expect((await s.meta.list('notify')).find((x: { id: string }) => x.id === it.id)).toBeUndefined();
  });
});

describe('R2 adapter (signed locally; a fake fetch, never the network)', () => {
  const R2 = { accountId: 'a'.repeat(32), accessKeyId: 'AKIDTEST', secret: 'SECRETTEST', bucket: 'mima-photos-test' };
  it('presigned URLs: private account endpoint, SigV4, 5 / 10 minute expiry; never a public or r2.dev URL', () => {
    const st = r2PhotoStore({ ...R2, now: () => T0, fetchImpl: () => { throw new Error('no network in tests'); } });
    const put = st.presignPut('mima/ph_abcdefghijkl/display.jpg');
    const get = st.presignGet('mima/ph_abcdefghijkl/thumb.jpg', { seconds: 9999 });
    for (const u of [put.url, get]) {
      expect(u).toMatch(/^https:\/\/a{32}\.r2\.cloudflarestorage\.com\/mima-photos-test\/mima\/ph_abcdefghijkl\//);
      expect(u).toMatch(/X-Amz-Algorithm=AWS4-HMAC-SHA256/);
      expect(u).toMatch(/X-Amz-Signature=[a-f0-9]{64}$/);
      expect(u).not.toMatch(/r2\.dev|SECRETTEST/);
    }
    expect(put.url).toMatch(/X-Amz-Expires=300&/);
    expect(put.url).toMatch(/X-Amz-SignedHeaders=content-type%3Bhost/);
    expect(get).toMatch(/X-Amz-Expires=600&/);
    expect(() => st.presignGet('../other/secret.jpg')).toThrow();
  });
  it('finalize reads only a 64 KB range; delete is one DELETE; no body is ever sent', async () => {
    const calls: { url: string; method: string; headers: Record<string, string> }[] = [];
    const fetchImpl = async (url: string, init: { method: string; headers: Record<string, string>; body?: unknown }) => {
      calls.push({ url, method: init.method, headers: init.headers });
      expect(init.body).toBeUndefined();
      if (init.method === 'GET') return new Response(clean(70000).subarray(0, 65536), { status: 206 });
      return new Response(null, { status: init.method === 'HEAD' ? 200 : 204, headers: { 'content-length': '40000' } });
    };
    const st = r2PhotoStore({ ...R2, now: () => T0, fetchImpl });
    expect(await st.head('mima/ph_abcdefghijkl/display.jpg')).toEqual({ size: 40000 });
    const b = await st.readStart('mima/ph_abcdefghijkl/display.jpg');
    expect(b.length).toBe(65536);
    await st.del('mima/ph_abcdefghijkl/display.jpg');
    expect(calls.map((c) => c.method)).toEqual(['HEAD', 'GET', 'DELETE']);
    expect(calls[1].headers.range).toBe('bytes=0-65535');
    expect(calls.every((c) => /^AWS4-HMAC-SHA256 Credential=AKIDTEST\//.test(c.headers.authorization))).toBe(true);
  });
  it('config: R2 keys are never enumerable; production refuses the memory store when photos are on', () => {
    const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_FLAG_PHOTOS: '1', PHOTOS_STORE: 'r2', PHOTOS_R2_SECRET: 'SECRETTEST' });
    expect(JSON.stringify(cfg)).not.toMatch(/SECRETTEST/);
    expect(() => loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_PROFILE: 'production', FAMILY_FLAG_PHOTOS: '1', PHOTOS_STORE: 'memory', FAMILY_OTP_PROVIDER: 'twilio-verify', FAMILY_DIRECTORY: 'airtable' })).toThrow(/memory photo store/);
  });
});

describe('Mindful Ohana D2.3: /family-api/ohana/settings (FAMILY_FLAG_OHANA_FOUNDATIONS, off by default)', () => {
  it('off = 404; on: own child only, today\'s options only, and photos read the same record', async () => {
    const off = setup({ FAMILY_FLAG_PHOTOS: '1' });
    await off.guardian('leilani');
    expect((await off.call('GET', `/family-api/ohana/settings/${MIA}`, undefined, 'leilani')).status).toBe(404);
    const s = setup({ FAMILY_FLAG_PHOTOS: '1', FAMILY_FLAG_OHANA_FOUNDATIONS: '1' });
    await s.guardian('leilani');
    const g = await s.call('GET', `/family-api/ohana/settings/${MIA}`, undefined, 'leilani');
    expect(g.status).toBe(200);
    expect(g.body.settings).toMatchObject({ profileVisible: 'off', academyPhotoOptOut: false, canPost: 'off', quietHours: '20:00-07:00' });
    expect(g.body.todayOptions.profileVisible).toEqual(['off', 'all_members']);
    expect((await s.call('GET', `/family-api/ohana/settings/${NOA}`, undefined, 'leilani')).status).toBe(404); // another family's child
    expect((await s.call('PUT', `/family-api/ohana/settings/${MIA}`, { profileVisible: 'connections' }, 'leilani')).status).toBe(400);
    expect((await s.call('PUT', `/family-api/ohana/settings/${MIA}`, { canPost: 'with_approval' }, 'leilani')).status).toBe(400);
    const p = await s.call('PUT', `/family-api/ohana/settings/${MIA}`, { profileVisible: 'all_members' }, 'leilani');
    expect(p.status).toBe(200);
    // the photo settings screen reads the same record
    expect((await s.call('GET', `/family-api/photos/settings/${MIA}`, undefined, 'leilani')).body.settings).toMatchObject({ profileVisible: true });
    expect((await s.call('GET', `/family-api/ohana/settings/${MIA}`)).status).toBe(401); // signed out
  });
});

describe('family photos P1: the kid route (FAMILY_FLAG_KIDS + PHOTOS + KID_PHOTOS, all off by default)', () => {
  it('a kid sees only photos they are tagged in; never another child\'s name; off = 404; signed out = 401', async () => {
    const kidsStore = memoryKidsStore();
    await kidsStore.put('kid', { id: 'kd_miaTest00001', studentId: MIA, status: 'active', sv: 1 });
    const kidTok = signKidSession({ kid: 'kd_miaTest00001', sv: 1, gym: 'mima', now: T0 }, SECRET);
    const off = setup({ FAMILY_FLAG_PHOTOS: '1', FAMILY_FLAG_KIDS: '1' }, kidsStore);
    const h = (s: ReturnType<typeof setup>, path: string, tok: string | null) => s.kidCall(path, tok);
    expect((await h(off, '/family-api/kids/photos', kidTok)).status).toBe(404); // FAMILY_FLAG_KID_PHOTOS off
    const s = setup({ FAMILY_FLAG_PHOTOS: '1', FAMILY_FLAG_KIDS: '1', FAMILY_FLAG_KID_PHOTOS: '1' }, kidsStore);
    await s.staff('coach', true);
    await s.release(MIA, NOA);
    const [both] = await s.upload([MIA, NOA], 1);
    const [noaOnly] = await s.upload([NOA], 1);
    await s.upload([], 1); // an academy photo: families see it, the kid route does not (P1: own tagged photos only)
    expect((await h(s, '/family-api/kids/photos', null)).status).toBe(401);
    const list = await h(s, '/family-api/kids/photos', kidTok);
    expect(list.status).toBe(200);
    expect(list.body.items.map((x: { id: string }) => x.id)).toEqual([both]);
    expect(list.body.items[0]).not.toHaveProperty('likes');
    const one = await h(s, `/family-api/kids/photos/${both}`, kidTok);
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ id: both, classmates: 1 });
    expect(JSON.stringify(one.body)).not.toMatch(/Noa|canDownload/);
    expect((await h(s, `/family-api/kids/photos/${noaOnly}`, kidTok)).status).toBe(404);
  });
});

describe('P1 uploader UI routes: class roster for tagging (staff only)', () => {
  it('lists classes, then the students enrolled in one class; families and signed-out callers get nothing', async () => {
    const s = setup();
    expect((await s.call('GET', '/family-api/staff/photos/roster')).status).toBe(401);
    await s.guardian('leilani');
    expect((await s.call('GET', '/family-api/staff/photos/roster', undefined, 'leilani')).status).toBe(401);
    await s.staff('coach', true);
    const cl = await s.call('GET', '/family-api/staff/photos/roster', undefined, 'coach');
    expect(cl.status).toBe(200);
    const tue = cl.body.classes.find((c: { name: string }) => /Tue 4pm Samurai Squad/.test(c.name));
    expect(tue).toBeTruthy();
    const r = await s.call('GET', `/family-api/staff/photos/roster?classId=${tue.id}`, undefined, 'coach');
    expect(r.status).toBe(200);
    const names = r.body.students.map((x: { name: string }) => x.name);
    expect(names).toContain('Mia ' + names.find((n: string) => n.startsWith('Mia '))!.slice(4));
    expect(r.body.students.some((x: { id: string }) => x.id === MIA)).toBe(true);
    expect(r.body.students.some((x: { id: string }) => x.id === NOA)).toBe(false);
    expect((await s.call('GET', '/family-api/staff/photos/roster?classId=nope', undefined, 'coach')).status).toBe(400);
  });
  it('flag off: 404', async () => {
    const s = setup({});
    await s.staff('coach', true);
    expect((await s.call('GET', '/family-api/staff/photos/roster', undefined, 'coach')).status).toBe(404);
  });
});

describe('P1 orphan sweep', () => {
  it('an upload never finalized is deleted (record + both renditions) after an hour; finalized photos are untouched', async () => {
    // @ts-expect-error plain .mjs server module
    const { sweepOrphans, ORPHAN_MS } = await import('../../server/family/photos.mjs');
    const s = setup();
    await s.staff('coach', true);
    const [kept] = await s.upload([MIA]);
    const u = await s.call('POST', '/family-api/staff/photos/uploads', { count: 1, takenOn: '2026-11-19', childIds: [] }, 'coach');
    const orphan = u.body.photos[0].id;
    s.store.upload(`mima/${orphan}/thumb.jpg`, clean(2000)); // the browser PUT the thumb, then gave up
    expect(await sweepOrphans(s.meta, s.store, T0 + 10 * 60_000)).toBe(0); // too young
    expect(await sweepOrphans(s.meta, s.store, T0 + ORPHAN_MS + 1)).toBe(1);
    expect((await s.meta.get('photo', orphan)).status).toBe('deleted');
    expect(s.store.has(`mima/${orphan}/thumb.jpg`)).toBe(false);
    expect((await s.meta.get('photo', kept)).status).toBe('live');
    expect(s.store.has(`mima/${kept}/display.jpg`)).toBe(true);
    expect(await sweepOrphans(s.meta, s.store, T0 + ORPHAN_MS + 2)).toBe(0); // idempotent
  });
});

describe('P1 Classmates (FAMILY_FLAG_PHOTO_PROFILES)', () => {
  const PUA = rid('STUpua');
  const HANA = rid('STUhana');
  async function share(s: ReturnType<typeof setup>, childId: string, on: boolean) {
    // @ts-expect-error plain .mjs server module
    const { createChildSettings, ohanaKeys, fromPhotoSettings } = await import('../../server/family/ohana/foundations.mjs');
    const r = await createChildSettings(s.meta).set(ohanaKeys(SECRET).student(childId), fromPhotoSettings({ profileVisible: on }), { actor: 'fam:test00' });
    expect(r.ok).not.toBe(false);
  }
  it('lists only same-class children whose families turned sharing ON (first name + last initial); others are 404', async () => {
    const s = setup({ FAMILY_FLAG_PHOTOS: '1', FAMILY_FLAG_PHOTO_PROFILES: '1' });
    await s.guardian('leilani'); // Mia (ID_05) and Kai (ID_08, ID_11)
    expect((await s.call('GET', '/family-api/photos/classmates', undefined, 'leilani')).body.classmates).toEqual([]);
    await share(s, PUA, true); // Pua is in ID_08 with Kai
    await share(s, HANA, false); // Hana is in ID_05 with Mia, sharing off
    const list = (await s.call('GET', '/family-api/photos/classmates', undefined, 'leilani')).body.classmates;
    expect(list).toEqual([{ id: PUA, label: 'Pualani M.' }]);
    const prof = await s.call('GET', `/family-api/photos/classmates/${PUA}`, undefined, 'leilani');
    expect(prof.status).toBe(200);
    expect(prof.body.child).toEqual({ id: PUA, label: 'Pualani M.' });
    expect(JSON.stringify(prof.body)).not.toMatch(/Marsh|rank|Belt|firstDay|birthday|attendance/);
    expect((await s.call('GET', `/family-api/photos/classmates/${HANA}`, undefined, 'leilani')).status).toBe(404);
    expect((await s.call('GET', `/family-api/photos/classmates/${NOA}`, undefined, 'leilani')).status).toBe(404); // not a classmate
    expect((await s.call('GET', `/family-api/photos/classmates/${MIA}`, undefined, 'leilani')).status).toBe(404); // own child is not a "classmate"
    await share(s, PUA, false);
    expect((await s.call('GET', `/family-api/photos/classmates/${PUA}`, undefined, 'leilani')).status).toBe(404); // turned off: gone at once
  });
  it('a classmate profile shows only photos that family uploaded, never academy photos through this route', async () => {
    const s = setup({ FAMILY_FLAG_PHOTOS: '1', FAMILY_FLAG_PHOTO_PROFILES: '1' });
    await s.staff('coach', true);
    await s.release(PUA);
    await s.upload([PUA]); // an academy photo of Pua
    await share(s, PUA, true);
    await s.guardian('leilani');
    expect((await s.call('GET', `/family-api/photos/classmates/${PUA}`, undefined, 'leilani')).body.items).toEqual([]);
  });
  it('photo profiles flag off (photos on): 404; signed out: 401', async () => {
    const s = setup({ FAMILY_FLAG_PHOTOS: '1' });
    expect((await s.call('GET', '/family-api/photos/classmates')).status).toBe(401);
    await s.guardian('leilani');
    expect((await s.call('GET', '/family-api/photos/classmates', undefined, 'leilani')).status).toBe(404);
  });
});

describe('P1 weekly "new photos" email (FAMILY_FLAG_PHOTO_DIGEST; fake mailer only)', () => {
  // @ts-expect-error plain .mjs server module
  const load = () => import('../../server/family/photoDigest.mjs');
  // @ts-expect-error plain .mjs server module
  const mailer = async () => (await import('../../server/family/emailAuth.mjs')).createMockEmailSender();
  const G1 = rid('GDNleilani');
  const G2 = rid('GDNnoa');
  const fams = [
    { guardians: [{ id: G1, firstName: 'Leilani', email: 'leilani@example.com' }], children: [{ id: MIA, firstName: 'Mia' }, { id: KAI, firstName: 'Kai' }] },
    { guardians: [{ id: G2, firstName: 'Noa', email: 'noa@example.com' }], children: [{ id: NOA, firstName: 'Noa' }] },
  ];
  const ctx = (release: string[]) => ({ releaseOnFile: (c: string) => release.includes(c), settingsOf: () => ({ profileVisible: false, academyPhotoOptOut: false, allowParentUploadsOfMyChild: false }) });
  async function world(env: Record<string, string> = { FAMILY_FLAG_PHOTOS: '1', FAMILY_FLAG_PHOTO_DIGEST: '1' }) {
    const s = setup(env);
    await s.staff('coach', true);
    await s.release(MIA, KAI, NOA);
    await s.upload([MIA], 2); // 2 photos of Mia
    await s.upload([], 1); // 1 untagged academy photo
    return s;
  }
  it('flag off: nothing (the default)', async () => {
    const { runPhotoDigest } = await load();
    const s = await world({ FAMILY_FLAG_PHOTOS: '1' });
    expect(s.cfg.flags.photoDigest).toBe(false);
    const out = await runPhotoDigest({ cfg: s.cfg, meta: s.meta, families: fams, sender: await mailer(), ctx: ctx([MIA, KAI, NOA]), nowMs: T0, siteUrl: 'https://fam.test' });
    expect(out).toEqual({ sent: 0, drafts: [], skipped: 'flag_off' });
  });
  it('DRY RUN until the wording is approved: drafts with counts only, no other child named, no image, one app link + unsubscribe', async () => {
    const { runPhotoDigest, DIGEST_SUBJECT } = await load();
    const s = await world();
    const m = await mailer();
    const out = await runPhotoDigest({ cfg: s.cfg, meta: s.meta, families: fams, sender: m, ctx: ctx([MIA, KAI, NOA]), nowMs: T0 + 3600_000, siteUrl: 'https://fam.test' });
    expect(out.skipped).toBe('wording_not_approved');
    expect(m.outbox).toHaveLength(0);
    expect(out.sent).toBe(0);
    const leilani = out.drafts.find((d: { to: string }) => d.to === 'leilani@example.com');
    const noa = out.drafts.find((d: { to: string }) => d.to === 'noa@example.com');
    expect(leilani.subject).toBe(DIGEST_SUBJECT);
    expect(leilani.text).toMatch(/^Hi Leilani, new photos have been added to your family page\. Sign in to see them: https:\/\/fam\.test\/family\./);
    expect(leilani.text).toContain('This week: 2 of Mia, 1 new academy photo.');
    // Noa's family: Mia's photos are academy photos to them (release on file), counted but never named
    expect(noa.text).toContain('3 new academy photos');
    expect(noa.text).not.toMatch(/Mia|Kai|Leilani/);
    for (const d of out.drafts) {
      expect(d.text).not.toMatch(/<img|memory:\/\/|\.jpg/);
      expect(d.text).toMatch(/\/family-api\/photos\/digest\/unsubscribe\?t=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{32}$/);
    }
  });
  it('sends only with wordingApproved; unsubscribed guardians and families with nothing new are skipped', async () => {
    const { runPhotoDigest, unsubscribeToken } = await load();
    const s = await world();
    const m = await mailer();
    const r = await s.call('GET', `/family-api/photos/digest/unsubscribe?t=${unsubscribeToken(SECRET, G2)}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatch(/won't get the weekly photo email any more/);
    const out = await runPhotoDigest({ cfg: s.cfg, meta: s.meta, families: fams, sender: m, ctx: ctx([MIA, KAI, NOA]), nowMs: T0 + 3600_000, siteUrl: 'https://fam.test', wordingApproved: true });
    expect(m.outbox.map((x: { to: string }) => x.to)).toEqual(['leilani@example.com']);
    expect(out.sent).toBe(1);
    const later = await runPhotoDigest({ cfg: s.cfg, meta: s.meta, families: fams, sender: m, ctx: ctx([MIA, KAI, NOA]), nowMs: T0 + 8 * 86_400_000, siteUrl: 'https://fam.test', wordingApproved: true });
    expect(later.sent).toBe(0); // nothing new in the last 7 days
  });
  it('unsubscribe link: a forged or edited token is refused', async () => {
    const { unsubscribeToken, readUnsubscribeToken } = await load();
    const t = unsubscribeToken(SECRET, G1);
    expect(readUnsubscribeToken(SECRET, t)).toBe(G1);
    expect(readUnsubscribeToken('x'.repeat(48), t)).toBeNull();
    expect(readUnsubscribeToken(SECRET, `${Buffer.from(G2).toString('base64url')}.${t.split('.')[1]}`)).toBeNull();
    const s = setup();
    expect((await s.call('GET', '/family-api/photos/digest/unsubscribe?t=nope')).status).toBe(400);
  });
});
