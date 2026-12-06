import type { AdminStudentName } from './types';

export interface BillingGapsReport {
  available: boolean;
  students: (AdminStudentName & { enrollments: { id: string; className: string }[] })[];
  memberships: { id: string; name: string; status: string | null; studentNames: string[] }[];
}
