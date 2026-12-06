// v1.14.64: Office merged into Admin. Server side: the MIMA_ADMIN_HUB / MIMA_ACTION_ITEMS
// flags (TEST on, LIVE off), the read-only Airtable Action Items route (each base's own table + field map), and the one
// close write behind MIMA_ACTION_ITEMS_WRITES (OFF unless exactly "1"). Fake Airtable; nothing calls out; made-up records.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
import { adminHubEnabled } from '../server/adminAccess.mjs';
// @ts-expect-error plain .mjs server module
import { ACTION_ITEMS_LIVE, ACTION_ITEMS_TEST, actionItemOf, actionItemsEnabled, actionItemsWritesEnabled, sortActionItems } from '../server/actionItems.mjs';

const NOW = Date.parse('2026-11-26T20:00:00Z');
const SECRET = 's'.repeat(48);
// v1.14.67 (queue E): the LIST reads the select/checkbox tags (Send to, Send SMS message?, Should bots act?, Submit response) but
// never the long text (Proposed SMS message, comm logs, AI chat log), Sent at or any phone field; those are detail-only (LIVE + TEST ids).
const SMS_FIELDS = ['fldDemoHzBBjJFEgF', 'fldDemobPqhGBpzBC', 'fldDemoWUaAuPcUfB', 'fldDemoTsnnEIcVVt', 'fldDemoIAUnqmmgkN', 'fldDemowVtsMhcsdy', 'fldDemooNmVJijyFn', 'fldDemousEcCWJtCm', 'fldDemouwKnTiVVOW', 'fldDemorGvYcuSSDb', 'fldDemofFHcJXsnfY'];

function setup(env: Record<string, string> = {}, profile: 'test' | 'production' = 'test') {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEhub11464.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_ADMIN_PIN_HASH: hashPin('739182'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL', ...env };
  const cfg = loadSecureConfig(e);
  const calls: { method: string; url: string; body: unknown }[] = [];
  const schema = profile === 'test' ? ACTION_ITEMS_TEST : ACTION_ITEMS_LIVE;
  const F = schema.fields;
  const fetchImpl = async (url: string, init: { method?: string; body?: string } = {}) => {
    calls.push({ method: init.method || 'GET', url: String(url), body: init.body ? JSON.parse(init.body) : undefined });
    if (String(url).includes(schema.table) && (init.method || 'GET') === 'GET') {
      return new Response(JSON.stringify({ records: [
        { id: 'recDemolnJaOeXWwl', fields: { [F.title]: 'Kid A - By Fri', [F.shortTitle]: 'Call back about class time', [F.student]: ['recDemoToVcDoAwpu'], [F.priority]: 'High', [F.status]: 'Open', [F.neededBy]: '2026-11-28', [F.created]: '2026-11-20T00:00:00.000Z' } },
        { id: 'recDemoRygDRlDSJd', fields: { [F.shortTitle]: 'Low one', [F.priority]: 'Low', [F.status]: 'Waiting on parent', [F.created]: '2026-11-19T00:00:00.000Z' } },
      ] }), { status: 200 });
    }
    if (String(url).includes('tblDemoYbCKcAQWGf')) return new Response(JSON.stringify({ records: [{ id: 'recDemoToVcDoAwpu', fields: { fldDemoanOklPBrtX: 'Kid Alpha' } }] }), { status: 200 });
    if ((init.method || 'GET') === 'PATCH') return new Response(JSON.stringify({ id: 'recDemolnJaOeXWwl', fields: {} }), { status: 200 });
    return new Response(JSON.stringify({ records: [] }), { status: 200 });
  };
  const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW, fetchImpl: fetchImpl as never, log: () => {} });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, SECRET).token;
  const call = async (path: string, o: { method?: string; coach?: string | null; body?: unknown } = {}) => {
    const headers: Record<string, string> = { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}` };
    if (o.coach !== null) headers['X-Coach-Token'] = o.coach ?? tok('coach');
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await h(new Request(`http://x.test${path}`, { method: o.method || 'GET', headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }));
    const text = await r.text();
    return { status: r.status, json: text ? JSON.parse(text) : null };
  };
  return { cfg, call, calls, client, schema, tok };
}

