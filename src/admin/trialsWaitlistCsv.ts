import { toCsv } from '../domain/officePrint';
import type { TrialsWaitlistReport, TrialWaitlistClass } from './trialsWaitlistTypes';

export function trialsWaitlistCsv(report: TrialsWaitlistReport, classes = report.classes): string {
  // Same visible class groups and enrollment filters as the screen, including empty classes.
  const cells = (cls: TrialWaitlistClass) => [report.asOf, cls.name, cls.day, cls.time,
    cls.capacity, cls.filled, cls.available, cls.readyToOffer ? 'Yes' : 'No'];
  const safe = (value: unknown) => typeof value === 'string' && /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
  return toCsv([
    ['As of', 'Class', 'Day', 'Time', 'Capacity', 'Filled', 'Available', 'Ready to offer',
      'Student', 'Status', 'Airtable status', 'Start date', 'Created date', 'Waiting since', 'Days waiting', 'Age', 'Birth year-month'],
    ...classes.flatMap((cls) => cls.enrollments.length ? cls.enrollments.map((row) => [...cells(cls), row.studentName,
      row.status, row.enrollmentStatus, row.startDate, row.createdDate, row.waitingSince, row.daysWaiting, row.age, row.birthMonth])
      : [[...cells(cls), '', '', '', '', '', '', '', '', '']]),
  ].map((row) => row.map(safe)));
}
