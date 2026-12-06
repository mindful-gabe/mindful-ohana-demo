export const PARENT_ENROLLMENT_STATUS: 'Parent Enrollment';
export const PARENT_ENROLL_FIELDS: readonly string[];
export function isCurrentParentEnrollment(fields: Record<string, unknown> | undefined, today: string): boolean;
export function currentParentEnrollmentStudentIds(
  enrollmentRecords: Array<{ id?: string; fields?: Record<string, unknown> }>,
  today: string,
): Set<string>;
export function studentMatchesQuery(rec: { id?: string; fields?: Record<string, unknown> }, q: string): boolean;
export function searchStudentsWithParentEnrollments(opts: {
  client: {
    searchStudents: (formula: string) => Promise<Array<{ id: string; fields?: Record<string, unknown> }>>;
    parentEnrollmentRecords?: () => Promise<{ records: Array<{ id: string; fields?: Record<string, unknown> }>; complete?: boolean } | Array<{ id: string; fields?: Record<string, unknown> }>>;
    studentsByIdsForPick?: (ids: string[]) => Promise<Array<{ id: string; fields?: Record<string, unknown> }>>;
  };
  q: string;
  all?: boolean;
  today: string;
  enabled?: boolean;
  log?: (msg: string) => void;
}): Promise<Array<{ id: string; name: string; photo: string | null; active: boolean; detail: string | null; parentEnrollment?: boolean }>>;
