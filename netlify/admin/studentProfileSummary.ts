import type { StudentProfileSummaryData } from '../../src/admin/studentProfileSummaryTypes';
import type { AdminEnrollment, AdminMembership } from '../../src/admin/types';

export interface GuardianNameLink {
  id: string;
  name: string;
  studentIds: string[];
}

export function buildStudentProfileSummary({
  studentId, rank, directGuardianIds, guardianRows, currentEnrollments, memberships,
}: {
  studentId: string;
  rank: string;
  directGuardianIds: string[];
  guardianRows: GuardianNameLink[] | null;
  currentEnrollments: AdminEnrollment[];
  memberships: AdminMembership[] | null;
}): StudentProfileSummaryData {
  const direct = new Set(directGuardianIds);
  return {
    rank,
    classes: [...new Set(currentEnrollments.map(({ className }) => className))].sort(),
    guardians: guardianRows?.filter(({ id, studentIds }) => direct.has(id) || studentIds.includes(studentId))
      .map(({ name }) => name).sort() ?? null,
    memberships: memberships?.map(({ id, name, status }) => ({ id, name, status })) ?? null,
  };
}
