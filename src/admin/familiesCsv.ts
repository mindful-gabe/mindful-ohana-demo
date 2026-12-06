import { toCsv } from '../domain/officePrint';
import { memberSinceLine } from '../domain/tenure';
import {
  familyIssues,
  type FamiliesDirectoryReport,
  type FamilyHousehold,
} from './familiesDirectoryTypes';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function formatMemberships(family: FamilyHousehold): { plans: string; monthlyTotal: string } {
  if (!family.memberships.length) return { plans: '', monthlyTotal: '' };
  const plans = family.memberships
    .map((m) => {
      const rate = m.monthlyRate !== null ? dollars.format(m.monthlyRate) : 'Rate not recorded';
      return `${m.name} (${[m.status, rate, m.billingSystem].filter(Boolean).join(' · ')})`;
    })
    .join('; ');
  const activeCents = family.memberships.reduce(
    (sum, m) => (m.active && m.monthlyRate !== null ? sum + Math.round(m.monthlyRate * 100) : sum),
    0,
  );
  const hasActiveRate = family.memberships.some((m) => m.active && m.monthlyRate !== null);
  return { plans, monthlyTotal: hasActiveRate ? dollars.format(activeCents / 100) : '' };
}

/**
 * One CSV row per family/guardian (families without a linked guardian still get a row).
 * Uses the shared BOM/CRLF/formula-neutralization helper (`toCsv`).
 * Staff is exported in a trailing section unaffected by family filters, matching ContactsDirectory.
 */
export function familiesCsv(report: FamiliesDirectoryReport, families: FamilyHousehold[]): string {
  return toCsv([
    [
      'Section',
      'Family',
      'Children count',
      'Students (rank & tenure)',
      'Classes',
      'Guardian',
      'Relationship',
      'Phone',
      'Email',
      'Memberships',
      'Active monthly total',
      'Issues',
      'Other families sharing phone',
    ],
    ...families.flatMap((family) => {
      const studentsText = family.students
        .map((s) => {
          const tenure = memberSinceLine(s.startedOn, report.asOf);
          const meta = [s.rank, tenure].filter(Boolean).join(' · ');
          return meta ? `${s.studentName} (${meta})` : s.studentName;
        })
        .join('; ');
      const classesText = family.students
        .map((s) => {
          const cls = s.classes
            .map((c) => `${[c.day, c.time, c.name].filter(Boolean).join(' · ')} (${c.contactStatus})`)
            .join(', ');
          return family.students.length > 1 ? `${s.firstName || s.studentName}: ${cls}` : cls;
        })
        .join('; ');
      const { plans, monthlyTotal } = formatMemberships(family);
      const issues = familyIssues(family.flags).join('; ');
      const guardians = family.guardians.length ? family.guardians : [null];
      return guardians.map((guardian) => [
        'Families',
        family.label,
        family.students.length,
        studentsText,
        classesText,
        guardian?.name ?? '',
        guardian?.relationships.join(', ') ?? '',
        guardian?.phone ?? '',
        guardian?.email ?? '',
        plans,
        monthlyTotal,
        issues,
        family.flags.duplicatePhoneFamilies,
      ]);
    }),
    ...report.staff.map((entry) => [
      'Staff',
      entry.name,
      '',
      '',
      '',
      '',
      entry.role,
      '',
      '',
      '',
      '',
      '',
      '',
    ]),
  ]);
}
