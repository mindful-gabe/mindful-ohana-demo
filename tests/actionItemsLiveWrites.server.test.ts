// Action Items edits on LIVE behind MIMA_ACTION_ITEMS_WRITES exactly "1",
// and Send only to guardians on MIMA_ACTION_ITEMS_SEND_ALLOWLIST. A stateful fake Airtable; nothing calls out (no Airtable, no Quo).
// Made-up records and fake 808-555-01xx numbers only.
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { ACTION_ITEMS_LIVE, ACTION_ITEMS_TEST, actionItemsSendAllowlist, actionItemsWritesEnabled, sendAllowlistSummary } from '../server/actionItems.mjs';
import { buildFeatureFlagsView, codeMimaNames } from '../netlify/admin/featureFlagsView';
import { featureSettings } from '../netlify/admin/featureSettings';

const NOW = Date.parse('2026-11-27T20:00:00Z');
const SECRET = 's'.repeat(48);
const LIVE_BASE = 'appDemohSDeqkOvhL';
const TEST_BASE = 'appDemoQQnVtsJJwI';
const G1 = '+18085550101';
const G2 = '+18085550102';
const OTHER = '+18085550199';
const DIGITS = /555|0100[1-9]|010-01/; // any trace of a fake number
type Guardian = { phone?: string | null } | null;
/** A guardian record linked in a slot: its id, its phone (absent = none), or fail = its read errors (500). */
type GRec = { id: string; phone?: string | null; fail?: boolean; missing?: boolean };
const gid = (n: number) => `recGUA${String(n).padStart(11, '0')}`;

