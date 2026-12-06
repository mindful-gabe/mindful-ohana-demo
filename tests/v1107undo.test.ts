// v1.10.7 (off by default): the app NEVER writes undo_status. The server writes ONLY
// {fldDemoMMSFXEFtED: false} on the Current_Attendances row after re-reading it; N1a/N1b do the rest. Made-up students; fake Airtable.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../server/config.mjs';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { PROMO_NEVER_WRITE, PROMO_S5_FIELD, PROMOTION_AWARD_FIELD, EVT, isUndoUntickBody, promotionUndoEnabled, undoReadback, undoUntickCheck } from '../server/promotions.mjs';
// @ts-expect-error plain .mjs
import { UNDO_DUE_BEFORE_FIELDS_BY_BASE } from '../server/studios/mima.promotionFields.mjs';
// @ts-expect-error plain .mjs
import { READ_FIELDS, WRITE_FIELDS, STUDENT_ROW_FIELDS, GUARDIAN_FIELDS } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs
import { WALKIN_STU_FIELDS, WALKIN_ENR_FIELDS } from '../server/walkins.mjs';
// @ts-expect-error plain .mjs
import { ABSENCE_NOTE_FIELDS } from '../server/absence.mjs';
// @ts-expect-error plain .mjs
import { OFFICE_WRITE_FIELD_IDS } from '../server/officeWrites.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';
import { undoEnabled } from '../src/domain/promotions';

const NOW = Date.parse('2026-11-18T20:00:00Z');
const TODAY = '2026-11-18';
const S7 = 'fldDemoXOXkLuufCo';
const S8 = 'fldDemotNHvgPJguj';
const S5 = 'fldDemoUAsPCoAJwj';
const CA_EVENT = 'fldDemowqDPePRvNW';
const EVENT_ID = 'recDemoCUWKtZButK';
const stu = { id: 'recDemoSTUpromo01', fields: { fldDemoanOklPBrtX: 'Ava Testone', fldDemomufgWmXBbu: 'YES - I Think' } };
const mkRow = (f: Record<string, unknown> = {}) => ({ id: 'recDemoROWpromo01', fields: { fldDemoGnUMhzyagw: TODAY, fldDemoNGvSZjUkeG: ['recDemoSTUpromo01'], fldDemoRJZCnyniBR: true, [PROMOTION_AWARD_FIELD]: true, [CA_EVENT]: 'Promotion Recorded', [S5]: EVENT_ID, ...f } });
const evt = (f: Record<string, unknown> = {}) => ({ id: EVENT_ID, createdTime: '2026-11-18T19:00:00.000Z', fields: { fldDemobpJdvXokPV: ['recDemoSTUpromo01'], fldDemooFaESUbWHQ: 'Promotion Recorded', ...f } });

