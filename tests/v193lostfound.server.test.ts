// v1.9.3 Lost & Found, server: flag, public /lost page (no names), photos via the function, claim form (same-origin,
// rate limit, honeypot), coach/admin routes, 60-day drop-off. Fake data only; no Airtable, no texts.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { lostFoundEnabled, lostFoundText, parseClaim, publicItems, pruneItems, renderLostPage } from '../server/lostFound.mjs';
// @ts-expect-error plain .mjs server module
import { signReviewedText } from '../server/reviewers.mjs';

const NOW = Date.parse('2026-11-18T20:00:00Z'); // Wed 10 AM HST
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);

function setup(env: Record<string, string> = {}, profile = 'test', clock = { t: NOW }) {
  const e = { AIRTABLE_PAT: 'patFAKEunitTest193.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...env };
  const cfg = loadSecureConfig(e);
  const store = memoryStore();
  const calls: string[] = [];
  const client = { fields: {}, request: async (...a: unknown[]) => (calls.push(String(a[0])), {}) };
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { client, store, now: () => clock.t, log: (s: string) => logs.push(s) });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: clock.t }, e.SESSION_SECRET).token;
  const call = (path: string, o: { method?: string; coach?: string; body?: unknown; raw?: Uint8Array; type?: string; origin?: string | null; sfs?: string; ip?: string; device?: boolean } = {}) => {
    const headers: Record<string, string> = {};
    if (o.origin !== null) headers.Origin = o.origin ?? 'http://x.test';
    if (o.device !== false) headers.Authorization = `Bearer ${tok('device')}`;
    if (o.coach) headers['X-Coach-Token'] = o.coach;
    if (o.sfs) headers['Sec-Fetch-Site'] = o.sfs;
    let body: BodyInit | undefined;
    if (o.raw) (body = o.raw as unknown as BodyInit), (headers['Content-Type'] = o.type ?? 'image/jpeg');
    else if (typeof o.body === 'string') (body = o.body), (headers['Content-Type'] = o.type ?? 'application/x-www-form-urlencoded');
    else if (o.body !== undefined) (body = JSON.stringify(o.body)), (headers['Content-Type'] = 'application/json');
    return h(new Request(`http://x.test${path}`, { method: o.method ?? 'GET', headers, body }), { ip: o.ip ?? '5.5.5.5' });
  };
  const addItem = async (note = 'Blue water bottle', photos = 1) => {
    const r = await call('/api/lostfound/items', { method: 'POST', coach: tok('coach'), body: { note, requestId: `req-${Math.random().toString(36).slice(2, 10)}` } });
    const id = (await r.json()).item.id as string;
    for (let i = 0; i < photos; i++) await call(`/api/lostfound/items/${id}/photo`, { method: 'POST', coach: tok('coach'), raw: JPEG });
    return id;
  };
  return { call, tok, store, cfg, logs, calls, addItem, clock };
}

describe('v1.9.3 Lost & Found: flag', () => {
  it('TEST on unless MIMA_LOST_FOUND=0; production only with MIMA_LOST_FOUND=1', async () => {
    expect(lostFoundEnabled({}, 'test')).toBe(true);
    expect(lostFoundEnabled({ MIMA_LOST_FOUND: '0' }, 'test')).toBe(false);
    expect(lostFoundEnabled({}, 'production')).toBe(true); // v1.14.18: on in LIVE too
    expect(lostFoundEnabled({ MIMA_LOST_FOUND: '0' }, 'production')).toBe(false);
    expect(lostFoundEnabled({ MIMA_LOST_FOUND: '1' }, 'production')).toBe(true);
    const p = setup({ MIMA_LOST_FOUND: '0' }, 'production');
    expect((await p.call('/lost', { origin: null, device: false })).status).toBe(404);
    expect((await p.call('/api/lostfound/items', { coach: p.tok('coach') })).status).toBe(404);
    const s = setup();
    expect((await (await s.call('/api/office/status')).json()).lostFound).toBe(true);
  });
});

