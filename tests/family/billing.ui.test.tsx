/** @vitest-environment happy-dom */
// v1.14.116 (FAMILY_FLAG_SHOW_BILLING: TEST on, LIVE off): the family's membership & billing summary. READ ONLY; only memberships the
// signed-in guardian pays for; never billing_id / notes / Spark ids / rate checks; GET only. Fixture families; fake Airtable fetch.
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type FamilyBilling } from '../../src/family/api';
import { config } from '../../src/family/store';
import { BillingCard } from '../../src/family/BillingCard';

describe('the billing card', () => {
  afterEach(() => { config.value = null; vi.restoreAllMocks(); document.body.innerHTML = ''; });
  const data: FamilyBilling = { available: true, memberships: [{ kids: ['Kai', 'Noe'], classes: ['Tue 4pm Samurai Squad'], plan: '1x/week', status: 'Active', monthlyCents: 14200, discounts: ['Sibling 20%'], scholarshipPercent: null, startDate: '2025-09-02', endDate: null, nextCharge: { date: '2026-12-02', cents: 14200 }, lastPaid: '2026-11-02', paidVia: 'Spark' }] };
  it('shows the membership read only, and says changes go through Renee', async () => {
    config.value = { flags: { showBilling: true }, studio: { adminName: 'Renee' } } as never;
    vi.spyOn(api, 'billing').mockResolvedValue(data);
    const host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(BillingCard, {}), host));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const t = host.querySelector('[data-testid=billing-card]')!.textContent!;
    expect(t).toMatch(/Kai & Noe · 1x\/week/);
    expect(t).toMatch(/Monthly\$142/);
    expect(t).toMatch(/Next charge.*Dec 2.*\$142/);
    expect(t).toMatch(/Sibling 20%/);
    expect(t).toMatch(/ask Renee; nothing here charges or changes your billing/);
    expect(host.querySelectorAll('button')).toHaveLength(0); // no actions at all
  });
  it('not available: a plain note; flag off: nothing', async () => {
    config.value = { flags: { showBilling: true }, studio: { adminName: 'Renee' } } as never;
    vi.spyOn(api, 'billing').mockResolvedValue({ available: false, memberships: [] });
    const host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(BillingCard, {}), host));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(host.textContent).toMatch(/aren't available in the app yet/);
    config.value = { flags: {}, studio: { adminName: 'Renee' } } as never;
    await act(async () => render(h(BillingCard, {}), host));
    expect(host.innerHTML).toBe('');
  });
});
