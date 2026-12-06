import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain server module
import { createSecureHandler, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain server module
import { PROFILES } from '../server/config.mjs';
// @ts-expect-error plain server module
import { CLASSES_TABLE, F, STUDENTS_TABLE } from '../server/mapping.mjs';
// @ts-expect-error plain server module
import { EVT, monthPromotionEventsFormula, PROMO_S5_FIELD, PROMO_STU, PROMOTION_AWARD_FIELD, PROMOTION_EVENTS_TABLE, PROMOTION_EVENT_FIELD, PROMOTION_TO_FIELD, promotionUndoEnabled, RANK, RANKS_TABLE } from '../server/promotions.mjs';
// @ts-expect-error plain server module
import { UNDO_DUE_BEFORE_FIELD, UNDO_DUE_BEFORE_FIELDS_BY_BASE } from '../server/studios/mima.promotionFields.mjs';
// @ts-expect-error plain script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const NOW = Date.parse('2026-11-23T05:00:00Z'); // Nov 22, 7 pm in Honolulu
const TODAY = '2026-11-22';
const ROW = 'recDemoROWpromo01';
const STUDENT = 'recDemoSTUpromo01';
const CLASS = 'recDemoMrGGgLEIUA';
const BEFORE_RANK = 'recDemoepZazJjFjc';
const AFTER_RANK = 'recDemoKkdWToaPrd';
const BEFORE_DUE = 'YES - I Think';
const HIDDEN = 'fldDemoPKMzXOaoSX';
const AFTER_DUE = 'NO - PROMOTED THIS MONTH (11/22/2026)';
const liveFlags = {
  MIMA_PROMOTION_UNDO: '1',
  MIMA_PROMOTION_UNDO_LIVE_CONFIRMED: '1',
  MIMA_PROMOTION_E1_CONFIRMED: '1',
  MIMA_PROMOTION_WRITES: '1',
  AIRTABLE_PAT: 'mock-read-credential',
  AIRTABLE_PROMOTION_PAT: 'mock-promotion-credential',
};

function setup({ env = liveFlags, date = TODAY, recorded = false, profile = 'production' } = {}) {
  const eventId = 'recDemoCUWKtZButK';
  const student = {
    id: STUDENT,
    fields: {
      [PROMO_STU.name]: 'Sample Student', [PROMO_STU.enrolled]: 'yes',
      [PROMO_STU.rankText]: 'Yellow 2', [PROMO_STU.rankLink]: [BEFORE_RANK],
      [PROMO_STU.due]: BEFORE_DUE, [PROMO_STU.lastPromotion]: '2026-10-31',
    },
  };
  const row = {
    id: ROW,
    fields: {
      [F.date]: date, [F.student]: [STUDENT], [F.classLink]: [CLASS], [F.className]: ['#01_Mon_3pm'],
      [F.detail]: 'Regular', [F.present]: true, [PROMOTION_TO_FIELD]: [AFTER_RANK],
      ...(recorded ? { [PROMOTION_AWARD_FIELD]: true, [PROMOTION_EVENT_FIELD]: 'Promotion Recorded', [PROMO_S5_FIELD]: eventId } : {}),
    },
  };
  const event = {
    id: eventId,
    createdTime: '2026-11-23T05:00:01.000Z',
    fields: {
      [EVT.student]: [STUDENT], [EVT.event]: 'Promoted', [EVT.date]: TODAY,
      [UNDO_DUE_BEFORE_FIELD]: BEFORE_DUE,
    } as Record<string, unknown>,
  };
  const events = recorded ? [event] : [];
  const secret = randomBytes(36).toString('base64url');
  const unusedHash = `scrypt:16384:8:1:${randomBytes(16).toString('base64url')}:${randomBytes(32).toString('base64url')}`;
  const cfg = loadSecureConfig({ MIMA_PROMO_PRACTICE: '0', ...env, AIRTABLE_PROFILE: profile, SESSION_SECRET: secret, MIMA_STUDIO_PIN_HASH: unusedHash, MIMA_COACH_PIN_HASH: unusedHash });
  const fake = createFakeAirtable(cfg, {
    records: [row],
    tables: {
      [STUDENTS_TABLE]: [student], [CLASSES_TABLE]: [{ id: CLASS, fields: {} }],
      [RANKS_TABLE]: [{ id: AFTER_RANK, fields: { [RANK.long]: 'Yellow 3' } }],
      [PROMOTION_EVENTS_TABLE]: events,
    },
  });
  const writeCredentials: boolean[] = [];
  const client = createAirtableClient(cfg, { fetchImpl: (url: string, init: RequestInit) => {
    if (init.method === 'PATCH') writeCredentials.push(new Headers(init.headers).get('Authorization') === `Bearer ${liveFlags.AIRTABLE_PROMOTION_PAT}`);
    return fake.fetch(url, init);
  } });
  const store = memoryStore();
  const handle = createSecureHandler(cfg, { client, store, now: () => NOW });
  const headers = {
    Origin: 'https://app.example',
    Authorization: `Bearer ${signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, secret).token}`,
    'X-Coach-Token': signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, secret).token,
    'Content-Type': 'application/json',
  };
  const get = (path: string) => handle(new Request(`https://app.example/api/promotions/${path}`, { headers }));
  const post = (path: string, requestId: string) => handle(new Request(`https://app.example/api/promotions/${path}`, {
    method: 'POST', headers, body: JSON.stringify({ rowId: ROW, requestId }),
  }));
  const writes = () => fake.calls.filter((call: { method: string }) => call.method !== 'GET');
  // Simulate Airtable automations directly in mock memory, outside the app's request path.
  const applyAward = () => {
    events.push(event);
    Object.assign(fake.store.get(ROW).fields, { [PROMOTION_EVENT_FIELD]: 'Promotion Recorded', [PROMO_S5_FIELD]: eventId });
    Object.assign(student.fields, { [PROMO_STU.rankText]: 'Yellow 3', [PROMO_STU.rankLink]: [AFTER_RANK], [PROMO_STU.lastPromotion]: TODAY, [PROMO_STU.due]: AFTER_DUE });
  };
  const applyUndo = () => {
    Object.assign(event.fields, { [EVT.event]: 'Promotion Undone', [EVT.undoStatus]: 'Undone', [HIDDEN]: true });
    Object.assign(fake.store.get(ROW).fields, { [PROMOTION_EVENT_FIELD]: 'Promotion Undone', [PROMO_S5_FIELD]: '' });
    Object.assign(student.fields, { [PROMO_STU.rankText]: 'Yellow 2', [PROMO_STU.rankLink]: [BEFORE_RANK], [PROMO_STU.lastPromotion]: '2026-10-31', [PROMO_STU.due]: BEFORE_DUE });
  };
  return { get, post, writes, writeCredentials, store, student, events, event, applyAward, applyUndo };
}