function setup(env: Record<string, string> = {}, profile: 'test' | 'production' = 'production', o: { guardians?: [Guardian, Guardian]; slots?: { g1: GRec[]; g2: GRec[] }; students?: string[]; guardianFails?: boolean; sendChoices?: string[] } = {}) {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEliveWrites.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_LOCAL_HARNESS: '1',
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('6281'), MIMA_ACTION_ITEMS: '1',
    AIRTABLE_PROFILE: profile, AIRTABLE_BASE_ID: profile === 'test' ? TEST_BASE : LIVE_BASE, ...env };
  const cfg = loadSecureConfig(e);
  const schema = profile === 'test' ? ACTION_ITEMS_TEST : ACTION_ITEMS_LIVE;
  const F = schema.fields as Record<string, string>;
  const guardians = o.guardians ?? [{ phone: G1 }, { phone: G2 }];
  // default: one guardian per slot (guardian_1 = Pat G1, guardian_2 = Sam G2); `slots` overrides with any records per slot
  const slots = o.slots ?? { g1: guardians[0] ? [{ id: gid(1), phone: guardians[0].phone, fail: o.guardianFails }] : [], g2: guardians[1] ? [{ id: gid(2), phone: guardians[1].phone, fail: o.guardianFails }] : [] };
  const gById = new Map([...slots.g1, ...slots.g2].map((g) => [g.id, g]));
  const guardianReads: string[] = [];
  const db = [
    { id: 'recDemolnJaOeXWwl', fields: { [F.shortTitle]: 'Call back', [F.student]: o.students ?? ['recDemoToVcDoAwpu'], [F.status]: 'Open', [F.proposedSms]: 'Aloha! Tuesday works.', [F.proposedActions]: 'Move to Tue', [F.addResponse]: '' } as Record<string, unknown> },
    { id: 'recDemoujXsQXfUlo', fields: { [F.shortTitle]: 'Closed earlier', [F.status]: 'Closed', [F.closedAt]: new Date(NOW - 3600_000).toISOString() } as Record<string, unknown> },
  ];
  const calls: { method: string; url: string; body?: { fields: Record<string, unknown> } }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, url: String(url), body });
    const u = new URL(String(url));
    if (u.hostname !== 'api.airtable.com') return new Response('{}', { status: 599 }); // anything else (Quo) would show up in calls
    if (u.pathname.includes(schema.table)) {
      const recId = u.pathname.split('/')[4];
      if (method === 'PATCH' && recId) {
        const r = db.find((x) => x.id === recId)!;
        // a base whose Send field lacks the choice: Airtable's 422, nothing changed (typecast off)
        const sv = (body.fields as Record<string, unknown>)[F.sendSms];
        if (o.sendChoices && sv !== undefined && !o.sendChoices.includes(String(sv))) return new Response(JSON.stringify({ error: { type: 'INVALID_MULTIPLE_CHOICE_OPTIONS', message: 'Insufficient permissions to create new select option' } }), { status: 422 });
        for (const [k, v] of Object.entries(body.fields as Record<string, unknown>)) { if (v === null) delete r.fields[k]; else r.fields[k] = v; }
        return new Response(JSON.stringify(r), { status: 200 });
      }
      const only = /RECORD_ID\(\)='(rec\w+)'/.exec(u.searchParams.get('filterByFormula') || '');
      const wanted = u.searchParams.getAll('fields[]');
      const pick = (r: typeof db[number]) => ({ id: r.id, fields: Object.fromEntries(Object.entries(r.fields).filter(([k]) => wanted.includes(k))) });
      return new Response(JSON.stringify({ records: (only ? db.filter((r) => r.id === only[1]) : db).map(pick) }), { status: 200 });
    }
    if (/tblDemoYbCKcAQWGf\/recDemoToVcDoAwpu$/.test(u.pathname)) {
      const links: Record<string, string[]> = {};
      if (slots.g1.length) links.fldDemonUmkYYivIQ = slots.g1.map((g) => g.id);
      if (slots.g2.length) links.fldDemobmGqXotVHR = slots.g2.map((g) => g.id);
      return new Response(JSON.stringify({ id: 'recDemoToVcDoAwpu', fields: links }), { status: 200 });
    }
    const gua = /tblDemoYzEzPfdHry\/(recGUA\d{11})$/.exec(u.pathname);
    if (gua) {
      guardianReads.push(gua[1]);
      const g = gById.get(gua[1]);
      if (!g || g.missing) return new Response('{"error":"NOT_FOUND"}', { status: 404 });
      if (g.fail) return new Response('{"error":"boom"}', { status: 500 });
      return new Response(JSON.stringify({ id: g.id, fields: { fldDemoGuUXsqqGPT: 'Guardian', fldDemobGQEKwlEMh: g.id.slice(-2), ...(g.phone ? { fldDemoLGGfDkUdCu: g.phone } : {}) } }), { status: 200 });
    }
    if (u.pathname.includes('tblDemoYbCKcAQWGf')) return new Response(JSON.stringify({ records: [{ id: 'recDemoToVcDoAwpu', fields: { fldDemoanOklPBrtX: 'Kid Alpha' } }] }), { status: 200 });
    return new Response(JSON.stringify({ records: [] }), { status: 200 });
  });
  const logs: string[] = [];
  const log = (m: string) => logs.push(String(m));
  const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn), log });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW, fetchImpl: fetchImpl as never, log });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: NOW, ...(sub ? { sub } : {}) }, SECRET).token;
  const call = async (path: string, o2: { method?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, 'X-Coach-Token': tok('coach'), 'X-Reviewer-Token': tok('reviewer', 'gabe') };
    if (o2.body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await h(new Request(`http://x.test${path}`, { method: o2.method || 'GET', headers, body: o2.body !== undefined ? JSON.stringify(o2.body) : undefined }));
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null, text: t };
  };
  const writes = () => calls.filter((c) => c.method !== 'GET');
  const send = (recipient: string) => call('/api/action-items/recDemolnJaOeXWwl/send', { method: 'POST', body: { recipient } });
  return { cfg, call, send, calls, writes, db, F, schema, client, logs, guardianReads };
}
const WR = { MIMA_ACTION_ITEMS_WRITES: '1' };
const BOTH = `${G1},${G2}`;
const noQuo = (s: { calls: { url: string }[] }) => expect(s.calls.every((c) => new URL(c.url).hostname === 'api.airtable.com')).toBe(true);

