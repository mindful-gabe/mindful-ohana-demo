// v1.14.71 (Gabe via Claude Bot): contact share end to end through the real handler, on the LIVE profile (MIMA_CONTACT_SHARE=1)
// and on TEST. Fake Airtable + fake Quo, made-up families and 555 numbers; nothing calls out. The safety rules under test: only the
// guardians the family picks, each guardian's own reply SHARE (read from Quo, read only), 72-hour expiry, a coach's own PIN
// session, one open request per guardian, and NOTHING sent: every outbound request is a GET, and every text is a draft a coach
// takes into the review queue and sends by hand.
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
import { classifyShareReply, createContactShareBlobs, createMemoryCasBlobs, shareCode } from '../server/contactShareLive.mjs';
import { CONTACT_SHARE_TTL_MS } from '../server/contactShare.mjs';

const SECRET = 's'.repeat(48);
const PIN = hashPin('4719');
const OFFER = 'recDemospKZmImFJh';
const FRIEND = 'recDemoSSvlATpGLX';
const NOTENROLLED = 'recDemovrnEUTHOkU';
const G_OFFER = 'recDemoSoXHaWJnwf';
const G_OFFER2 = 'recDemoWOpnfCpMlk';
const G_FRIEND = 'recDemoEnoRZkhvHk';
const P_OFFER = '+18085550101';
const P_FRIEND = '+18085550111';
const STU = 'tblDemoYbCKcAQWGf';
const GUA = 'tblDemoYzEzPfdHry';

function setup(profile: 'test' | 'production' = 'production', env: Record<string, string> = { MIMA_CONTACT_SHARE: '1' }) {
  let now = Date.parse('2026-11-27T20:00:00Z');
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEshare11471.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: PIN, MIMA_COACH_PIN_HASH: PIN,
    MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL',
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe', MIMA_REVIEWER_GABE_PIN_HASH: PIN, QUO_API_KEY: 'fake-quo-key', QUO_FROM_NUMBER: '+18085550199', ...env };
  const cfg = loadSecureConfig(e);
  const calls: { method: string; url: string }[] = [];
  const quo: Record<string, { direction: string; text: string; createdAt: string; from: string; to: string[] }[]> = {};
  const students: Record<string, { first: string; enrolled: string; g: string[] }> = {
    [OFFER]: { first: 'Kai', enrolled: 'yes', g: [G_OFFER, G_OFFER2] }, [FRIEND]: { first: 'Lani', enrolled: 'yes', g: [G_FRIEND] }, [NOTENROLLED]: { first: 'Old', enrolled: 'no', g: [] },
  };
  const guardians: Record<string, { first: string; last: string; phone: string; email: string }> = {
    [G_OFFER]: { first: 'Pat', last: 'Offer', phone: '(808) 555-0101', email: 'pat@example.invalid' },
    [G_OFFER2]: { first: 'Sam', last: 'Offer', phone: '808-555-0102', email: 'sam@example.invalid' },
    [G_FRIEND]: { first: 'Robin', last: 'Friend', phone: '808 555 0111', email: 'robin@example.invalid' },
  };
  const idsIn = (formula: string) => [...formula.matchAll(/rec[A-Za-z0-9]{14}/g)].map((m) => m[0]);
  const fetchImpl = vi.fn(async (url: string, init: { method?: string } = {}) => {
    const method = init.method || 'GET';
    calls.push({ method, url: String(url) });
    const u = new URL(String(url));
    if (u.host === 'api.openphone.com') {
      if (u.pathname === '/v1/phone-numbers') return new Response(JSON.stringify({ data: [{ id: 'PN1', number: '+18085550199' }] }), { status: 200 });
      const who = u.searchParams.getAll('participants')[0];
      return new Response(JSON.stringify({ data: quo[who] ?? [] }), { status: 200 });
    }
    const f = u.searchParams.get('filterByFormula') || '';
    if (u.pathname.includes(STU) && f.includes('enrolled?'))
      return new Response(JSON.stringify({ records: Object.entries(students).filter(([, s]) => s.enrolled === 'yes').map(([id, s]) => ({ id, fields: { fldDemoGBkxrkzESK: s.first, fldDemoanOklPBrtX: `${s.first} Family`, fldDemohdbCjvlnYN: s.enrolled } })) }), { status: 200 });
    if (u.pathname.includes(STU))
      return new Response(JSON.stringify({ records: idsIn(f).filter((id) => students[id]).map((id) => ({ id, fields: { fldDemonUmkYYivIQ: students[id].g.slice(0, 1), fldDemobmGqXotVHR: students[id].g.slice(1, 2) } })) }), { status: 200 });
    if (u.pathname.includes(GUA))
      return new Response(JSON.stringify({ records: idsIn(f).filter((id) => guardians[id]).map((id) => ({ id, fields: { fldDemoGuUXsqqGPT: guardians[id].first, fldDemobGQEKwlEMh: guardians[id].last, fldDemoLGGfDkUdCu: guardians[id].phone, fldDemoDjmwMfypAq: guardians[id].email } })) }), { status: 200 });
    return new Response(JSON.stringify({ records: [] }), { status: 200 });
  });
  const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const logs: string[] = [];
  const raw = createMemoryCasBlobs();
  const h = createSecureHandler(cfg, { client, store: memoryStore(), contactShareStore: raw, now: () => now, fetchImpl: fetchImpl as never, log: (s: string) => logs.push(s) });
  const tok = (role: string, sub?: string) => signSession({ role, sub, gymId: cfg.gymId, now }, SECRET).token;
  const call = async (path: string, o: { method?: string; body?: unknown; personal?: boolean } = {}) => {
    const headers: Record<string, string> = { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, 'X-Coach-Token': tok('coach'),
      ...(o.personal === false ? {} : { 'X-Reviewer-Token': tok('reviewer', 'gabe') }), ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}) };
    const r = await h(new Request(`http://x.test${path}`, { method: o.method || 'GET', headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) }));
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const at = (ms: number) => new Date(now + ms).toISOString();
  return { call, calls, quo, logs, raw, at, advance: (ms: number) => { now += ms; }, guardians };
}
const REQ = { requestId: 'cs_fixture_0001', requesterStudentId: OFFER, friendStudentIds: [FRIEND], selectedGuardianIds: ['guardian-1'] };