describe('flags: TEST on, LIVE off; writes off everywhere unless exactly "1"', () => {
  it('MIMA_ADMIN_HUB and MIMA_ACTION_ITEMS', () => {
    for (const f of [adminHubEnabled, actionItemsEnabled]) {
      expect(f({}, 'test')).toBe(true);
      expect(f({}, 'production')).toBe(false);
      expect(f({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    }
    expect(adminHubEnabled({ MIMA_ADMIN_HUB: '1' }, 'production')).toBe(true);
    expect(adminHubEnabled({ MIMA_ADMIN_HUB: '0' }, 'test')).toBe(false);
    expect(actionItemsEnabled({ MIMA_ACTION_ITEMS: '1' }, 'production')).toBe(true);
  });
  it('MIMA_ACTION_ITEMS_WRITES', () => {
    expect(actionItemsWritesEnabled({})).toBe(false);
    expect(actionItemsWritesEnabled({ MIMA_ACTION_ITEMS_WRITES: 'true' })).toBe(false);
    expect(actionItemsWritesEnabled({ MIMA_ACTION_ITEMS_WRITES: '1' })).toBe(true);
  });
  it('the office status tells the iPad (TEST: hub + items on, writes off; LIVE: all off)', async () => {
    const t = await setup().call('/api/office/status');
    expect(t.json).toMatchObject({ adminHub: true, actionItems: true, actionItemsWrites: false });
    const l = await setup({}, 'production').call('/api/office/status');
    expect(l.json).toMatchObject({ adminHub: false, actionItems: false, actionItemsWrites: false });
  });
});

describe('GET /api/action-items (read only, any coach)', () => {
  it('TEST (v1.14.65): reads "Action Items v2 (LIVE schema)" tblDemotgRVEbhXac (never the old table), never the SMS / log fields, most urgent first, with student names', async () => {
    const s = setup();
    const r = await s.call('/api/action-items');
    expect(r.status).toBe(200);
    expect(r.json.writes).toBe(false);
    expect(r.json.items.map((x: { id: string }) => x.id)).toEqual(['recDemolnJaOeXWwl', 'recDemoRygDRlDSJd']);
    expect(r.json.items[0]).toMatchObject({ title: 'Call back about class time', priority: 'High', status: 'Open', neededBy: '2026-11-28', students: ['Kid Alpha'] });
    expect(r.json.items[1]).toMatchObject({ priority: 'Low', status: 'Waiting on parent' });
    expect(s.calls.some((c) => c.url.includes('tblDemoDSHMAXjqmS'))).toBe(false);
    const reads = s.calls.filter((c) => c.url.includes('tblDemotgRVEbhXac'));
    expect(reads).toHaveLength(1);
    expect(reads[0].method).toBe('GET');
    expect(reads[0].url).toContain('appDemoQQnVtsJJwI');
    for (const f of SMS_FIELDS) expect(reads[0].url).not.toContain(f);
    expect(s.calls.every((c) => c.method === 'GET')).toBe(true);
  });
  it('LIVE profile (flag on): the new table tblDemoBMbXPuyXAZ, same shape', async () => {
    const s = setup({ MIMA_ACTION_ITEMS: '1' }, 'production');
    const r = await s.call('/api/action-items');
    expect(r.status).toBe(200);
    expect(r.json.items[0]).toMatchObject({ priority: 'High', status: 'Open', students: ['Kid Alpha'] });
    const read = s.calls.find((c) => c.url.includes('tblDemoBMbXPuyXAZ'))!;
    expect(read.url).toContain('appDemohSDeqkOvhL');
    for (const f of SMS_FIELDS) expect(read.url).not.toContain(f);
  });
  it('needs a coach session; off on LIVE by default', async () => {
    expect((await setup().call('/api/action-items', { coach: null })).status).toBe(403);
    expect(await setup({}, 'production').call('/api/action-items')).toMatchObject({ status: 404, json: { error: 'action_items_off' } });
    expect((await setup().call('/api/action-items?x=1')).status).toBe(400);
  });
});

describe('POST /api/action-items/:id/close (behind MIMA_ACTION_ITEMS_WRITES)', () => {
  it('off by default: 403, and nothing is written (the writes themselves: tests/v11467actionItems.server.test.ts)', async () => {
    const s = setup();
    const r = await s.call('/api/action-items/recDemolnJaOeXWwl/close', { method: 'POST', body: { requestId: 'close:1' } });
    expect(r.status).toBe(403);
    expect(r.json.error).toBe('action_items_writes_off');
    expect(s.calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
  });
});

describe('mapping', () => {
  it('both schemas come out in the same shape; Closed items are dropped by the route; sort = priority, then due date', () => {
    const live = actionItemOf({ id: 'recX', fields: { fldDemotgXZctBIGh: 'Short', fldDemoHdhRcaihsj: 'Critical', fldDemoghMXLgrMUh: 'Open', fldDemopvIzkrQINb: 'Injury' } }, ACTION_ITEMS_LIVE);
    expect(live).toMatchObject({ title: 'Short', priority: 'Critical', category: 'Injury', status: 'Open' });
    // v1.14.65: TEST reads the LIVE-schema copy: same names, TEST field IDs
    const test = actionItemOf({ id: 'recY', fields: { fldDemovsqaiVobsA: 'Short', fldDemooqiYYIzTlG: 'Critical', fldDemouVgeRiPXVC: 'Waiting on parent', fldDemoQTuXNPlMaz: 'Injury' } }, ACTION_ITEMS_TEST);
    expect(test).toMatchObject({ title: 'Short', priority: 'Critical', category: 'Injury', status: 'Waiting on parent' });
    expect(actionItemOf({ id: 'recZ', fields: {} }, ACTION_ITEMS_TEST)).toMatchObject({ status: 'Open', priority: 'Normal', title: 'Action item', category: 'Other' });
    expect(ACTION_ITEMS_TEST.table).toBe('tblDemotgRVEbhXac');
    const sorted = sortActionItems([
      { priority: 'Normal', neededBy: '2026-11-27', created: '' }, { priority: 'High', neededBy: null, created: '' }, { priority: 'Normal', neededBy: '2026-11-26', created: '' },
    ] as never) as { priority: string; neededBy: string | null }[];
    expect(sorted.map((x) => `${x.priority}:${x.neededBy}`)).toEqual(['High:null', 'Normal:2026-11-26', 'Normal:2026-11-27']);
  });
});
