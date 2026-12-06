/** @vitest-environment happy-dom */
// v1.14.2: My hours shows the 15-minute minimum, the break how-to, and "No rate" for Gabe.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reviewerSession } from '../src/state/review';
import { closePayroll, openPayroll, payrollData } from '../src/state/payrollClock';
import { PayrollSheet } from '../src/ui/PayrollClock';
import { setTestTool } from '../src/testTools';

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

describe('v1.14.2 My hours', () => {
  it('says a short shift is paid as 15 minutes and how to take a break; marks a minimum shift', async () => {
    render(<PayrollSheet />, host);
    await openPayroll('hours');
    await settle();
    expect(host.textContent).toMatch(/a shift under 15 minutes is paid as 15/);
    expect(host.textContent).toMatch(/Taking a break\? Clock out, then clock in again\./);
    const d = payrollData.value!;
    const done = d.shifts.find((s) => s.counted)!;
    payrollData.value = { ...d, shifts: [{ ...done, id: 'short1', minutes: 7, roundedMinutes: 15, minimumApplied: true }, ...d.shifts] };
    await settle();
    expect(host.textContent).toMatch(/0:15 \(min\)/);
  });
  it('a coach with no rate (Gabe) sees "No rate (hours only)" instead of a dollar rate', async () => {
    render(<PayrollSheet />, host);
    await openPayroll('hours');
    await settle();
    payrollData.value = { ...payrollData.value!, rate: { standardCents: null, eventsCents: null } };
    await settle();
    expect(host.querySelector('[data-testid="payroll-total"]')!.textContent).toMatch(/No rate \(hours only\)/);
  });
});