describe('v1.9.3 Lost & Found: coach + admin routes', () => {
  it('needs a coach session; adds an item + photos (JPEG/PNG bytes checked, max 4); idempotent by requestId', async () => {
    const s = setup();
    expect((await s.call('/api/lostfound/items', { method: 'POST', body: { note: 'x', requestId: 'req-000001' } })).status).toBe(403);
    const r1 = await (await s.call('/api/lostfound/items', { method: 'POST', coach: s.tok('coach'), body: { note: 'Red <b>hat</b>', requestId: 'req-000001' } })).json();
    expect(r1.item).toMatchObject({ foundOn: '2026-11-18', note: 'Red b hat /b', photos: 0, status: 'unclaimed' });
    const r2 = await (await s.call('/api/lostfound/items', { method: 'POST', coach: s.tok('coach'), body: { note: 'x', requestId: 'req-000001' } })).json();
    expect(r2).toMatchObject({ duplicate: true, item: { id: r1.item.id } });
    expect((await s.call('/api/lostfound/items', { method: 'POST', coach: s.tok('coach'), body: { note: 'x', studentName: 'Kai' } })).status).toBe(400);
    const id = r1.item.id;
    expect((await s.call(`/api/lostfound/items/${id}/photo`, { method: 'POST', coach: s.tok('coach'), raw: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]) })).status).toBe(415);
    for (let i = 0; i < 4; i++) expect((await s.call(`/api/lostfound/items/${id}/photo`, { method: 'POST', coach: s.tok('coach'), raw: JPEG })).status).toBe(200);
    expect((await s.call(`/api/lostfound/items/${id}/photo`, { method: 'POST', coach: s.tok('coach'), raw: JPEG })).status).toBe(409);
    expect(s.calls).toEqual([]); // nothing reached Airtable
  });
  it('the list: claims (names + phones) only for admin; status Claimed by X / Donated is admin only', async () => {
    const s = setup();
    const id = await s.addItem();
    await s.call('/api/lost/claim', { method: 'POST', device: false, body: `itemId=${id}&name=Leah+Test&phone=808-555-0181`, sfs: 'same-origin' });
    const coachList = await (await s.call('/api/lostfound/items', { coach: s.tok('coach') })).json();
    expect(coachList.items[0].claims).toBeUndefined();
    expect(coachList.items[0].claimCount).toBe(1);
    const adminList = await (await s.call('/api/lostfound/items', { coach: s.tok('admin') })).json();
    expect(adminList.items[0].claims[0]).toMatchObject({ name: 'Leah Test', phone: '+18085550181' });
    expect((await s.call(`/api/lostfound/items/${id}/status`, { method: 'POST', coach: s.tok('coach'), body: { status: 'donated' } })).status).toBe(403);
    expect((await s.call(`/api/lostfound/items/${id}/status`, { method: 'POST', coach: s.tok('admin'), body: { status: 'claimed' } })).status).toBe(400);
    const ok = await (await s.call(`/api/lostfound/items/${id}/status`, { method: 'POST', coach: s.tok('admin'), body: { status: 'claimed', claimedBy: 'Leah Test' } })).json();
    expect(ok.item).toMatchObject({ status: 'claimed', claimedBy: 'Leah Test' });
  });
});

describe('v1.9.3 Lost & Found: the public /lost page', () => {
  it('no session needed, opens cross-site (a text / Wix link); unclaimed items only; photos, date, note; NO names; no JS', async () => {
    const s = setup();
    const a = await s.addItem('Blue water bottle', 2);
    const b = await s.addItem('Gi top size 2', 1);
    await s.addItem('No photo yet', 0);
    await s.call(`/api/lostfound/items/${b}/status`, { method: 'POST', coach: s.tok('admin'), body: { status: 'donated' } });
    const r = await s.call('/lost', { origin: null, device: false, sfs: 'cross-site' });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/text\/html/);
    expect(r.headers.get('content-security-policy')).toMatch(/default-src 'none'.*img-src 'self'.*form-action 'self'/);
    const html = await r.text();
    expect(html).toContain('Blue water bottle');
    expect(html).not.toContain('Gi top size 2');
    expect(html).not.toContain('No photo yet');
    expect(html).toContain(`/api/lost/photo/${a}/0`);
    expect(html).toContain(`/api/lost/photo/${a}/1`);
    expect(html).toContain('This might be ours');
    expect(html).toContain('name="website"'); // honeypot
    expect(html).not.toMatch(/<script/i);
    const img = await s.call(`/api/lost/photo/${a}/0`, { origin: null, device: false });
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/jpeg');
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(JPEG);
    expect((await s.call(`/api/lost/photo/${a}/5`, { origin: null, device: false })).status).toBe(404);
  });
  it('page text escapes the note; publicItems has no names / claims', () => {
    const items = [{ id: 'lf_aaaaaaaaaa', foundOn: '2026-11-18', createdAt: '2026-11-18T20:00:00Z', note: '<img src=x onerror=1>', photos: 1, status: 'unclaimed', claimedBy: 'Leah', claims: [{ name: 'Leah', phone: '+18085550181' }] }];
    const pub = publicItems(items, '2026-11-18');
    expect(pub).toEqual([{ id: 'lf_aaaaaaaaaa', foundOn: '2026-11-18', note: '<img src=x onerror=1>', photos: ['/api/lost/photo/lf_aaaaaaaaaa/0'] }]);
    const html = renderLostPage(pub);
    expect(html).toContain('&lt;img src=x onerror=1&gt;');
    expect(html).not.toContain('Leah');
  });
  it('items drop off 60 days after found (photos deleted too)', async () => {
    const clock = { t: NOW };
    const s = setup({}, 'test', clock);
    const id = await s.addItem('Old towel', 1);
    expect(s.store._map.has(`lf:photo:${id}:0`)).toBe(true);
    clock.t = NOW + 60 * 86400e3;
    expect(await (await s.call('/lost', { origin: null, device: false })).text()).toContain('Old towel');
    clock.t = NOW + 61 * 86400e3;
    expect(await (await s.call('/lost', { origin: null, device: false })).text()).not.toContain('Old towel');
    expect(s.store._map.has(`lf:photo:${id}:0`)).toBe(false);
    expect(pruneItems([{ foundOn: '2026-01-01' }], '2026-11-18').items).toEqual([]);
  });
});