function setup(env: Record<string, string> = {}, profile = 'test', row = mkRow()) {
  const e = { AIRTABLE_PAT: 'patFAKEunitTest1107.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('9999'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...env };
  const cfg = loadSecureConfig(e);
  const fake = createFakeAirtable(cfg, { records: [structuredClone(row)], tables: { tblDemoYbCKcAQWGf: [structuredClone(stu)], tblDemoffthqwnhEe: [evt()] } });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  const call = (path: string, coach?: string | null, method = 'GET', body?: unknown) =>
    h(new Request(`http://x.test${path}`, { method, headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(coach ? { 'X-Coach-Token': coach } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }), { ip: '6.6.6.6' });
  const writes = () => fake.calls.filter((c: { method: string }) => c.method !== 'GET');
  return { call, tok, fake, cfg, writes };
}
const ON = { MIMA_PROMOTION_UNDO: '1' };
const undo = (s: ReturnType<typeof setup>, t: string | null = s.tok('coach'), body: unknown = { rowId: 'recDemoROWpromo01', requestId: 'undo-00000001' }) => s.call('/api/promotions/undo', t, 'POST', body);

describe('v1.10.7 write path: ONLY promoted? = false on the CA row', () => {
  it('body helper: exactly {fldDemoMMSFXEFtED: false}, nothing else', () => {
    expect(PROMOTION_AWARD_FIELD).toBe('fldDemoMMSFXEFtED');
    expect(isUndoUntickBody({ fields: { [PROMOTION_AWARD_FIELD]: false }, typecast: false })).toBe(true);
    expect(isUndoUntickBody({ fields: { [PROMOTION_AWARD_FIELD]: true }, typecast: false })).toBe(false);
    expect(isUndoUntickBody({ fields: { [PROMOTION_AWARD_FIELD]: false, [S7]: 'Undo Requested' }, typecast: false })).toBe(false);
    expect(isUndoUntickBody({ fields: { [S7]: 'Undo Requested' }, typecast: false })).toBe(false);
    expect(isUndoUntickBody({ fields: { [PROMOTION_AWARD_FIELD]: false } })).toBe(false);
  });
  it('the three conditions: S5 set, promotion_event = Promotion Recorded, ticked', () => {
    expect(undoUntickCheck(mkRow().fields)).toEqual({ ok: true, eventId: EVENT_ID });
    expect(undoUntickCheck(mkRow({ [S5]: '' }).fields)).toMatchObject({ ok: false, reason: 'no_event_record' });
    expect(undoUntickCheck(mkRow({ [S5]: 'not-an-id' }).fields)).toMatchObject({ ok: false, reason: 'no_event_record' });
    for (const ev of ['Promoted', 'Promotion Undone', 'Rank Updated', 'Awarded Student Of Month', undefined]) expect(undoUntickCheck(mkRow({ [CA_EVENT]: ev }).fields)).toMatchObject({ ok: false, reason: 'not_recorded' });
    expect(undoUntickCheck(mkRow({ [PROMOTION_AWARD_FIELD]: false }).fields)).toMatchObject({ ok: false, reason: 'not_ticked' });
  });
  it('flags: off by default; TEST profile + TEST base only; never when MIMA_BUILD_ENV=live', () => {
    expect(promotionUndoEnabled({}, 'test', 'appDemoQQnVtsJJwI')).toBe(false);
    expect(promotionUndoEnabled(ON, 'test', 'appDemoQQnVtsJJwI')).toBe(true);
    expect(promotionUndoEnabled({ ...ON, MIMA_BUILD_ENV: 'test' }, 'test', 'appDemoQQnVtsJJwI')).toBe(true);
    expect(promotionUndoEnabled({ ...ON, MIMA_BUILD_ENV: 'live' }, 'test', 'appDemoQQnVtsJJwI')).toBe(false);
    expect(promotionUndoEnabled(ON, 'test', 'appDemohSDeqkOvhL')).toBe(false);
    expect(promotionUndoEnabled({ ...ON, MIMA_COACH_PROMOTIONS: '1' }, 'production', 'appDemohSDeqkOvhL')).toBe(false);
    expect(promotionUndoEnabled({ ...ON, MIMA_COACH_PROMOTIONS: '1' }, 'production', 'appDemoQQnVtsJJwI')).toBe(false);
    expect(promotionUndoEnabled({ ...ON, MIMA_COACH_PROMOTIONS: '0' }, 'test', 'appDemoQQnVtsJJwI')).toBe(false);
  });
  it('undoReadback reads undo_status, the event status and the plain blocked reason (read only)', () => {
    expect(undoReadback({ fields: {} })).toEqual({ status: null, reason: null, eventStatus: null });
    expect(undoReadback({ fields: { [S7]: { name: 'Undone' }, [EVT.event]: 'Promotion Undone' } })).toEqual({ status: 'Undone', reason: null, eventStatus: 'Promotion Undone' });
    expect(undoReadback({ fields: { [S7]: 'Undo Blocked', fldDemoWuWOuvTeLD: 'UNDO BLOCKED 1:05 PM: rank changed since\nold' } })).toMatchObject({ status: 'Undo Blocked', reason: 'rank changed since' });
  });
});

describe('v1.10.7 POST /api/promotions/undo', () => {
  it('off by default: 403 and nothing written', async () => {
    const s = setup();
    expect((await undo(s)).status).toBe(403);
    expect(s.writes()).toEqual([]);
  });
  it('needs a coach or admin session (no session, device-only: refused; coach and admin ok)', async () => {
    const s = setup(ON);
    expect((await undo(s, null)).status).toBe(403);
    expect((await undo(s, s.tok('device'))).status).toBe(403);
    expect(s.writes()).toEqual([]);
    const s2 = setup(ON);
    expect((await undo(s2, s2.tok('admin'))).status).toBe(200);
    expect(s2.writes()).toHaveLength(1);
  });
  it('writes ONLY promoted? = false on the CA row (field ID, TEST base) and NEVER undo_status / the event table / attendance_code', async () => {
    const s = setup(ON);
    const r = await undo(s);
    expect(r.status).toBe(200);
    const w = s.writes();
    expect(w).toHaveLength(1);
    expect(w[0].method).toBe('PATCH');
    expect(w[0].url).toMatch(/\/appDemoQQnVtsJJwI\/tblDemoBtlcYXsjdg\/recDemoROWpromo01$/);
    expect(w[0].body).toEqual({ fields: { [PROMOTION_AWARD_FIELD]: false }, typecast: false });
    const json = JSON.stringify(w[0].body);
    for (const id of [S7, S8, S5, 'fldDemoDlyHcBZZkA', ...PROMO_NEVER_WRITE]) expect(json).not.toContain(id);
    expect(w.some((c: { url: string }) => c.url.includes('tblDemoffthqwnhEe'))).toBe(false);
  });
  it('re-reads the row first: refuses when S5 is empty, promotion_event is not Promotion Recorded, or it is not ticked', async () => {
    for (const f of [{ [S5]: '' }, { [CA_EVENT]: 'Promoted' }, { [CA_EVENT]: 'Promotion Undone' }, { [PROMOTION_AWARD_FIELD]: false }]) {
      const s = setup(ON, 'test', mkRow(f));
      expect((await undo(s)).status).toBe(409);
      expect(s.writes()).toEqual([]);
    }
  });
  it('a second ask after the untick is a no-op (N1 is already working)', async () => {
    const s = setup(ON);
    expect((await undo(s)).status).toBe(200);
    const r2 = await undo(s, s.tok('coach'), { rowId: 'recDemoROWpromo01', requestId: 'undo-00000002' });
    expect(r2.status).toBe(200);
    expect(await r2.json()).toMatchObject({ duplicate: true });
    expect(s.writes()).toHaveLength(1);
  });
  it('refuses any other field in the body, bad ids, a missing requestId', async () => {
    const s = setup(ON);
    const t = s.tok('coach');
    expect((await undo(s, t, { rowId: 'recDemoROWpromo01', requestId: 'undo-00000001', undo_status: 'Undo Requested' })).status).toBe(400);
    expect((await undo(s, t, { rowId: 'recDemoROWpromo01', requestId: 'undo-00000001', [PROMOTION_AWARD_FIELD]: false })).status).toBe(400);
    expect((await undo(s, t, { rowId: 'recDemoROWpromo01', requestId: 'undo-00000001', fields: { x: 1 } })).status).toBe(400);
    expect((await undo(s, t, { rowId: 'nope', requestId: 'undo-00000001' })).status).toBe(400);
    expect((await undo(s, t, { rowId: 'recDemoROWpromo01' })).status).toBe(400);
    expect(s.writes()).toEqual([]);
  });
  it('is rate-limited: 6 per minute per IP', async () => {
    const s = setup(ON);
    const codes: number[] = [];
    for (let i = 0; i < 8; i++) codes.push((await undo(s)).status);
    expect(codes.slice(0, 6).every((c) => c !== 429)).toBe(true);
    expect(codes.slice(-2)).toEqual([429, 429]);
  });
  it('the airtable client itself refuses the untick and every other promoted?/undo_status write when the flag is off', async () => {
    const s = setup();
    const c = createAirtableClient(s.cfg, { fetchImpl: s.fake.fetch });
    await expect(c.undoUntick('recDemoROWpromo01')).rejects.toMatchObject({ code: 'promotion_undo_off' });
    expect(s.writes()).toEqual([]);
    const on = setup(ON);
    const c2 = createAirtableClient(on.cfg, { fetchImpl: on.fake.fetch });
    expect(c2.requestPromotionUndo).toBeUndefined(); // the direct undo_status write is gone
    await expect(c2.promotionEventRecord('bad')).rejects.toMatchObject({ code: 'bad_request' });
  });
});

describe('v1.10.7 GET /api/promotions/undo-status (read only)', () => {
  it('reads undo_status, event status and reason from the event; follows S5, then the remembered id after N1b clears S5', async () => {
    const s = setup(ON);
    const st = async () => (await s.call('/api/promotions/undo-status?row=recDemoROWpromo01', s.tok('coach'))).json();
    await undo(s);
    s.fake.calls.length = 0;
    expect(await st()).toMatchObject({ status: null, eventStatus: 'Promotion Recorded' });
    const base = `https://api.airtable.com/v0/${s.cfg.baseId}`;
    await s.fake.fetch(`${base}/tblDemoffthqwnhEe/${EVENT_ID}`, { method: 'PATCH', body: JSON.stringify({ fields: { [S7]: 'Undo Blocked', fldDemoWuWOuvTeLD: 'UNDO BLOCKED 1:05 PM: no stored prior rank' } }) });
    expect(await st()).toMatchObject({ status: 'Undo Blocked', reason: 'no stored prior rank' });
    await s.fake.fetch(`${base}/tblDemoffthqwnhEe/${EVENT_ID}`, { method: 'PATCH', body: JSON.stringify({ fields: { [S7]: 'Undone', fldDemooFaESUbWHQ: 'Promotion Undone' } }) });
    await s.fake.fetch(`${base}/tblDemoBtlcYXsjdg/recDemoROWpromo01`, { method: 'PATCH', body: JSON.stringify({ fields: { [S5]: '', [CA_EVENT]: 'Promotion Undone' } }) });
    expect(await st()).toMatchObject({ status: 'Undone', eventStatus: 'Promotion Undone', rowEvent: 'Promotion Undone', dueRestored: true });
  });
  it('off by default (403); unknown row without S5 and no memory is 404; needs a coach session', async () => {
    const s = setup();
    expect((await s.call('/api/promotions/undo-status?row=recDemoROWpromo01', s.tok('coach'))).status).toBe(403);
    const s2 = setup(ON, 'test', mkRow({ [S5]: '' }));
    expect((await s2.call('/api/promotions/undo-status?row=recDemoROWpromo01', s2.tok('coach'))).status).toBe(404);
    expect((await s2.call('/api/promotions/undo-status?row=recDemoROWpromo01', null)).status).toBe(403);
  });
});

describe('v1.10.7 S5, S7 and S8 stay out of the family allowlists; promotion snapshot fields are protected', () => {
  it('no family / student-view / guardian / walk-in / absence / office allowlist contains S5, S7 or S8', () => {
    const lists: Record<string, string[]> = { READ_FIELDS, WRITE_FIELDS, STUDENT_ROW_FIELDS, GUARDIAN_FIELDS: GUARDIAN_FIELDS.flatMap((g: Record<string, string>) => Object.values(g)), WALKIN_STU_FIELDS, WALKIN_ENR_FIELDS, ABSENCE: Object.values(ABSENCE_NOTE_FIELDS) as string[], OFFICE_WRITE_FIELD_IDS };
    for (const [name, list] of Object.entries(lists)) for (const id of [S5, S7, S8]) expect(list, `${name} must not contain ${id}`).not.toContain(id);
  });
  it('S5/S7/S8 are not used by the family, student-view, lost-and-found or reviewer server code', () => {
    for (const f of ['studentView.mjs', 'lostFound.mjs', 'reviewers.mjs', 'absence.mjs', 'walkins.mjs', 'memberships.mjs', 'voice.mjs']) {
      const code = fs.readFileSync(`server/${f}`, 'utf8');
      for (const id of [S5, S7, S8]) expect(code, `${f} must not mention ${id}`).not.toContain(id);
    }
    expect(S5).toBe(PROMO_S5_FIELD);
  });
  it('promotion writes exclude the existing protected fields and the configured due snapshot', () => {
    expect([...PROMO_NEVER_WRITE]).toEqual(['fldDemogetuRgvupQ', 'fldDemoivcdZcVacF', 'fldDemoDLITcdxVwT', 'fldDemomWYYShLeuN', 'fldDemowqDPePRvNW', 'fldDemoetaOoQgscq', 'fldDemopebBxPIyVI', 'fldDemoEvnitxFqnl', 'fldDemomufgWmXBbu', 'fldDemoSfBnvAOuzY', 'fldDemoliLjHzUcff', 'fldDemovLBRBXUIwJ', 'fldDemoDlyHcBZZkA', ...Object.values(UNDO_DUE_BEFORE_FIELDS_BY_BASE)]);
  });
});

describe('undo defaults remain off without site confirmation', () => {
  it('server: a production profile / live base without LIVE confirmation returns 403', async () => {
    const s = setup({ ...ON, MIMA_COACH_PROMOTIONS: '1', MIMA_BUILD_ENV: 'test', AIRTABLE_PROMOTION_PAT: 'p'.repeat(40), AIRTABLE_BASE_ID: LIVE_BASE_ID }, 'production');
    expect(s.cfg.promotionUndo).toBe(false);
    expect((await undo(s)).status).toBe(403);
    expect((await s.call('/api/promotions/undo-status?row=recDemoROWpromo01', s.tok('coach'))).status).toBe(403);
    expect(s.writes()).toEqual([]);
  });
  it('server: a test profile with MIMA_BUILD_ENV=live and the flag set is off too', () => {
    expect(setup({ ...ON, MIMA_BUILD_ENV: 'live' }).cfg.promotionUndo).toBe(false);
  });
  it('the client uses an explicit server flag and defaults off', () => {
    expect(undoEnabled()).toBe(false);
    expect(undoEnabled(false)).toBe(false);
    expect(undoEnabled(true)).toBe(true);
  });
});
