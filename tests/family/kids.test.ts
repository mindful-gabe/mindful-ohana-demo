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
import { memoryKidsStore } from '../../server/family/kids.mjs';
// @ts-expect-error plain .mjs server module
import { screenKidText } from '../../server/family/kidsFilter.mjs';

const SECRET = 'k'.repeat(48);
const STAFF = 's'.repeat(40);
const T0 = Date.parse('2026-11-18T18:00:00Z');
const rid = (s: string) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);
const PHONES: Record<string, string> = { leilani: '8085550142', pua: '8085550171', ivo: '8085550111', hana: '8085550112', noa: '8085550199', other: '8085550177' };
/**
 * GDB-28: a phone leak, not a bare "555". The logs and audit hold random ids and short hashes (hex, e.g. "ab75c35552"), so a bare
 * /555/ failed now and then by chance. This matches what a leaked number looks like instead:
 * - any 555 number written with a separator: 555-0142, 808-555-0142, 808.555.0142, (808) 555-0142, +1 808 555 0142; and
 * - any fixture phone as a plain digit run (with or without 808 / 1 / +1): 5550142, 8085550142, +18085550142, not next to another digit.
 * A hash or id never has separators, and holding one exact fixture number by chance is about 1 in 10^8 per run.
 */
const FIXTURE_TAILS = [...new Set(Object.values(PHONES).map((p) => p.slice(-4)))].join('|');
const PHONE_LEAK = new RegExp(`(?<![A-Za-z0-9])(?:\\+?1[\\s.-]?)?(?:\\(?\\d{3}\\)?[\\s.-]?)?555[\\s.-]\\d{4}(?!\\d)|(?<!\\d)(?:\\+?1)?(?:808)?555(?:${FIXTURE_TAILS})(?!\\d)`);
const leakRe = (words: string) => new RegExp(`${words}|${PHONE_LEAK.source}`);
type R = { status: number; body: any };

