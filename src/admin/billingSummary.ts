import type { AdminBilling, AdminMembership } from './types';

interface BillingTotals {
  memberships: number;
  monthlyCents: number;
  missingRates: number;
  withoutCoverage: number;
}

interface BillingSystemTotals extends BillingTotals {
  name: string;
}

interface BillingOverviewData extends BillingTotals {
  studentsWithActiveMemberships: number;
  /** Gabe 23 Nov 2026: active students (Students."enrolled?" = yes); null when the server does not send it. */
  activeStudents: number | null;
  /** Active students with no active membership linked to them. */
  activeStudentsWithoutMembership: number | null;
  /** Gemini H3 (v1.14.43): enrolled students WITH an active membership (enrolled = with + without, always). */
  enrolledWithActiveMembership: number | null;
  /** Students on an active membership whose enrolled? is not yes (counted in studentsWithActiveMemberships). */
  notEnrolledWithActiveMembership: number | null;
  /** Active memberships linked to two or more students (family plans). */
  sharedMemberships: number;
  systems: BillingSystemTotals[];
}

function emptyTotals(): BillingTotals {
  return { memberships: 0, monthlyCents: 0, missingRates: 0, withoutCoverage: 0 };
}

const isActiveStatus = (status: string | null | undefined) => /^active$/i.test(status?.trim() ?? '');

/**
 * Gabe 23 Nov 2026 ("billing by student should only have active students"): an active student is one whose Students
 * "enrolled?" is yes (the Students list's default), plus anyone still on an active membership so a billing problem never
 * hides. Older servers send no enrolled flag: then every student shows, as before.
 */
export function isActiveBillingStudent(student: AdminBilling['students'][number]): boolean {
  if (student.enrolled === undefined) return true;
  return student.enrolled || (student.memberships ?? []).some(({ status }) => isActiveStatus(status));
}

export function activeBillingMemberships({ students }: AdminBilling) {
  // Null memberships mean Airtable billing data is unavailable for this base.
  if (!students.length || students.some((student) => student.memberships === null)) return null;

  const memberships = new Map<string, {
    membership: AdminMembership; studentNames: Map<string, string>; classNames: Set<string>;
  }>();
  let studentsWithActiveMemberships = 0;
  for (const student of students) {
    const active = (student.memberships ?? []).filter(({ status }) => isActiveStatus(status));
    if (active.length) studentsWithActiveMemberships += 1;
    for (const membership of active) {
      const group = memberships.get(membership.id) ?? { membership, studentNames: new Map(), classNames: new Set() };
      group.studentNames.set(student.id, student.name);
      for (const enrollment of membership.enrollments) group.classNames.add(enrollment.className);
      memberships.set(membership.id, group);
    }
  }
  return { memberships: [...memberships.values()], studentsWithActiveMemberships };
}

export function billingSystemName({ billingSystem }: Pick<AdminMembership, 'billingSystem'>) {
  return billingSystem?.trim() || 'Not recorded';
}

export function summarizeBilling(billing: AdminBilling): BillingOverviewData | null {
  const active = activeBillingMemberships(billing);
  if (!active) return null;
  const { memberships, studentsWithActiveMemberships } = active;
  const systems = new Map<string, BillingSystemTotals>();
  const totals = emptyTotals();
  for (const { membership, classNames } of memberships) {
    const system = billingSystemName(membership);
    const rate = membership.monthlyRate;
    const systemKey = system.toLowerCase();
    const group = systems.get(systemKey) ?? { name: system, ...emptyTotals() };
    const cents = rate !== null && Number.isFinite(rate) ? Math.round(rate * 100) : null;

    for (const entry of [totals, group]) {
      entry.memberships += 1;
      if (cents === null) entry.missingRates += 1;
      else entry.monthlyCents += cents;
      if (!classNames.size) entry.withoutCoverage += 1;
    }
    systems.set(systemKey, group);
  }

  const known = billing.students.some((student) => typeof student.enrolled === 'boolean');
  const enrolled = known ? billing.students.filter((student) => student.enrolled === true) : [];
  const activeStudents = known ? enrolled.length : null;
  const activeStudentsWithoutMembership = known
    ? enrolled.filter((student) => !(student.memberships ?? []).some(({ status }) => isActiveStatus(status))).length
    : null;
  const enrolledWithActiveMembership = activeStudents !== null && activeStudentsWithoutMembership !== null ? activeStudents - activeStudentsWithoutMembership : null;
  const notEnrolledWithActiveMembership = enrolledWithActiveMembership !== null ? studentsWithActiveMemberships - enrolledWithActiveMembership : null;
  const sharedMemberships = memberships.filter(({ studentNames }) => studentNames.size > 1).length;
  return {
    ...totals,
    studentsWithActiveMemberships,
    activeStudents,
    activeStudentsWithoutMembership,
    enrolledWithActiveMembership,
    notEnrolledWithActiveMembership,
    sharedMemberships,
    systems: [...systems.values()].sort((a, b) => b.memberships - a.memberships || a.name.localeCompare(b.name)),
  };
}
