/** @vitest-environment happy-dom */
// Contractor app part 3 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): History tab in My hours.
// Verifies multi-month totals, YTD card, cross-month Sunday–Saturday weekly grouping, jumping to a month's Statement,
// year switching, print button, no-rate display, and flag-off hiding. Synthetic mock data only.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reviewerSession } from '../src/state/review';
import { closePayroll, openPayroll, payrollData, payrollOpen } from '../src/state/payrollClock';
import { payHistory, resetPayHistory } from '../src/state/contractorPayHistory';
import { PayrollSheet } from '../src/ui/PayrollClock';
import { historyWeekLabel } from '../src/ui/ContractorPayHistory';
import { setTestTool } from '../src/testTools';

let host: HTMLElement;
const settle = async () => {
  for (let i = 0; i < 12; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
  }
};

beforeEach(() => {
  setTestTool('latencyMs', 0);
  resetPayHistory();
  host = document.createElement('div');
  document.body.appendChild(host);
  reviewerSession.value = {
    token: 'demo-reviewer-sam',
    expiresAt: Date.now() + 600_000,
    reviewer: { key: 'sam', label: 'Coach Sam', title: 'Coach', first: 'Sam', head: false },
  };
});

afterEach(() => {
  closePayroll();
  render(null, host);
  host.remove();
  reviewerSession.value = null;
});

describe('historyWeekLabel', () => {
  it('omits year for current year, includes year for prior year or cross-year weeks', () => {
    expect(historyWeekLabel('2026-11-08', '2026-11-14', 2026)).toBe('Nov 8 – Nov 14');
    expect(historyWeekLabel('2025-12-28', '2026-01-03', 2026)).toBe('Dec 28, 2025 – Jan 3, 2026');
    expect(historyWeekLabel('2025-11-02', '2025-11-08', 2026)).toBe('Nov 2 – Nov 8, 2025');
  });
});

describe('History tab in My hours', () => {
  it('shows 12-month & YTD totals, monthly rows, stitched cross-month weeks, Statement jump, Print, and hides when flag is off', async () => {
    render(<PayrollSheet />, host);
    await openPayroll('hours');
    await settle();

    expect(payrollData.value?.contractorApp).toBe(true);
    expect(host.querySelector('[data-testid=tab-history]')).not.toBeNull();

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid=tab-history]')!.click();
    });
    await settle();

    const hist = host.querySelector('[data-testid=pay-history]')!;
    expect(hist).not.toBeNull();
    expect(hist.textContent).toMatch(/Pay history · Last 12 months · independent contractor/);
    expect(hist.textContent).toMatch(/not a payment or a 1099 tax form/);
    // Read-only: nothing to type
    expect(hist.querySelectorAll('input, textarea')).toHaveLength(0);
    // Print button and print class active on History tab
    expect(host.querySelector('[data-testid=history-print]')).not.toBeNull();
    expect(host.querySelector('.payroll--statement')).not.toBeNull();

    // YTD summary card and uncounted shift callout
    expect(host.querySelector('[data-testid=history-ytd]')!.textContent).toMatch(/2026 to date/);
    expect(host.querySelector('[data-testid=history-not-counted]')!.textContent).toMatch(/1 shift is open or needing a fix/);

    // Active months shown by default (Nov, Oct, Sep); empty months collapsed behind toggle
    expect(host.querySelector('[data-testid=history-month-2026-11]')).not.toBeNull();
    expect(host.querySelector('[data-testid=history-month-2026-10]')).not.toBeNull();
    expect(host.querySelector('[data-testid=history-month-2026-09]')).not.toBeNull();
    expect(host.querySelector('[data-testid=history-month-2026-08]')).toBeNull();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid=history-toggle-empty]')!.click();
    });
    await settle();
    expect(host.querySelector('[data-testid=history-month-2026-08]')).not.toBeNull();

    // Switch to By week: cross-month week Sep 27 – Oct 3 stitches Sep 29 (2:00) + Oct 1 (2:30) = 4:30 ($90.00)
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid=history-by-week]')!.click();
    });
    await settle();
    const crossWeek = host.querySelector('[data-testid=history-week-2026-09-27]')!;
    expect(crossWeek).not.toBeNull();
    expect(crossWeek.textContent).toMatch(/Sep 27 – Oct 3/);
    expect(crossWeek.textContent).toMatch(/4:30 h/);
    expect(crossWeek.textContent).toMatch(/\$90\.00/);

    // Switch time range to prior year 2025 -> clean empty state
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid=history-range-2025]')!.click();
    });
    await settle();
    expect(host.querySelector('[data-testid=pay-history]')!.textContent).toMatch(/No clocked shifts in 2025/);

    // Switch back to 2026 to date and jump from October 2026 straight into Statement
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid=history-range-2026]')!.click();
    });
    await settle();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid=history-by-month]')!.click();
    });
    await settle();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid=history-open-2026-10]')!.click();
    });
    await settle();
    expect(payrollOpen.value).toBe('statement');
    expect(host.querySelector('[data-testid=statement]')!.textContent).toMatch(/Pay statement · October 2026/);

    // Flag off: History tab and panel disappear completely
    await act(async () => {
      payrollOpen.value = 'history';
      payrollData.value = { ...payrollData.value!, contractorApp: false };
    });
    await settle();
    expect(host.querySelector('[data-testid=tab-history]')).toBeNull();
    expect(host.querySelector('[data-testid=pay-history]')).toBeNull();
  });

  it('shows "Hours only" for a coach with no rate (standardCents: null)', async () => {
    render(<PayrollSheet />, host);
    await openPayroll('hours');
    await settle();
    await act(async () => {
      payrollOpen.value = 'history';
    });
    await settle();
    const cur = payHistory.value!;
    await act(async () => {
      payHistory.value = {
        ...cur,
        rate: { standardCents: null, eventsCents: null },
        totals: { ...cur.totals, payCents: 0, standardPayCents: 0, eventPayCents: 0 },
        ytd: cur.ytd ? { ...cur.ytd, payCents: 0, standardPayCents: 0, eventPayCents: 0 } : null,
      };
    });
    await settle();
    expect(host.querySelector('[data-testid=pay-history]')!.textContent).toMatch(/no rate \(hours only\)/);
    expect(host.querySelector('[data-testid=history-totals]')!.textContent).toMatch(/Hours only/);
  });
});
