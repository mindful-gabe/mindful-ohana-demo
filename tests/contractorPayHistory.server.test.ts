// Contractor app part 3 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): read-only pay history across past months & weeks.
// Verifies unit aggregation, cross-month Sunday–Saturday week stitching, own-data-only auth, zero writes / zero network,
// and LIVE flag-off 404 behavior. Made-up PINs and names only.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID, PROFILES } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { buildPayHistory, historyMonthsFor, summarizeShifts } from '../server/contractorPayHistory.mjs';

const T0 = Date.parse('2026-11-28T20:00:00Z'); // 2026-11-28 10:00 HST
const ADMIN = '739182';
const SECRET = 's'.repeat(48);

function setup(env: Record<string, string> = {}) {
  const e: Record<string, string> = {
    AIRTABLE_PAT: 'patFAKEph.' + 'a'.repeat(64),
    SESSION_SECRET: SECRET,
    MIMA_STUDIO_PIN_HASH: hashPin('4719'),
    MIMA_COACH_PIN_HASH: hashPin('5826'),
    MIMA_ADMIN_PIN_HASH: hashPin(ADMIN),
    MIMA_LOCAL_HARNESS: '1',
    AIRTABLE_PROFILE: 'test',
    AIRTABLE_BASE_ID: PROFILES.test.baseId,
    ...env,
  };
  const cfg = loadSecureConfig(e);
  const fetchImpl = async () => {
    throw new Error('pay-history must not call out');
  };
  const client = createAirtableClient(cfg, {
    fetchImpl: fetchImpl as never,
    limiter: (fn: () => unknown) => Promise.resolve().then(fn),
  });
  const baseStore = memoryStore();
  let writes = 0;
  const store = {
    get: (k: string) => baseStore.get(k),
    set: (k: string, v: unknown) => {
      writes++;
      return baseStore.set(k, v);
    },
  };
  const h = createSecureHandler(cfg, { client, store, now: () => T0, fetchImpl: fetchImpl as never, log: () => {} });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: T0, ...(sub ? { sub } : {}) }, SECRET).token;
  const req = async (path: string, o: { method?: string; body?: unknown; coach?: string | null; personal?: string | null } = {}) => {
    const r = await h(
      new Request(`http://x.test${path}`, {
        method: o.method || 'GET',
        headers: {
          Origin: 'http://x.test',
          Authorization: `Bearer ${tok('device')}`,
          ...(o.coach === null ? {} : { 'X-Coach-Token': o.coach ?? tok('coach') }),
          ...(o.personal ? { 'X-Reviewer-Token': o.personal } : {}),
          ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      })
    );
    const text = await r.text();
    return { status: r.status, json: text ? JSON.parse(text) : null };
  };
  return { cfg, store, req, tok, getWrites: () => writes, resetWrites: () => { writes = 0; } };
}

async function addCoach(s: ReturnType<typeof setup>, key: string, first: string, pin: string) {
  expect(
    (
      await s.req('/api/admin/coaches', {
        method: 'POST',
        coach: s.tok('admin'),
        body: { action: 'save', key, first, title: 'Coach', newPin: pin, confirmPin: pin, currentAdminPin: ADMIN },
      })
    ).status
  ).toBe(200);
}

async function signIn(s: ReturnType<typeof setup>, key: string, pin: string) {
  const r = await s.req('/api/review/auth', { method: 'POST', body: { reviewer: key, pin } });
  expect(r.status).toBe(200);
  return r.json.token as string;
}

