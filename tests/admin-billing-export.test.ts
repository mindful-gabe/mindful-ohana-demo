import { expect, it } from 'vitest';
import { billingCoverageCsv } from '../src/admin/billingCoverageCsv';
import type { AdminMembership } from '../src/admin/types';

const membership: AdminMembership = {
  id: 'sample-membership-id', name: '=Sample Plan', status: 'Active', billingSystem: 'Spark', monthlyRate: 0, enrollments: [],
};

it('exports each active membership once with coverage and without contact data or IDs', () => {
  const csv = billingCoverageCsv({ students: [
    { id: 'sample-student-id', name: 'Sample, Alpha', memberships: [membership] },
    { id: 'sample-sibling-id', name: 'Sample Bravo', memberships: [
      { ...membership, enrollments: [{ id: 'sample-enrollment-id', studentId: 'sample-sibling-id', classId: 'sample-class-id',
        className: 'Minis', status: 'Enrolled!', firstDay: null, lastDay: null }] },
      { ...membership, id: 'second-plan-id', name: 'No rate', monthlyRate: null },
      { ...membership, id: 'inactive-id', name: 'Ended plan', status: 'Ended' },
    ] },
  ] });

  expect(csv?.split('\r\n')).toEqual([
    '\uFEFFMembership,Students,Billing system,Monthly rate,Covered classes,Coverage missing',
    `'=Sample Plan,"Sample Bravo; Sample, Alpha",Spark,0.00,Minis,No`,
    'No rate,Sample Bravo,Spark,,,Yes',
    '',
  ]);
  expect(csv).not.toMatch(/-id|phone|email|Ended plan/i);
});

it('does not export when billing is inaccessible or contains no active memberships', () => {
  expect(billingCoverageCsv({ students: [{ id: 'sample', name: 'Sample Kid', memberships: null }] })).toBeNull();
  expect(billingCoverageCsv({ students: [{ id: 'sample', name: 'Sample Kid', memberships: [] }] })).toBeNull();
});
