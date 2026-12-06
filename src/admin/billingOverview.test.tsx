/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminMenu } from './AdminMenu';
import { BillingOverview } from './BillingOverview';
import { summarizeBilling } from './billingSummary';
import type { AdminBilling, AdminEnrollment, AdminMembership } from './types';

const enrollment: AdminEnrollment = {
  id: 'enrollment', studentId: 'student-b', classId: 'class', className: 'Minis',
  status: 'Enrolled!', firstDay: null, lastDay: null,
};
const family: AdminMembership = {
  id: 'family', name: 'Family plan', status: 'Active', monthlyRate: 149.95,
  billingSystem: 'Spark', enrollments: [],
};
const billing: AdminBilling = {
  students: [
    { id: 'student-a', name: 'Sample Student A', memberships: [
      family, { ...family, id: 'ended', name: 'Ended plan', status: 'Ended', monthlyRate: 1000 },
    ] },
    { id: 'student-b', name: 'Sample Student B', memberships: [
      { ...family, enrollments: [enrollment] },
      { ...family, id: 'missing-rate', name: 'Missing rate plan', monthlyRate: null, billingSystem: ' spark ' },
      { ...family, id: 'complimentary', name: 'Complimentary plan', monthlyRate: 0, billingSystem: null },
    ] },
    { id: 'student-c', name: 'Sample Student C', memberships: [] },
  ],
};

describe('billing overview totals', () => {
  it('counts a shared active membership once and combines its enrollment links', () => {
    expect(summarizeBilling(billing)).toEqual({
      memberships: 3, monthlyCents: 14995, missingRates: 1, withoutCoverage: 2,
      studentsWithActiveMemberships: 2,
      activeStudents: null, activeStudentsWithoutMembership: null, enrolledWithActiveMembership: null, notEnrolledWithActiveMembership: null, sharedMemberships: 1,
      systems: [
        { name: 'Spark', memberships: 2, monthlyCents: 14995, missingRates: 1, withoutCoverage: 1 },
        { name: 'Not recorded', memberships: 1, monthlyCents: 0, missingRates: 0, withoutCoverage: 1 },
      ],
    });
  });

  it('does not report zeros for an unavailable or incomplete billing read', () => {
    expect(summarizeBilling({ students: [] })).toBeNull();
    expect(summarizeBilling({
      students: [...billing.students, { id: 'unknown', name: 'Unknown', memberships: null }],
    })).toBeNull();
    expect(summarizeBilling({ students: [billing.students[2]] })).toMatchObject({ memberships: 0, missingRates: 0 });
  });
});

let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  render(null, host);
  host.remove();
});

function button(label: string) {
  const result = Array.from(host.querySelectorAll('button')).find((entry) => entry.textContent?.includes(label));
  expect(result).toBeDefined();
  return result!;
}

it('routes every Admin menu tile to its read screen', () => {
  const select = vi.fn();
  render(<AdminMenu onSelect={select} />, host);
  button('Classes').click();
  button('Billing overview').click();
  button('Billing by student').click();
  expect(select.mock.calls).toEqual([['classes'], ['overview'], ['billing']]);
});

it('shows recorded amounts and missing rates, with navigation to the student list', () => {
  const viewStudents = vi.fn();
  render(<BillingOverview billing={billing} onViewStudents={viewStudents} onRefresh={vi.fn()} />, host);
  expect(host.textContent).toContain('$149.95');
  expect(host.textContent).toContain('$0.00');
  expect(host.textContent).toContain('Missing a monthly rate');
  expect(host.textContent).not.toContain('$1,000.00');
  const actions = host.querySelector('[aria-label="Billing actions"]');
  expect([...actions!.querySelectorAll('button')].map((entry) => entry.textContent)).toEqual([
    'View billing by student', 'Download billing coverage CSV', 'Refresh',
  ]);
  button('View billing by student').click();
  expect(viewStudents).toHaveBeenCalledOnce();
});

it('shows an unavailable state for the TEST base without the billing table', () => {
  render(<BillingOverview billing={{ students: [{ id: 'student', name: 'Sample Student', memberships: null }] }}
    onViewStudents={vi.fn()} onRefresh={vi.fn()} />, host);
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Billing memberships are unavailable');
  expect(host.querySelector('table')).toBeNull();
});

it('shows deduplicated active plans for the selected billing system', () => {
  render(<BillingOverview billing={billing} onViewStudents={vi.fn()} onRefresh={vi.fn()} />, host);
  const details = () => host.querySelector('#admin-billing-system-details');
  expect(details()?.hasAttribute('hidden')).toBe(true);

  act(() => button('Spark').click());
  expect(button('Spark').getAttribute('aria-expanded')).toBe('true');
  expect(details()?.textContent).toContain('2 active plans');
  expect(details()?.textContent).toContain('Sample Student A, Sample Student B');
  expect(details()?.textContent).toContain('Minis');
  expect(details()?.textContent).toContain('Missing rate plan');
  expect(details()?.querySelector('.mima-admin-empty-value')?.textContent).toBe('—');
  expect(details()?.textContent).not.toMatch(/Ended plan|Complimentary plan/);
  expect(details()?.querySelectorAll('li')).toHaveLength(2);

  act(() => button('Not recorded').click());
  expect(details()?.textContent).toContain('Complimentary plan');
  expect(details()?.textContent).toContain('$0.00');
  expect(details()?.textContent).toContain('No linked classes');
  expect(button('Spark').getAttribute('aria-expanded')).toBe('false');
  act(() => button('Not recorded').click());
  expect(details()?.hasAttribute('hidden')).toBe(true);
});
