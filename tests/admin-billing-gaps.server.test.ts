import { expect, it } from 'vitest';
import { buildBillingGaps } from '../netlify/admin/billingGaps';
import type { AdminEnrollment } from '../src/admin/types';

it('finds gaps on individual active enrollments and checks both link directions', () => {
  const enrollment = (id: string, studentId: string): AdminEnrollment => ({
    id, studentId, classId: 'class', className: 'Sample class', status: 'Enrolled!', firstDay: null, lastDay: null,
  });
  const member = (id: string, studentIds: string[], enrollmentIds: string[], status = 'Active') =>
    ({ id, name: id, status, studentIds, enrollmentIds });
  const report = buildBillingGaps([
    enrollment('direct', 'alpha'), enrollment('inverse', 'alpha'),
    enrollment('missing-1', 'alpha'), enrollment('missing-2', 'bravo'),
  ], [
    member('direct-link', ['alpha'], ['direct']),
    member('inverse-link', ['alpha'], []),
    member('ended-plan', ['alpha', 'alpha'], ['ended'], 'Ended'),
    member('unassigned', [], []),
  ], new Map([['inverse', ['inverse-link']], ['missing-2', ['missing-membership']]]), new Map([
    ['alpha', 'Sample Alpha'], ['bravo', 'Sample Bravo'],
  ]));

  expect(report.students).toEqual([
    { id: 'alpha', name: 'Sample Alpha', enrollments: [{ id: 'missing-1', className: 'Sample class' }] },
    { id: 'bravo', name: 'Sample Bravo', enrollments: [{ id: 'missing-2', className: 'Sample class' }] },
  ]);
  expect(report.memberships).toEqual([
    { id: 'ended-plan', name: 'ended-plan', status: 'Ended', studentNames: ['Sample Alpha'] },
    { id: 'unassigned', name: 'unassigned', status: 'Active', studentNames: [] },
  ]);
});
