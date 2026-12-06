import { compareScheduledClasses } from './adminClassSchedule';
import type { DirectoryStaff } from './contactsDirectoryTypes';

/**
 * Current-family enrollment statuses. Wider than the Contacts directory's list: a student who is Reducing Soon is still
 * enrolled. Paused enrollments (spot held or released) are not listed; their inclusion is undecided, pending DSB/Gabe.
 */
export const familyStatuses = ['Active', 'Switching soon', 'Cancelling soon', 'Reducing soon', 'Trial'] as const;
export type FamilyStatus = typeof familyStatuses[number];

export interface FamilyStudentClass {
  id: string;
  name: string;
  day: string;
  time: string;
  code: string | null;
  status: string;
  dayOfWeek: string;
  enrollmentId: string;
  contactStatus: FamilyStatus;
}

export interface FamilyStudent {
  studentId: string;
  studentName: string;
  firstName: string;
  lastName: string;
  photo: string | null;
  rank: string | null;
  age: number | null;
  /** Earliest enrollment first_day_of_class (YYYY-MM-DD), used for "Member since YYYY (N yrs, M mos)". */
  startedOn: string | null;
  classes: FamilyStudentClass[];
  guardianIds: string[];
}

export interface FamilyGuardian {
  id: string;
  name: string;
  relationships: string[];
  phone: string | null;
  email: string | null;
  missingPhone: boolean;
  missingEmail: boolean;
}

export interface FamilyMembershipSummary {
  id: string;
  name: string;
  status: string | null;
  monthlyRate: number | null;
  billingSystem: string | null;
  active: boolean;
  coveredStudentIds: string[];
}

export interface FamilyFlags {
  noGuardian: boolean;
  missingPhone: boolean;
  missingEmail: boolean;
  duplicatePhoneFamilies: number;
}

export interface FamilyHousehold {
  id: string;
  label: string;
  sortKey: string;
  students: FamilyStudent[];
  guardians: FamilyGuardian[];
  memberships: FamilyMembershipSummary[];
  flags: FamilyFlags;
}

export interface FamiliesDirectoryTotals {
  families: number;
  multiChildFamilies: number;
  students: number;
  guardians: number;
  familiesWithIssues: number;
  activeMonthlyTotalCents: number | null;
}

export interface FamiliesDirectoryReport {
  asOf: string;
  families: FamilyHousehold[];
  staff: DirectoryStaff[];
  membershipsAvailable: boolean;
  totals: FamiliesDirectoryTotals;
}

export type FamilyQuickView = 'all' | 'multi-child' | 'issues';

export interface FamiliesFilters {
  query: string;
  day: string;
  classId: string;
  status: '' | FamilyStatus;
  view: FamilyQuickView;
  includeTrials: boolean;
}

export function normalizeFamilySearch(raw: string): string {
  return raw.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

export function normalizePhoneDigits(raw: string | null | undefined): string {
  const digits = (raw ?? '').replace(/\D/g, '');
  return digits.length === 11 && digits[0] === '1' ? digits.slice(1) : digits;
}

export function familyIssues(flags: FamilyFlags): string[] {
  return [
    flags.noGuardian ? 'No guardian linked' : '',
    flags.missingPhone ? 'Guardian missing phone' : '',
    flags.missingEmail ? 'Guardian missing email' : '',
    flags.duplicatePhoneFamilies
      ? `Phone shared with ${flags.duplicatePhoneFamilies} other ${flags.duplicatePhoneFamilies === 1 ? 'family' : 'families'}`
      : '',
  ].filter(Boolean);
}

export function familyMatchesQuery(family: FamilyHousehold, query: string): boolean {
  const cleaned = normalizeFamilySearch(query);
  if (!cleaned) return true;
  const queryDigits = cleaned.replace(/\D/g, '');
  const tokens = cleaned.split(/\s+/).filter(Boolean);

  const searchableParts: string[] = [family.label];
  for (const s of family.students) {
    searchableParts.push(s.studentName, s.firstName, s.lastName);
    if (s.rank) searchableParts.push(s.rank);
    for (const c of s.classes) searchableParts.push(c.name, c.day);
  }
  for (const g of family.guardians) {
    searchableParts.push(g.name, ...g.relationships);
    if (g.email) searchableParts.push(g.email);
    if (g.phone) searchableParts.push(g.phone);
  }
  const haystack = normalizeFamilySearch(searchableParts.join(' '));
  if (tokens.every((token) => haystack.includes(token))) return true;

  // Also match normalized phone digits (e.g. "8085550101" or "555-0101")
  if (queryDigits.length >= 3) {
    const normalizedQueryDigits = queryDigits.length === 11 && queryDigits[0] === '1' ? queryDigits.slice(1) : queryDigits;
    for (const g of family.guardians) {
      const phoneDigits = normalizePhoneDigits(g.phone);
      if (phoneDigits && phoneDigits.includes(normalizedQueryDigits)) return true;
    }
  }
  return false;
}

export function filterFamilies(families: FamilyHousehold[], filters: FamiliesFilters): FamilyHousehold[] {
  const out: FamilyHousehold[] = [];
  for (const family of families) {
    if (filters.view === 'multi-child' && family.students.length < 2) continue;
    if (filters.view === 'issues' && familyIssues(family.flags).length === 0) continue;

    // Filter each student's classes by day / class / status / includeTrials.
    const hasClassFilter = Boolean(filters.day || filters.classId || filters.status || !filters.includeTrials);
    const matchingStudents = hasClassFilter
      ? family.students.filter((student) =>
          student.classes.some(
            (cls) =>
              (filters.includeTrials || cls.contactStatus !== 'Trial') &&
              (!filters.day || cls.day === filters.day) &&
              (!filters.classId || cls.id === filters.classId) &&
              (!filters.status || cls.contactStatus === filters.status),
          ),
        )
      : family.students;

    if (!matchingStudents.length) continue;
    if (!familyMatchesQuery(family, filters.query)) continue;

    // Keep all siblings visible in a matching household so family context is never broken,
    // while keeping each student's classes sorted consistently.
    const students = family.students.map((student) => ({
      ...student,
      classes: [...student.classes]
        .filter((cls) => filters.includeTrials || cls.contactStatus !== 'Trial')
        .sort(compareScheduledClasses),
    })).filter((student) => student.classes.length > 0);

    if (!students.length) continue;
    out.push({ ...family, students });
  }
  return out;
}

export function collectFamilyClassOptions(families: FamilyHousehold[]): [string, string][] {
  const byId = new Map<string, string>();
  for (const family of families) {
    for (const student of family.students) {
      for (const cls of student.classes) {
        if (!byId.has(cls.id)) byId.set(cls.id, cls.name);
      }
    }
  }
  return [...byId.entries()].sort((a, b) => a[1].localeCompare(b[1]));
}
