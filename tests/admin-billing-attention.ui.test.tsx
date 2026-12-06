/** @vitest-environment happy-dom */
import { render } from 'preact';
import { expect, it } from 'vitest';
import { BillingAttention } from '../src/admin/BillingAttention';
import type { AdminMembership } from '../src/admin/types';

it('lists active billing gaps by plan and counts a shared plan once', () => {
  const host = document.createElement('div');
  const plan: AdminMembership = { id: 'plan1', name: 'Sample shared plan', status: 'Active', billingSystem: 'Square', monthlyRate: null, enrollments: [] };
  render(<BillingAttention billing={{ students: [
    { id: 'one', name: 'Sample Kid Alpha', memberships: [plan, { ...plan, id: 'ignored', status: 'Ended' }] },
    { id: 'two', name: 'Sample Kid Bravo', memberships: [plan] },
    { id: 'three', name: 'Sample Kid Zero', memberships: [{ ...plan, id: 'zero', name: 'Sample zero rate', monthlyRate: 0 }] },
  ] }} />, host);
  const coverage = host.querySelector('section[aria-label="No covered enrollment"]');
  const rates = host.querySelector('section[aria-label="Missing monthly rate"]');
  expect(coverage?.querySelector('h3')).toHaveProperty('textContent', 'No covered enrollment 2');
  expect(rates?.querySelector('h3')).toHaveProperty('textContent', 'Missing monthly rate 1');
  expect(rates?.querySelectorAll('li')).toHaveLength(1);
  expect(rates?.textContent).toContain('Sample Kid Alpha, Sample Kid Bravo');
  expect(rates?.textContent).not.toContain('Sample zero rate');
});

it('offers no review when billing is unavailable or there are no active plans', () => {
  const host = document.createElement('div');
  render(<BillingAttention billing={{ students: [{ id: 'one', name: 'Sample Kid', memberships: null }] }} />, host);
  expect(host.querySelector('details')).toBeNull();
  render(<BillingAttention billing={{ students: [{ id: 'one', name: 'Sample Kid', memberships: [] }] }} />, host);
  expect(host.querySelector('details')).toBeNull();
});