describe('gate: MIMA_ACTION_ITEMS_WRITES exactly "1"', () => {
  it('actionItemsWritesEnabled: only the string "1"', () => {
    expect(actionItemsWritesEnabled({})).toBe(false);
    expect(actionItemsWritesEnabled({ MIMA_ACTION_ITEMS_WRITES: '1' })).toBe(true);
    for (const v of ['', '0', 'true', 'TRUE', 'on', 'yes', ' 1', '1 ', '01', '2', '1,1']) expect(actionItemsWritesEnabled({ MIMA_ACTION_ITEMS_WRITES: v }), JSON.stringify(v)).toBe(false);
  });
  it('LIVE, flag unset (default): every write 403, nothing written; list says writes false', async () => {
    const s = setup({ MIMA_ACTION_ITEMS_SEND_ALLOWLIST: BOTH });
    expect((await s.call('/api/action-items')).json.writes).toBe(false);
    for (const [p, m, b] of [['response', 'PATCH', { text: 'x' }], ['send', 'POST', { recipient: 'Guardian 1' }], ['act', 'POST', {}], ['close', 'POST', {}]] as const) {
      const r = await s.call(`/api/action-items/recDemolnJaOeXWwl/${p}`, { method: m, body: b });
      expect(r.status, p).toBe(403);
      expect(r.json.error).toBe('action_items_writes_off');
    }
    expect(s.writes()).toHaveLength(0);
  });
  for (const v of ['true', 'on', ' 1', 'yes']) {
    it(`LIVE, flag ${JSON.stringify(v)}: still off`, async () => {
      const s = setup({ MIMA_ACTION_ITEMS_WRITES: v, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: BOTH });
      expect((await s.call('/api/action-items/recDemolnJaOeXWwl/close', { method: 'POST', body: {} })).json.error).toBe('action_items_writes_off');
      expect(s.writes()).toHaveLength(0);
    });
  }
  it('LIVE, flag "1": Save, Action, Close, Undo (reopen) each one PATCH to the LIVE table on the LIVE base; status + list say writes on', async () => {
    const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: BOTH });
    expect((await s.call('/api/action-items')).json.writes).toBe(true);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl')).json.writes).toBe(true);
    expect((await s.call('/api/office/status')).json).toMatchObject({ actionItems: true, actionItemsWrites: true, actionItemsRedraft: false, actionItemsRedraftRequests: false });
    const F = s.F;
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/response', { method: 'PATCH', body: { text: 'Tell her no charge' } })).status).toBe(200);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/act', { method: 'POST', body: {} })).status).toBe(200);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/close', { method: 'POST', body: {} })).status).toBe(200);
    expect((await s.call('/api/action-items/recDemolnJaOeXWwl/reopen', { method: 'POST', body: { status: 'Open' } })).status).toBe(200);
    const w = s.writes();
    expect(w.every((c) => c.method === 'PATCH' && c.url === `https://api.airtable.com/v0/${LIVE_BASE}/${ACTION_ITEMS_LIVE.table}/recDemolnJaOeXWwl`)).toBe(true);
    expect(w.map((c) => c.body!.fields)).toEqual([
      { [F.addResponse]: 'Tell her no charge' },
      { [F.shouldAct]: 'Yes, complete the actions at left' },
      { [F.status]: 'Closed', [F.closedAt]: new Date(NOW).toISOString() },
      { [F.status]: 'Open', [F.closedAt]: null },
    ]);
    noQuo(s);
  });
  it('LIVE, flag "1": Redraft stays TEST only (request and bot result refused, nothing written)', async () => {
    const s = setup({ ...WR, MIMA_ACTION_ITEMS_REDRAFT: '1' });
    const r = await s.call('/api/action-items/recDemolnJaOeXWwl/response', { method: 'PATCH', body: { text: 'Ask about Jan 5', redraft: true } });
    expect(r).toMatchObject({ status: 403, json: { error: 'action_items_redraft_off' } });
    expect(s.writes()).toHaveLength(0);
  });
  it('TEST unchanged: flag unset off; flag "1" on; status keeps Redraft requests on', async () => {
    const off = setup({}, 'test');
    expect((await off.call('/api/action-items/recDemolnJaOeXWwl/close', { method: 'POST', body: {} })).json.error).toBe('action_items_writes_off');
    const on = setup(WR, 'test');
    expect((await on.call('/api/action-items/recDemolnJaOeXWwl/close', { method: 'POST', body: {} })).status).toBe(200);
    expect((await on.call('/api/office/status')).json).toMatchObject({ actionItemsWrites: true, actionItemsRedraftRequests: true });
    expect(on.writes()[0].url).toBe(`https://api.airtable.com/v0/${TEST_BASE}/${ACTION_ITEMS_TEST.table}/recDemolnJaOeXWwl`);
  });
});