function setup({ kids = '1' } = {}) {
  let t = T0;
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_TOKEN: STAFF, FAMILY_FLAG_KIDS: kids });
  const store = memoryKidsStore();
  const logs: string[] = [];
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests: memoryRequestStore(), kids: store, now: () => t, log: (s: string) => logs.push(s) });
  const jar: Record<string, string> = {};
  let ipN = 1;
  async function call(method: string, path: string, body?: unknown, who = '', headers: Record<string, string> = {}): Promise<R> {
    const res = await h(
      new Request(`https://family.test${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined }),
      { ip: `198.51.100.${ipN}` },
    );
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }
  const staff = { authorization: `Bearer ${STAFF}` };
  async function guardian(who: string) {
    await call('POST', '/family-api/auth/phone/start', { phone: PHONES[who] }, who);
    await call('POST', '/family-api/auth/phone/verify', { phone: PHONES[who], code: '246810' }, who);
  }
  async function consent(who: string, studentId: string) {
    return call('POST', '/family-api/kids/guardian/consent', { studentId, agree: true, version: 'kids-v1' }, who);
  }
  async function verify(consentId: string) {
    return call('POST', `/family-api/kids/staff/consents/${consentId}/verify`, { staffName: 'Renee', minorConfirmed: true, guardianIdChecked: true }, '', staff);
  }
  /** guardian signs in, consents, staff verifies, guardian creates account, kid signs in with a device code */
  async function onboard(gWho: string, student: string, username: string, kidWho: string) {
    if (!jar[gWho]) await guardian(gWho);
    const c = await consent(gWho, rid('STU' + student));
    await verify(c.body.id);
    const k = await call('POST', '/family-api/kids/guardian/kids', { studentId: rid('STU' + student), username, pin: '480913' }, gWho);
    expect(k.status).toBe(201);
    const code = await call('POST', `/family-api/kids/guardian/kids/${k.body.id}/device-code`, {}, gWho);
    const s = await call('POST', '/family-api/kids/auth/device', { code: code.body.code }, kidWho);
    expect(s.status).toBe(200);
    return { id: k.body.id as string, friendCode: k.body.friendCode as string };
  }
  /** full friendship: kid A asks with B's code, both guardians approve, kid B accepts */
  async function befriend(aWho: string, aG: string, bWho: string, bG: string, bCode: string) {
    const r = await call('POST', '/family-api/kids/friends', { code: bCode }, aWho);
    const linkId = r.body.linkId;
    await call('POST', `/family-api/kids/guardian/links/${linkId}/approve`, {}, aG);
    await call('POST', `/family-api/kids/guardian/links/${linkId}/approve`, {}, bG);
    await call('POST', `/family-api/kids/friends/${linkId}/accept`, {}, bWho);
    return linkId as string;
  }
  const send = (who: string, conv: string, text: string) => call('POST', `/family-api/kids/conversations/${conv}/messages`, { text }, who);
  const read = (who: string, conv: string) => call('GET', `/family-api/kids/conversations/${conv}/messages`, undefined, who);
  return { call, staff, guardian, consent, verify, onboard, befriend, send, read, store, logs, jar, advance: (ms: number) => (t += ms), nextIp: () => ipN++ };
}

async function world() {
  const s = setup();
  const mia = await s.onboard('leilani', 'mia', 'miasurf', 'mia');
  const kai = await s.onboard('leilani', 'kai', 'kaikick', 'kai');
  const pua = await s.onboard('pua', 'pua', 'puastar', 'puaKid');
  const ivo = await s.onboard('ivo', 'ivo', 'keonidojo', 'keoniKid');
  return { s, mia, kai, pua, ivo };
}

describe('switch', () => {
  it('everything under /family-api/kids is 404 unless FAMILY_FLAG_KIDS=1', async () => {
    const s = setup({ kids: '' });
    await s.guardian('leilani');
    for (const p of ['/family-api/kids/guardian', '/family-api/kids/me', '/family-api/kids/events', '/family-api/kids/staff/moderation']) expect((await s.call('GET', p, undefined, 'leilani', s.staff)).status).toBe(404);
  });
});

describe('verifiable parental consent before any kid account exists', () => {
  it('no account without staff-verified consent; only that child’s guardian can ask', async () => {
    const s = setup();
    await s.guardian('leilani');
    await s.guardian('ivo');
    const MIA = rid('STUmia');
    expect((await s.call('POST', '/family-api/kids/guardian/kids', { studentId: MIA, username: 'miasurf', pin: '480913' }, 'leilani')).status).toBe(403);
    expect((await s.call('POST', '/family-api/kids/guardian/consent', { studentId: MIA, agree: false, version: 'kids-v1' }, 'leilani')).status).toBe(400);
    expect((await s.consent('ivo', MIA)).status).toBe(403); // not Ivo's parent's child
    const c = await s.consent('leilani', MIA);
    expect(c.status).toBe(201);
    expect(c.body.ref).toMatch(/^[A-Z0-9]{5}$/);
    // pending is not enough
    expect((await s.call('POST', '/family-api/kids/guardian/kids', { studentId: MIA, username: 'miasurf', pin: '480913' }, 'leilani')).body.error).toBe('consent_needed');
    // staff must confirm in person
    expect((await s.call('POST', `/family-api/kids/staff/consents/${c.body.id}/verify`, { staffName: 'Renee', minorConfirmed: true, guardianIdChecked: true }, 'leilani')).status).toBe(401);
    expect((await s.call('POST', `/family-api/kids/staff/consents/${c.body.id}/verify`, { staffName: 'Renee', minorConfirmed: true }, '', s.staff)).body.error).toBe('id_unchecked');
    expect((await s.call('POST', `/family-api/kids/staff/consents/${c.body.id}/verify`, { staffName: 'Renee', guardianIdChecked: true }, '', s.staff)).body.error).toBe('minor_unconfirmed');
    const pend = await s.call('GET', '/family-api/kids/staff/consents', undefined, '', s.staff);
    expect(pend.body.consents[0]).toMatchObject({ ref: c.body.ref, studentName: 'Mia Meadow' });
    expect((await s.verify(c.body.id)).body.status).toBe('verified');
    // another guardian can't create the account for Mia
    expect((await s.call('POST', '/family-api/kids/guardian/kids', { studentId: MIA, username: 'miasurf', pin: '480913' }, 'ivo')).status).toBe(403);
    expect((await s.call('POST', '/family-api/kids/guardian/kids', { studentId: MIA, username: 'miasurf', pin: '480913' }, 'leilani')).status).toBe(201);
  });
  it('adult students can never get a kid account', async () => {
    const s = setup();
    await s.guardian('noa');
    const c = await s.consent('noa', rid('STUnoa'));
    const v = await s.verify(c.body.id);
    expect(v.status).toBe(409);
    expect((await s.call('POST', '/family-api/kids/guardian/kids', { studentId: rid('STUnoa'), username: 'noablue', pin: '480913' }, 'noa')).status).toBe(403);
  });
  it('withdrawing consent deletes the account, its messages and its friendships', async () => {
    const { s, mia, pua } = await world();
    const link = await s.befriend('mia', 'leilani', 'puaKid', 'pua', pua.friendCode);
    await s.send('mia', link, 'Aloha Pua!');
    const ov = await s.call('GET', '/family-api/kids/guardian', undefined, 'leilani');
    const consentId = ov.body.children.find((c: any) => c.firstName === 'Mia').consent.id;
    expect((await s.call('POST', `/family-api/kids/guardian/consent/${consentId}/withdraw`, {}, 'leilani')).body.status).toBe('withdrawn');
    expect(await s.store.get('kid', mia.id)).toBeNull();
    expect((await s.store.list('msg')).filter((m: any) => m.from === mia.id)).toHaveLength(0);
    expect((await s.store.get('link', link)).status).toBe('removed');
    expect((await s.call('GET', '/family-api/kids/me', undefined, 'mia')).status).toBe(401);
  });
});

describe('kid accounts and sign-in', () => {
  it('username and PIN rules', async () => {
    const s = setup();
    await s.guardian('leilani');
    const c = await s.consent('leilani', rid('STUmia'));
    await s.verify(c.body.id);
    const mk = (username: string, pin: string) => s.call('POST', '/family-api/kids/guardian/kids', { studentId: rid('STUmia'), username, pin }, 'leilani');
    expect((await mk('miameadow', '480913')).body.error).toBe('bad_username'); // no last names
    expect((await mk('mia2016123', '480913')).body.error).toBe('bad_username'); // no long numbers
    expect((await mk('miasurf', '123456')).body.error).toBe('bad_pin');
    expect((await mk('miasurf', '4809')).body.error).toBe('bad_pin');
    const ok = await mk('miasurf', '480913');
    expect(ok.body.displayName).toBe('Mia M.');
    expect(ok.body.friendCode).toMatch(/^MM-[A-Z2-9]{5}$/);
  });
  it('device codes are single-use and expire after 10 minutes; PIN sign-in locks after 5 misses', async () => {
    const { s, mia } = await world();
    const code = (await s.call('POST', `/family-api/kids/guardian/kids/${mia.id}/device-code`, {}, 'leilani')).body.code;
    expect((await s.call('POST', '/family-api/kids/auth/device', { code }, 'x1')).status).toBe(200);
    expect((await s.call('POST', '/family-api/kids/auth/device', { code }, 'x2')).status).toBe(401);
    const code2 = (await s.call('POST', `/family-api/kids/guardian/kids/${mia.id}/device-code`, {}, 'leilani')).body.code;
    s.advance(11 * 60_000);
    expect((await s.call('POST', '/family-api/kids/auth/device', { code: code2 }, 'x3')).status).toBe(401);
    for (let i = 0; i < 5; i++) expect((await s.call('POST', '/family-api/kids/auth/pin', { username: 'miasurf', pin: '000001' })).status).toBe(401);
    expect((await s.call('POST', '/family-api/kids/auth/pin', { username: 'miasurf', pin: '480913' })).status).toBe(429);
    s.advance(16 * 60_000);
    expect((await s.call('POST', '/family-api/kids/auth/pin', { username: 'miasurf', pin: '480913' }, 'x4')).status).toBe(200);
  });
  it('guardian and kid sessions can never stand in for each other', async () => {
    const { s, mia } = await world();
    const famCookie = s.jar.leilani.replace('mima_family=', '');
    const kidCookie = s.jar.mia.replace('mima_kid=', '');
    expect((await s.call('GET', '/family-api/kids/me', undefined, '', { authorization: `Kid ${famCookie}` })).status).toBe(401);
    expect((await s.call('GET', '/family-api/kids/me', undefined, '', { authorization: `Bearer ${famCookie}` })).status).toBe(401);
    expect((await s.call('GET', '/family-api/kids/guardian', undefined, '', { authorization: `Bearer ${kidCookie}` })).status).toBe(401);
    expect((await s.call('GET', '/family-api/me', undefined, 'mia')).status).toBe(401);
    expect((await s.call('GET', `/family-api/kids/guardian/kids/${mia.id}/conversations`, undefined, 'mia')).status).toBe(401);
    // pausing signs the kid out immediately
    expect((await s.call('GET', '/family-api/kids/me', undefined, 'mia')).status).toBe(200);
    await s.call('PUT', `/family-api/kids/guardian/kids/${mia.id}`, { status: 'paused' }, 'leilani');
    expect((await s.call('GET', '/family-api/kids/me', undefined, 'mia')).status).toBe(401);
  });
});

describe('friends need BOTH guardians (and the invited kid)', () => {
  it('pending until guardian A, guardian B and kid B all say yes; no one else can approve', async () => {
    const { s, pua } = await world();
    const r = await s.call('POST', '/family-api/kids/friends', { code: pua.friendCode }, 'mia');
    expect(r.status).toBe(201);
    const id = r.body.linkId;
    expect((await s.send('mia', id, 'hi')).status).toBe(404); // not readable/sendable yet
    expect((await s.call('POST', `/family-api/kids/guardian/links/${id}/approve`, {}, 'ivo')).status).toBe(404); // unrelated parent
    await s.call('POST', `/family-api/kids/guardian/links/${id}/approve`, {}, 'leilani');
    await s.call('POST', `/family-api/kids/friends/${id}/accept`, {}, 'puaKid');
    expect((await s.store.get('link', id)).status).toBe('pending'); // Pua's guardian hasn't approved
    expect((await s.call('POST', `/family-api/kids/friends/${id}/accept`, {}, 'mia')).status).toBe(409); // the asker can't accept for the other kid
    const ov = await s.call('GET', '/family-api/kids/guardian', undefined, 'pua');
    expect(ov.body.approvals).toEqual([expect.objectContaining({ kind: 'friend', id, kidName: 'Pualani M.', otherName: 'Mia M.' })]);
    await s.call('POST', `/family-api/kids/guardian/links/${id}/approve`, {}, 'pua');
    expect((await s.store.get('link', id)).status).toBe('active');
    expect((await s.send('mia', id, 'Aloha!')).status).toBe(201);
  });
  it('no discovery: unknown, own and blocked codes look the same; profiles only for friends', async () => {
    const { s, mia, pua, ivo } = await world();
    for (const code of ['MM-ZZZZZ', mia.friendCode, 'nonsense']) expect((await s.call('POST', '/family-api/kids/friends', { code }, 'mia')).status).toBe(404);
    const link = await s.befriend('mia', 'leilani', 'puaKid', 'pua', pua.friendCode);
    expect((await s.call('GET', `/family-api/kids/friends/${link}`, undefined, 'mia')).body.friend).toMatchObject({ name: 'Pualani M.' });
    expect((await s.call('GET', `/family-api/kids/friends/${link}`, undefined, 'keoniKid')).status).toBe(404);
    const me = await s.call('GET', '/family-api/kids/me', undefined, 'mia');
    expect(JSON.stringify(me.body)).not.toMatch(leakRe('Marsh|Meadow|recDemoSTU|@example|firstDay|birthday'));
    expect(ivo.id).toBeTruthy();
  });
  it('favorite moves and technique lists come from the studio catalog only and are visible to friends', async () => {
    const { s, pua } = await world();
    const link = await s.befriend('mia', 'leilani', 'puaKid', 'pua', pua.friendCode);
    const r = await s.call('PUT', '/family-api/kids/me/moves', { favoriteMoves: ['Armbar', 'call me 8085550142', 'Shrimp (hip escape)'], techniques: [{ move: 'Triangle', status: 'learning' }, { move: 'my house', status: 'got_it' }] }, 'puaKid');
    expect(r.body.favoriteMoves).toEqual(['Armbar', 'Shrimp (hip escape)']);
    expect(r.body.techniques).toEqual([{ move: 'Triangle', status: 'learning' }]);
    const f = await s.call('GET', `/family-api/kids/friends/${link}`, undefined, 'mia');
    expect(f.body.friend.favoriteMoves).toEqual(['Armbar', 'Shrimp (hip escape)']);
  });
});

describe('no adult-to-child private messages', () => {
  it('guardians, staff, prospects and adult accounts cannot post into or open kid conversations', async () => {
    const { s, mia, pua } = await world();
    const link = await s.befriend('mia', 'leilani', 'puaKid', 'pua', pua.friendCode);
    const p = `/family-api/kids/conversations/${link}/messages`;
    expect((await s.call('POST', p, { text: 'hi from mom' }, 'leilani')).status).toBe(401); // guardian session
    expect((await s.call('POST', p, { text: 'hi' }, 'ivo')).status).toBe(401); // another adult
    expect((await s.call('POST', p, { text: 'hi' }, '', s.staff)).status).toBe(401); // staff token
    expect((await s.call('POST', p, { text: 'hi' }, '', { authorization: 'Prospect pro.x.y.z' })).status).toBe(401);
    expect((await s.call('POST', p, { text: 'hi' })).status).toBe(401); // nobody
    // there is simply no guardian/staff write route into a conversation
    for (const path of [`/family-api/kids/guardian/kids/${mia.id}/conversations`, `/family-api/kids/guardian/kids/${mia.id}/messages`, `/family-api/kids/staff/conversations/${link}/messages`]) {
      expect([404, 401]).toContain((await s.call('POST', path, { text: 'hi' }, 'leilani', path.includes('/staff/') ? s.staff : {})).status);
    }
    // a kid can't add an adult: adult students never have kid accounts, and friend codes only belong to kid accounts
    expect((await s.call('POST', '/family-api/kids/friends', { code: 'MM-ADULT' }, 'mia')).status).toBe(404);
    expect((await s.store.list('msg')).every((m: any) => [mia.id, pua.id].includes(m.from) || m.from.startsWith('kid_'))).toBe(true);
  });
});

describe('guardians see ALL of their child’s conversations (and only those)', () => {
  it('DMs and groups, including held and removed messages; other parents get nothing', async () => {
    const { s, mia, kai, pua, ivo } = await world();
    const mp = await s.befriend('mia', 'leilani', 'puaKid', 'pua', pua.friendCode);
    const pk = await s.befriend('puaKid', 'pua', 'keoniKid', 'ivo', ivo.friendCode);
    await s.send('mia', mp, 'Want to drill armbars Tuesday?');
    await s.send('puaKid', mp, 'Yes!! my number is 808 555 0142');
    await s.send('puaKid', pk, 'secret plans for Ivo only');
    // Mia doesn't see the held message; Pua (sender) sees it as held
    const miaView = await s.read('mia', mp);
    expect(miaView.body.messages.map((m: any) => m.text)).toEqual(['Want to drill armbars Tuesday?']);
    expect((await s.read('puaKid', mp)).body.messages.at(-1)).toMatchObject({ state: 'held', mine: true });
    // Leilani (Mia's guardian) sees everything in Mia's chats, held included
    const lv = await s.call('GET', `/family-api/kids/guardian/kids/${mia.id}/conversations`, undefined, 'leilani');
    expect(lv.status).toBe(200);
    expect(lv.body.conversations).toHaveLength(1);
    expect(lv.body.conversations[0].messages.map((m: any) => [m.fromName, m.state])).toEqual([['Mia M.', 'delivered'], ['Pualani M.', 'held']]);
    // ...but not Pua's chat with Ivo
    expect(JSON.stringify(lv.body)).not.toMatch(/secret plans/);
    expect((await s.call('GET', `/family-api/kids/guardian/kids/${pua.id}/conversations`, undefined, 'leilani')).status).toBe(404);
    // Pua's guardian sees both of Pua's chats
    const pv = await s.call('GET', `/family-api/kids/guardian/kids/${pua.id}/conversations`, undefined, 'pua');
    expect(pv.body.conversations).toHaveLength(2);
    // Ivo's guardian can't read Mia's chats; Kai (Mia's brother) can't read Mia's DM
    expect((await s.call('GET', `/family-api/kids/guardian/kids/${mia.id}/conversations`, undefined, 'ivo')).status).toBe(404);
    expect((await s.read('kai', mp)).status).toBe(404);
    expect((await s.read('keoniKid', mp)).status).toBe(404);
    // removed by staff: hidden from kids, still visible (labelled) to guardians
    const q = await s.call('GET', '/family-api/kids/staff/moderation', undefined, '', s.staff);
    const held = q.body.items.find((x: any) => x.flags.includes('contact_phone'));
    await s.call('POST', `/family-api/kids/staff/moderation/${held.id}`, { action: 'remove_message' }, '', s.staff);
    const lv2 = await s.call('GET', `/family-api/kids/guardian/kids/${mia.id}/conversations`, undefined, 'leilani');
    expect(lv2.body.conversations[0].messages[1].state).toBe('removed');
    expect((await s.read('puaKid', mp)).body.messages.at(-1).text).toBeNull();
    expect(kai.id).toBeTruthy();
  });
  it('group chats: every member’s guardian approves; every member’s guardian can read it; non-members cannot', async () => {
    const { s, mia, pua, ivo } = await world();
    await s.befriend('mia', 'leilani', 'puaKid', 'pua', pua.friendCode);
    expect((await s.call('POST', '/family-api/kids/groups', { name: 'Samurai Squad crew', memberIds: [pua.id, ivo.id] }, 'mia')).status).toBe(403); // Ivo isn't Mia's friend
    const g = await s.call('POST', '/family-api/kids/groups', { name: 'Samurai Squad crew', memberIds: [pua.id] }, 'mia');
    expect(g.status).toBe(201);
    const gid = g.body.id;
    expect((await s.send('mia', gid, 'hi')).status).toBe(404); // not active yet
    await s.call('POST', `/family-api/kids/groups/${gid}/accept`, {}, 'puaKid');
    await s.call('POST', `/family-api/kids/guardian/groups/${gid}/members/${mia.id}/approve`, {}, 'leilani');
    expect((await s.call('POST', `/family-api/kids/guardian/groups/${gid}/members/${pua.id}/approve`, {}, 'leilani')).status).toBe(404); // not Leilani's child
    await s.call('POST', `/family-api/kids/guardian/groups/${gid}/members/${pua.id}/approve`, {}, 'pua');
    expect((await s.send('mia', gid, 'Group hug!')).status).toBe(201);
    expect((await s.send('puaKid', gid, 'Oss!')).status).toBe(201);
    expect((await s.read('keoniKid', gid)).status).toBe(404);
    for (const [who, kid] of [['leilani', mia.id], ['pua', pua.id]]) {
      const v = await s.call('GET', `/family-api/kids/guardian/kids/${kid}/conversations`, undefined, who);
      expect(v.body.conversations.find((c: any) => c.id === gid).messages).toHaveLength(2);
    }
    expect((await s.call('GET', `/family-api/kids/guardian/kids/${mia.id}/conversations`, undefined, 'ivo')).status).toBe(404);
    // leaving stops sending
    await s.call('POST', `/family-api/kids/groups/${gid}/leave`, {}, 'puaKid');
    expect((await s.send('puaKid', gid, 'still here?')).status).toBe(403);
  });
});

describe('filter, report, block, moderation', () => {
  it('contact info is held and queued; profanity is masked and flagged; severe phrases are held with priority', async () => {
    const { s, pua } = await world();
    const link = await s.befriend('mia', 'leilani', 'puaKid', 'pua', pua.friendCode);
    const a = await s.send('mia', link, 'I live at ' + ['42', 'Fixture Lane'].join(' '));
    expect(a.body.state).toBe('held');
    expect(a.body.note).toMatch(/grown-ups share those/);
    const b = await s.send('mia', link, 'that throw was sh1t hot');
    expect(b.body).toMatchObject({ state: 'delivered' });
    expect(b.body.text).not.toMatch(/sh1t/);
    expect((await s.send('mia', link, 'kys')).body.state).toBe('held');
    const q = await s.call('GET', '/family-api/kids/staff/moderation', undefined, '', s.staff);
    expect(q.body.items.map((x: any) => x.priority)).toEqual([3, 2, 1]);
    expect((await s.read('puaKid', link)).body.messages).toHaveLength(1);
    // a false positive can be released by staff
    const addr = q.body.items.find((x: any) => x.flags.includes('contact_address'));
    await s.call('POST', `/family-api/kids/staff/moderation/${addr.id}`, { action: 'release' }, '', s.staff);
    expect((await s.read('puaKid', link)).body.messages).toHaveLength(2);
    expect((await s.call('GET', '/family-api/kids/staff/moderation', undefined, 'leilani')).status).toBe(401);
  });
  it('report goes to the queue; suspend signs the sender out; block closes the chat both ways', async () => {
    const { s, pua } = await world();
    const link = await s.befriend('mia', 'leilani', 'puaKid', 'pua', pua.friendCode);
    const m = await s.send('puaKid', link, 'you are not invited lol');
    expect((await s.call('POST', `/family-api/kids/messages/${m.body.id}/report`, { reason: 'mean' }, 'keoniKid')).status).toBe(404); // not in the chat
    expect((await s.call('POST', `/family-api/kids/messages/${m.body.id}/report`, { reason: 'mean' }, 'mia')).status).toBe(201);
    const q = await s.call('GET', '/family-api/kids/staff/moderation', undefined, '', s.staff);
    const rep = q.body.items.find((x: any) => x.kind === 'report');
    expect(rep).toMatchObject({ reason: 'mean', fromName: 'Pualani M.', reporterName: 'Mia M.' });
    await s.call('POST', `/family-api/kids/staff/moderation/${rep.id}`, { action: 'suspend_sender' }, '', s.staff);
    expect((await s.call('GET', '/family-api/kids/me', undefined, 'puaKid')).status).toBe(401);
    // guardian can't un-suspend a studio suspension
    expect((await s.call('PUT', `/family-api/kids/guardian/kids/${pua.id}`, { status: 'active' }, 'pua')).status).toBe(409);
    // block
    expect((await s.call('POST', `/family-api/kids/friends/${link}/block`, {}, 'mia')).body.status).toBe('blocked');
    expect((await s.send('mia', link, 'hi')).status).toBe(403);
    expect((await s.call('POST', '/family-api/kids/friends', { code: pua.friendCode }, 'mia')).status).toBe(404);
    expect((await s.call('POST', `/family-api/kids/guardian/links/${link}/unblock`, {}, 'pua')).status).toBe(409); // only the blocker's guardian
    expect((await s.call('POST', `/family-api/kids/guardian/links/${link}/unblock`, {}, 'leilani')).body.status).toBe('removed');
  });
});

describe('retention', () => {
  it('messages expire by the strictest setting among the chat’s kids', async () => {
    const { s, mia, pua } = await world();
    const link = await s.befriend('mia', 'leilani', 'puaKid', 'pua', pua.friendCode);
    await s.send('mia', link, 'old news');
    expect((await s.call('PUT', `/family-api/kids/guardian/kids/${pua.id}`, { retentionDays: 45 }, 'pua')).status).toBe(400);
    await s.call('PUT', `/family-api/kids/guardian/kids/${pua.id}`, { retentionDays: 30 }, 'pua');
    const msgs = async () => (await s.store.list('msg')).filter((m: any) => m.convId === link).length;
    s.advance(29 * 86400_000);
    await s.call('PUT', `/family-api/kids/guardian/kids/${mia.id}`, { retentionDays: 90 }, 'leilani'); // forces a purge
    expect(await msgs()).toBe(1);
    s.advance(2 * 86400_000);
    await s.guardian('leilani'); // 30-day guardian session ran out; sign in again
    await s.call('PUT', `/family-api/kids/guardian/kids/${mia.id}`, { retentionDays: 90 }, 'leilani');
    expect(await msgs()).toBe(0);
    const lv = await s.call('GET', `/family-api/kids/guardian/kids/${mia.id}/conversations`, undefined, 'leilani');
    expect(lv.body.conversations[0].messages).toHaveLength(0);
  });
});

describe('island families events board', () => {
  it('guardians post, staff approve, other member guardians see it; kids and the public cannot; no contact details', async () => {
    const { s } = await world();
    const ev = { kind: 'bbq', title: 'Beach BBQ after Saturday open mat', date: '2026-11-28', time: '11:30', area: 'Sage Park, pavilion 2', ages: 'All ages', details: 'Bring a dish to share!' };
    expect((await s.call('POST', '/family-api/kids/events', { ...ev, details: 'Text me at 808-555-0142' }, 'leilani')).body.error).toBe('no_contact');
    expect((await s.call('POST', '/family-api/kids/events', ev, 'mia')).status).toBe(401); // kid session
    const p = await s.call('POST', '/family-api/kids/events', ev, 'leilani');
    expect(p.body.status).toBe('pending');
    expect((await s.call('GET', '/family-api/kids/events', undefined, 'pua')).body.events).toHaveLength(0);
    expect((await s.call('GET', '/family-api/kids/events', undefined, 'leilani')).body.events[0].status).toBe('pending');
    await s.call('POST', `/family-api/kids/staff/events/${p.body.id}`, { action: 'approve' }, '', s.staff);
    const list = await s.call('GET', '/family-api/kids/events', undefined, 'pua');
    expect(list.body.events[0]).toMatchObject({ title: ev.title, hostName: 'Leilani', going: 0 });
    expect(JSON.stringify(list.body)).not.toMatch(leakRe('@example|fam_'));
    await s.call('POST', `/family-api/kids/events/${p.body.id}/rsvp`, { count: 3 }, 'pua');
    expect((await s.call('GET', '/family-api/kids/events', undefined, 'ivo')).body.events[0].going).toBe(3);
    expect((await s.call('GET', '/family-api/kids/events')).status).toBe(401);
    expect((await s.call('GET', '/family-api/kids/events', undefined, 'mia')).status).toBe(401);
  });
});

describe('privacy hygiene', () => {
  it('logs carry no names, phones, usernames or message text', async () => {
    const { s, pua } = await world();
    const link = await s.befriend('mia', 'leilani', 'puaKid', 'pua', pua.friendCode);
    await s.send('mia', link, 'Aloha Pualani, see you at Samurai Squad');
    const all = s.logs.join('\n') + JSON.stringify(await s.store.list('audit'));
    expect(all).not.toMatch(leakRe('Mia|Pualani|Meadow|miasurf|puastar|Aloha|480913'));
  });
  it('GDB-28: the phone check ignores 555 inside ids and hashes, and still catches every leaked-number shape', () => {
    for (const ok of ['"consent":"ab75c35552"', 'p=ef555a0142', 'kid_9a555f', 'au_55s0pMCa0KWw83t6', 'fr_5551x', '"who":"family:5550c00142"', 'x15550123'])
      expect(ok, ok).not.toMatch(PHONE_LEAK);
    for (const leak of ['8085550142', '+18085550142', '18085550171', '5550111', '"to":"8085550199"', 'p=8085550177', '808-555-0142', '808.555.0142', '(808) 555-0142', '+1 808 555 0142', '555-0100', 'call 555 1234'])
      expect(leak, leak).toMatch(PHONE_LEAK);
  });
  it('filter unit cases', () => {
    const held = ['call 808.555.0142', 'eight oh eight five five five zero one', 'kai@example.com', 'snap me', 'add me on roblox', 'my address is secret', 'go to www.x.com', 'apt 4'];
    for (const t of held) expect(screenKidText(t).deliver, t).toBe(false);
    for (const t of ['We won 21-14!', 'See you Tuesday at 4', 'I did 100 shrimps', 'Oss!', 'armbar from guard']) expect(screenKidText(t), t).toMatchObject({ deliver: true, flags: [] });
  });
});
