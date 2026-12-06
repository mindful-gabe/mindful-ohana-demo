/** @vitest-environment happy-dom */
// v1.13.0 (Gabe t278u): Clock in / My hours sheet and Office > Pay & hours (app side; server rules: v1130payroll.server.test.ts).
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { elevation } from '../src/state/store';
import { reviewerSession } from '../src/state/review';
import { closePayroll, openPayroll } from '../src/state/payrollClock';
import { PayrollSheet } from '../src/ui/PayrollClock';
import { OfficePayroll } from '../src/ui/PayrollAdmin';
import { setTestTool } from '../src/testTools';

let host: HTMLElement;
const draw = (v: preact.VNode<any>) => (render(null, host), render(v, host), host); // eslint-disable-line @typescript-eslint/no-explicit-any
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5));
};
const button = (re: RegExp) => [...host.querySelectorAll('button')].find((b) => re.test(b.textContent || '')) as HTMLButtonElement;
const sam = { key: 'sam', label: 'Coach Sam', title: 'Coach', first: 'Sam', head: false };

beforeEach(() => {
  setTestTool('latencyMs', 0);
  host = document.createElement('div');
  document.body.appendChild(host);
  reviewerSession.value = { token: 'demo-reviewer-sam', expiresAt: Date.now() + 600_000, reviewer: sam };
  elevation.value = { token: 'demo-admin', role: 'admin', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
});
afterEach(() => {
  closePayroll();
  render(null, host);
  host.remove();
  vi.restoreAllMocks();
  reviewerSession.value = null;
  elevation.value = null;
});

describe('coach sheet', () => {
  it('My hours shows the rounded hours and pay for this coach only, and flags the forgotten clock-out', async () => {
    draw(<PayrollSheet />);
    await openPayroll('hours');
    await settle();
    expect(host.querySelector('[data-testid="payroll-total"]')!.textContent).toMatch(/Hours/);
    expect(host.textContent).toMatch(/Coach Sam|Sam/);
    expect(host.textContent).toMatch(/Needs a fix/);
    expect(host.textContent).toMatch(/nearest 5 minutes/);
    expect(host.textContent).toMatch(/payments are handled separately/);
  });
  it('clock tab: forgotten shift blocks clock-in and tells the coach to ask Gabe', async () => {
    draw(<PayrollSheet />);
    await openPayroll('clock');
    await settle();
    expect(host.querySelector('[data-testid="payroll-state"]')!.textContent).toMatch(/never clocked out/);
    expect(button(/Clock in now/)).toBeUndefined();
  });
});

describe('Office > Pay & hours', () => {
  it('lists coaches, hours, pay, and the rates (Admin session only)', async () => {
    draw(<OfficePayroll />);
    await settle();
    const t = host.querySelector('[data-testid="office-payroll"]')!.textContent!;
    expect(t).toMatch(/Hours and pay/);
    expect(t).toMatch(/Hourly rates/);
    expect(t).toMatch(/Record only/);
  });
});
