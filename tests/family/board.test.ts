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
import { createFakeOtp, createOtpProvider, createQuoOtp, memoryOtpStore, OTP_TTL_MS } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { memoryKidsStore } from '../../server/family/kids.mjs';
// @ts-expect-error plain .mjs server module
import { memoryBoardStore, cleanWebsite } from '../../server/family/board.mjs';
// @ts-expect-error plain .mjs server module
import { cleanMoves, curriculumFor, levelIndexOfRank } from '../../server/family/curriculum.mjs';
// @ts-expect-error plain .mjs server module
import { createMockGoogle, createMockQuoFetch } from '../../server/family/devAuthMock.mjs';

const SECRET = 'b'.repeat(48);
const STAFF = 's'.repeat(40);
const T0 = Date.parse('2026-11-18T18:00:00Z'); // 8:00 AM HST, Wed Nov 18 2026
const rid = (s: string) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);
const cls = (code: string) => FIXTURE_CLASSES.find((c: { code: string }) => c.code === code).id;
const PHONES: Record<string, string> = { leilani: '8085550142', pua: '8085550171', noa: '8085550199', other: '8085550177' };
const MIA = rid('STUmia');
const KAI = rid('STUkai');
const staff = { authorization: `Bearer ${STAFF}` };
type R = { status: number; body: any };