describe('promotion undo LIVE gates', () => {
  it('stays off by default and preserves the single opt-in on TEST', () => {
    expect(promotionUndoEnabled({}, 'test', PROFILES.test.baseId)).toBe(false);
    expect(promotionUndoEnabled({}, 'production', PROFILES.production.baseId)).toBe(false);
    expect(promotionUndoEnabled({ MIMA_PROMOTION_UNDO: '1' }, 'test', PROFILES.test.baseId)).toBe(true);
    expect(promotionUndoEnabled(liveFlags, 'production', PROFILES.production.baseId)).toBe(true);
    expect(promotionUndoEnabled(liveFlags, 'production', PROFILES.test.baseId)).toBe(false);
  });
  it.each([
    { MIMA_PROMOTION_UNDO: '' }, { MIMA_PROMOTION_E1_CONFIRMED: '' },
    { MIMA_PROMOTION_UNDO_LIVE_CONFIRMED: '' }, { AIRTABLE_PROMOTION_PAT: '' },
    { AIRTABLE_PROMOTION_PAT: liveFlags.AIRTABLE_PAT }, { MIMA_COACH_PROMOTIONS: '0' },
    { MIMA_PROMOTION_WRITES: '0' }, { MIMA_PROMOTION_WRITES: '' },
  ])('refuses LIVE when a required gate is missing (%j)', (overrides) => {
    expect(promotionUndoEnabled({ ...liveFlags, ...overrides }, 'production', PROFILES.production.baseId)).toBe(false);
  });
  it('returns a typed 403 with LIVE confirmation off', async () => {
    const s = setup({ env: { ...liveFlags, MIMA_PROMOTION_UNDO_LIVE_CONFIRMED: '0' } });
    const response = await s.post('undo', 'undo-test-0001');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'promotion_undo_off' });
    expect(s.writes()).toEqual([]);
  });
  it.each(['2026-11-07', '2026-11-23', ''])('refuses CA dates outside the Honolulu window (%s)', async (date) => {
    const s = setup({ date, recorded: true });
    const response = await s.post('undo', 'undo-test-0001');
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'too_old', message: expect.stringContaining('14 days') });
    expect(s.writes()).toEqual([]);
  });
  it('allows the 14-day boundary', async () => {
    const s = setup({ date: '2026-11-08', recorded: true });
    expect((await s.post('undo', 'undo-test-0001')).status).toBe(200);
    expect(s.writes()).toHaveLength(1);
    expect(s.writeCredentials).toEqual([true]);
  });
});

it('counts only active rank promotion events this month', () => {
  expect(monthPromotionEventsFormula('2026-11')).toBe("AND(DATETIME_FORMAT({promotion_date}, 'YYYY-MM')='2026-11', {promotion_event}='Promoted')");
});

