// v1.10.0 coach Promotions: server guards (read routes, the ONE promoted? tick, the SOTM create), domain helpers and
// the confirm -> Undo -> write -> read-back flow. Made-up students only; no real student is ever ticked.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { PROMO_NEVER_WRITE, PROMOTION_AWARD_FIELD, SOTM_CREATE_FIELDS, coachPromotionsEnabled, promotionToCheck, promotionWritesEnabled, sotmWritesEnabled, isPromotionAwardBody, isSotmCreateBody } from '../server/promotions.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';
import { blockLabel, checkOutcome, confirmText, deviceSotmAdapter, dueLines, todayGroups } from '../src/domain/promotions';
import { demoPromotionBoard } from '../src/api/mock/promotionFixtures';

const NOW = Date.parse('2026-11-18T20:00:00Z'); // Wed 10 AM HST
const TODAY = '2026-11-18';
const RANK_OK = 'recDemoKkdWToaPrd';
const RANK_NA = 'recDemoFsIILPfXdF';
const CLS = 'recDemoMrGGgLEIUA';
const stu = (n: number, name: string, f: Record<string, unknown> = {}) => ({ id: `recDemoSTUpromo0${n}`, fields: { fldDemoanOklPBrtX: name, fldDemoGBkxrkzESK: name.split(' ')[0], fldDemohdbCjvlnYN: 'yes', fldDemoKTfdDOUabq: 'White Belt, 2 Yellow Stripes', fldDemoEvnitxFqnl: ['recDemoepZazJjFjc'], ...f } });
const STUDENTS = [
  stu(1, 'Ava Testone', { fldDemomufgWmXBbu: 'YES - I Think', fldDemoliLjHzUcff: '3 Yellow (W)' }),
  stu(2, 'Ben Testtwo', { fldDemomufgWmXBbu: 'YES - I Think', fldDemoliLjHzUcff: '3 Yellow (W)' }), // promotion_to NA
  stu(3, 'Cal Testthree', { fldDemomufgWmXBbu: 'NO - PROMOTED THIS MONTH (2026-11-02)' }), // "NO…" = not due
  stu(4, 'Dee Testfour'), // not due
  stu(5, 'Eli Testfive', { fldDemomufgWmXBbu: 'YES - I Think', fldDemovLBRBXUIwJ: '2026-11-03' }), // promoted this month
  stu(6, 'Fay Testsix', { fldDemomufgWmXBbu: 'YES - I Think' }), // promotion_to blank
  stu(7, 'Gus Testseven', { fldDemomufgWmXBbu: 'YES - I Think' }), // not present
];
const row = (n: number, sid: number, f: Record<string, unknown> = {}) => ({ id: `recDemoROWpromo0${n}`, fields: { fldDemoGnUMhzyagw: TODAY, fldDemoNGvSZjUkeG: [`recDemoSTUpromo0${sid}`], fldDemoFUVCIYeraR: [STUDENTS[sid - 1].fields.fldDemoanOklPBrtX], fldDemovHFTpZsbKZ: [CLS], fldDemotvAQmBPRvs: ['#01_Mon_3pm'], fldDemorSfWeITcDx: 'Regular', fldDemoRJZCnyniBR: true, fldDemoetaOoQgscq: [RANK_OK], ...f } });
const ROWS = [
  row(1, 1),
  row(2, 2, { fldDemoetaOoQgscq: [RANK_NA] }),
  row(3, 3),
  row(4, 4, { fldDemoetaOoQgscq: [] }),
  row(5, 5),
  row(6, 6, { fldDemoetaOoQgscq: [] }),
  row(7, 7, { fldDemoRJZCnyniBR: false }),
  { id: 'recDemofjhjOBSasN', fields: { ...row(9, 1).fields, fldDemoGnUMhzyagw: '2026-11-17' } },
];
const RANKS = [
  { id: RANK_OK, fields: { fldDemoVoIYXhahov: 'White Belt, 3 Yellow Stripes', fldDemoZmTSttMKQT: '3 Yellow (W)' } },
  { id: RANK_NA, fields: { fldDemoVoIYXhahov: 'NA ', fldDemoZmTSttMKQT: 'NA' } },
];
const EVENTS = [{ id: 'recDemommbwHwOUsR', createdTime: '2026-10-01T00:00:00.000Z', fields: { fldDemobpJdvXokPV: ['recDemoSTUpromo04'], fldDemooFaESUbWHQ: 'Awarded Student Of Month', fldDemoNIpdalRHky: '2026-10-01' } }];

