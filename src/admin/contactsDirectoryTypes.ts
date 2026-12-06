import { compareScheduledClasses } from './adminClassSchedule';

export const contactStatuses = ['Active', 'Switching soon', 'Cancelling soon', 'Trial'] as const;
export type ContactStatus = typeof contactStatuses[number];
export interface ContactClass {
  id: string; name: string; day: string; time: string; code: string | null;
  status: string; dayOfWeek: string; enrollmentId: string; contactStatus: ContactStatus;
}
export interface DirectoryGuardian {
  id: string; name: string; relationship: string | null; phone: string | null; email: string | null;
  preferredContact: string | null;
}
export interface ContactRow {
  studentId: string; studentName: string; classes: ContactClass[]; guardians: DirectoryGuardian[];
  emergencyContact: DirectoryGuardian | null;
  flags: { noGuardian: boolean; missingPhone: boolean; missingEmail: boolean; duplicatePhoneFamilies: number };
}
export interface DirectoryStaff { id: string; name: string; role: string }
export interface ContactsDirectoryReport {
  asOf: string; students: ContactRow[]; staff: DirectoryStaff[];
  availability: { emergencyContact: boolean; preferredContact: boolean };
}
export interface ContactsFilters { classId: string; day: string; status: string; missingOnly: boolean; includeTrials: boolean }
export function contactIssues(row: ContactRow): string[] {
  return [row.flags.noGuardian ? 'No guardian linked' : '', row.flags.missingPhone ? 'Guardian with no phone' : '',
    row.flags.missingEmail ? 'Guardian with no email' : '', row.flags.duplicatePhoneFamilies
      ? `Phone shared with ${row.flags.duplicatePhoneFamilies} other families` : ''].filter(Boolean);
}
export function filterContacts(rows: ContactRow[], filters: ContactsFilters): ContactRow[] {
  return rows.flatMap((row) => {
    const classes = row.classes.filter((entry) => (filters.includeTrials || entry.contactStatus !== 'Trial') &&
      (!filters.classId || entry.id === filters.classId) && (!filters.day || entry.day === filters.day) &&
      (!filters.status || entry.contactStatus === filters.status)).sort(compareScheduledClasses);
    return classes.length && (!filters.missingOnly || contactIssues(row).length) ? [{ ...row, classes }] : [];
  }).sort((a, b) => a.studentName.localeCompare(b.studentName) || a.studentId.localeCompare(b.studentId));
}
export function groupContacts(rows: ContactRow[]) {
  const groups = new Map<string, { class: ContactClass; students: ContactRow[] }>();
  for (const row of rows) {
    const entry = row.classes[0];
    if (!entry) continue;
    const group = groups.get(entry.id) ?? { class: entry, students: [] };
    group.students.push(row); groups.set(entry.id, group);
  }
  return [...groups.values()].sort((a, b) => compareScheduledClasses(a.class, b.class));
}