describe('Airtable client second check (LIVE)', () => {
  it('flag "1": a LIVE close goes through; a LIVE redraft body is refused by the client itself', async () => {
    const s = setup(WR);
    await s.client.patchActionItem('recDemolnJaOeXWwl', { [s.F.status]: 'Closed', [s.F.closedAt]: new Date(NOW).toISOString() });
    await expect(s.client.patchActionItem('recDemolnJaOeXWwl', { [s.F.submitResponse]: true })).rejects.toMatchObject({ code: 'action_items_redraft_off' });
    expect(s.writes()).toHaveLength(1);
  });
  it('flag unset or "true": the client refuses a LIVE write even if a route asked for it', async () => {
    for (const env of [{}, { MIMA_ACTION_ITEMS_WRITES: 'true' }] as Record<string, string>[]) {
      const s = setup(env);
      await expect(s.client.patchActionItem('recDemolnJaOeXWwl', { [s.F.status]: 'Closed', [s.F.closedAt]: new Date(NOW).toISOString() })).rejects.toMatchObject({ code: 'action_items_writes_off' });
      expect(s.writes()).toHaveLength(0);
    }
  });
});

describe('Send allowlist (MIMA_ACTION_ITEMS_SEND_ALLOWLIST)', () => {
  it('LIVE: every recipient listed -> one PATCH with the exact Send fields', async () => {
    for (const recipient of ['Guardian 1', 'Guardian 2', 'Both']) {
      const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: BOTH });
      const r = await s.send(recipient);
      expect(r.status, recipient).toBe(200);
      expect(s.writes().map((c) => c.body!.fields)).toEqual([{ [s.F.proposedRecipient]: recipient, [s.F.sendSms]: 'Send Now' }]);
      noQuo(s);
    }
  });
  it('LIVE: Guardian 1 listed only -> Guardian 1 allowed; Both and Guardian 2 blocked, no write, no number in the error or logs', async () => {
    const ok = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: G1 });
    expect((await ok.send('Guardian 1')).status).toBe(200);
    for (const recipient of ['Both', 'Guardian 2']) {
      const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: G1 });
      const r = await s.send(recipient);
      expect(r).toMatchObject({ status: 403, json: { error: 'send_not_allowed', message: "Sending to this family isn't allowed yet. Nothing was changed." } });
      expect(s.writes()).toHaveLength(0);
      expect(r.text).not.toMatch(DIGITS);
      expect(s.logs.join('\n')).not.toMatch(DIGITS);
      expect(s.logs.join('\n')).toMatch(/action_item send blocked recDemolnJaOeXWwl reason=not_listed/);
      noQuo(s);
    }
  });
  it('LIVE: a number not on the list (other number listed) -> blocked', async () => {
    const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: OTHER });
    expect((await s.send('Guardian 1')).json.error).toBe('send_not_allowed');
    expect(s.writes()).toHaveLength(0);
  });
  for (const [profile, site] of [['production', 'LIVE'], ['test', 'TEST']] as const) {
    for (const v of [undefined, '', ' , ', 'not-a-number, 12']) {
      it(`${site}: allowlist ${v === undefined ? 'unset' : JSON.stringify(v)} blocks Send (not set up), no write`, async () => {
        const s = setup({ ...WR, ...(v === undefined ? {} : { MIMA_ACTION_ITEMS_SEND_ALLOWLIST: v }) }, profile);
        const r = await s.send('Guardian 1');
        expect(r).toMatchObject({ status: 403, json: { error: 'send_not_set_up', message: "Sending isn't set up for any family on this site yet. Nothing was changed." } });
        expect(s.writes()).toHaveLength(0);
        expect(s.logs.join('\n')).toMatch(/reason=allowlist_unset/);
        expect(s.logs.join('\n')).not.toMatch(DIGITS);
        noQuo(s);
      });
    }
  }
  it('TEST: listed -> allowed (same rule as LIVE)', async () => {
    const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: BOTH }, 'test');
    expect((await s.send('Both')).status).toBe(200);
    expect(s.writes()).toHaveLength(1);
  });
  it('normalization: spaces, dashes, parentheses, missing +1 on either side still match', async () => {
    const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: '  (808) 555-0101 ,1-808-555-0102 ' }, 'production', { guardians: [{ phone: '808.555.0101' }, { phone: '+1 808 555 0102' }] });
    expect((await s.send('Both')).status).toBe(200);
    // DSB review L3: the allowlist uses the send script's strict smsE164 (valid US numbers only); the rest are dropped
    expect([...actionItemsSendAllowlist({ MIMA_ACTION_ITEMS_SEND_ALLOWLIST: ' +1 (808) 555-0101 ,8085550102, 18085550101' })]).toEqual([G1, G2]);
    for (const bad of ['', '  ', '12', '555-0101', 'abc', '+12', '+1' + '100' + '5550101', '100' + '5550101', '+44 20 7946 0958', '28085550101']) expect([...actionItemsSendAllowlist({ MIMA_ACTION_ITEMS_SEND_ALLOWLIST: bad })], bad).toEqual([]);
    expect([...actionItemsSendAllowlist({ MIMA_ACTION_ITEMS_SEND_ALLOWLIST: ` ${G1} , ,${G1},junk, ${G2}` })]).toEqual([G1, G2]);
    expect(sendAllowlistSummary({ MIMA_ACTION_ITEMS_SEND_ALLOWLIST: ` ${G1} , ,${G1},junk, ${G2}` })).toEqual({ mode: 'list', set: true, count: 2 });
    expect(sendAllowlistSummary({})).toEqual({ mode: 'unset', set: false, count: 0 });
  });
  it('blocked when a recipient guardian has no number, is missing, cannot be read, or the item has no student', async () => {
    const cases: [string, Parameters<typeof setup>[2], string, string][] = [
      ['Guardian 2 has no number', { guardians: [{ phone: G1 }, { phone: null }] }, 'Both', 'no_number'],
      ['Guardian 1 number unusable (L3: bad_number, as the script)', { guardians: [{ phone: 'call the office' }, { phone: G2 }] }, 'Guardian 1', 'bad_number'],
      ['Guardian 1 number fails the strict rule (invalid area code)', { guardians: [{ phone: '+1' + '100' + '5550101' }, { phone: G2 }] }, 'Guardian 1', 'bad_number'],
      ['no Guardian 2 at all', { guardians: [{ phone: G1 }, null] }, 'Guardian 2', 'no_guardian'],
      ['guardian lookup fails', { guardianFails: true }, 'Guardian 1', 'unresolved'],
      ['six students on the item', { students: ['recDemoToVcDoAwpu', 'recDemodamvpYDXrZ', 'recDemoLRCSxHAMwf', 'recDemonINWPdmjUt', 'recDemoWqsYbmhPEg', 'recDemojnSUFlFyct'] }, 'Guardian 1', 'too_many_students'],
      ['no student on the item', { students: [] }, 'Guardian 1', 'no_student'],
    ];
    for (const [why, o, recipient, reason] of cases) {
      const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: BOTH }, 'production', o);
      const r = await s.send(recipient);
      expect(r.status, why).toBe(403);
      expect(r.json.error, why).toBe('send_not_allowed');
      expect(s.writes(), why).toHaveLength(0);
      expect(s.logs.join('\n'), why).toMatch(new RegExp(`reason=${reason}`));
      expect(r.text + s.logs.join('\n'), why).not.toMatch(DIGITS);
      noQuo(s);
    }
  });
});