describe('contractorPayHistory (unit)', () => {
  it('plans rolling 12 months and valid calendar years; rejects invalid years', () => {
    const roll = historyMonthsFor(T0, 'Pacific/Honolulu', null);
    expect(roll.ok).toBe(true);
    expect(roll.currentYear).toBe(2026);
    expect(roll.availableYears).toEqual([2026, 2025]);
    expect(roll.months).toHaveLength(12);
    expect(roll.months[0]).toBe('2026-11');
    expect(roll.months[11]).toBe('2025-12');

    const y2026 = historyMonthsFor(T0, 'Pacific/Honolulu', '2026');
    expect(y2026.ok).toBe(true);
    expect(y2026.months).toHaveLength(11);
    expect(y2026.months[0]).toBe('2026-11');
    expect(y2026.months[10]).toBe('2026-01');

    const y2025 = historyMonthsFor(T0, 'Pacific/Honolulu', '2025');
    expect(y2025.ok).toBe(true);
    expect(y2025.months).toHaveLength(12);
    expect(y2025.months[0]).toBe('2025-12');
    expect(y2025.months[11]).toBe('2025-01');

    for (const bad of ['2024', '2027', 'abc', '2026-11', '0']) {
      expect(historyMonthsFor(T0, 'Pacific/Honolulu', bad)).toEqual({ ok: false, error: 'bad_query' });
    }
  });

  it('stitches Sunday–Saturday weeks across month boundaries, splits Standard/Event, and excludes voided & uncounted', () => {
    const mk = (id: string, inAt: string, over: Record<string, unknown> = {}) => ({
      id,
      inAt,
      outAt: new Date(Date.parse(inAt) + 3600_000).toISOString(),
      payType: 'Standard',
      status: 'done',
      counted: true,
      roundedMinutes: 60,
      payCents: 3000,
      ...over,
    });
    const byMonth = [
      {
        month: '2026-11',
        shifts: [
          mk('nov-ev', '2026-11-14T19:00:00Z', { payType: 'Event', roundedMinutes: 120, payCents: 3000 }), // Sat Nov 14 9 AM HST
          mk('nov-fix', '2026-11-17T01:00:00Z', { status: 'needs_fix', counted: false, payCents: 0 }), // Mon Nov 16 3 PM HST
          mk('nov-void', '2026-11-18T01:00:00Z', { status: 'voided', counted: false, payCents: 0 }),
        ],
      },
      {
        month: '2026-10',
        shifts: [
          mk('oct-thu', '2026-10-02T01:00:00Z', { roundedMinutes: 90, payCents: 4500 }), // Thu Oct 1 3 PM HST
        ],
      },
      {
        month: '2026-09',
        shifts: [
          mk('sep-tue', '2026-09-30T01:00:00Z', { roundedMinutes: 120, payCents: 6000 }), // Tue Sep 29 3 PM HST (same Sun-Sat week as Oct 1!)
        ],
      },
      {
        month: '2025-12',
        shifts: [
          mk('dec-old', '2025-12-03T01:00:00Z', { roundedMinutes: 60, payCents: 3000 }), // Tue Dec 2 3 PM HST (Sun Nov 30 is outside window -> partial)
        ],
      },
    ];

    const hist = buildPayHistory({
      byMonth,
      tz: 'Pacific/Honolulu',
      roundMinutes: 5,
      minShiftMinutes: 15,
      me: { key: 'milo', label: 'Milo', mapped: true },
      rate: { standardCents: 3000, eventsCents: 1500 },
      year: null,
      currentYear: 2026,
      availableYears: [2026, 2025],
    });

    // 12-month totals include Dec 2025; YTD excludes Dec 2025.
    expect(hist.totals).toMatchObject({
      shifts: 4,
      roundedMinutes: 390,
      payCents: 16500,
      standardMinutes: 270,
      standardPayCents: 13500,
      eventMinutes: 120,
      eventPayCents: 3000,
      notCounted: 1,
    });
    expect(hist.ytd).toMatchObject({
      year: 2026,
      shifts: 3,
      roundedMinutes: 330,
      payCents: 13500,
      notCounted: 1,
    });

    // Cross-month week Sep 27 - Oct 3 is stitched into one non-partial week!
    const stitched = hist.weeks.find((w: { start: string }) => w.start === '2026-09-27');
    expect(stitched).toMatchObject({
      start: '2026-09-27',
      end: '2026-10-03',
      partial: false,
      shifts: 2,
      roundedMinutes: 210,
      payCents: 10500,
    });
    // Week starting Nov 30, 2025 extends before oldest month 2025-12 -> partial: true
    const partialWeek = hist.weeks.find((w: { start: string }) => w.start === '2025-11-30');
    expect(partialWeek).toMatchObject({ partial: true, roundedMinutes: 60, payCents: 3000 });

    expect(summarizeShifts([])).toMatchObject({ roundedMinutes: 0, payCents: 0, shifts: 0, notCounted: 0 });
  });
});

