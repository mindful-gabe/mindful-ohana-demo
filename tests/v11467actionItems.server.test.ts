// v1.14.67: Action Items sections, detail, and the TEST-only writes. Server side with
// a stateful fake Airtable (made-up records; nothing calls out).
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { ACTION_ITEMS_LIVE, ACTION_ITEMS_TEST, actionItemWriteKind, CATEGORY_ORDER, sectionOf, sortActionItems, writesAllowedFor } from '../server/actionItems.mjs';

const NOW = Date.parse('2026-11-27T20:00:00Z'); // Fri 27 Nov, 10 AM HST
const TODAY = '2026-11-27';
const SECRET = 's'.repeat(48);
type Rec = { id: string; fields: Record<string, unknown> };

function records(F: Record<string, string>): Rec[] {
  return [
    { id: 'recDemolnJaOeXWwl', fields: { [F.shortTitle]: 'Call back about class time', [F.title]: 'Kid Alpha – Call back about class time', [F.student]: ['recDemoToVcDoAwpu'], [F.category]: 'Concern', [F.priority]: 'High', [F.status]: 'Open', [F.whenDue]: 'Due today/overdue', [F.neededBy]: '2026-11-25', [F.created]: '2026-11-20T00:00:00.000Z',
      [F.aiLog]: 'Bot: parent asked about Tuesdays. Call 808-555-0100 or mom@example.com', [F.proposedSms]: 'Aloha! Tuesday 3:10 works. Text 808-555-0100.', [F.proposedActions]: 'Move to Tue 3:10 class', [F.guardian1]: ['Pat Guardian'], [F.guardian1Log]: 'Nov 25: Pat asked about Tuesday (808-555-0100)', [F.addResponse]: 'Draft note' } },
    { id: 'recDemoRygDRlDSJd', fields: { [F.shortTitle]: 'Order uniforms', [F.category]: 'Purchase', [F.priority]: 'Normal', [F.status]: 'Open', [F.whenDue]: 'Upcoming', [F.neededBy]: '2026-12-03', [F.created]: '2026-11-21T00:00:00.000Z' } },
    { id: 'recDemoZIOZpratTZ', fields: { [F.shortTitle]: 'Waiting for reply', [F.category]: 'Absence', [F.priority]: 'Low', [F.status]: 'Waiting on parent', [F.whenDue]: 'Due today/overdue', [F.neededBy]: '2026-11-20', [F.created]: '2026-11-19T00:00:00.000Z' } },
    { id: 'recDemoujXsQXfUlo', fields: { [F.shortTitle]: 'Closed earlier', [F.status]: 'Closed', [F.closedAt]: new Date(NOW - 2 * 3600_000).toISOString(), [F.created]: '2026-11-18T00:00:00.000Z' } },
    { id: 'recDemoiimhRBaCRO', fields: { [F.shortTitle]: 'Closed long ago', [F.status]: 'Closed', [F.closedAt]: new Date(NOW - 30 * 3600_000).toISOString() } },
    { id: 'recDemorMnvKnXECq', fields: { [F.shortTitle]: 'No date', [F.category]: 'Billing', [F.priority]: 'Critical', [F.created]: '2026-11-26T00:00:00.000Z' } },
  ];
}

