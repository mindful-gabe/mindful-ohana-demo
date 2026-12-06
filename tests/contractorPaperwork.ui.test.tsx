/** @vitest-environment happy-dom */
// v1.14.121 (MIMA_CONTRACTOR_APP): the Paperwork tab in My hours (own ticks) and the Admin "Contractor paperwork" card. Mock data.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';
import { closePayroll, openPayroll, payrollData, payrollOpen } from '../src/state/payrollClock';
import { resetPaperwork } from '../src/state/contractorPaperwork';
import { PayrollSheet } from '../src/ui/PayrollClock';
import { ContractorPaperworkCard } from '../src/ui/PayrollAdmin';
import { setTestTool } from '../src/testTools';

let host: HTMLElement;
const settle = async () => {
  for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
};
beforeEach(() => {
  setTestTool('latencyMs', 0);
  resetPaperwork();
  host = document.createElement('div');
  document.body.appendChild(host);
  reviewerSession.value = { token: 'demo-reviewer-sam', expiresAt: Date.now() + 600_000, reviewer: { key: 'sam', label: 'Coach Sam', title: 'Coach', first: 'Sam', head: false } };
});
afterEach(() => {
  closePayroll();
  render(null, host);
  host.remove();
  reviewerSession.value = null;
  elevation.value = null;
});

describe('contractor paperwork', () => {
  it('lists the welcome-kit items, ticks one, and never asks for tax or bank details', async () => {
    render(<PayrollSheet />, host);
    await openPayroll('hours');
    await settle();
    expect(payrollData.value?.contractorApp).toBe(true); // the mock build is TEST-like
    await act(async () => { payrollOpen.value = 'paperwork'; });
    await settle();
    const pw = host.querySelector('[data-testid=paperwork]')!;
    expect(pw.textContent).toMatch(/4 of 4 still to do/);
    expect(pw.textContent).toMatch(/W-9 signed and given to Gabe/);
    expect(pw.textContent).toMatch(/Never type tax numbers or bank details here/);
    expect(host.querySelectorAll('input, textarea')).toHaveLength(0); // nothing to type
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid=paperwork-w9]')!.click());
    await settle();
    expect(host.querySelector('[data-testid=paperwork-w9]')!.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('[data-testid=paperwork]')!.textContent).toMatch(/3 of 4 still to do/);

    // the Admin card shows Sam's tick
    render(null, host);
    elevation.value = { token: 'admin-token', role: 'admin', gymId: 'x', expiresAt: Date.now() + 600_000 } as never;
    render(<ContractorPaperworkCard />, host);
    await settle();
    const card = host.querySelector('[data-testid=paperwork-admin]')!;
    expect(card.textContent).toMatch(/Contractor paperwork/);
    const samRow = [...card.querySelectorAll('tr')].find((tr) => /Sam/.test(tr.textContent || ''))!;
    expect(samRow.textContent).toMatch(/✓ \d{4}-\d{2}-\d{2}/);
    expect(samRow.textContent).toMatch(/Not yet/);
  });
});
