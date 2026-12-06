import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture, FIXTURE_CLASSES } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { memoryKidsStore } from '../../server/family/kids.mjs';
// @ts-expect-error plain .mjs server module
import { memoryCommunityStore } from '../../server/family/community.mjs';
// @ts-expect-error plain .mjs server module
import { mintStaffHandoff } from '../../server/family/staff.mjs';

const SECRET = 'f'.repeat(48);
const STAFF = 's'.repeat(40);
const HANDOFF = 'h'.repeat(40);
const T0 = Date.parse('2026-11-18T18:00:00Z');
const rid = (s: string) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);
const cls = (code: string) => FIXTURE_CLASSES.find((c: { code: string }) => c.code === code).id;

function setup(env: Record<string, string> = {}) {
  let t = T0;
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_FLAG_REQUESTS: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_TOKEN: STAFF, FAMILY_STAFF_HANDOFF_SECRET: HANDOFF, FAMILY_FLAG_KIDS: '1', FAMILY_FLAG_COMMUNITY: '1', ...env });
  const requests = memoryRequestStore();
  const kids = memoryKidsStore();
  const community = memoryCommunityStore();
  const logs: string[] = [];
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests, kids, community, now: () => t, log: (s: string) => logs.push(s), siteUrl: 'https://f.test' });
  const jar: Record<string, string> = {};
  async function call(method: string, path: string, body?: unknown, who = '', headers: Record<string, string> = {}) {
    const res = await h(new Request(`https://f.test${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined }), { ip: '203.0.113.9' });
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return { status: res.status, body: (await res.json()) as any };
  }
  async function guardian(who: string, phone: string) {
    await call('POST', '/family-api/auth/phone/start', { phone }, who);
    await call('POST', '/family-api/auth/phone/verify', { phone, code: '246810' }, who);
  }
  const renee = async () => {
    const r = await call('POST', '/family-api/staff/session', { handoff: mintStaffHandoff({ staffName: 'Renee', secret: HANDOFF, now: t }) }, 'renee');
    expect(r.status).toBe(200);
  };
  return { call, guardian, renee, requests, kids, community, logs, jar, advance: (ms: number) => (t += ms), now: () => t };
}

describe('staff sign-in for the Families area', () => {
  it('Office-mode handoff: single use, 2 minutes, right secret only', async () => {
    const s = setup();
    const tok = mintStaffHandoff({ staffName: 'Renee', secret: HANDOFF, now: s.now() });
    expect((await s.call('POST', '/family-api/staff/session', { handoff: tok }, 'k1')).body.name).toBe('Renee');
    expect((await s.call('POST', '/family-api/staff/session', { handoff: tok }, 'k2')).status).toBe(401); // reused
    const late = mintStaffHandoff({ staffName: 'Renee', secret: HANDOFF, now: s.now() });
    s.advance(3 * 60_000);
    expect((await s.call('POST', '/family-api/staff/session', { handoff: late }, 'k3')).status).toBe(401); // expired
    expect((await s.call('POST', '/family-api/staff/session', { handoff: mintStaffHandoff({ staffName: 'X', secret: 'z'.repeat(40), now: s.now() }) }, 'k4')).status).toBe(401);
    expect((await s.call('GET', '/family-api/staff/me', undefined, 'k1')).body.name).toBe('Renee');
    s.advance(8 * 3600_000);
    expect((await s.call('GET', '/family-api/staff/me', undefined, 'k1')).status).toBe(401); // 8-hour session
  });
  it('no handoff secret configured = handoff refused; manual sign-in needs the staff token and a name', async () => {
    const s = setup({ FAMILY_STAFF_HANDOFF_SECRET: '' });
    expect((await s.call('POST', '/family-api/staff/session', { handoff: mintStaffHandoff({ staffName: 'K', secret: HANDOFF }) })).status).toBe(401);
    expect((await s.call('POST', '/family-api/staff/session', { name: 'Renee' })).status).toBe(401);
    expect((await s.call('POST', '/family-api/staff/session', { name: '' }, '', { authorization: `Bearer ${STAFF}` })).status).toBe(400);
    expect((await s.call('POST', '/family-api/staff/session', { name: 'Renee <b>' }, 'k', { authorization: `Bearer ${STAFF}` })).body.name).toBe('Renee b');
  });
  it('family and kid sessions never open staff routes', async () => {
    const s = setup();
    await s.guardian('leilani', '8085550142');
    for (const p of ['/family-api/staff/me', '/family-api/staff/requests', '/family-api/staff/summary', '/family-api/kids/staff/moderation', '/family-api/staff/introductions', '/family-api/staff/grants', '/family-api/staff/verify-links']) {
      expect((await s.call('GET', p, undefined, 'leilani')).status, p).toBe(401);
    }
    const fam = s.jar.leilani.replace('mima_family=', '');
    expect((await s.call('GET', '/family-api/staff/me', undefined, '', { authorization: `Bearer ${fam}` })).status).toBe(401);
    expect((await s.call('GET', '/family-api/staff/me', undefined, '', { cookie: `mima_staff=${fam}` })).status).toBe(401);
  });
});

describe('Family Requests queue', () => {
  it('billing first; staff status + note + reply draft; family never sees the draft until the coach queue marks it sent', async () => {
    const s = setup();
    await s.guardian('leilani', '8085550142');
    const mk = await s.call('POST', '/family-api/requests', { type: 'makeup', studentId: rid('STUmia'), payload: { classId: cls('ID_11'), date: '2026-11-19' } }, 'leilani');
    const pz = await s.call('POST', '/family-api/requests', { type: 'pause', studentId: rid('STUmia'), payload: { startDate: '2026-12-15', endDate: '2027-01-05', reason: 'Family trip to Oahu' } }, 'leilani');
    await s.renee();
    const q = await s.call('GET', '/family-api/staff/requests', undefined, 'renee');
    expect(q.body.requests.map((r: any) => r.type)).toEqual(['pause', 'makeup']);
    expect(q.body.requests[0]).toMatchObject({ studentName: 'Mia Meadow', risk: 'billing', submittedBy: expect.objectContaining({ display: 'Leilani' }) });
    expect(q.body.requests[0].familyId).toBeUndefined();
    const id = pz.body.request.id;
    const up = await s.call('POST', `/family-api/staff/requests/${id}`, { status: 'approved', adminNote: 'Paused in Spark', replyDraft: 'Aloha Leilani! Mia’s pause is set for Dec 15 – Jan 5. Have a wonderful trip!' }, 'renee');
    expect(up.body.request.history.at(-1).by).toBe('staff:Renee');
    expect((await s.call('POST', `/family-api/staff/requests/${id}`, { status: 'withdrawn' }, 'renee')).status).toBe(400);
    let fam = await s.call('GET', '/family-api/requests', undefined, 'leilani');
    let mine = fam.body.requests.find((r: any) => r.id === id);
    expect(mine.status).toBe('approved');
    expect(mine.reply).toBeNull();
    expect(JSON.stringify(fam.body)).not.toMatch(/Paused in Spark|wonderful trip/);
    // coach review queue on `test` (contract)
    const rep = await s.call('GET', '/family-api/staff/replies', undefined, 'renee');
    expect(rep.body.replies).toEqual([expect.objectContaining({ requestId: id, draft: expect.stringContaining('Aloha Leilani') })]);
    expect((await s.call('POST', `/family-api/staff/replies/${id}/sent`, { reviewedBy: 'Milo', text: rep.body.replies[0].draft }, 'renee')).status).toBe(200);
    expect((await s.call('POST', `/family-api/staff/replies/${id}/sent`, { reviewedBy: 'Milo', text: 'x' }, 'renee')).status).toBe(409);
    fam = await s.call('GET', '/family-api/requests', undefined, 'leilani');
    mine = fam.body.requests.find((r: any) => r.id === id);
    expect(mine.reply).toMatch(/message reviewed by Coach Milo for accuracy/);
    expect(mk.status).toBe(201);
    const sum = await s.call('GET', '/family-api/staff/summary', undefined, 'renee');
    expect(sum.body).toMatchObject({ requests: 1, billing: 0, replies: 0 });
  });
});

describe('desks: consent, moderation, introductions, grants, verify links', () => {
  it('consent verified by the signed-in staff member (name from the session); moderation urgent first', async () => {
    const s = setup();
    await s.guardian('leilani', '8085550142');
    const c = await s.call('POST', '/family-api/kids/guardian/consent', { studentId: rid('STUmia'), agree: true, version: 'kids-v1' }, 'leilani');
    await s.renee();
    expect((await s.call('GET', '/family-api/staff/summary', undefined, 'renee')).body.consents).toBe(1);
    const v = await s.call('POST', `/family-api/kids/staff/consents/${c.body.id}/verify`, { minorConfirmed: true, guardianIdChecked: true }, 'renee');
    expect(v.body.status).toBe('verified');
    expect((await s.kids.get('consent', c.body.id)).verifiedBy).toBe('Renee');
    await s.kids.put('mod', { id: 'mod_aaaaaaaaaaaaaaaa', kind: 'filter', flags: ['profanity'], priority: 1, status: 'open', createdAt: '2026-11-18T17:00:00.000Z', fromKid: 'kid_x' });
    await s.kids.put('mod', { id: 'mod_bbbbbbbbbbbbbbbb', kind: 'filter', flags: ['severe'], priority: 3, status: 'open', createdAt: '2026-11-18T17:30:00.000Z', fromKid: 'kid_x' });
    const q = await s.call('GET', '/family-api/kids/staff/moderation', undefined, 'renee');
    expect(q.body.items[0].flags).toEqual(['severe']);
    expect((await s.call('GET', '/family-api/staff/summary', undefined, 'renee')).body).toMatchObject({ moderation: 2, urgent: 1 });
  });
  it('grants and verification links: list, issue, revoke', async () => {
    const s = setup();
    await s.guardian('leilani', '8085550142');
    await s.renee();
    const g = await s.call('POST', '/family-api/staff/grants', { minutes: 60, label: 'Trial family: Sam' }, 'renee');
    expect(g.status).toBe(201);
    let list = await s.call('GET', '/family-api/staff/grants', undefined, 'renee');
    expect(list.body.grants[0]).toMatchObject({ label: 'Trial family: Sam', state: 'unused', by: 'staff' });
    await s.call('POST', `/family-api/staff/grants/${g.body.grant.id}/revoke`, {}, 'renee');
    list = await s.call('GET', '/family-api/staff/grants', undefined, 'renee');
    expect(list.body.grants[0].state).toBe('revoked');
    const l = await s.call('POST', '/family-api/community/verify-links', { studentId: rid('STUmia'), recipient: 'Island alternative school', ttl: '1w' }, 'leilani');
    expect(l.status).toBe(201);
    const vl = await s.call('GET', '/family-api/staff/verify-links', undefined, 'renee');
    expect(vl.body.links[0]).toMatchObject({ studentName: 'Mia Meadow', recipient: 'Island alternative school', state: 'not_opened', views: 0 });
    await s.call('POST', `/family-api/staff/verify-links/${vl.body.links[0].id}/revoke`, {}, 'renee');
    const token = l.body.url.split('/v/')[1];
    expect((await s.call('GET', `/family-api/verify/${token}`, undefined, '', { 'x-viewer': 'viewerAAAAAAAAAAAAAAAA' })).status).toBe(410);
    expect(s.logs.join('\n')).not.toMatch(/Renee|Mia|Leilani|555/);
  });
  it('community lists answer 404 when the community flag is off', async () => {
    const s = setup({ FAMILY_FLAG_COMMUNITY: '' });
    await s.renee();
    expect((await s.call('GET', '/family-api/staff/grants', undefined, 'renee')).status).toBe(404);
    expect((await s.call('GET', '/family-api/staff/summary', undefined, 'renee')).body.introductions).toBeUndefined();
  });
});