describe('Send recipients by slot, like the LIVE Send automation (DSB H1)', () => {
  const blocked = async (s: ReturnType<typeof setup>, recipient: string, reason: string) => {
    const r = await s.send(recipient);
    expect(r.status, `${recipient} ${reason}`).toBe(403);
    expect(r.json.error).toBe('send_not_allowed');
    expect(s.writes()).toHaveLength(0);
    expect(s.logs.join('\n')).toMatch(new RegExp(`reason=${reason}`));
    expect(r.text + s.logs.join('\n')).not.toMatch(DIGITS);
    noQuo(s);
  };
  const allowed = async (s: ReturnType<typeof setup>, recipient: string) => {
    expect((await s.send(recipient)).status, recipient).toBe(200);
    expect(s.writes().map((c) => c.body!.fields)).toEqual([{ [s.F.proposedRecipient]: recipient, [s.F.sendSms]: 'Send Now' }]);
    noQuo(s);
  };
  const env = { ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: BOTH };
  it('guardian_1 record fails to load, guardian_2 loads: Guardian 1 and Both blocked; Guardian 2 (only the guardian_2 person is texted) allowed', async () => {
    const slots = { g1: [{ id: gid(1), phone: G1, fail: true }], g2: [{ id: gid(2), phone: G2 }] };
    await blocked(setup(env, 'production', { slots }), 'Guardian 1', 'unresolved');
    await blocked(setup(env, 'production', { slots }), 'Both', 'unresolved');
    const g2 = setup(env, 'production', { slots });
    await allowed(g2, 'Guardian 2');
    expect(g2.guardianReads).toEqual([gid(2)]); // the guardian_1 record is not even read for Guardian 2
  });
  it('two guardian_1 records, only one listed: Guardian 1 and Both blocked (either could be texted)', async () => {
    const slots = { g1: [{ id: gid(1), phone: G1 }, { id: gid(3), phone: OTHER }], g2: [{ id: gid(2), phone: G2 }] };
    await blocked(setup(env, 'production', { slots }), 'Guardian 1', 'not_listed');
    await blocked(setup(env, 'production', { slots }), 'Both', 'not_listed');
    // both guardian_1 records listed -> allowed, and both were read
    const ok = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: `${G1},${OTHER}` }, 'production', { slots });
    await allowed(ok, 'Guardian 1');
    expect(ok.guardianReads).toEqual([gid(1), gid(3)]);
  });
  it('two guardian_1 records + one guardian_2: Guardian 2 checks only the guardian_2 person (unlisted guardian_1 people do not matter)', async () => {
    const slots = { g1: [{ id: gid(1), phone: OTHER }, { id: gid(3), phone: '+18085550198' }], g2: [{ id: gid(2), phone: G2 }] };
    const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: G2 }, 'production', { slots });
    await allowed(s, 'Guardian 2');
    expect(s.guardianReads).toEqual([gid(2)]);
    // and the other way: guardian_2 person unlisted -> Guardian 2 blocked even though guardian_1 people are listed
    await blocked(setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: `${OTHER},+18085550198` }, 'production', { slots }), 'Guardian 2', 'not_listed');
  });
  it('Guardian 2 with the guardian_1 person unlisted is still allowed', async () => {
    await allowed(setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: G2 }, 'production', { slots: { g1: [{ id: gid(1), phone: OTHER }], g2: [{ id: gid(2), phone: G2 }] } }), 'Guardian 2');
  });
  it('same person in both slots: Guardian 2 checks that person (not a guardian_3 or nobody); Both reads them once per slot', async () => {
    const same = { id: gid(1), phone: G1 };
    const slots = { g1: [same], g2: [same] };
    const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: G1 }, 'production', { slots });
    await allowed(s, 'Guardian 2');
    expect(s.guardianReads).toEqual([gid(1)]);
    const both = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: G1 }, 'production', { slots });
    await allowed(both, 'Both');
    expect(both.guardianReads).toEqual([gid(1), gid(1)]); // no merging across slots
    await blocked(setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: G2 }, 'production', { slots }), 'Guardian 2', 'not_listed');
  });
  it('Both with 2 + 2 records checks all four (no 3-record cap)', async () => {
    const n = ['+18085550111', '+18085550112', '+18085550121', '+18085550122'];
    const slots = { g1: [{ id: gid(11), phone: n[0] }, { id: gid(12), phone: n[1] }], g2: [{ id: gid(21), phone: n[2] }, { id: gid(22), phone: n[3] }] };
    const ok = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: n.join(',') }, 'production', { slots });
    await allowed(ok, 'Both');
    expect(ok.guardianReads).toEqual([gid(11), gid(12), gid(21), gid(22)]);
    for (let i = 0; i < 4; i++) {
      const listed = n.filter((_, j) => j !== i).join(',');
      await blocked(setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: listed }, 'production', { slots }), 'Both', 'not_listed');
    }
    // the 4th record failing to load blocks too
    await blocked(setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: n.join(',') }, 'production', { slots: { ...slots, g2: [slots.g2[0], { ...slots.g2[1], fail: true }] } }), 'Both', 'unresolved');
  });
  it('a linked guardian record that does not exist (404) or has no number blocks; an empty slot blocks that slot', async () => {
    await blocked(setup(env, 'production', { slots: { g1: [{ id: gid(1), phone: G1 }], g2: [{ id: gid(2), phone: G2 }, { id: gid(9), phone: null }] } }), 'Guardian 2', 'no_number');
    await blocked(setup(env, 'production', { slots: { g1: [{ id: gid(1), phone: G1 }, { id: gid(8), missing: true }], g2: [{ id: gid(2), phone: G2 }] } }), 'Guardian 1', 'unresolved');
    await blocked(setup(env, 'production', { slots: { g1: [], g2: [{ id: gid(2), phone: G2 }] } }), 'Guardian 1', 'no_guardian');
    await blocked(setup(env, 'production', { slots: { g1: [{ id: gid(1), phone: G1 }], g2: [] } }), 'Guardian 2', 'no_guardian');
    // Both with an empty guardian_2 slot: only the guardian_1 person can be texted -> checked and allowed
    await allowed(setup(env, 'production', { slots: { g1: [{ id: gid(1), phone: G1 }], g2: [] } }), 'Both');
  });
  it('the lenient guardiansOfStudent used elsewhere is unchanged (skips a failed read, caps at 3)', async () => {
    const s = setup(env, 'production', { slots: { g1: [{ id: gid(1), phone: G1, fail: true }, { id: gid(3), phone: OTHER }], g2: [{ id: gid(2), phone: G2 }, { id: gid(4), phone: G2 }] } });
    const r = await s.client.guardiansOfStudent('recDemoToVcDoAwpu');
    expect(r.guardians).toHaveLength(2); // gid(1) failed and skipped; gid(4) dropped by the 3-id cap
    await expect(s.client.guardianSlotsForSend('recDemoToVcDoAwpu', [1])).rejects.toThrow(); // the strict reader fails closed
  });
});