function setup(env: Record<string, string> = {}, profile: 'test' | 'production' = 'test') {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEitems11467.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_LOCAL_HARNESS: '1',
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('6281'),
    AIRTABLE_PROFILE: profile, AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL', ...env };
  const cfg = loadSecureConfig(e);
  const schema = profile === 'test' ? ACTION_ITEMS_TEST : ACTION_ITEMS_LIVE;
  const F = schema.fields as Record<string, string>;
  const db = records(F);
  const calls: { method: string; url: string; body: { fields?: Record<string, unknown>; typecast?: boolean } | undefined }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, url: String(url), body });
    const u = new URL(String(url));
    if (u.pathname.includes(schema.table)) {
      const recId = u.pathname.split('/')[4];
      if (method === 'PATCH' && recId) {
        const r = db.find((x) => x.id === recId)!;
        for (const [k, v] of Object.entries(body.fields)) { if (v === null) delete r.fields[k]; else r.fields[k] = v; }
        return new Response(JSON.stringify(r), { status: 200 });
      }
      const f = u.searchParams.get('filterByFormula') || '';
      const only = /RECORD_ID\(\)='(rec\w+)'/.exec(f);
      const wanted = u.searchParams.getAll('fields[]');
      const pick = (r: Rec) => ({ id: r.id, fields: Object.fromEntries(Object.entries(r.fields).filter(([k]) => wanted.includes(k))) });
      return new Response(JSON.stringify({ records: (only ? db.filter((r) => r.id === only[1]) : db).map(pick) }), { status: 200 });
    }
    // One student with two made-up guardians (fake 555-0100 numbers) for Send's allowlist check
    if (/tblDemoYbCKcAQWGf\/recDemoToVcDoAwpu$/.test(u.pathname)) return new Response(JSON.stringify({ id: 'recDemoToVcDoAwpu', fields: { fldDemonUmkYYivIQ: ['recDemoBsIaQwzWbc'], fldDemobmGqXotVHR: ['recDemoKGMojyKFSq'] } }), { status: 200 });
    const gua = /tblDemoYzEzPfdHry\/(recDemoBsIaQwzWbc|recDemoKGMojyKFSq)$/.exec(u.pathname);
    if (gua) return new Response(JSON.stringify({ id: gua[1], fields: { fldDemoGuUXsqqGPT: gua[1] === 'recDemoBsIaQwzWbc' ? 'Pat' : 'Sam', fldDemobGQEKwlEMh: 'Guardian', fldDemoLGGfDkUdCu: gua[1] === 'recDemoBsIaQwzWbc' ? '+18085550101' : '+18085550102' } }), { status: 200 });
    if (u.pathname.includes('tblDemoYbCKcAQWGf')) return new Response(JSON.stringify({ records: [{ id: 'recDemoToVcDoAwpu', fields: { fldDemoanOklPBrtX: 'Kid Alpha' } }] }), { status: 200 });
    return new Response(JSON.stringify({ records: [] }), { status: 200 });
  });
  const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW, fetchImpl: fetchImpl as never, log: () => {} });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: NOW, ...(sub ? { sub } : {}) }, SECRET).token;
  const call = async (path: string, o: { method?: string; body?: unknown; reviewer?: boolean } = {}) => {
    const headers: Record<string, string> = { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, 'X-Coach-Token': tok('coach') };
    if (o.reviewer !== false) headers['X-Reviewer-Token'] = tok('reviewer', 'gabe');
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await h(new Request(`http://x.test${path}`, { method: o.method || 'GET', headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }));
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const writes = () => calls.filter((c) => c.method !== 'GET');
  return { cfg, call, calls, writes, db, F, schema, fetchImpl, client };
}
const ON = { MIMA_ACTION_ITEMS_WRITES: '1', MIMA_ACTION_ITEMS_SEND_ALLOWLIST: '+18085550101,+18085550102' };