describe('v1.14.71 contact share on LIVE (MIMA_CONTACT_SHARE=1)', () => {
  it('off on LIVE when unset: status says no and every route is 404 before any read', async () => {
    const s = setup('production', {});
    expect((await s.call('/api/office/status')).json.contactShare).toBe(false);
    expect((await s.call('/api/contact-share/requests', { method: 'POST', body: REQ })).status).toBe(404);
    expect((await s.call('/api/contact-share/drafts')).status).toBe(404);
    expect(s.calls).toHaveLength(0);
    // TEST stays on by default; MIMA_CONTACT_SHARE=0 turns it off there
    expect((await setup('test', {}).call('/api/office/status')).json.contactShare).toBe(true);
    expect((await setup('test', { MIMA_CONTACT_SHARE: '0' }).call('/api/office/status')).json.contactShare).toBe(false);
  });
  it('the whole flow: request -> consent-ask draft -> guardian replies SHARE in Quo -> release drafts; nothing is ever sent', async () => {
    const s = setup();
    expect((await s.call('/api/office/status')).json.contactShare).toBe(true);
    const created = await s.call('/api/contact-share/requests', { method: 'POST', body: REQ });
    expect(created.status).toBe(200);
    expect(created.json.request).toMatchObject({ status: 'pending', selectedGuardianIds: [G_OFFER] }); // slot -> Guardian record id
    expect(JSON.stringify(created.json)).not.toMatch(/555|example\.invalid/); // the HTTP answer carries no contact details
    const code = shareCode(REQ.requestId);
    // the consent ask waits as a draft for the chosen guardian only (not Sam, the other guardian)
    const drafts1 = (await s.call('/api/contact-share/drafts')).json.drafts;
    expect(drafts1).toHaveLength(1);
    expect(drafts1[0]).toMatchObject({ id: `csask_${REQ.requestId}_${G_OFFER}`, guardianPhone: P_OFFER, status: 'proposed', kind: 'parent-note' });
    expect(drafts1[0].text).toContain(`SHARE ${code}`);
    expect(drafts1[0].text).toContain('Lani');
    // no Quo outgoing ask yet -> a "SHARE" from Pat does not count (the ask must have gone out, sent by a coach by hand)
    s.quo[P_OFFER] = [{ direction: 'incoming', text: 'SHARE', createdAt: s.at(60_000), from: P_OFFER, to: ['+18085550199'] }];
    s.advance(120_000);
    expect((await s.call('/api/contact-share/check', { method: 'POST', body: {} })).json).toMatchObject({ checked: 1, changed: 0 });
    // the coach sent the ask from Quo; Pat answers SHARE + code
    s.quo[P_OFFER] = [
      { direction: 'outgoing', text: drafts1[0].text, createdAt: s.at(1_000), from: '+18085550199', to: [P_OFFER] },
      { direction: 'incoming', text: `Share ${code}!`, createdAt: s.at(2_000), from: P_OFFER, to: ['+18085550199'] },
    ];
    s.advance(5_000);
    expect((await s.call('/api/contact-share/check', { method: 'POST', body: {} })).json.changed).toBe(1);
    const list = (await s.call(`/api/contact-share/requests?requesterStudentId=${OFFER}`)).json.requests;
    expect(list[0]).toMatchObject({ requestId: REQ.requestId, status: 'approved' });
    // the release draft: to the friend's guardian, with ONLY Pat's details
    const drafts2 = (await s.call('/api/contact-share/drafts')).json.drafts;
    const release = drafts2.find((d: { id: string }) => d.id.startsWith('cs_'));
    expect(release).toMatchObject({ guardianPhone: P_FRIEND, status: 'proposed', studentName: 'Lani' });
    expect(release.text).toContain('Pat Offer'); expect(release.text).toContain(P_OFFER); expect(release.text).toContain('pat@example.invalid');
    expect(release.text).not.toContain('sam@example.invalid');
    // nothing was sent: every outbound call is a GET (Airtable reads, Quo reads); logs hold no phone or email
    expect(s.calls.every((c) => c.method === 'GET')).toBe(true);
    expect(s.calls.filter((c) => c.url.includes('openphone')).every((c) => /\/v1\/(phone-numbers|messages)\b/.test(c.url))).toBe(true);
    expect(s.logs.join('\n')).not.toMatch(/555|example\.invalid/);
  });
  it('a draft is taken into ONE iPad\'s review queue once; a second claim is refused', async () => {
    const s = setup();
    await s.call('/api/contact-share/requests', { method: 'POST', body: REQ });
    const id = (await s.call('/api/contact-share/drafts')).json.drafts[0].id;
    const first = await s.call(`/api/contact-share/drafts/${id}/claim`, { method: 'POST', body: {} });
    expect(first.status).toBe(200);
    expect(first.json.draft.id).toBe(id);
    expect((await s.call(`/api/contact-share/drafts/${id}/claim`, { method: 'POST', body: {} })).status).toBe(409);
    expect((await s.call('/api/contact-share/drafts')).json.drafts).toHaveLength(0);
  });
  it('needs a coach\'s own PIN session; refuses a second open request for the same guardian; unclear replies stay pending', async () => {
    const s = setup();
    expect((await s.call('/api/contact-share/requests', { method: 'POST', body: REQ, personal: false })).status).toBe(403);
    await s.call('/api/contact-share/requests', { method: 'POST', body: REQ });
    const again = await s.call('/api/contact-share/requests', { method: 'POST', body: { ...REQ, requestId: 'cs_fixture_0002' } });
    expect(again).toMatchObject({ status: 409, json: { error: 'guardian_has_open_request' } });
    const code = shareCode(REQ.requestId);
    s.quo[P_OFFER] = [
      { direction: 'outgoing', text: `... reply SHARE ${code} ...`, createdAt: s.at(1_000), from: '+18085550199', to: [P_OFFER] },
      { direction: 'incoming', text: 'yes', createdAt: s.at(2_000), from: P_OFFER, to: ['+18085550199'] },
      { direction: 'incoming', text: 'who is this?', createdAt: s.at(3_000), from: P_OFFER, to: ['+18085550199'] },
    ];
    s.advance(10_000);
    await s.call('/api/contact-share/check', { method: 'POST', body: {} });
    expect((await s.call(`/api/contact-share/requests?requesterStudentId=${OFFER}`)).json.requests[0].status).toBe('pending');
    // both SHARE and NO -> ambiguous -> still pending
    s.quo[P_OFFER].push({ direction: 'incoming', text: `SHARE ${code}`, createdAt: s.at(1_000), from: P_OFFER, to: [] }, { direction: 'incoming', text: `NO ${code}`, createdAt: s.at(2_000), from: P_OFFER, to: [] });
    s.advance(5_000);
    await s.call('/api/contact-share/check', { method: 'POST', body: {} });
    expect((await s.call(`/api/contact-share/requests?requesterStudentId=${OFFER}`)).json.requests[0].status).toBe('pending');
  });
  it('NO + code declines; nothing is released; after 72 hours a late SHARE releases nothing', async () => {
    const s = setup();
    await s.call('/api/contact-share/requests', { method: 'POST', body: REQ });
    const code = shareCode(REQ.requestId);
    s.quo[P_OFFER] = [{ direction: 'outgoing', text: `reply SHARE ${code}`, createdAt: s.at(1_000), from: '+18085550199', to: [P_OFFER] },
      { direction: 'incoming', text: `no ${code}`, createdAt: s.at(2_000), from: P_OFFER, to: [] }];
    s.advance(10_000);
    await s.call('/api/contact-share/check', { method: 'POST', body: {} });
    expect((await s.call(`/api/contact-share/requests?requesterStudentId=${OFFER}`)).json.requests[0].status).toBe('declined');
    expect((await s.call('/api/contact-share/drafts')).json.drafts.filter((d: { id: string }) => d.id.startsWith('cs_'))).toHaveLength(0);

    const t = setup();
    await t.call('/api/contact-share/requests', { method: 'POST', body: REQ });
    t.advance(CONTACT_SHARE_TTL_MS + 1);
    t.quo[P_OFFER] = [{ direction: 'outgoing', text: `reply SHARE ${code}`, createdAt: t.at(-5_000), from: '+18085550199', to: [P_OFFER] },
      { direction: 'incoming', text: `SHARE ${code}`, createdAt: t.at(-1_000), from: P_OFFER, to: [] }];
    await t.call('/api/contact-share/check', { method: 'POST', body: {} });
    expect((await t.call(`/api/contact-share/requests?requesterStudentId=${OFFER}`)).json.requests[0].status).toBe('expired');
    expect((await t.call('/api/contact-share/drafts')).json.drafts.filter((d: { id: string }) => d.id.startsWith('cs_'))).toHaveLength(0);
  });
  it('only enrolled students; only the student\'s own guardians can be picked', async () => {
    const s = setup();
    expect((await s.call('/api/contact-share/requests', { method: 'POST', body: { ...REQ, friendStudentIds: [NOTENROLLED] } })).status).toBe(400);
    expect((await s.call('/api/contact-share/requests', { method: 'POST', body: { ...REQ, selectedGuardianIds: [G_FRIEND] } })).json.error).toBe('selected_offering_guardian_required');
  });
});