describe('v1.9.3 Lost & Found: claim form', () => {
  it('same-origin POST only; stores name + phone on the item; redirects back with a thank-you', async () => {
    const s = setup();
    const id = await s.addItem();
    expect((await s.call('/api/lost/claim', { method: 'POST', device: false, origin: null, body: `itemId=${id}&name=Leah&phone=8085550181` })).status).toBe(403);
    expect((await s.call('/api/lost/claim', { method: 'POST', device: false, origin: 'https://evil.example', body: `itemId=${id}&name=Leah&phone=8085550181` })).status).toBe(403);
    expect((await s.call('/api/lost/claim', { method: 'POST', device: false, sfs: 'cross-site', body: `itemId=${id}&name=Leah&phone=8085550181` })).status).toBe(403);
    expect((await s.call('/api/lost/claim', { method: 'POST', device: false, origin: 'https://evil.example', sfs: 'same-origin', body: `itemId=${id}&name=Leah&phone=8085550181` })).status).toBe(403);
    // Safari/Chrome send Origin: null on a form POST from a no-referrer page; Sec-Fetch-Site (browser-set) decides.
    expect((await s.call('/api/lost/claim', { method: 'POST', device: false, origin: 'null', sfs: 'same-origin', ip: '8.8.8.1', body: `itemId=${id}&name=Leah+Test&phone=8085550181` })).status).toBe(303);
    const r = await s.call('/api/lost/claim', { method: 'POST', device: false, sfs: 'same-origin', body: `itemId=${id}&name=Leah+Test&phone=(808)+555-0181` });
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/lost?sent=1');
    expect(await (await s.call('/lost?sent=1', { origin: null, device: false })).text()).toContain('Mahalo! We got your message');
    const bad = await s.call('/api/lost/claim', { method: 'POST', device: false, ip: '6.6.6.6', body: `itemId=${id}&name=L&phone=12` });
    expect(bad.headers.get('location')).toBe('/lost?sent=bad');
  });
  it('honeypot: looks fine, stores nothing; rate limit 3 a minute and 10 a day per IP', async () => {
    const s = setup();
    const id = await s.addItem();
    const hp = await s.call('/api/lost/claim', { method: 'POST', device: false, body: `itemId=${id}&name=Bot&phone=8085550100&website=spam.example` });
    expect(hp.headers.get('location')).toBe('/lost?sent=1');
    const list = async () => (await (await s.call('/api/lostfound/items', { coach: s.tok('admin') })).json()).items[0].claims;
    expect(await list()).toEqual([]);
    const send = (ip: string) => s.call('/api/lost/claim', { method: 'POST', device: false, ip, body: `itemId=${id}&name=Leah+Test&phone=8085550181` });
    const ips = await Promise.all([send('7.7.7.7'), send('7.7.7.7'), send('7.7.7.7'), send('7.7.7.7')]);
    expect(ips.map((r: Response) => r.headers.get('location'))).toEqual(['/lost?sent=1', '/lost?sent=1', '/lost?sent=1', '/lost?sent=rate']);
    expect(parseClaim({ itemId: 'lf_aaaaaaaaaa', name: 'Leah', phone: '18085550181' })).toMatchObject({ phone: '+18085550181', honeypot: false });
  });
});

describe('v1.9.3 Lost & Found: the text', () => {
  it("Gabe's template, one permanent /lost link; the reviewer's signature is added at send", () => {
    const t = lostFoundText('https://attendance-test.example.invalid/');
    // GDB-25 (Gabe): "Aloha <guardian first name>," and the pickup note, always.
    expect(t).toBe('Aloha there, something was left at the studio today. Is it yours? See photos: https://attendance-test.example.invalid/lost. The item is available for pickup in the storage shed outside the studio entrance. Mahalo! - Mindful Martial Arts Team');
    expect(lostFoundText('https://x.test', undefined, { guardian: 'Leah', dayword: 'yesterday' })).toMatch(/^Aloha Leah, something was left at the studio yesterday\. /);
    expect(signReviewedText(t, { key: 'milo', title: 'Coach', first: 'Milo' })).toMatch(/See photos: https:\/\/attendance-test\.example\.invalid\/lost\. The item is available for pickup in the storage shed outside the studio entrance\. Mahalo!\nAloha, Coach Milo \(drafted with some AI help\)$/);
  });
});
