import { expect, it } from 'vitest';
import { buildStudentProfileSummary } from '../netlify/admin/studentProfileSummary';

it('summarizes classes, both guardian link directions, and membership status', () => {
  const enrollment = { id: 'e1', classId: 'class', className: 'Sample class', status: 'Enrolled!', studentId: 'student', firstDay: null, lastDay: null };
  const summary = buildStudentProfileSummary({
    studentId: 'student', rank: 'Sample orange belt', directGuardianIds: ['direct', 'both'],
    guardianRows: [
      { id: 'direct', name: 'Sample Guardian A', studentIds: [] },
      { id: 'both', name: 'Sample Guardian B', studentIds: ['student'] },
      { id: 'inverse', name: 'Sample Guardian C', studentIds: ['student'] },
      { id: 'other', name: 'Sample Guardian D', studentIds: ['different'] },
    ],
    currentEnrollments: [enrollment, { ...enrollment, id: 'e2' }],
    memberships: [{ id: 'plan', name: 'Sample plan', status: 'Active', monthlyRate: 120, billingSystem: 'Spark', enrollments: [] }],
  });
  expect(summary).toEqual({
    rank: 'Sample orange belt', classes: ['Sample class'], guardians: ['Sample Guardian A', 'Sample Guardian B', 'Sample Guardian C'],
    memberships: [{ id: 'plan', name: 'Sample plan', status: 'Active' }],
  });
});
