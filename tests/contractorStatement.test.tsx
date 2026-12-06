/** @vitest-environment happy-dom */
// v1.14.120 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): the contractor app's weekly pay statement in My hours.
// Sunday–Saturday work weeks, the server's own per-shift numbers added up, uncounted shifts called out. Read only; mock data.
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PayrollShift } from '../src/api/contract';
import { statementWeeks, weekLabel, weekStart } from '../src/domain/contractorStatement';
import { reviewerSession } from '../src/state/review';
import { closePayroll, openPayroll, payrollData, payrollOpen } from '../src/state/payrollClock';
import { PayrollSheet } from '../src/ui/PayrollClock';
import { setTestTool } from '../src/testTools';
import { contractorAppEnabled } from '../server/contractorApp.mjs';

const shift = (id: string, inAt: string, over: Partial<PayrollShift> = {}): PayrollShift => ({
  id, inAt, outAt: new Date(Date.parse(inAt) + 3600e3).toISOString(), payType: 'Standard', status: 'done', source: 'clock',
  minutes: 60, roundedMinutes: 60, hours: 1, rateCents: 2000, payCents: 2000, counted: true, edited: false, ...over,
});

describe('statementWeeks (Sunday to Saturday, HST)', () => {
  it('groups by work week, adds the server numbers, and lists uncounted / voided shifts correctly', () => {
    const shifts = [
      shift('a', '2026-11-03T02:00:00Z'), // Mon Nov 2, 4 PM HST
      shift('b', '2026-11-08T02:00:00Z'), // Sat Nov 7 HST -> same week as a
      shift('c', '2026-11-09T02:00:00Z'), // Sun Nov 8 HST -> next week
      shift('d', '2026-11-10T02:00:00Z', { status: 'needs_fix', counted: false, payCents: 0 }),
      shift('e', '2026-11-11T02:00:00Z', { status: 'voided', counted: false }),
      shift('f', '2026-11-12T02:00:00Z', { roundedMinutes: 15, minutes: 7, payCents: 500, minimumApplied: true }),
    ];
    const weeks = statementWeeks(shifts, '2026-11', 'Pacific/Honolulu');
    expect(weeks.map((w) => [w.start, w.end])).toEqual([['2026-11-08', '2026-11-14'], ['2026-11-01', '2026-11-07']]);
    expect(weeks[1]).toMatchObject({ minutes: 120, payCents: 4000, notCounted: 0, partial: false });
    expect(weeks[0].shifts.map((s) => s.id)).toEqual(['c', 'd', 'f']); // voided left out; oldest first
    expect(weeks[0]).toMatchObject({ minutes: 75, payCents: 2500, notCounted: 1 });
    expect(weekLabel(weeks[1])).toBe('Nov 1 – Nov 7');
  });
  it('a week that crosses into another month is marked partial', () => {
    expect(weekStart('2026-12-02')).toBe('2026-11-29');
    const [w] = statementWeeks([shift('x', '2026-12-01T02:00:00Z')], '2026-11', 'Pacific/Honolulu');
    expect(w).toMatchObject({ start: '2026-11-29', end: '2026-12-05', partial: true });
  });
});

describe('MIMA_CONTRACTOR_APP flag and wiring', () => {
  it('TEST on, LIVE off; explicit wins; My hours carries it; registered in Admin flags', () => {
    expect(contractorAppEnabled({ AIRTABLE_PROFILE: 'test' })).toBe(true);
    expect(contractorAppEnabled({ AIRTABLE_PROFILE: 'production' })).toBe(false);
    expect(contractorAppEnabled({ AIRTABLE_PROFILE: 'test', MIMA_CONTRACTOR_APP: '0' })).toBe(false);
    expect(fs.readFileSync('server/secure.mjs', 'utf8')).toMatch(/contractorApp: !!cfg\.contractorApp \}\);/);
    expect(fs.readFileSync('netlify/admin/featureSettings.ts', 'utf8')).toMatch(/\['MIMA_CONTRACTOR_APP',/);
  });
  it('print shows only the statement: the visible rule outranks the hide rule (both carry the same :has() prefix)', () => {
    const css = fs.readFileSync('src/styles/v1130.css', 'utf8');
    expect(css).toMatch(/body:has\(\.payroll--statement\) \* \{ visibility: hidden; \}/);
    expect(css).toMatch(/body:has\(\.payroll--statement\) \.payroll--statement, body:has\(\.payroll--statement\) \.payroll--statement \* \{ visibility: visible; \}/);
  });
});

describe('Statement tab in My hours', () => {
  let host: HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5));
  };
  beforeEach(() => {
    setTestTool('latencyMs', 0);
    host = document.createElement('div');
    document.body.appendChild(host);
    reviewerSession.value = { token: 'demo-reviewer-sam', expiresAt: Date.now() + 600_000, reviewer: { key: 'sam', label: 'Coach Sam', title: 'Coach', first: 'Sam', head: false } };
  });
  afterEach(() => {
    closePayroll();
    render(null, host);
    host.remove();
    reviewerSession.value = null;
  });
  it('shows weekly totals, flags an unfixed shift, and offers Print; hidden when the flag is off', async () => {
    render(<PayrollSheet />, host);
    await openPayroll('hours');
    await settle();
    const d = payrollData.value!;
    payrollData.value = { ...d, month: '2026-11', contractorApp: true, rate: { standardCents: 2000, eventsCents: null }, shifts: [shift('a', '2026-11-03T02:00:00Z'), shift('c', '2026-11-09T02:00:00Z'), shift('d', '2026-11-10T02:00:00Z', { status: 'needs_fix', counted: false, payCents: 0 })], totals: { roundedMinutes: 120, hours: 2, payCents: 4000 } };
    payrollOpen.value = 'statement';
    await settle();
    const st = host.querySelector('[data-testid=statement]')!;
    expect(st).not.toBeNull();
    expect(host.querySelectorAll('[data-testid=statement-week]')).toHaveLength(2);
    expect(st.textContent).toMatch(/Week of Nov 8 – Nov 14\s*1:00 h · \$20\.00/);
    expect(st.textContent).toMatch(/1 shift is not counted until it's fixed\. Ask Gabe\./);
    expect(st.textContent).toMatch(/independent contractor · \$20\.00\/hr/);
    expect(host.querySelector('[data-testid=statement-total]')!.textContent).toMatch(/\$40\.00/);
    expect(host.querySelector('[data-testid=statement-print]')).not.toBeNull();
    // flag off: no Statement tab and no statement
    payrollData.value = { ...payrollData.value!, contractorApp: false };
    await settle();
    expect(host.querySelector('[data-testid=tab-statement]')).toBeNull();
    expect(host.querySelector('[data-testid=statement]')).toBeNull();
  });
});
