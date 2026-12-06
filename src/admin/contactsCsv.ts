import { toCsv } from '../domain/officePrint';
import { contactIssues, type ContactRow, type ContactsDirectoryReport } from './contactsDirectoryTypes';

// One CSV row per student/guardian; students with no guardian still get a row.
// Staff is a separate section, unaffected by student filters, matching the screen.
export function contactsCsv(report: ContactsDirectoryReport, rows: ContactRow[]): string {
  return toCsv([
    ['Section', 'Student / staff', 'Classes (day, time, name)', 'Status / role', 'Guardian', 'Relationship', 'Phone', 'Email',
      'Preferred contact', 'Emergency contact', 'Missing information', 'Other families sharing phone'],
    ...rows.flatMap((row) => (row.guardians.length ? row.guardians : [null]).map((guardian) => [
      'Students', row.studentName, row.classes.map((entry) => [entry.day, entry.time, entry.name].filter(Boolean).join(' · ')).join('; '),
      [...new Set(row.classes.map((entry) => entry.contactStatus))].join('; '), guardian?.name ?? '', guardian?.relationship ?? '',
      guardian?.phone ?? '', guardian?.email ?? '', guardian?.preferredContact ?? '',
      row.emergencyContact ? [row.emergencyContact.name, row.emergencyContact.phone, row.emergencyContact.email].filter(Boolean).join('; ') : '',
      contactIssues(row).join('; '), row.flags.duplicatePhoneFamilies,
    ])),
    ...report.staff.map((entry) => ['Staff', entry.name, '', entry.role, '', '', '', '', '', '', '', '']),
  ]);
}
