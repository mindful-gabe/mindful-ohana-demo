// Community layer: opt-in sharing (default nothing), vetted prospect access, recommendations, verified record links.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { communitySeed, familyFixture } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { blobsCommunityStore, cleanSharing, memoryCommunityStore, signToken, verifyToken } from '../../server/family/community.mjs';
// @ts-expect-error plain .mjs server module
import { tenure as serverTenure } from '../../server/family/tenure.mjs';
import { tenure as clientTenure } from '../../src/family/domain';

const SECRET = 'c'.repeat(48);
const STAFF = 's'.repeat(40);
const MIA = 'recDemoSTUmiaXXXX';
const OTHER = 'recDemoSTUotherXX';
const T0 = Date.parse('2026-11-18T18:00:00Z');

function setup({ seed = true } = {}) {
  let t = T0;
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_TOKEN: STAFF, FAMILY_FLAG_COMMUNITY: '1' });
  const community = memoryCommunityStore();
  if (seed) for (const [id, familyId, settings] of communitySeed(SECRET)) community.sharing.set(id, { familyId, settings, updatedAt: 'x' });
  const logs: string[] = [];
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests: memoryRequestStore(), community, now: () => t, log: (s: string) => logs.push(s), siteUrl: 'https://family.test' });
  const cookies: Record<string, string> = {};
  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, who = 'a') {
    const res = await h(
      new Request(`https://family.test${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookies[who] ? { cookie: cookies[who] } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined }),
      { ip: '198.51.100.7' },
    );
    const sc = res.headers.get('set-cookie');
    if (sc) cookies[who] = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }
  async function family(phone = '8085550142', who = 'a') {
    await call('POST', '/family-api/auth/phone/start', { phone }, {}, who);
    await call('POST', '/family-api/auth/phone/verify', { phone, code: '246810' }, {}, who);
  }
  async function prospectByPhone(phone = '8085550199') {
    await call('POST', '/family-api/prospect/otp/start', { phone });
    const r = await call('POST', '/family-api/prospect/otp/verify', { phone, code: '246810' });
    return r.body.token as string;
  }
  return { call, family, prospectByPhone, community, logs, advance: (ms: number) => (t += ms) };
}

describe('sharing settings', () => {
  it('default is nothing; extras without a visible name collapse to nothing', () => {
    expect(cleanSharing(null)).toEqual({ name: 'none', photo: false, classAndRank: false, recommend: false, reviewUrl: null });
    expect(cleanSharing({ name: 'none', photo: true, recommend: true })).toEqual(cleanSharing(null));
    expect(() => cleanSharing({ name: 'full', age: true })).toThrow(/Unexpected/);
    expect(() => cleanSharing({ name: 'full', reviewUrl: 'https://evil.example/x' })).toThrow(/Google review/);
    expect(cleanSharing({ name: 'full', reviewUrl: 'https://g.page/r/abc' }).reviewUrl).toBe('https://g.page/r/abc');
  });
  it('a family can only change its own children, and every change is audit-logged without PII', async () => {
    const { call, family, community } = setup({ seed: false });
    await family();
    const g = await call('GET', '/family-api/community/sharing');
    expect(g.body.sharing.every((x: { settings: { name: string } }) => x.settings.name === 'none')).toBe(true);
    expect((await call('PUT', '/family-api/community/sharing', { studentId: OTHER, settings: { name: 'full' } })).status).toBe(403);
    const ok = await call('PUT', '/family-api/community/sharing', { studentId: MIA, settings: { name: 'initial', classAndRank: true } });
    expect(ok.body.settings).toMatchObject({ name: 'initial', classAndRank: true, photo: false });
    expect(community.audit).toHaveLength(1);
    expect(community.audit[0]).toMatchObject({ action: 'sharing_changed', before: { name: 'none' }, after: { name: 'initial' } });
    expect(JSON.stringify(community.audit)).not.toMatch(/Mia|Meadow|recDemoSTU|555/);
  });
});

describe('prospect access', () => {
  it('no roster without vetting; phone-confirmed prospects see only opted-in students at their chosen level', async () => {
    const s = setup();
    expect((await s.call('GET', '/family-api/prospect/roster')).status).toBe(401);
    const token = await s.prospectByPhone();
    const r = await s.call('GET', '/family-api/prospect/roster', undefined, { authorization: `Prospect ${token}` });
    expect(r.status).toBe(200);
    const names = r.body.students.map((x: { name: string }) => x.name).sort();
    expect(names).toEqual(['Ema Kahale', 'Hana Sato', 'Ivo R.', 'Lucas M.', 'Pualani Marsh']);
    const lucas = r.body.students.find((x: { name: string }) => x.name === 'Lucas M.');
    expect(lucas.rank).toBeNull(); // class & rank not shared
    expect(lucas.className).toBeNull();
    for (const x of r.body.students) expect(String(x.className ?? '')).not.toMatch(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b|\d(am|pm)|:\d\d/i);
    const withoutHandles = { ...r.body, students: r.body.students.map(({ handle: _h, ...rest }: Record<string, unknown>) => rest) };
    expect(JSON.stringify(withoutHandles)).not.toMatch(/recDemoSTU|firstDay|"age"|ageGroup|555|@example/);
    for (const st of r.body.students) {
      expect(st.handle).toMatch(/^h_[A-Za-z0-9_-]{16,32}$/);
      expect(st.handle).not.toMatch(/recDemoSTU|@|\+1/);
    }
  });
  it('access expires (default 1 hour)', async () => {
    const s = setup();
    const token = await s.prospectByPhone();
    s.advance(61 * 60_000);
    expect((await s.call('GET', '/family-api/prospect/roster', undefined, { authorization: `Prospect ${token}` })).status).toBe(401);
  });
  it('member referral link: single use, time-limited, revocable by staff', async () => {
    const s = setup();
    await s.family();
    const g = await s.call('POST', '/family-api/community/referral', { minutes: 60, label: 'for Auntie Lani' });
    expect(g.status).toBe(201);
    const grant = new URL(g.body.grant.url).searchParams.get('grant');
    const a = await s.call('POST', '/family-api/prospect/grant', { grant });
    expect(a.status).toBe(200);
    expect((await s.call('POST', '/family-api/prospect/grant', { grant })).status).toBe(403); // used once already
    const auth = { authorization: `Prospect ${a.body.token}` };
    expect((await s.call('GET', '/family-api/prospect/roster', undefined, auth)).status).toBe(200);
    expect((await s.call('POST', `/family-api/staff/grants/${g.body.grant.id}/revoke`, {}, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await s.call('POST', `/family-api/staff/grants/${g.body.grant.id}/revoke`, {}, { authorization: `Bearer ${STAFF}` })).status).toBe(200);
    expect((await s.call('GET', '/family-api/prospect/roster', undefined, auth)).status).toBe(401); // revoking ends its sessions
  });
  it('staff can issue grants only with the staff token', async () => {
    const s = setup();
    expect((await s.call('POST', '/family-api/staff/grants', { minutes: 120 })).status).toBe(401);
    const ok = await s.call('POST', '/family-api/staff/grants', { minutes: 120, label: 'Open house' }, { authorization: `Bearer ${STAFF}` });
    expect(ok.body.grant.minutes).toBe(120);
  });
});

describe('recommendation requests', () => {
  it('only to families who opted in; relayed with no contact details; the family accepts or declines', async () => {
    const s = setup();
    const token = await s.prospectByPhone();
    const auth = { authorization: `Prospect ${token}` };
    const roster = (await s.call('GET', '/family-api/prospect/roster', undefined, auth)).body.students;
    const ivo = roster.find((x: { name: string }) => x.name === 'Ivo R.');
    const pua = roster.find((x: { name: string }) => x.name === 'Pualani Marsh');
    expect(pua.reviewUrl).toBe('https://g.page/r/demo-review');
    expect((await s.call('POST', '/family-api/prospect/recommend', { handle: ivo.handle, name: 'Sam' }, auth)).status).toBe(404);
    expect((await s.call('POST', '/family-api/prospect/recommend', { handle: pua.handle, name: 'Sam', note: 'How is Samurai Squad for a shy 8-year-old?', contact: '(808) 555-0177' }, auth)).status).toBe(201);
    // Pualani's guardian signs in and sees it
    await s.family('8085550171', 'pua');
    const inbox = await s.call('GET', '/family-api/community/recommendations', undefined, {}, 'pua');
    expect(inbox.body.requests).toHaveLength(1);
    expect(inbox.body.requests[0]).toMatchObject({ prospectName: 'Sam', status: 'new', studentName: 'Pualani' });
    expect(JSON.stringify(inbox.body)).not.toMatch(/555|\+1|phone/);
    const ans = await s.call('POST', `/family-api/community/recommendations/${inbox.body.requests[0].id}/accept`, {}, {}, 'pua');
    expect(ans.body.status).toBe('accepted');
    // Another family can't answer it
    await s.family('8085550142', 'a');
    expect((await s.call('POST', `/family-api/community/recommendations/${inbox.body.requests[0].id}/decline`, {}, {}, 'a')).status).toBe(404);
    // Staff intro queue: staff token only; holds the prospect's contact until the intro is done, then drops it
    expect((await s.call('GET', '/family-api/staff/introductions')).status).toBe(401);
    const staff = { authorization: `Bearer ${STAFF}` };
    const q = await s.call('GET', '/family-api/staff/introductions', undefined, staff);
    expect(q.body.introductions).toHaveLength(1);
    expect(q.body.introductions[0]).toMatchObject({ prospectName: 'Sam', prospectContact: '+18085550177', studentName: 'Pualani Marsh' });
    expect((await s.call('POST', `/family-api/staff/introductions/${q.body.introductions[0].id}/done`, {}, staff)).status).toBe(200);
    expect((await s.call('GET', '/family-api/staff/introductions', undefined, staff)).body.introductions).toHaveLength(0);
    expect((await s.community.getRec(q.body.introductions[0].id)).prospectContact).toBeNull();
    expect(s.logs.join('\n')).not.toMatch(/555|Sam\b|Pualani/);
  });
  it('handles are per-session (no cross-session tracking of a child)', async () => {
    const s = setup();
    const t1 = await s.prospectByPhone('8085550191');
    const t2 = await s.prospectByPhone('8085550192');
    const h1 = (await s.call('GET', '/family-api/prospect/roster', undefined, { authorization: `Prospect ${t1}` })).body.students.map((x: { handle: string }) => x.handle);
    const h2 = (await s.call('GET', '/family-api/prospect/roster', undefined, { authorization: `Prospect ${t2}` })).body.students.map((x: { handle: string }) => x.handle);
    expect(h1.some((h: string) => h2.includes(h))).toBe(false);
  });
});

describe('verified record links', () => {
  it('single recipient, expires a set time after FIRST use, revocable, every view logged', async () => {
    const s = setup();
    await s.family();
    expect((await s.call('POST', '/family-api/community/verify-links', { studentId: OTHER, recipient: 'X', ttl: '1h' })).status).toBe(403);
    const made = await s.call('POST', '/family-api/community/verify-links', { studentId: MIA, recipient: 'Maui alternative school admissions', ttl: '1h' });
    expect(made.status).toBe(201);
    const token = made.body.url.split('/v/')[1];
    s.advance(3 * 86400_000); // unopened links don't start their clock
    const view = (viewer: string) => s.call('GET', `/family-api/verify/${token}`, undefined, { 'x-viewer': viewer });
    const first = await view('viewerAAAAAAAAAAAAAAAA');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ verifiedBy: 'Mindful Martial Arts', student: { name: 'Mia Meadow' }, currentRank: 'White Belt, 3 Red Stripes', classesAttended: 214, tenure: '2 years, 3 months' });
    expect(first.body.promotions).toHaveLength(3);
    expect(JSON.stringify(first.body)).not.toMatch(/555|@example|birth|recDemoGRD/);
    expect((await view('viewerBBBBBBBBBBBBBBBB')).status).toBe(403); // someone else
    s.advance(30 * 60_000);
    expect((await view('viewerAAAAAAAAAAAAAAAA')).status).toBe(200);
    s.advance(31 * 60_000);
    expect((await view('viewerAAAAAAAAAAAAAAAA')).status).toBe(410); // 1 hour after first use
    const links = await s.call('GET', '/family-api/community/verify-links');
    expect(links.body.links[0].views).toBe(3);
  });
  it('a revoked link stops working; forged tokens fail', async () => {
    const s = setup();
    await s.family();
    const made = await s.call('POST', '/family-api/community/verify-links', { studentId: MIA, recipient: 'Private school', ttl: '1w' });
    const token = made.body.url.split('/v/')[1];
    const id = (await s.call('GET', '/family-api/community/verify-links')).body.links[0].id;
    await s.call('POST', `/family-api/community/verify-links/${id}/revoke`, {});
    expect((await s.call('GET', `/family-api/verify/${token}`, undefined, { 'x-viewer': 'viewerAAAAAAAAAAAAAAAA' })).status).toBe(410);
    const forged = token.replace(/.$/, (c: string) => (c === 'A' ? 'B' : 'A'));
    expect((await s.call('GET', `/family-api/verify/${forged}`, undefined, { 'x-viewer': 'viewerAAAAAAAAAAAAAAAA' })).status).toBe(410);
  });
  it('tokens verify kind, signature and expiry', () => {
    const t = signToken('vfy', 'vl_abc', T0 + 1000, SECRET);
    expect(verifyToken(t, 'vfy', SECRET, T0)?.id).toBe('vl_abc');
    expect(verifyToken(t, 'grant', SECRET, T0)).toBeNull();
    expect(verifyToken(t, 'vfy', SECRET, T0 + 2000)).toBeNull();
    expect(verifyToken(t, 'vfy', 'z'.repeat(48), T0)).toBeNull();
  });
  it('server and client tenure agree', () => {
    for (const [a, b] of [['2024-08-12', '2026-11-18'], ['2026-11-02', '2026-11-18'], ['2023-01-31', '2026-02-28']]) expect(serverTenure(a, b)).toEqual(clientTenure(a, b));
  });
});

describe('community switch and storage', () => {
  it('is off unless FAMILY_FLAG_COMMUNITY is set', async () => {
    const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET });
    expect(cfg.flags.community).toBe(false);
    const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests: memoryRequestStore() });
    for (const p of ['/family-api/prospect/roster', '/family-api/community/sharing', '/family-api/verify/vfy.a.b.c']) {
      const r = await h(new Request(`https://family.test${p}`), { ip: '1.2.3.4' });
      expect(r.status).toBe(404);
    }
  });
  it('the Blobs store keeps sharing, links and recs per gym', async () => {
    const data = new Map<string, unknown>();
    const fake = () => ({
      setJSON: async (k: string, v: unknown) => void data.set(k, JSON.parse(JSON.stringify(v))),
      get: async (k: string) => (data.has(k) ? JSON.parse(JSON.stringify(data.get(k))) : null),
      list: async ({ prefix }: { prefix: string }) => ({ blobs: [...data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
    });
    const a = blobsCommunityStore(fake, 'mima');
    const b = blobsCommunityStore(fake, 'other');
    await a.setSharing('s1', { familyId: 'f1', settings: { name: 'full' } });
    await a.setSharing('s2', { familyId: 'f2', settings: { name: 'none' } });
    await a.putLink({ id: 'l1', familyId: 'f1' });
    await a.putRec({ id: 'r1', familyId: 'f2' });
    expect((await a.listShared()).map((x: { studentId: string }) => x.studentId)).toEqual(['s1']);
    expect(await b.listShared()).toEqual([]);
    expect((await a.linksForFamily('f1')).length).toBe(1);
    expect((await a.recsForFamily('f1')).length).toBe(0);
    expect(await a.getLink('nope')).toBeNull();
  });
});
