/** @vitest-environment happy-dom */
// v1.14.126 (MIMA_CONTRACTOR_APP): My hours › Time off (own note; withdraw) and the Admin "Time off coming up" card. Mock data.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';
import { closePayroll, openPayroll, payrollOpen } from '../src/state/payrollClock';
import { resetPaperwork } from '../src/state/contractorPaperwork';
import { PayrollSheet } from '../src/ui/PayrollClock';
import { TimeOffCard } from '../src/ui/PayrollAdmin';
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

describe('contractor time off', () => {
  it('saves a note, lists it, withdraws it; Admin sees upcoming time off; nothing to text or email', async () => {
    render(<PayrollSheet />, host);
    await openPayroll('hours');
    await settle();
    await act(async () => { payrollOpen.value = 'timeoff'; });
    await settle();
    const box = host.querySelector('[data-testid=timeoff]')!;
    expect(box.textContent).toMatch(/Nothing is texted or emailed/);
    const note = host.querySelector<HTMLInputElement>('.timeoff__note input')!;
    await act(async () => { note.value = 'family trip'; note.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid=timeoff-save]')!.click());
    await settle();
    expect(host.querySelectorAll('[data-testid=timeoff-item]')).toHaveLength(1);
    expect(host.textContent).toMatch(/family trip/);

    render(null, host);
    elevation.value = { token: 'admin-token', role: 'admin', gymId: 'x', expiresAt: Date.now() + 600_000 } as never;
    render(<TimeOffCard />, host);
    await settle();
    expect(host.querySelector('[data-testid=timeoff-admin]')!.textContent).toMatch(/Sam.*family trip/);

    // withdraw from the coach's own list: it leaves the Admin list
    render(null, host);
    render(<PayrollSheet />, host);
    await openPayroll('hours');
    await settle();
    await act(async () => { payrollOpen.value = 'timeoff'; });
    await settle();
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Withdraw')!.click());
    await settle();
    expect(host.textContent).toMatch(/withdrawn/);
    render(null, host);
    render(<TimeOffCard />, host);
    await settle();
    expect(host.querySelector('[data-testid=timeoff-admin]')!.textContent).toMatch(/Nobody has asked for time off/);
  });
});