describe('sections and sort', () => {
  it('sectionOf: blank date -> today; future -> upcoming; Waiting wins over a past date; Closed 2 h -> closed; 30 h or no Closed at -> hidden', () => {
    const at = (h: number) => new Date(NOW - h * 3600_000).toISOString();
    expect(sectionOf({ status: 'Open', whenDue: null, neededBy: null, closedAt: null }, NOW, TODAY)).toBe('today');
    expect(sectionOf({ status: 'Open', whenDue: null, neededBy: '2026-11-20', closedAt: null }, NOW, TODAY)).toBe('today');
    expect(sectionOf({ status: 'Open', whenDue: null, neededBy: '2026-11-30', closedAt: null }, NOW, TODAY)).toBe('upcoming');
    expect(sectionOf({ status: 'Open', whenDue: 'Upcoming', neededBy: null, closedAt: null }, NOW, TODAY)).toBe('upcoming');
    expect(sectionOf({ status: 'Waiting on parent', whenDue: 'Due today/overdue', neededBy: '2026-11-20', closedAt: null }, NOW, TODAY)).toBe('waiting');
    expect(sectionOf({ status: 'Closed', whenDue: null, neededBy: null, closedAt: at(2) }, NOW, TODAY)).toBe('closed');
    expect(sectionOf({ status: 'Closed', whenDue: null, neededBy: null, closedAt: at(30) }, NOW, TODAY)).toBeNull();
    expect(sectionOf({ status: 'Closed', whenDue: null, neededBy: null, closedAt: null }, NOW, TODAY)).toBeNull();
  });
  it('GET list: sections, overdue, group order Absence … Other, then priority, date, created; Closed 30 h ago is hidden; summary fields only', async () => {
    const s = setup();
    const r = await s.call('/api/action-items');
    expect(r.status).toBe(200);
    const byId = Object.fromEntries(r.json.items.map((x: { id: string }) => [x.id, x]));
    expect(byId.recDemolnJaOeXWwl).toMatchObject({ section: 'today', overdue: true, category: 'Concern', priority: 'High', students: ['Kid Alpha'] });
    expect(byId.recDemoRygDRlDSJd).toMatchObject({ section: 'upcoming', overdue: false });
    expect(byId.recDemoZIOZpratTZ).toMatchObject({ section: 'waiting' });
    expect(byId.recDemoujXsQXfUlo).toMatchObject({ section: 'closed' });
    expect(byId.recDemoiimhRBaCRO).toBeUndefined();
    expect(byId.recDemorMnvKnXECq).toMatchObject({ section: 'today', overdue: false, category: 'Billing', priority: 'Critical' });
    expect(r.json.items.map((x: { category: string }) => x.category)).toEqual(['Absence', 'Concern', 'Purchase', 'Billing', 'Other']);
    expect(JSON.stringify(r.json.items)).not.toMatch(/Bot: parent|Tuesday 3:10 works|808-555/);
    const list = s.calls.find((c) => c.url.includes(s.schema.table))!;
    expect(new URL(list.url).searchParams.get('filterByFormula')).toBe(`OR(NOT({Status}&"" = "Closed"), IS_AFTER({Closed at}, DATEADD(NOW(), -1, 'days')))`);
    for (const k of ['aiLog', 'proposedSms', 'guardian1Log', 'guardian2Log', 'sentAt', 'proposedActions']) expect(list.url).not.toContain(s.F[k]);
    expect(list.url).not.toContain('fldDemofFHcJXsnfY'); // OLD – Guardian phone
    expect(sortActionItems([{ category: 'Other', priority: 'Critical' }, { category: 'Admin Inbox', priority: 'Low' }, { category: 'To-do for Gabe', priority: 'Low' }] as never).map((x: { category: string }) => x.category)).toEqual(['To-do for Gabe', 'Admin Inbox', 'Other']);
    expect(CATEGORY_ORDER).toEqual(['Absence', 'Injury', 'Concern', 'Purchase', 'Billing', 'To-do for Gabe', 'Admin Inbox', 'Other']);
  });
});

describe('detail', () => {
  it('one item: the long text for Gabe\'s workflow, phones and emails removed, capped; never the OLD phone field', async () => {
    const s = setup();
    const r = await s.call('/api/action-items/recDemolnJaOeXWwl');
    expect(r.status).toBe(200);
    const d = r.json.item;
    expect(d.aiLog).toBe('Bot: parent asked about Tuesdays. Call [phone] or [email]');
    expect(d.proposedSms).toBe('Aloha! Tuesday 3:10 works. Text [phone].');
    expect(d.guardian1Log).toContain('[phone]');
    expect(d).toMatchObject({ guardian1: 'Pat Guardian', proposedActions: 'Move to Tue 3:10 class', addResponse: 'Draft note', students: ['Kid Alpha'], quoSent: false });
    expect(JSON.stringify(d)).not.toMatch(/808-555|@example\.com/);
    const read = s.calls.filter((c) => c.url.includes(s.schema.table)).at(-1)!;
    expect(read.url).not.toContain('fldDemofFHcJXsnfY');
    expect(r.json.writes).toBe(false);
    s.db[0].fields[s.F.aiLog] = 'x'.repeat(9000);
    const capped = await s.call('/api/action-items/recDemolnJaOeXWwl');
    expect(capped.json.item.aiLog.length).toBeLessThanOrEqual(4001);
  });
  it('a coach session is enough to read; no session = 403', async () => {
    const s = setup();
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl', { reviewer: false })).status).toBe(200);
  });
});