describe('the Blobs store: cross-worker lock, write-once drafts, fails closed', () => {
  it('two workers on one store never run inside the lock at the same time', async () => {
    const raw = createMemoryCasBlobs();
    const a = createContactShareBlobs(raw, { sleepFn: () => new Promise((r) => setTimeout(r, 1)) });
    const b = createContactShareBlobs(raw, { sleepFn: () => new Promise((r) => setTimeout(r, 1)) });
    let inside = 0, max = 0;
    const work = async () => { inside += 1; max = Math.max(max, inside); await new Promise((r) => setTimeout(r, 5)); inside -= 1; };
    await Promise.all([a.withLock('k', work), b.withLock('k', work), a.withLock('k', work), b.withLock('k', work)]);
    expect(max).toBe(1);
  });
  it('waits for a held lock, then fails closed (lock_timeout); an expired lease is taken over', async () => {
    let t = 0;
    const raw = createMemoryCasBlobs();
    await raw.setJSON('lock:k', { token: 'other', until: 5_000 });
    const s = createContactShareBlobs(raw, { now: () => t, sleepFn: async () => { t += 1_000; } });
    await expect(s.withLock('k', async () => 'ran')).resolves.toBe('ran'); // the other worker's lease ran out at 5 s while this one waited
    await raw.setJSON('lock:k', { token: 'other', until: 10_000_000 });
    t = 0;
    await expect(s.withLock('k', async () => 'ran')).rejects.toThrow('lock_timeout');
  });
  it('a store without conditional writes is refused (never a silent memory fallback)', async () => {
    const s = createContactShareBlobs({ get: async () => null } as never);
    await expect(s.get('x')).rejects.toThrow('durable_store_unavailable');
    await expect(s.withLock('x', async () => 1)).rejects.toThrow('durable_store_unavailable');
    const ok = createContactShareBlobs(createMemoryCasBlobs());
    expect(await ok.insertIfAbsent('d', { v: 1 })).toBe(true);
    expect(await ok.insertIfAbsent('d', { v: 2 })).toBe(false);
    expect(await ok.get('d')).toEqual({ v: 1 });
  });
  it('the reply rule is strict', () => {
    const c = '1234';
    for (const yes of ['SHARE', 'share 1234', 'Share 1234!', 'yes share', 'SHARE 1234 mahalo']) expect(classifyShareReply(yes, c)).toBe('approved');
    for (const no of ['NO 1234', 'no share', "Don't share", 'do not share']) expect(classifyShareReply(no, c)).toBe('declined');
    for (const other of ['yes', 'no', 'ok', 'SHARE 9999', 'share it with everyone please', '', 'who is this?']) expect(classifyShareReply(other, c)).toBeNull();
  });
});