describe('Job A: allowlist OPEN (LIVE only) and both Send option names', () => {
  const V1 = '+18085550101', V2 = '+18085550102'; // valid by smsE164 (fake 555-01xx)
  const valid = { slots: { g1: [{ id: gid(1), phone: V1 }], g2: [{ id: gid(2), phone: V2 }] } };
  it('LIVE OPEN: every guardian with a valid number; an invalid one is blocked (bad_number), nothing written', async () => {
    const ok = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: 'OPEN' }, 'production', valid);
    expect((await ok.send('Both')).status).toBe(200);
    expect(ok.writes()).toHaveLength(1);
    const bad = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: 'OPEN' }, 'production', { slots: { g1: [{ id: gid(1), phone: V1 }], g2: [{ id: gid(2), phone: '+1' + '100' + '5550102' }] } });
    const r = await bad.send('Both');
    expect(r).toMatchObject({ status: 403, json: { error: 'send_not_allowed' } });
    expect(bad.logs.join('\n')).toMatch(/reason=bad_number/);
    expect(bad.writes()).toHaveLength(0);
    const none = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: 'OPEN' }, 'production', { slots: { g1: [{ id: gid(1), phone: null }], g2: [] } });
    expect((await none.send('Guardian 1')).json.error).toBe('send_not_allowed');
    expect(none.logs.join('\n')).toMatch(/reason=no_number/);
  });
  it('TEST OPEN = unset (Send blocked); on LIVE only the exact word OPEN opens', async () => {
    const t = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: 'OPEN' }, 'test', valid);
    expect((await t.send('Guardian 1')).json.error).toBe('send_not_set_up');
    expect(t.writes()).toHaveLength(0);
    for (const v of [' OPEN', 'open', 'OPEN ', 'Open']) {
      const l = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: v }, 'production', valid);
      expect((await l.send('Guardian 1')).json.error, v).toBe('send_not_set_up');
      expect(l.writes()).toHaveLength(0);
    }
    expect(sendAllowlistSummary({ MIMA_ACTION_ITEMS_SEND_ALLOWLIST: 'OPEN' }, 'production')).toEqual({ mode: 'open', set: true, count: 0 });
    expect(sendAllowlistSummary({ MIMA_ACTION_ITEMS_SEND_ALLOWLIST: 'OPEN' }, 'test')).toEqual({ mode: 'unset', set: false, count: 0 });
  });
  it('flags view: "open (real parents)" on LIVE; TEST OPEN reads "unset (Send blocked)"', () => {
    const live = buildFeatureFlagsView({ MIMA_ACTION_ITEMS_SEND_ALLOWLIST: 'OPEN' }, 'production', LIVE_BASE).flags.find((f) => f.name === 'MIMA_ACTION_ITEMS_SEND_ALLOWLIST')!;
    expect(live.LIVE).toEqual({ enabled: true, source: 'set on this site' });
    expect(live.label).toMatch(/\(LIVE: open \(real parents\)\)$/);
    const test = buildFeatureFlagsView({ MIMA_ACTION_ITEMS_SEND_ALLOWLIST: 'OPEN' }, 'test', TEST_BASE).flags.find((f) => f.name === 'MIMA_ACTION_ITEMS_SEND_ALLOWLIST')!;
    expect(test.TEST).toEqual({ enabled: false, source: 'unset (Send blocked)' });
    expect(test.label).toMatch(/\(TEST: unset \(Send blocked\)\)$/);
  });
  it('writes "Send Now" when the base has it: one PATCH', async () => {
    const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: BOTH }, 'production', { sendChoices: ['Send Now', 'Yes, send now'] });
    expect((await s.send('Guardian 1')).status).toBe(200);
    expect(s.writes().map((c) => c.body!.fields[s.F.sendSms])).toEqual(['Send Now']);
  });
  it('base with only the old "Yes, send now": Airtable refuses "Send Now" (nothing changed), the app writes the old name and remembers it', async () => {
    const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: BOTH }, 'production', { sendChoices: ['Yes, send now'] });
    expect((await s.send('Guardian 1')).status).toBe(200);
    expect(s.writes().map((c) => c.body!.fields[s.F.sendSms])).toEqual(['Send Now', 'Yes, send now']);
    expect(s.db[0].fields[s.F.sendSms]).toBe('Yes, send now');
    delete s.db[0].fields[s.F.sendSms];
    expect((await s.send('Both')).status).toBe(200);
    expect(s.writes().map((c) => c.body!.fields[s.F.sendSms])).toEqual(['Send Now', 'Yes, send now', 'Yes, send now']); // learned: one PATCH
  });
  it('a base with neither name: the send fails, nothing is written', async () => {
    const s = setup({ ...WR, MIMA_ACTION_ITEMS_SEND_ALLOWLIST: BOTH }, 'production', { sendChoices: ['Sent'] });
    const r = await s.send('Guardian 1');
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(s.db[0].fields[s.F.sendSms]).toBeUndefined();
    expect(r.text).not.toMatch(DIGITS);
  });
});