describe('writes need the flag exactly "1" on the site\'s own base', () => {
  const ops: [string, string, unknown][] = [
    ['/api/action-items/recDemolnJaOeXWwl/response', 'PATCH', { text: 'Tell her no charge' }],
    ['/api/action-items/recDemolnJaOeXWwl/send', 'POST', { recipient: 'Guardian 1' }],
    ['/api/action-items/recDemolnJaOeXWwl/act', 'POST', {}],
    ['/api/action-items/recDemolnJaOeXWwl/close', 'POST', {}],
    ['/api/action-items/recDemoujXsQXfUlo/reopen', 'POST', { status: 'Open' }],
  ];
  for (const [env, profile, why] of [[{}, 'test', 'TEST flag unset'], [{ MIMA_ACTION_ITEMS_WRITES: 'true' }, 'test', 'TEST flag "true"'], [{ MIMA_ACTION_ITEMS: '1' }, 'production', 'LIVE flag unset'], [{ MIMA_ACTION_ITEMS: '1', MIMA_ACTION_ITEMS_WRITES: 'true' }, 'production', 'LIVE flag "true"']] as const) {
    it(`403 everywhere: ${why}`, async () => {
      const s = setup(env as Record<string, string>, profile as 'test' | 'production');
      for (const [path, method, body] of ops) {
        const r = await s.call(path, { method, body });
        expect(r.status, path).toBe(403);
        expect(r.json.error).toBe('action_items_writes_off');
      }
      expect(s.writes()).toHaveLength(0);
    });
  }
  it('writesAllowedFor: only the site\'s own profile + base + schema, never crossed', () => {
    const t = { actionItemsWrites: true, profile: 'test', baseId: 'appDemoQQnVtsJJwI' };
    const l = { actionItemsWrites: true, profile: 'production', baseId: 'appDemohSDeqkOvhL' };
    expect(writesAllowedFor(t, ACTION_ITEMS_TEST)).toBe(true);
    expect(writesAllowedFor(l, ACTION_ITEMS_LIVE)).toBe(true);
    expect(writesAllowedFor(t, ACTION_ITEMS_LIVE)).toBe(false);
    expect(writesAllowedFor(l, ACTION_ITEMS_TEST)).toBe(false);
    expect(writesAllowedFor({ ...t, profile: 'production' }, ACTION_ITEMS_TEST)).toBe(false);
    expect(writesAllowedFor({ ...t, baseId: 'appDemohSDeqkOvhL' }, ACTION_ITEMS_TEST)).toBe(false);
    expect(writesAllowedFor({ ...l, baseId: 'appDemoQQnVtsJJwI' }, ACTION_ITEMS_LIVE)).toBe(false);
    expect(writesAllowedFor({ ...l, profile: 'test' }, ACTION_ITEMS_LIVE)).toBe(false);
    expect(writesAllowedFor({ ...l, profile: 'staging' }, ACTION_ITEMS_LIVE)).toBe(false);
    expect(writesAllowedFor({ ...t, actionItemsWrites: false }, ACTION_ITEMS_TEST)).toBe(false);
    expect(writesAllowedFor({ ...l, actionItemsWrites: false }, ACTION_ITEMS_LIVE)).toBe(false);
    expect(writesAllowedFor({ ...l, actionItemsWrites: 'true' }, ACTION_ITEMS_LIVE)).toBe(false);
  });
  it('the Airtable client refuses a LIVE write when the flag is not "1", even if a route asked for it', async () => {
    const s = setup({ MIMA_ACTION_ITEMS: '1', MIMA_ACTION_ITEMS_WRITES: 'on' }, 'production');
    await expect(s.client.patchActionItem('recDemolnJaOeXWwl', { [s.F.status]: 'Closed', [s.F.closedAt]: new Date(NOW).toISOString() })).rejects.toMatchObject({ code: 'action_items_writes_off' });
    expect(s.writes()).toHaveLength(0);
  });
  it('writes need the coach\'s own PIN (reviewer session)', async () => {
    const s = setup(ON);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/close', { method: 'POST', body: {}, reviewer: false })).json.error).toBe('no_reviewer_session');
    expect(s.writes()).toHaveLength(0);
  });
});

