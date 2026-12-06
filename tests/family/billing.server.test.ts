// v1.14.116 (FAMILY_FLAG_SHOW_BILLING: TEST on, LIVE off): the family's membership & billing summary, server side. READ ONLY; only
// memberships the signed-in guardian pays for; never billing_id / notes / Spark ids / rate checks; GET only. Fixture families.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../../server/config.mjs';
import { describe, expect, it, vi } from 'vitest';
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
import { BILL, createAirtableBillingReader } from '../../server/family/billing.mjs';

const SECRET = 'c'.repeat(48);
const NOW = Date.parse('2026-11-25T18:30:00Z');
function setup(env: Record<string, string> = {}) {
  const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET, ...env });
  const h2 = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-25')), otp: createFakeOtp(), requests: memoryRequestStore(), now: () => NOW, log: () => {} });
  const jar: Record<string, string> = {};
  let seq = 1;
  async function call(method: string, path: string, body?: unknown, who = '') {
    const res = await h2(new Request(`https://ohana.example.invalid${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }), { ip: `203.0.113.${(seq++ % 240) + 1}` });
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, body: ct.includes('application/json') ? await res.json() : await res.text() };
  }
  const signIn = async (who: string, phone: string) => { await call('POST', '/family-api/auth/phone/start', { phone }, who); await call('POST', '/family-api/auth/phone/verify', { phone, code: '246810' }, who); };
  return { cfg, call, signIn };
}

describe('FAMILY_FLAG_SHOW_BILLING', () => {
  it('unset: TEST on, production off; explicit wins', () => {
    const base = { FAMILY_SESSION_SECRET: SECRET, FAMILY_ENABLED: '1' };
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test' }).flags.showBilling).toBe(true);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'production', FAMILY_DIRECTORY: 'airtable', AIRTABLE_PAT: 'patFAKEbill.' + 'a'.repeat(64), AIRTABLE_BASE_ID: LIVE_BASE_ID }).flags.showBilling).toBe(false);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test', FAMILY_FLAG_SHOW_BILLING: '0' }).flags.showBilling).toBe(false);
  });
});

describe('GET /family-api/billing', () => {
  it('signed in (fixture directory): sample membership for the family\'s own kids; signed out 401; POST 405; flag off 404', async () => {
    const s = setup();
    await s.signIn('leilani', '808-555-0142');
    const r = await s.call('GET', '/family-api/billing', undefined, 'leilani');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ available: true, sample: true });
    expect(r.body.memberships[0]).toMatchObject({ status: 'Active', monthlyCents: 14200, plan: '1x/week' });
    expect(JSON.stringify(r.body)).not.toMatch(/rec[A-Za-z0-9]{14}|Spark \d|billing_id|notes/);
    expect((await s.call('GET', '/family-api/billing')).status).toBe(401);
    expect((await s.call('POST', '/family-api/billing', {}, 'leilani')).status).toBe(405);
    const off = setup({ FAMILY_FLAG_SHOW_BILLING: '0' });
    await off.signIn('leilani', '808-555-0142');
    expect((await off.call('GET', '/family-api/billing', undefined, 'leilani')).status).toBe(404);
  });
});

describe('the Airtable billing reader', () => {
  it('reads only the signed-in guardian\'s paid memberships, only safe fields, GET only; maps member ids to the family\'s own first names', async () => {
    const calls: { url: string; method: string }[] = [];
    const fetchImpl = vi.fn(async (url: string, init: { method?: string } = {}) => {
      calls.push({ url, method: init.method || 'GET' });
      if (url.includes('tblDemoYzEzPfdHry')) return new Response(JSON.stringify({ records: [{ id: 'recDemoBGfZoPAIks', fields: { fldDemosYSJedHxjF: ['recDemoEpiAMcRklV'] } }] }));
      return new Response(JSON.stringify({ records: [{ id: 'recDemoEpiAMcRklV', fields: {
        [BILL.statusApp]: 'Active', [BILL.monthlyRate]: 113.6, [BILL.weekType]: '2x/week', [BILL.members]: ['recDemoJEOtjFEQCF', 'recDemodtgUbfljPO'],
        [BILL.classes]: ['Tue 4pm Samurai Squad', 'Thu 4pm Samurai Squad'], [BILL.discountType]: ['Sibling 20%'], [BILL.scholarshipPercent]: 0.5,
        [BILL.nextChargeDate]: '2026-12-02', [BILL.nextChargeAmount]: 113.6, [BILL.lastPaid]: ['2026-11-02'], [BILL.billingSystem]: 'Spark' } }] }));
    });
    const reader = createAirtableBillingReader({ baseId: 'appDemoQQnVtsJJwI', pat: 'patFAKEreadonly.' + 'a'.repeat(40), fetchImpl });
    const r = await reader.forFamily('fam1', ['recDemoBGfZoPAIks'], [{ id: 'recDemoJEOtjFEQCF', firstName: 'Kai' }]);
    expect(r.memberships).toEqual([{ kids: ['Kai'], classes: ['Tue 4pm Samurai Squad', 'Thu 4pm Samurai Squad'], plan: '2x/week', status: 'Active', monthlyCents: 11360,
      discounts: ['Sibling 20%'], scholarshipPercent: 50, startDate: null, endDate: null, nextCharge: { date: '2026-12-02', cents: 11360 }, lastPaid: '2026-11-02', paidVia: 'Spark' }]);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(decodeURIComponent(calls[0].url)).toContain("RECORD_ID()='recDemoBGfZoPAIks'");
    const fields = new URL(calls[1].url).searchParams.getAll('fields[]');
    expect(fields).not.toContain('fldDemoioHNqKNerM'); // billing_id
    expect(fields).not.toContain('fldDemoBgdFMaoFvJ'); // notes
    expect(fields).not.toContain('fldDemojqWgxKKaiq'); // rate_check
    expect(fields).not.toContain('fldDemobxtohplvRJ'); // membership_name (carries Spark ids)
    await reader.forFamily('fam1', ['recDemoBGfZoPAIks'], []);
    expect(calls).toHaveLength(2); // cached 5 minutes
  });
});