describe('Feature flags view', () => {
  const row = (env: Record<string, string>, profile: 'test' | 'production') => {
    const v = buildFeatureFlagsView(env, profile, profile === 'test' ? TEST_BASE : LIVE_BASE);
    return { v, w: v.flags.find((f) => f.name === 'MIMA_ACTION_ITEMS_WRITES')!, a: v.flags.find((f) => f.name === 'MIMA_ACTION_ITEMS_SEND_ALLOWLIST')! };
  };
  it('both listed, off by default on LIVE and TEST; allowlist says unset', () => {
    for (const p of ['production', 'test'] as const) {
      const { v, w, a } = row({}, p);
      const site = p === 'test' ? 'TEST' : 'LIVE';
      expect(w[site].enabled).toBe(false);
      expect(a[site].enabled).toBe(false);
      expect(a.label).toMatch(new RegExp(`\\(${site}: unset \\(Send blocked\\)\\)$`));
      expect(a[site]).toEqual({ enabled: false, source: 'unset (Send blocked)' });
      expect(a.group).toBe('Messaging');
      expect(v.notInRegistry).not.toContain('MIMA_ACTION_ITEMS_SEND_ALLOWLIST');
      expect(v.notInRegistry).not.toContain('MIMA_ACTION_ITEMS_WRITES');
    }
    const fs = featureSettings({}, 'production', LIVE_BASE).flags;
    for (const name of ['MIMA_ACTION_ITEMS_WRITES', 'MIMA_ACTION_ITEMS_SEND_ALLOWLIST']) expect(fs.find((f) => f.name === name)).toMatchObject({ TEST: false, LIVE: false });
    expect(codeMimaNames).toContain('MIMA_ACTION_ITEMS_SEND_ALLOWLIST');
  });
  it('LIVE set: writes "1" on, "true" off; allowlist shows set + count only, never a number', () => {
    const { v, w, a } = row({ MIMA_ACTION_ITEMS_WRITES: '1', MIMA_ACTION_ITEMS_SEND_ALLOWLIST: ` ${G1}, ${G2} ,junk` }, 'production');
    expect(w.LIVE).toEqual({ enabled: true, source: 'set on this site' });
    expect(a.LIVE).toEqual({ enabled: true, source: 'set on this site' });
    expect(a.label).toMatch(/\(LIVE: 2 numbers\)$/);
    expect(JSON.stringify(v)).not.toMatch(DIGITS);
    expect(row({ MIMA_ACTION_ITEMS_WRITES: 'true' }, 'production').w.LIVE.enabled).toBe(false);
    expect(row({ MIMA_ACTION_ITEMS_SEND_ALLOWLIST: G1 }, 'test').a.label).toMatch(/\(TEST: 1 number\)$/);
  });
});