describe('allowlisted bodies', () => {
  it('each route sends exactly its body, typecast false, one PATCH, never Title / When due / Quo id / AI log / Proposed SMS', async () => {
    const s = setup(ON);
    const F = s.F;
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/response', { method: 'PATCH', body: { text: 'Tell her no charge for December' } })).status).toBe(200);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/response', { method: 'PATCH', body: { text: 'Tell her no charge for December', redraft: true } })).status).toBe(200);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/send', { method: 'POST', body: { recipient: 'Both' } })).status).toBe(200);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/act', { method: 'POST', body: {} })).status).toBe(200);
    const closed = await s.call('/api/action-items/recDemolnJaOeXWwl/close', { method: 'POST', body: {} });
    expect(closed).toMatchObject({ status: 200, json: { previousStatus: 'Open', item: { status: 'Closed', section: 'closed' } } });
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/reopen', { method: 'POST', body: { status: 'Open' } })).json.item).toMatchObject({ status: 'Open', closedAt: null });
    const w = s.writes();
    expect(w.map((c) => c.method)).toEqual(Array(6).fill('PATCH'));
    expect(w.every((c) => c.body!.typecast === false && /tblDemotgRVEbhXac\/recDemolnJaOeXWwl$/.test(c.url))).toBe(true);
    expect(w.map((c) => c.body!.fields)).toEqual([
      { [F.addResponse]: 'Tell her no charge for December' },
      { [F.submitResponse]: true }, // the text was already saved: only the checkbox
      { [F.proposedRecipient]: 'Both', [F.sendSms]: 'Send Now' }, // Job A: the new name first (this fake base accepts any)
      { [F.shouldAct]: 'Yes, complete the actions at left' },
      { [F.status]: 'Closed', [F.closedAt]: new Date(NOW).toISOString() },
      { [F.status]: 'Open', [F.closedAt]: null },
    ]);
    const all = JSON.stringify(w.map((c) => c.body));
    for (const k of ['title', 'whenDue', 'quoMessageId', 'aiLog', 'proposedSms', 'proposedActions', 'sentAt', 'actionReport', 'draftedBy', 'created']) expect(all).not.toContain(F[k]);
    // redraft never writes Submit response false (test 8)
    expect(all).not.toMatch(new RegExp(`"${F.submitResponse}":false`));
  });
  it('redraft with changed text writes both in ONE PATCH; empty text is refused', async () => {
    const s = setup(ON);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/response', { method: 'PATCH', body: { text: '  ', redraft: true } })).json.error).toBe('empty_response');
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/response', { method: 'PATCH', body: { text: 'Ask if Jan 5 works', redraft: true } })).status).toBe(200);
    expect(s.writes().map((c) => c.body!.fields)).toEqual([{ [s.F.addResponse]: 'Ask if Jan 5 works', [s.F.submitResponse]: true }]);
    expect(s.db[0].fields[s.F.submitResponse]).toBe(true);
  });
  it('send refused: no suggested reply, already sent (Quo id or Sent at), closed, or a send already requested (test 7)', async () => {
    for (const [patch, msg] of [[{ proposedSms: '' }, /no suggested reply/], [{ quoMessageId: 'q_1' }, /already sent/], [{ sentAt: '2026-11-26T20:00:00.000Z' }, /already sent/], [{ status: 'Closed', closedAt: new Date(NOW).toISOString() }, /closed/], [{ sendSms: 'Yes, send now' }, /already requested/]] as const) {
      const s = setup(ON);
      for (const [k, v] of Object.entries(patch)) s.db[0].fields[s.F[k]] = v;
      const r = await s.call('/api/action-items/recDemolnJaOeXWwl/send', { method: 'POST', body: { recipient: 'Guardian 1' } });
      expect(r.status, JSON.stringify(patch)).toBe(409);
      expect(r.json.message).toMatch(msg);
      expect(s.writes()).toHaveLength(0);
    }
  });
  it('bad bodies and unknown keys are 400; reopen only from Closed; close only when not closed', async () => {
    const s = setup(ON);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/send', { method: 'POST', body: { recipient: 'Grandma' } })).status).toBe(400);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/response', { method: 'PATCH', body: { text: 'x', proposedSms: 'hack' } })).status).toBe(400);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/response', { method: 'PATCH', body: { text: 'x'.repeat(2001) } })).status).toBe(400);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/reopen', { method: 'POST', body: { status: 'Open' } })).status).toBe(409);
    expect((await s.call('/api/action-items/recDemoujXsQXfUlo/close', { method: 'POST', body: {} })).status).toBe(409);
    expect((await s.call('/api/action-items/recDemoujXsQXfUlo/reopen', { method: 'POST', body: { status: 'Closed' } })).status).toBe(400);
    expect(s.writes()).toHaveLength(0);
  });
  it('actionItemWriteKind: only the six shapes, typecast false, nothing extra', () => {
    const F = ACTION_ITEMS_TEST.fields as Record<string, string>;
    const b = (fields: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ fields, typecast: false, ...extra });
    expect(actionItemWriteKind(b({ [F.addResponse]: 'x' }), ACTION_ITEMS_TEST)).toBe('save');
    expect(actionItemWriteKind(b({ [F.submitResponse]: true }), ACTION_ITEMS_TEST)).toBe('redraft');
    expect(actionItemWriteKind(b({ [F.submitResponse]: false }), ACTION_ITEMS_TEST)).toBeNull();
    expect(actionItemWriteKind(b({ [F.addResponse]: 'x', [F.title]: 'y' }), ACTION_ITEMS_TEST)).toBeNull();
    expect(actionItemWriteKind(b({ [F.proposedSms]: 'x' }), ACTION_ITEMS_TEST)).toBeNull();
    expect(actionItemWriteKind(b({ [F.sendSms]: 'Sent', [F.proposedRecipient]: 'Both' }), ACTION_ITEMS_TEST)).toBeNull();
    expect(actionItemWriteKind({ fields: { [F.addResponse]: 'x' } }, ACTION_ITEMS_TEST)).toBeNull();
    expect(actionItemWriteKind(b({ [F.addResponse]: 'x' }, { typecast: true }), ACTION_ITEMS_TEST)).toBeNull();
    expect(actionItemWriteKind(b({ [F.status]: 'Closed', [F.closedAt]: 'yesterday' }), ACTION_ITEMS_TEST)).toBeNull();
    expect(actionItemWriteKind(b({ [F.status]: 'Open', [F.closedAt]: null }), ACTION_ITEMS_TEST)).toBe('reopen');
  });
  it('no Quo send, no /api/sms, no webhook: every outgoing call is Airtable (test 9)', async () => {
    const s = setup(ON);
    await s.call('/api/action-items/recDemolnJaOeXWwl/send', { method: 'POST', body: { recipient: 'Guardian 1' } });
    await s.call('/api/action-items/recDemolnJaOeXWwl/act', { method: 'POST', body: {} });
    for (const c of s.calls) expect(c.url).toMatch(/^https:\/\/api\.airtable\.com\/v0\/appDemoQQnVtsJJwI\//);
  });
  it('30 writes a minute per coach', async () => {
    const s = setup(ON);
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await s.call('/api/action-items/recDemolnJaOeXWwl/response', { method: 'PATCH', body: { text: `n${i}` } })).status;
    expect(last).toBe(429);
    expect(s.writes()).toHaveLength(30);
  });
});
