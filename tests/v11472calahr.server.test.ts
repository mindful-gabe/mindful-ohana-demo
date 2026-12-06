// v1.14.72 (CALAHR review of TEST 1.14.71, 27 Nov 11:50 AM HST): server side. Fake Airtable, made-up people, nothing calls out.
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { ACTION_ITEMS_TEST } from '../server/actionItems.mjs';
// @ts-expect-error plain .mjs server module
import { enrichRoster, ROSTER_HISTORICAL_BUDGET_MS } from '../server/studentView.mjs';
import { createMemoryCasBlobs } from '../server/contactShareLive.mjs';

const SECRET = 's'.repeat(48);
const NOW = Date.parse('2026-11-27T22:00:00Z');
const base = (profile: 'test' | 'production', env: Record<string, string> = {}) => ({ AIRTABLE_PAT: 'patFAKEcalahr11472.' + 'a'.repeat(64), SESSION_SECRET: SECRET,
  MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile,
  AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL', ...env });
async function status(profile: 'test' | 'production', env: Record<string, string>, store = true) {
  const cfg = loadSecureConfig(base(profile, env));
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { store: memoryStore(), ...(store ? { contactShareStore: createMemoryCasBlobs() } : {}), now: () => NOW, log: (s: string) => logs.push(s) });
  const r = await h(new Request('http://x.test/api/office/status', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, SECRET).token}` } }));
  return { json: await r.json(), logs };
}

describe('blocker 1: Share My Contact Info is on whenever the flag says on', () => {
  it('1 / true / on / yes all turn it on (TEST and LIVE); status says so and says why when it is off', async () => {
    for (const v of ['1', 'true', 'TRUE', 'on', 'yes', ' 1 ']) {
      expect((await status('test', { MIMA_CONTACT_SHARE: v })).json).toMatchObject({ contactShare: true, contactShareOff: null });
      expect((await status('production', { MIMA_CONTACT_SHARE: v })).json).toMatchObject({ contactShare: true, contactShareOff: null });
    }
    expect((await status('test', {})).json.contactShare).toBe(true); // TEST default
    expect((await status('production', {})).json).toMatchObject({ contactShare: false, contactShareOff: 'flag_unset' }); // LIVE default off
    expect((await status('production', { MIMA_CONTACT_SHARE: 'maybe' })).json).toMatchObject({ contactShare: false, contactShareOff: 'flag_value' });
    expect((await status('test', { MIMA_CONTACT_SHARE: 'off' })).json.contactShare).toBe(false);
    expect((await status('test', { MIMA_CONTACT_SHARE: '1' }, false)).json).toMatchObject({ contactShare: false, contactShareOff: 'no_store' });
  });
  it('one boot log line says on or off (and why), never a value', async () => {
    expect((await status('production', { MIMA_CONTACT_SHARE: '1' })).logs).toContain('contact share: on');
    expect((await status('production', { MIMA_CONTACT_SHARE: 'maybe' })).logs).toContain('contact share: off (flag_value)');
  });
});

describe('bug 4: Action Item guardians are names, never record ids', () => {
  it('Guardian 1 / 2 stored as links (TEST base) are read back as the guardians\' names', async () => {
    const F = ACTION_ITEMS_TEST.fields as Record<string, string>;
    const cfg = loadSecureConfig(base('test', { MIMA_ACTION_ITEMS: '1' }));
    const fetchImpl = vi.fn(async (url: string) => {
      const u = new URL(String(url));
      const f = u.searchParams.get('filterByFormula') || '';
      if (u.pathname.includes(ACTION_ITEMS_TEST.table)) return new Response(JSON.stringify({ records: [{ id: 'recDemolnJaOeXWwl', fields: { [F.shortTitle]: 'Call back', [F.status]: 'Open', [F.guardian1]: ['recDemoBsIaQwzWbc'], [F.guardian2]: ['recDemoKGMojyKFSq'] } }] }), { status: 200 });
      if (u.pathname.includes('tblDemoYzEzPfdHry')) {
        const names: Record<string, [string, string]> = { recDemoBsIaQwzWbc: ['Pat', 'Guardian'], recDemoKGMojyKFSq: ['Sam', 'Guardian'] };
        return new Response(JSON.stringify({ records: Object.keys(names).filter((id) => f.includes(id)).map((id) => ({ id, fields: { fldDemoGuUXsqqGPT: names[id][0], fldDemobGQEKwlEMh: names[id][1] } })) }), { status: 200 });
      }
      return new Response(JSON.stringify({ records: [] }), { status: 200 });
    });
    const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
    const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW, fetchImpl: fetchImpl as never });
    const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, SECRET).token;
    const r = await h(new Request('http://x.test/api/action-items/recDemolnJaOeXWwl', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, 'X-Coach-Token': tok('coach') } }));
    const j = await r.json();
    expect(r.status).toBe(200);
    expect(j.item).toMatchObject({ guardian1: 'Pat Guardian', guardian2: 'Sam Guardian' });
    expect(JSON.stringify(j.item)).not.toMatch(/recGUA/);
  });
});

describe('perf 6: the roster read', () => {
  it('class labels, the Students facts read and the Historical dates run together (not one after another)', async () => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const client = {
      classInfo: vi.fn(async () => { await wait(120); return new Map(); }),
      studentFacts: vi.fn(async () => { await wait(120); return new Map(); }),
      historicalStart: vi.fn(async () => { await wait(120); return '2020-01-01'; }),
    };
    const roster = { classes: [{ id: 'recDemoKoyFYhEdqr', label: 'x', rosterChangeCount: 0 }], rows: [{ id: 'r1', studentId: 'recDemoToVcDoAwpu', studentName: 'Sample Kid', startedOn: '2024-01-01' }] };
    const t0 = Date.now();
    const out = await enrichRoster(client, roster);
    expect(Date.now() - t0).toBeLessThan(300); // was ~360+ (three in a row)
    expect(out.rows[0].startedOn).toBe('2020-01-01');
    expect(ROSTER_HISTORICAL_BUDGET_MS).toBeLessThanOrEqual(1500);
  });
  it('a slow Historical read never holds the roster past its budget; the enrollment date stays', async () => {
    const client = { classInfo: async () => new Map(), studentFacts: async () => new Map(), historicalStart: () => new Promise<string>((r) => setTimeout(() => r('2019-01-01'), 2_000)) };
    const roster = { classes: [], rows: [{ id: 'r1', studentId: 'recDemoToVcDoAwpu', studentName: 'Sample Kid', startedOn: '2024-01-01' }] };
    const t0 = Date.now();
    const out = await enrichRoster(client, roster, () => {}, { historicalBudgetMs: 100 });
    expect(Date.now() - t0).toBeLessThan(600);
    expect(out.rows[0].startedOn).toBe('2024-01-01');
  });
});