it('awards, checks undo and restores exact due, then allows a fresh award', async () => {
  const s = setup();
  const first = await s.post('award', 'award-test-0001');
  expect(first.status).toBe(200);
  expect(await s.store.get(`promolog:${TODAY}`)).toEqual([expect.objectContaining({ dueBefore: BEFORE_DUE })]);
  s.applyAward();
  expect((await s.post('undo', 'undo-test-0001')).status).toBe(200);
  expect(await (await s.post('undo', 'undo-test-0002')).json()).toMatchObject({ duplicate: true });
  s.applyUndo();
  expect(await (await s.post('undo', 'undo-test-0002')).json()).toMatchObject({ duplicate: true });
  const status = async () => (await s.get(`undo-status?row=${ROW}`)).json();
  expect(await status()).toMatchObject({ status: 'Undone', dueRestored: true });
  expect(s.events).toEqual([expect.objectContaining({ id: s.event.id, fields: expect.objectContaining({ [EVT.event]: 'Promotion Undone', [HIDDEN]: true }) })]);
  s.student.fields[PROMO_STU.due] = AFTER_DUE;
  expect(await status()).toMatchObject({ status: 'Undone', dueRestored: false });
  s.student.fields[PROMO_STU.due] = 'YES - Different wording';
  expect(await status()).toMatchObject({ status: 'Undone', dueRestored: false });
  s.event.fields[UNDO_DUE_BEFORE_FIELD] = '';
  s.student.fields[PROMO_STU.due] = 'YES - UNDONE 2026-11-22; recheck';
  expect(await status()).toMatchObject({ status: 'Undone', dueRestored: true });
  s.student.fields[PROMO_STU.due] = 'UNDONE 2026-11-22: promotion undone; recheck';
  expect(await status()).toMatchObject({ status: 'Undone', dueRestored: false });
  const board = await (await s.get('board')).json();
  expect(board).toMatchObject({
    promotionUndo: true, due: [STUDENT], promotedThisMonth: [], rows: [expect.objectContaining({ rowId: ROW, blocked: null, promoted: false })],
  });
  expect(await (await s.post('award', 'award-test-0001')).json()).toMatchObject({ duplicate: true });
  const second = await s.post('award', 'award-test-0002');
  expect(second.status).toBe(200);
  expect(await second.json()).toMatchObject({ entry: { result: 'applied' } });
  s.events.push({ ...s.event, id: 'recDemosKaXAzumtz', fields: { ...s.event.fields, [EVT.event]: 'Promoted' } });
  expect(s.events.map(({ id }) => id)).toEqual(['recDemoCUWKtZButK', 'recDemosKaXAzumtz']);
  expect(await (await s.post('undo', 'undo-test-0001')).json()).toMatchObject({ duplicate: true });
  expect(s.writes()).toEqual([true, false, true].map((checked) => expect.objectContaining({
    method: 'PATCH', url: expect.stringContaining(`/${PROFILES.production.baseId}/tblDemoBtlcYXsjdg/${ROW}`),
    body: { fields: { [PROMOTION_AWARD_FIELD]: checked }, typecast: false, ...(checked ? { returnFieldsByFieldId: true } : {}) },
  })));
  expect(s.writeCredentials).toEqual([true, true, true]);
}, 20_000);

it('uses the TEST snapshot ID even if the LIVE field is present in the event fixture', async () => {
  const s = setup({ profile: 'test', recorded: true });
  expect(UNDO_DUE_BEFORE_FIELDS_BY_BASE).toEqual({
    [PROFILES.production.baseId]: 'fldDemoLPJhGdANEh',
    [PROFILES.test.baseId]: 'fldDemoAomdxtxKsG',
  });
  expect((await s.post('undo', 'undo-test-0001')).status).toBe(200);
  s.applyUndo();
  s.event.fields[UNDO_DUE_BEFORE_FIELD] = 'YES - Wrong LIVE snapshot';
  s.event.fields[UNDO_DUE_BEFORE_FIELDS_BY_BASE[PROFILES.test.baseId]] = BEFORE_DUE;
  const status = async () => (await s.get(`undo-status?row=${ROW}`)).json();
  expect(await status()).toMatchObject({ status: 'Undone', dueRestored: true });
  s.student.fields[PROMO_STU.due] = 'YES - Wrong LIVE snapshot';
  expect(await status()).toMatchObject({ status: 'Undone', dueRestored: false });
});

it('looks up a past class date and returns the linked event award date without writing', async () => {
  const date = '2026-11-05';
  const s = setup({ date, recorded: true });
  s.event.fields[EVT.date] = '2026-11-07';
  const response = await s.get(`board?date=${date}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    today: TODAY, viewDate: date, due: [], writes: false, sotmWrites: false,
    rows: [expect.objectContaining({ rowId: ROW, promoted: true, date, awardedOn: '2026-11-07' })],
  });
  expect(s.writes()).toEqual([]);
});