function setup(env: Record<string, string> = {}, extra: Record<string, unknown> = {}) {
  let t = T0;
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_TOKEN: STAFF, FAMILY_FLAG_KIDS: '1', FAMILY_FLAG_STUDIO_EVENTS: '1', FAMILY_FLAG_OPPORTUNITIES: '1', ...env });
  const requests = memoryRequestStore();
  const board = memoryBoardStore();
  const logs: string[] = [];
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests, kids: memoryKidsStore(), board, now: () => t, log: (s: string) => logs.push(s), ...extra });
  const jar: Record<string, string> = {};
  let ipN = 1;
  async function call(method: string, path: string, body?: unknown, who = '', headers: Record<string, string> = {}): Promise<R> {
    const res = await h(new Request(`https://family.test${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined }), { ip: `198.51.100.${ipN++ % 200}` });
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }
  async function guardian(who: string) {
    await call('POST', '/family-api/auth/phone/start', { phone: PHONES[who] }, who);
    const r = await call('POST', '/family-api/auth/phone/verify', { phone: PHONES[who], code: '246810' }, who);
    expect(r.status).toBe(200);
  }
  async function onboard(gWho: string, student: string, username: string, kidWho: string) {
    if (!jar[gWho]) await guardian(gWho);
    const c = await call('POST', '/family-api/kids/guardian/consent', { studentId: rid('STU' + student), agree: true, version: 'kids-v1' }, gWho);
    await call('POST', `/family-api/kids/staff/consents/${c.body.id}/verify`, { staffName: 'Renee', minorConfirmed: true, guardianIdChecked: true }, '', staff);
    const k = await call('POST', '/family-api/kids/guardian/kids', { studentId: rid('STU' + student), username, pin: '480913' }, gWho);
    expect(k.status).toBe(201);
    const code = await call('POST', `/family-api/kids/guardian/kids/${k.body.id}/device-code`, {}, gWho);
    expect((await call('POST', '/family-api/kids/auth/device', { code: code.body.code }, kidWho)).status).toBe(200);
    return { id: k.body.id as string, friendCode: k.body.friendCode as string };
  }
  const event = (b: Record<string, unknown> = {}) => call('POST', '/family-api/staff/board/events', { kind: 'open_mat', title: 'Keiki open mat', date: '2026-11-28', time: '10:00', publish: true, ...b }, '', staff);
  return { call, guardian, onboard, event, requests, board, logs, jar, advance: (ms: number) => (t += ms) };
}

describe('flags', () => {
  it('both new flags are off by default and every route 404s while off', async () => {
    const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET });
    expect(cfg.flags.studioEvents).toBe(false);
    expect(cfg.flags.opportunities).toBe(false);
    const s = setup({ FAMILY_FLAG_STUDIO_EVENTS: '', FAMILY_FLAG_OPPORTUNITIES: '' });
    await s.guardian('leilani');
    for (const p of ['/family-api/board/events', '/family-api/board/opportunities']) expect((await s.call('GET', p, undefined, 'leilani')).status, p).toBe(404);
    for (const p of ['/family-api/staff/board/events', '/family-api/staff/board/opportunities']) expect((await s.call('GET', p, undefined, '', staff)).status, p).toBe(404);
    await s.onboard('leilani', 'mia', 'miasurf', 'mia');
    expect((await s.call('GET', '/family-api/kids/my-events', undefined, 'mia')).status).toBe(404);
    expect((await s.call('GET', '/family-api/config')).body.flags).toMatchObject({ studioEvents: false, opportunities: false });
  });
});

describe('studio events with guardian RSVP', () => {
  it('only staff create events; drafts are invisible to families until published', async () => {
    const s = setup();
    await s.guardian('leilani');
    expect((await s.call('POST', '/family-api/staff/board/events', { kind: 'open_mat', title: 'x', date: '2026-11-28', time: '10:00' }, 'leilani')).status).toBe(401);
    expect((await s.call('POST', '/family-api/board/events', { title: 'x' }, 'leilani')).status).toBe(404);
    const d = await s.event({ publish: false, title: 'Belt test', kind: 'belt_test' });
    expect(d.status).toBe(201);
    expect(d.body.event.status).toBe('draft');
    expect((await s.call('GET', '/family-api/board/events', undefined, 'leilani')).body.events).toHaveLength(0);
    expect((await s.call('POST', `/family-api/staff/board/events/${d.body.event.id}`, { action: 'publish' }, '', staff)).body.event.status).toBe('published');
    expect((await s.call('GET', '/family-api/board/events', undefined, 'leilani')).body.events).toHaveLength(1);
    expect((await s.call('GET', '/family-api/staff/summary', undefined, '', staff)).body).toMatchObject({ studioEvents: 0, opportunities: 0 });
  });
  it('validates dates, kinds and capacity', async () => {
    const s = setup();
    expect((await s.event({ date: '2026-11-01' })).status).toBe(400); // past
    expect((await s.event({ title: '' })).status).toBe(400);
    expect((await s.event({ capacity: 9999 })).body.event.capacity).toBe(500); // clamped
    expect((await s.event({ kind: 'party' })).body.event.kind).toBe('other');
    expect((await s.event({ time: '' })).status).toBe(400);
    expect((await s.event({ details: 'Call 808-555-0123 for directions' })).status).toBe(400);
    expect((await s.event({ rsvpBy: '2026-12-30' })).status).toBe(400); // after the event
  });
  it('a guardian RSVPs only for their own, eligible children and never sees other kids', async () => {
    const s = setup();
    const e = (await s.event()).body.event;
    await s.guardian('leilani');
    await s.guardian('noa');
    const r = await s.call('POST', `/family-api/board/events/${e.id}/rsvp`, { studentId: MIA, status: 'going' }, 'leilani');
    expect(r.status).toBe(200);
    expect(r.body.event.children).toEqual([{ studentId: MIA, firstName: 'Mia', rsvp: 'going' }, { studentId: KAI, firstName: 'Kai', rsvp: null }]);
    expect((await s.call('POST', `/family-api/board/events/${e.id}/rsvp`, { studentId: MIA, status: 'no' }, 'noa')).status).toBe(403);
    const seen = (await s.call('GET', '/family-api/board/events', undefined, 'noa')).body.events[0];
    expect(seen.going).toBe(1);
    expect(JSON.stringify(seen)).not.toContain('Mia');
    // staff see names
    const st = (await s.call('GET', '/family-api/staff/board/events', undefined, '', staff)).body.events[0];
    expect(st.rsvpList[0]).toMatchObject({ name: expect.stringContaining('Mia'), status: 'going' });
    expect(st.rsvps).toBeUndefined();
    // clearing
    expect((await s.call('POST', `/family-api/board/events/${e.id}/rsvp`, { studentId: MIA, status: null }, 'leilani')).body.event.children[0].rsvp).toBe(null);
    expect((await s.call('POST', `/family-api/board/events/${e.id}/rsvp`, { studentId: MIA, status: 'yolo' }, 'leilani')).status).toBe(400);
  });
  it('class-targeted events only reach those classes (a belt test for Kai’s class)', async () => {
    const s = setup();
    const e = (await s.event({ kind: 'belt_test', title: 'Gray belt test', forClassIds: [cls('ID_08'), 'recDemotdYyohHLDn'] })).body.event;
    expect(e.forClassIds).toEqual([cls('ID_08')]);
    await s.guardian('leilani');
    await s.guardian('noa');
    const ev = (await s.call('GET', '/family-api/board/events', undefined, 'leilani')).body.events[0];
    expect(ev.children.map((c: any) => c.firstName)).toEqual(['Kai']);
    expect((await s.call('POST', `/family-api/board/events/${e.id}/rsvp`, { studentId: MIA, status: 'going' }, 'leilani')).status).toBe(403);
    expect((await s.call('GET', '/family-api/board/events', undefined, 'noa')).body.events).toHaveLength(0);
  });
  it('capacity turns extra "going" into waitlist; RSVPs close after the RSVP-by date', async () => {
    const s = setup();
    const e = (await s.event({ capacity: 1, rsvpBy: '2026-11-20' })).body.event;
    await s.guardian('leilani');
    await s.guardian('noa');
    await s.call('POST', `/family-api/board/events/${e.id}/rsvp`, { studentId: MIA, status: 'going' }, 'leilani');
    const w = await s.call('POST', `/family-api/board/events/${e.id}/rsvp`, { studentId: rid('STUnoa'), status: 'going' }, 'noa');
    expect(w.body.event.children[0].rsvp).toBe('waitlist');
    expect(w.body.event.full).toBe(true);
    // Mia stays going when re-saving
    expect((await s.call('POST', `/family-api/board/events/${e.id}/rsvp`, { studentId: MIA, status: 'going' }, 'leilani')).body.event.children[0].rsvp).toBe('going');
    s.advance(3 * 86400_000);
    expect((await s.call('POST', `/family-api/board/events/${e.id}/rsvp`, { studentId: KAI, status: 'going' }, 'leilani')).status).toBe(409);
    expect((await s.call('GET', '/family-api/board/events', undefined, 'leilani')).body.events[0].closed).toBe(true);
  });
  it('cancel hides the event; unpublish only works before anyone RSVPs', async () => {
    const s = setup();
    const e = (await s.event()).body.event;
    await s.guardian('leilani');
    await s.call('POST', `/family-api/board/events/${e.id}/rsvp`, { studentId: MIA, status: 'maybe' }, 'leilani');
    expect((await s.call('POST', `/family-api/staff/board/events/${e.id}`, { action: 'unpublish' }, '', staff)).status).toBe(409);
    expect((await s.call('POST', `/family-api/staff/board/events/${e.id}`, { action: 'cancel' }, '', staff)).body.event.status).toBe('cancelled');
    expect((await s.call('GET', '/family-api/board/events', undefined, 'leilani')).body.events).toHaveLength(0);
    expect((await s.call('POST', `/family-api/board/events/${e.id}/rsvp`, { studentId: MIA, status: 'going' }, 'leilani')).status).toBe(404);
  });
  it('kids see "my events" read-only: only their own going/maybe/waitlist, no other names', async () => {
    const s = setup();
    const a = (await s.event({ title: 'Open mat' })).body.event;
    const b = (await s.event({ title: 'Potluck', kind: 'potluck', date: '2026-12-05', time: '17:30' })).body.event;
    await s.onboard('leilani', 'mia', 'miasurf', 'mia');
    await s.onboard('leilani', 'kai', 'kaiwave', 'kai');
    await s.call('POST', `/family-api/board/events/${a.id}/rsvp`, { studentId: MIA, status: 'going' }, 'leilani');
    await s.call('POST', `/family-api/board/events/${b.id}/rsvp`, { studentId: MIA, status: 'no' }, 'leilani');
    await s.call('POST', `/family-api/board/events/${b.id}/rsvp`, { studentId: KAI, status: 'maybe' }, 'leilani');
    const mine = (await s.call('GET', '/family-api/kids/my-events', undefined, 'mia')).body.events;
    expect(mine).toEqual([{ id: a.id, kind: 'open_mat', title: 'Open mat', date: '2026-11-28', time: '10:00', endTime: null, place: 'MiMA studio, Kihei', myStatus: 'going' }]);
    expect((await s.call('GET', '/family-api/kids/my-events', undefined, 'kai')).body.events.map((e: any) => e.myStatus)).toEqual(['maybe']);
    // a kid session can't RSVP or read the board
    expect((await s.call('POST', `/family-api/board/events/${a.id}/rsvp`, { studentId: KAI, status: 'going' }, 'kai')).status).toBe(401);
    expect((await s.call('GET', '/family-api/board/events', undefined, 'kai')).status).toBe(401);
  });
});

describe('opportunities board (guardians only, staff-approved)', () => {
  const school = { category: 'schools', type: 'alternative_school', title: 'Forest school mornings', org: 'Sample Nature School', summary: 'Outdoor learning two mornings a week.', area: 'Kula', ageMin: 6, ageMax: 12, website: 'https://example.org/forest' };
  const biz = { category: 'business', type: 'kid_market', title: 'Keiki market table', org: 'Sample Farmers Market', summary: 'Kids sell crafts with a grown-up at the table.', area: 'Kihei' };
  it('staff listings go live; business listings need all three checks', async () => {
    const s = setup();
    await s.guardian('leilani');
    expect((await s.call('POST', '/family-api/staff/board/opportunities', school, 'leilani')).status).toBe(401);
    expect((await s.call('POST', '/family-api/staff/board/opportunities', school, '', staff)).status).toBe(201);
    expect((await s.call('POST', '/family-api/staff/board/opportunities', { ...biz, checks: { orgVerified: true } }, '', staff)).body.error).toBe('checks_needed');
    expect((await s.call('POST', '/family-api/staff/board/opportunities', { ...biz, checks: { orgVerified: true, guardianInvolved: true, laborRulesOk: true } }, '', staff)).status).toBe(201);
    const list = (await s.call('GET', '/family-api/board/opportunities', undefined, 'leilani')).body.opportunities;
    expect(list).toHaveLength(2);
    for (const o of list) {
      expect(o.checks).toBeUndefined();
      expect(o.submittedByTag).toBeUndefined();
    }
  });
  it('refuses contact info and non-https links in listings', async () => {
    const s = setup();
    for (const bad of [{ summary: 'Call 808-555-0123 to join' }, { details: 'email us at hi@example.com' }, { title: 'Text me at 8085550123' }, { website: 'http://example.org' }, { website: 'https://user:pw@example.org' }]) {
      expect((await s.call('POST', '/family-api/staff/board/opportunities', { ...school, ...bad }, '', staff)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(cleanWebsite('https://Example.org/a?b=1')).toContain('https://example.org/a');
  });
  it('member suggestions stay hidden until approved; reviewers can reject; listings expire', async () => {
    const s = setup();
    await s.guardian('leilani');
    await s.guardian('noa');
    const sug = await s.call('POST', '/family-api/board/opportunities', biz, 'leilani');
    expect(sug.body.status).toBe('pending');
    expect((await s.call('GET', '/family-api/board/opportunities', undefined, 'noa')).body.opportunities).toHaveLength(0);
    expect((await s.call('GET', '/family-api/board/opportunities', undefined, 'leilani')).body.submitted).toEqual([expect.objectContaining({ id: sug.body.id, status: 'pending' })]);
    expect((await s.call('GET', '/family-api/staff/summary', undefined, '', staff)).body.opportunities).toBe(1);
    const q = (await s.call('GET', '/family-api/staff/board/opportunities', undefined, '', staff)).body;
    expect(q.opportunities[0]).toMatchObject({ status: 'pending', source: 'member', submitterName: 'Leilani' });
    expect(q.opportunities[0].submittedByTag).toBeUndefined();
    expect((await s.call('POST', `/family-api/staff/board/opportunities/${sug.body.id}`, { action: 'approve' }, '', staff)).body.error).toBe('checks_needed');
    expect((await s.call('POST', `/family-api/staff/board/opportunities/${sug.body.id}`, { action: 'approve', checks: { orgVerified: true, guardianInvolved: true, laborRulesOk: true } }, '', staff)).body.opportunity.status).toBe('approved');
    expect((await s.call('GET', '/family-api/board/opportunities', undefined, 'noa')).body.opportunities).toHaveLength(1);
    s.advance(91 * 86400_000);
    await s.guardian('noa');
    await s.guardian('leilani');
    expect((await s.call('GET', '/family-api/board/opportunities', undefined, 'noa')).body.opportunities).toHaveLength(0);
    const sug2 = await s.call('POST', '/family-api/board/opportunities', school, 'leilani');
    expect((await s.call('POST', `/family-api/staff/board/opportunities/${sug2.body.id}`, { action: 'reject', note: 'Not a fit' }, '', staff)).body.opportunity.status).toBe('rejected');
    expect((await s.call('GET', '/family-api/board/opportunities', undefined, 'leilani')).body.submitted.map((x: any) => x.status).sort()).toEqual(['approved', 'rejected']);
  });
  it('"I\'m interested" becomes a Family Request for staff (no contact swap), own children only', async () => {
    const s = setup();
    const o = (await s.call('POST', '/family-api/staff/board/opportunities', school, '', staff)).body.opportunity;
    await s.guardian('leilani');
    expect((await s.call('POST', `/family-api/board/opportunities/${o.id}/interest`, { studentId: rid('STUnoa') }, 'leilani')).status).toBe(403);
    const r = await s.call('POST', `/family-api/board/opportunities/${o.id}/interest`, { studentId: MIA, note: 'Mornings work' }, 'leilani');
    expect(r.status).toBe(201);
    const req = (await s.requests.listAll()).find((x: any) => x.id === r.body.requestId);
    expect(req).toMatchObject({ type: 'opportunity', risk: 'info', status: 'new', studentId: MIA, payload: { opportunityId: o.id, category: 'schools' } });
    expect(req.summary).toContain('Forest school mornings');
  });
  it('kids have no route to the board at all, and logs carry no names or phone numbers', async () => {
    const s = setup();
    await s.call('POST', '/family-api/staff/board/opportunities', school, '', staff);
    await s.onboard('leilani', 'mia', 'miasurf', 'mia');
    for (const p of ['/family-api/board/opportunities', '/family-api/kids/opportunities', '/family-api/kids/board/opportunities']) {
      expect([401, 404], p).toContain((await s.call('GET', p, undefined, 'mia')).status);
    }
    const all = s.logs.join('\n');
    expect(all).not.toMatch(/Leilani|Mia|555-?01|8085550142/);
  });
});

describe('favorite moves by belt (curriculum)', () => {
  it('maps ranks to levels and unlocks moves up to the kid’s belt', () => {
    expect(levelIndexOfRank('White Belt, 3 Red Stripes')).toBe(0);
    expect(levelIndexOfRank('Gray-White Belt, 1 White Stripe')).toBe(1);
    expect(levelIndexOfRank('Blue Belt, 2 Stripes')).toBe(5);
    expect(levelIndexOfRank(null)).toBe(0);
    expect(curriculumFor('Gray-White Belt').map((l: any) => l.state)).toEqual(['done', 'mine', 'next', 'later', 'later', 'later']);
    const r = cleanMoves('White Belt', ['Front roll', 'Armbar', 'Scissor sweep', 'Front roll'], [{ move: 'Scissor sweep', status: 'learning' }, { move: 'Scissor sweep', status: 'got_it' }, { move: 'Armbar', status: 'learning' }, { move: 'Front roll', status: 'got_it' }]);
    expect(r.favoriteMoves).toEqual(['Front roll']); // next-level and later moves can't be favorites yet
    expect(r.techniques).toEqual([{ move: 'Scissor sweep', status: 'learning' }, { move: 'Front roll', status: 'got_it' }]);
  });
  it('kid saves favorites, shares a moves card with a friend, and the guardian sees both', async () => {
    const s = setup();
    const mia = await s.onboard('leilani', 'mia', 'miasurf', 'mia');
    const pua = await s.onboard('pua', 'pua', 'puaplays', 'puaK');
    const me = (await s.call('GET', '/family-api/kids/me', undefined, 'mia')).body;
    expect(me.curriculum[0]).toMatchObject({ level: 'white', state: 'mine' });
    const saved = await s.call('PUT', '/family-api/kids/me/moves', { favoriteMoves: ['Front roll', 'Kiai!', 'Omoplata'], techniques: [{ move: 'Mount escape', status: 'learning' }] }, 'mia');
    expect(saved.body.favoriteMoves ?? saved.body.me?.favoriteMoves).toEqual(['Front roll', 'Kiai!']);
    // friends
    const link = (await s.call('POST', '/family-api/kids/friends', { code: pua.friendCode }, 'mia')).body.linkId;
    await s.call('POST', `/family-api/kids/guardian/links/${link}/approve`, {}, 'leilani');
    await s.call('POST', `/family-api/kids/guardian/links/${link}/approve`, {}, 'pua');
    await s.call('POST', `/family-api/kids/friends/${link}/accept`, {}, 'puaK');
    expect((await s.call('POST', `/family-api/kids/conversations/${link}/moves-card`, {}, 'puaK')).body.error).toBe('no_moves');
    const card = await s.call('POST', `/family-api/kids/conversations/${link}/moves-card`, {}, 'mia');
    expect(card.status).toBe(201);
    const msgs = (await s.call('GET', `/family-api/kids/conversations/${link}/messages`, undefined, 'puaK')).body.messages;
    expect(msgs.at(-1)).toMatchObject({ moves: ['Front roll', 'Kiai!'], mine: false });
    const g = (await s.call('GET', '/family-api/kids/guardian', undefined, 'leilani')).body.children.find((c: any) => c.studentId === MIA);
    expect(g.account.favoriteMoves).toEqual(['Front roll', 'Kiai!']);
    const gc = (await s.call('GET', `/family-api/kids/guardian/kids/${mia.id}/conversations`, undefined, 'leilani')).body.conversations[0];
    expect(gc.messages.at(-1).moves).toEqual(['Front roll', 'Kiai!']);
    // a stranger conversation id is refused
    expect((await s.call('POST', `/family-api/kids/conversations/fl_AAAAAAAAAAAAAAAA/moves-card`, {}, 'mia')).status).toBe(404);
  });
});

describe('sign-in readiness: Quo SMS codes and Google (mocked end to end)', () => {
  const E164 = '+18085550142';
  it('Quo provider: request shape, hashed single-use codes, expiry, tries, allowlist', async () => {
    let t = T0;
    const q = createMockQuoFetch({ now: () => t });
    const store = memoryOtpStore();
    let n = 0;
    const p = createQuoOtp({ apiKey: 'test-key-not-real', from: '+18085550100', secret: SECRET, store, studio: 'Mindful Martial Arts', fetchImpl: q.fetchImpl, now: () => t, randomCode: () => ['111111', '222222', '333333'][n++] });
    expect((await p.start(E164)).ok).toBe(true);
    expect(q.outbox[0]).toMatchObject({ to: E164, from: '+18085550100' });
    expect(q.outbox[0].content).toMatch(/^111111 is your Mindful Ohana code \(Mindful Martial Arts\)/);
    expect(JSON.stringify([...store._map.values()])).not.toContain('111111');
    expect((await p.check(E164, '000000')).ok).toBe(false);
    expect((await p.check(E164, '111-111')).ok).toBe(true);
    expect((await p.check(E164, '111111')).ok).toBe(false); // single use
    await p.start(E164);
    for (let i = 0; i < 5; i++) await p.check(E164, '999999');
    expect((await p.check(E164, '222222')).ok).toBe(false); // locked after 5 tries
    await p.start(E164);
    t += OTP_TTL_MS + 1;
    expect((await p.check(E164, '333333')).ok).toBe(false); // expired
    const allow = createQuoOtp({ apiKey: 'k', from: '+18085550100', secret: SECRET, allowlist: ['+18085550199'], fetchImpl: q.fetchImpl });
    expect((await allow.start(E164)).ok).toBe(false);
    expect(() => createQuoOtp({ apiKey: 'k', from: '+1808', secret: SECRET, base: 'https://evil.example' })).toThrow();
  });
  it('config: Quo key is never enumerable or serialized; base must be a Quo host; missing key = no provider', () => {
    const env = { FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_OTP_PROVIDER: 'quo', QUO_API_KEY: 'sk-test-SECRET-VALUE', QUO_FROM_NUMBER: '(808) 555-0100' };
    const cfg = loadFamilyConfig(env);
    expect(JSON.stringify(cfg)).not.toContain('SECRET-VALUE');
    expect(Object.keys(cfg)).not.toContain('quo');
    expect(cfg.quo.from).toBe('+18085550100');
    expect(() => loadFamilyConfig({ ...env, QUO_API_BASE: 'https://evil.example' })).toThrow();
    expect(createOtpProvider(loadFamilyConfig({ ...env, QUO_API_KEY: '' }))).toBe(null);
  });
  it('phone path through the handler with the Quo mock: one text, right code signs in', async () => {
    const q = createMockQuoFetch();
    const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_OTP_PROVIDER: 'quo', QUO_API_KEY: 'mock', QUO_FROM_NUMBER: '+18085550100' });
    let code = '';
    const otp = createQuoOtp({ ...cfg.quo, secret: SECRET, fetchImpl: q.fetchImpl, randomCode: () => (code = '654321') });
    const logs: string[] = [];
    const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp, requests: memoryRequestStore(), log: (s: string) => logs.push(s) });
    const post = (p: string, b: unknown, cookie = '') => h(new Request(`https://f.test${p}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(b) }), { ip: '203.0.113.5' });
    expect((await post('/family-api/auth/phone/start', { phone: '8085550142' })).status).toBe(200);
    expect((await post('/family-api/auth/phone/start', { phone: '8085550168' })).status).toBe(200); // unknown: same answer
    expect(q.outbox.map((m: any) => m.to)).toEqual([E164]);
    expect((await post('/family-api/auth/phone/verify', { phone: '8085550142', code: '000000' })).status).toBe(401);
    const ok = await post('/family-api/auth/phone/verify', { phone: '8085550142', code });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toMatch(/HttpOnly/);
    expect(logs.join('\n')).not.toMatch(/654321|8085550142|0142/);
  });
  it('Google path with a locally signed token through the real verifier', async () => {
    const g = createMockGoogle({ clientId: 'test-client.apps.googleusercontent.com' });
    const s = setup({ FAMILY_GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com' }, { googleVerify: g.verify });
    const go = (credential: string) => s.call('POST', '/family-api/auth/google', { credential }, 'g');
    expect((await go(g.mint({ email: 'leilani.demo@example.com', aud: 'someone-else' }))).status).toBe(401);
    expect((await go(g.mint({ email: 'leilani.demo@example.com', emailVerified: false }))).status).toBe(401);
    expect((await go(g.mint({ email: 'leilani.demo@example.com', signWith: g.otherKey() }))).status).toBe(401);
    expect((await go(g.mint({ email: 'leilani.demo@example.com', expInSec: -900 }))).status).toBe(401);
    expect((await go(g.mint({ email: 'nobody@example.com' }))).body.error ?? 'no_match').toMatch(/no_match/);
    expect((await go(g.mint({ email: 'leilani.demo@example.com' }))).status).toBe(200);
    expect((await s.call('GET', '/family-api/me', undefined, 'g')).body).toMatchObject({ via: 'google' });
  });
});