function setup(env: Record<string, string> = {}, profile = 'test') {
  const e = { AIRTABLE_PAT: 'patFAKEunitTest1100.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...env };
  const cfg = loadSecureConfig(e);
  const fake = createFakeAirtable(cfg, { records: structuredClone(ROWS), tables: { tblDemoYbCKcAQWGf: structuredClone(STUDENTS), tblDemooymDxDUFWC: RANKS, tblDemoffthqwnhEe: structuredClone(EVENTS) } });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  const call = (path: string, coach?: string | null, method = 'GET', body?: unknown) =>
    h(new Request(`http://x.test${path}`, { method, headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(coach ? { 'X-Coach-Token': coach } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }), { ip: '4.4.4.4' });
  const writes = () => fake.calls.filter((c: { method: string }) => c.method !== 'GET');
  return { call, tok, fake, cfg, writes };
}
const coach = (s: ReturnType<typeof setup>) => s.tok('coach');

describe('v1.10.0 flags', () => {
  it('screen + writes on in TEST (TEST base only), off in production by default', () => {
    expect(coachPromotionsEnabled({}, 'test')).toBe(true);
    expect(coachPromotionsEnabled({}, 'production')).toBe(true); // v1.14.18: the screen (reads) is on in LIVE
    expect(coachPromotionsEnabled({ MIMA_COACH_PROMOTIONS: '0' }, 'production')).toBe(false);
    expect(promotionWritesEnabled({}, 'test', 'appDemoQQnVtsJJwI')).toBe(true);
    expect(promotionWritesEnabled({}, 'test', 'appDemohSDeqkOvhL')).toBe(false);
    expect(promotionWritesEnabled({ MIMA_PROMOTION_WRITES: '0' }, 'test', 'appDemoQQnVtsJJwI')).toBe(false);
    expect(promotionWritesEnabled({ MIMA_COACH_PROMOTIONS: '1', MIMA_PROMOTION_WRITES: '1' }, 'production', 'appDemohSDeqkOvhL')).toBe(false);
    // Production needs its own token AND the E1 guard confirmation.
    const prod = { MIMA_COACH_PROMOTIONS: '1', MIMA_PROMOTION_WRITES: '1', AIRTABLE_PAT: 'a', AIRTABLE_PROMOTION_PAT: 'a' };
    expect(promotionWritesEnabled(prod, 'production', 'appDemohSDeqkOvhL')).toBe(false);
    expect(promotionWritesEnabled({ ...prod, AIRTABLE_PROMOTION_PAT: 'b' }, 'production', 'appDemohSDeqkOvhL')).toBe(false);
    expect(promotionWritesEnabled({ ...prod, AIRTABLE_PROMOTION_PAT: 'b', MIMA_PROMOTION_E1_CONFIRMED: '1' }, 'production', 'appDemohSDeqkOvhL')).toBe(true);
    expect(sotmWritesEnabled({}, 'test', 'appDemoQQnVtsJJwI')).toBe(true);
    expect(sotmWritesEnabled({ MIMA_COACH_PROMOTIONS: '1', MIMA_SOTM: '1', MIMA_SOTM_WRITES: '1' }, 'production', 'appDemohSDeqkOvhL')).toBe(false);
  });
  it('status reports the flags; production off', async () => {
    const t = setup();
    expect(await (await t.call('/api/office/status')).json()).toMatchObject({ promotions: true, promotionWrites: true, sotm: true, sotmWrites: true });
    // v1.14.18: in LIVE the screens are on by default, the WRITES stay off.
    const p = setup({}, 'production');
    expect(await (await p.call('/api/office/status')).json()).toMatchObject({ promotions: true, promotionWrites: false, sotm: true, sotmWrites: false });
    const p0 = setup({ MIMA_COACH_PROMOTIONS: '0' }, 'production');
    expect((await p0.call('/api/promotions/board', coach(p0))).status).toBe(404);
  });
});

describe('v1.10.0 board (READ only)', () => {
  it('needs a coach session; due = filled and not NO…; next rank from static_promotion_suggested; refusals per row', async () => {
    const s = setup();
    expect((await s.call('/api/promotions/board')).status).toBe(403);
    const r = await s.call('/api/promotions/board', coach(s));
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.due.sort()).toEqual(['recDemoSTUpromo01', 'recDemoSTUpromo02', 'recDemoSTUpromo05', 'recDemoSTUpromo06', 'recDemoSTUpromo07']);
    expect(b.people.recDemoSTUpromo01.nextRank).toBe('3 Yellow (W)');
    const by = Object.fromEntries(b.rows.map((x: { rowId: string; blocked: string | null }) => [x.rowId, x.blocked]));
    expect(by).toMatchObject({ recDemoROWpromo01: null, recDemoROWpromo02: 'promotion_to_na', recDemoROWpromo03: 'already_promoted', recDemoROWpromo04: 'not_due', recDemoROWpromo05: 'promoted_this_month', recDemoROWpromo06: 'promotion_to_blank', recDemoROWpromo07: 'not_present' });
    expect(b.rows.find((x: { rowId: string }) => x.rowId === 'recDemoROWpromo01').promotionTo).toBe('White Belt, 3 Yellow Stripes');
    expect(b.pastSotm).toEqual([expect.objectContaining({ studentId: 'recDemoSTUpromo04', date: '2026-10-01', name: 'Dee Testfour' })]);
    expect(s.writes()).toEqual([]);
    expect(JSON.stringify(b)).not.toMatch(/patFAKE|fldDemoDlyHcBZZkA|attendance_code/);
  });
});

describe('v1.10.0 award: ONLY promoted? = true on ONE of today\'s rows', () => {
  it('ticks exactly one field with the write token path, once (idempotent), then read-back works', async () => {
    const s = setup();
    const r = await s.call('/api/promotions/award', coach(s), 'POST', { rowId: 'recDemoROWpromo01', requestId: 'req-000000001' });
    expect(r.status).toBe(200);
    const w = s.writes();
    expect(w).toHaveLength(1);
    expect(w[0].method).toBe('PATCH');
    expect(w[0].url).toMatch(/tblDemoBtlcYXsjdg\/recDemoROWpromo01$/);
    expect(w[0].body.fields).toEqual({ [PROMOTION_AWARD_FIELD]: true });
    for (const id of PROMO_NEVER_WRITE) expect(JSON.stringify(w[0].body)).not.toContain(id);
    // Same request again / same row again: no second write.
    expect((await s.call('/api/promotions/award', coach(s), 'POST', { rowId: 'recDemoROWpromo01', requestId: 'req-000000001' })).status).toBe(200);
    expect((await s.call('/api/promotions/award', coach(s), 'POST', { rowId: 'recDemoROWpromo01', requestId: 'req-000000002' })).status).toBe(200);
    expect(s.writes()).toHaveLength(1);
    // Read-back before the automation: nothing yet. Simulate the automations, then it matches.
    let c = await (await s.call('/api/promotions/check?row=recDemoROWpromo01', coach(s))).json();
    expect(c).toMatchObject({ promoted: true, eventFound: false, rankMatches: false });
    s.fake.calls.length = 0;
    await s.fake.fetch(`https://api.airtable.com/v0/${s.cfg.baseId}/tblDemoYbCKcAQWGf/recDemoSTUpromo01`, { method: 'PATCH', body: JSON.stringify({ fields: { fldDemoEvnitxFqnl: [RANK_OK] } }) });
    await s.fake.fetch(`https://api.airtable.com/v0/${s.cfg.baseId}/tblDemoffthqwnhEe`, { method: 'POST', body: JSON.stringify({ fields: { fldDemobpJdvXokPV: ['recDemoSTUpromo01'], fldDemooFaESUbWHQ: 'Promotion Recorded', fldDemoNIpdalRHky: TODAY } }) });
    c = await (await s.call('/api/promotions/check?row=recDemoROWpromo01', coach(s))).json();
    expect(c).toMatchObject({ eventFound: true, rankMatches: true, rankChanged: true });
  });

  it('refuses: blank / NA promotion_to, not present, not due, promoted this month, not today, already ticked, no coach', async () => {
    const s = setup();
    const award = (rowId: string, t: string | null = coach(s)) => s.call('/api/promotions/award', t, 'POST', { rowId, requestId: `req-${rowId.slice(-8)}` });
    expect((await award('recDemoROWpromo02')).status).toBe(409); // NA
    expect((await award('recDemoROWpromo06')).status).toBe(409); // blank
    expect((await award('recDemoROWpromo04')).status).toBe(409); // not due (and blank)
    expect((await award('recDemoROWpromo03')).status).toBe(409); // NO…
    expect((await award('recDemoROWpromo05')).status).toBe(409); // promoted this month
    expect((await award('recDemoROWpromo07')).status).toBe(409); // not present
    expect((await award('recDemofjhjOBSasN')).status).toBe(409); // yesterday
    expect((await award('recDemoROWpromo01', null)).status).toBe(403);
    expect((await s.call('/api/promotions/award', coach(s), 'POST', { rowId: 'recDemoROWpromo01', requestId: 'req-00000009', promoted: false })).status).toBe(400);
    expect(s.writes()).toEqual([]);
  });

  it('writes off (production default, or MIMA_PROMOTION_WRITES=0) -> 403 and nothing sent', async () => {
    const s = setup({ MIMA_PROMOTION_WRITES: '0' });
    expect((await s.call('/api/promotions/award', coach(s), 'POST', { rowId: 'recDemoROWpromo01', requestId: 'req-000000001' })).status).toBe(403);
    expect(s.writes()).toEqual([]);
  });

  it('the client refuses an untick or any other promoted? body, and promotion writes when the flag is off', async () => {
    const s = setup({ MIMA_PROMOTION_WRITES: '0' });
    const client = createAirtableClient(s.cfg, { fetchImpl: s.fake.fetch });
    await expect(client.awardPromotion('recDemoROWpromo01')).rejects.toThrow(/off/);
    const on = setup();
    const c2 = createAirtableClient(on.cfg, { fetchImpl: on.fake.fetch });
    await expect(c2.patchAttendance('recDemoROWpromo01', { present: true, [PROMOTION_AWARD_FIELD]: false } as never)).rejects.toThrow();
    expect(isPromotionAwardBody({ fields: { [PROMOTION_AWARD_FIELD]: false }, typecast: false })).toBe(false);
    expect(isPromotionAwardBody({ fields: { [PROMOTION_AWARD_FIELD]: true, fldDemoetaOoQgscq: [] }, typecast: false })).toBe(false);
  });
});

describe('v1.10.0 SOTM create (Rank_Promotion_Events, 3 fields, TEST only)', () => {
  it('creates one row with only date, student and promotion_event; never update_rank_automation; once per month', async () => {
    const s = setup();
    const r = await s.call('/api/promotions/sotm', coach(s), 'POST', { studentId: 'recDemoSTUpromo01', requestId: 'sotm-00000001' });
    expect(r.status).toBe(200);
    const w = s.writes();
    expect(w).toHaveLength(1);
    expect(w[0].method).toBe('POST');
    expect(w[0].url).toMatch(/tblDemoffthqwnhEe$/);
    expect(Object.keys(w[0].body.fields).sort()).toEqual([...SOTM_CREATE_FIELDS].sort());
    expect(w[0].body.fields).toEqual({ fldDemoNIpdalRHky: TODAY, fldDemobpJdvXokPV: ['recDemoSTUpromo01'], fldDemooFaESUbWHQ: 'Awarded Student Of Month' });
    expect(JSON.stringify(w[0].body)).not.toContain('fldDemogetuRgvupQ');
    expect((await s.call('/api/promotions/sotm', coach(s), 'POST', { studentId: 'recDemoSTUpromo01', requestId: 'sotm-00000002' })).status).toBe(200);
    expect(s.writes()).toHaveLength(1);
    expect(isSotmCreateBody({ fields: { fldDemoNIpdalRHky: TODAY, fldDemobpJdvXokPV: ['recDemoSTUpromo01'], fldDemooFaESUbWHQ: 'Awarded Student Of Month', fldDemogetuRgvupQ: 'x' }, typecast: false })).toBe(false);
  });
  it('off with MIMA_SOTM_WRITES=0, and no other create on that table', async () => {
    const s = setup({ MIMA_SOTM_WRITES: '0' });
    expect((await s.call('/api/promotions/sotm', coach(s), 'POST', { studentId: 'recDemoSTUpromo01', requestId: 'sotm-00000001' })).status).toBe(403);
    expect(s.writes()).toEqual([]);
  });
});

describe('v1.10.0 domain', () => {
  it('promotion_to guard: exactly one real rank', () => {
    const names = new Map([[RANK_OK, 'White Belt, 3 Yellow Stripes'], [RANK_NA, 'NA ']]);
    expect(promotionToCheck([RANK_OK], names).ok).toBe(true);
    expect(promotionToCheck([], names).reason).toBe('promotion_to_blank');
    expect(promotionToCheck([RANK_NA], names).reason).toBe('promotion_to_na');
    expect(promotionToCheck([RANK_OK, RANK_NA], names).reason).toBe('promotion_to_many');
    expect(promotionToCheck(['recDemoewyxQQiXDg'], names).reason).toBe('promotion_to_unknown');
  });
  it('labels, groups, confirm text, read-back outcome', () => {
    expect(blockLabel('promotion_to_blank')).toBe('Not nominated — ask Gabe/Renee');
    expect(blockLabel('promotion_to_na')).toBe('Not nominated — ask Gabe/Renee');
    expect(blockLabel(null)).toBeNull();
    const b = demoPromotionBoard(TODAY);
    const g = todayGroups(b);
    expect(g.map((x) => x.lines.length)).toEqual([5, 2]);
    expect(g[0].lines[0].person.due).toBeTruthy();
    expect(dueLines(b).map((l) => l.person.name)).toContain('Jordan Marsh');
    expect(confirmText(g[0].lines[0])).toMatch(/^Award .+ to \w+\?$/);
    expect(checkOutcome({ eventFound: true, rankMatches: true, rankChanged: true, rankText: 'x', expectedRank: 'x' }, 5000).state).toBe('confirmed');
    expect(checkOutcome({ eventFound: false, rankMatches: false, rankChanged: false, rankText: null, expectedRank: 'x' }, 5000).state).toBe('waiting');
    expect(checkOutcome({ eventFound: true, rankMatches: false, rankChanged: false, rankText: null, expectedRank: 'x' }, 61000)).toMatchObject({ state: 'alert' });
    expect(checkOutcome({ eventFound: true, rankMatches: false, rankChanged: true, rankText: '', expectedRank: 'x' }, 5000)).toMatchObject({ state: 'alert' });
  });
  it('device SOTM adapter keeps marks on this iPad only', () => {
    const mem = new Map<string, string>();
    const a = deviceSotmAdapter({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) });
    a.mark('recDemoFtZSkAFeCj', '2026-11');
    expect(a.marked('2026-11')).toEqual(['recDemoFtZSkAFeCj']);
    a.unmark!('recDemoFtZSkAFeCj', '2026-11');
    expect(a.marked('2026-11')).toEqual([]);
  });
});

