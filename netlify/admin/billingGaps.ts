import type { BillingGapsReport } from '../../src/admin/billingGapsTypes';
import type { AdminEnrollment } from '../../src/admin/types';

type MembershipLink = { id: string; name: string; status: string | null; studentIds: string[]; enrollmentIds: string[] };

export function buildBillingGaps(
  active: AdminEnrollment[],
  memberships: MembershipLink[],
  inverseLinks: Map<string, string[]>,
  names: Map<string, string>,
): BillingGapsReport {
  const activeIds = new Set(active.map(({ id }) => id));
  const membershipIds = new Set(memberships.map(({ id }) => id));
  const coveredEnrollments = new Set(memberships.flatMap(({ enrollmentIds }) => enrollmentIds));
  const inverseCoveredMemberships = new Set<string>();
  for (const id of activeIds) {
    for (const membership of inverseLinks.get(id) ?? []) {
      if (!membershipIds.has(membership)) continue;
      coveredEnrollments.add(id);
      inverseCoveredMemberships.add(membership);
    }
  }

  const studentName = (id: string) => names.get(id) ?? 'Student unavailable';
  const students = new Map<string, BillingGapsReport['students'][number]>();
  for (const { id, studentId, className } of active) {
    if (coveredEnrollments.has(id)) continue;
    const entry = students.get(studentId) ?? { id: studentId, name: studentName(studentId), enrollments: [] };
    entry.enrollments.push({ id, className });
    students.set(studentId, entry);
  }
  return {
    available: true,
    students: [...students.values()].sort((a, b) => a.name.localeCompare(b.name)),
    memberships: memberships
      .filter(({ id, enrollmentIds }) => !inverseCoveredMemberships.has(id) && !enrollmentIds.some((link) => activeIds.has(link)))
      .map(({ id, name, status, studentIds }) => ({ id, name, status, studentNames: [...new Set(studentIds)].map(studentName).sort() }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