describe('GET /api/contractor/pay-history route', () => {
  it('requires personal passcode, isolates each coach, matches /api/payroll/me, and never writes or calls out', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    await addCoach(s, 'thea', 'Thea', '1357');
    await addCoach(s, 'gabe', 'Gabe', '9753');

    // Shared coach token is not enough
    expect((await s.req('/api/contractor/pay-history')).status).toBe(403);
    // POST rejected
    const milo = await signIn(s, 'milo', '2468');
    const kam = await signIn(s, 'thea', '1357');
    const gabe = await signIn(s, 'gabe', '9753');
    expect((await s.req('/api/contractor/pay-history', { method: 'POST', personal: milo, body: {} })).status).toBe(405);
    // Extra / unknown query params rejected (cannot pass coachKey)
    expect((await s.req('/api/contractor/pay-history?coachKey=thea', { personal: milo })).status).toBe(400);
    expect((await s.req('/api/contractor/pay-history?year=2020', { personal: milo })).status).toBe(400);

    // Seed shifts via Admin addShift (Milo in Oct + Nov + Dec 2025; Thea in Nov; Gabe in Nov with no rate)
    const addShift = (coachKey: string, date: string, inTime: string, outTime: string, month: string) =>
      s.req('/api/payroll/admin', {
        method: 'POST',
        coach: s.tok('admin'),
        body: {
          action: 'addShift',
          coachKey,
          inDate: date,
          inTime,
          outDate: date,
          outTime,
          payType: 'Standard',
          reason: 'Synthetic fixture shift',
          month,
        },
      });

    expect((await addShift('milo', '2026-11-10', '15:00', '17:00', '2026-11')).status).toBe(200);
    expect((await addShift('milo', '2026-10-01', '15:00', '16:30', '2026-10')).status).toBe(200);
    expect((await addShift('milo', '2026-09-29', '15:00', '17:00', '2026-09')).status).toBe(200);
    expect((await addShift('milo', '2025-12-15', '15:00', '16:00', '2025-12')).status).toBe(200);
    expect((await addShift('thea', '2026-11-10', '15:00', '18:00', '2026-11')).status).toBe(200);
    expect((await addShift('gabe', '2026-11-10', '15:00', '16:00', '2026-11')).status).toBe(200);

    // Compare against /api/payroll/me for Milo Nov 2026
    const meNov = await s.req('/api/payroll/me?month=2026-11', { personal: milo });
    expect(meNov.status).toBe(200);

    // Reset write counter: GET pay-history must perform ZERO store writes
    s.resetWrites();
    const miloHist = await s.req('/api/contractor/pay-history', { personal: milo });
    expect(miloHist.status).toBe(200);
    expect(s.getWrites()).toBe(0);

    // Milo has 6.5 hours in the 12-month window and 5.5 hours in the current calendar year.
    expect(miloHist.json.me).toEqual({ key: 'milo', label: 'Milo', mapped: true });
    expect(miloHist.json.rate).toEqual({ standardCents: 3000, eventsCents: null });
    expect(miloHist.json.totals).toMatchObject({ shifts: 4, roundedMinutes: 390, payCents: 19500 });
    expect(miloHist.json.ytd).toMatchObject({ year: 2026, shifts: 3, roundedMinutes: 330, payCents: 16500 });

    const novRow = miloHist.json.months.find((m: { month: string }) => m.month === '2026-11');
    expect(novRow.roundedMinutes).toBe(meNov.json.totals.roundedMinutes);
    expect(novRow.payCents).toBe(meNov.json.totals.payCents);

    // Cross-month week Sep 27 - Oct 3 stitched for Milo
    const crossWeek = miloHist.json.weeks.find((w: { start: string }) => w.start === '2026-09-27');
    expect(crossWeek).toMatchObject({ shifts: 2, roundedMinutes: 210, payCents: 10500, partial: false });

    // Prior calendar year filter (?year=2025)
    const milo2025 = await s.req('/api/contractor/pay-history?year=2025', { personal: milo });
    expect(milo2025.status).toBe(200);
    expect(milo2025.json.year).toBe(2025);
    expect(milo2025.json.ytd).toBeNull();
    expect(milo2025.json.totals).toMatchObject({ shifts: 1, roundedMinutes: 60, payCents: 3000 });

    // Thea sees her own three-hour shift and demo rate.
    const kamHist = await s.req('/api/contractor/pay-history', { personal: kam });
    expect(kamHist.status).toBe(200);
    expect(kamHist.json.me).toEqual({ key: 'thea', label: 'Thea', mapped: true });
    expect(kamHist.json.rate).toEqual({ standardCents: 1500, eventsCents: null });
    expect(kamHist.json.totals).toMatchObject({ shifts: 1, roundedMinutes: 180, payCents: 4500 });

    // Gabe (no rate) sees hours with $0 pay and standardCents: null
    const gabeHist = await s.req('/api/contractor/pay-history', { personal: gabe });
    expect(gabeHist.status).toBe(200);
    expect(gabeHist.json.rate).toEqual({ standardCents: null, eventsCents: null });
    expect(gabeHist.json.totals).toMatchObject({ shifts: 1, roundedMinutes: 60, payCents: 0 });
    expect(s.getWrites()).toBe(0);
  });

  it('flag off (LIVE default or explicit 0) or payroll off returns 404', async () => {
    const live = setup({ AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE_BASE_ID });
    await addCoach(live, 'milo', 'Milo', '2468');
    const miloLive = await signIn(live, 'milo', '2468');
    expect((await live.req('/api/contractor/pay-history', { personal: miloLive })).status).toBe(404);

    const off = setup({ MIMA_CONTRACTOR_APP: '0' });
    await addCoach(off, 'milo', 'Milo', '2468');
    const miloOff = await signIn(off, 'milo', '2468');
    expect((await off.req('/api/contractor/pay-history', { personal: miloOff })).status).toBe(404);

    const noPay = setup({ MIMA_PAYROLL_CLOCK: '0' });
    await addCoach(noPay, 'milo', 'Milo', '2468');
    const miloNoPay = await signIn(noPay, 'milo', '2468');
    expect((await noPay.req('/api/contractor/pay-history', { personal: miloNoPay })).status).toBe(404);
  });
});
