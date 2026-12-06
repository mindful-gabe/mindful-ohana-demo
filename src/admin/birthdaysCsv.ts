import { toCsv } from '../domain/officePrint';
import type { BirthdaysReport } from './birthdaysTypes';

export function birthdaysCsv(report: BirthdaysReport, dates = report.dates): string {
  const safe = (value: unknown) => typeof value === 'string' && /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
  return toCsv([
    ['As of', 'Birthday month-day', 'Student', 'Turning age', 'Days until', 'Today', 'This week', 'Classes (day / time / name)'],
    ...dates.flatMap((group) => group.students.map((row) => [report.asOf, row.birthdayMonthDay,
      row.studentName, row.turningAge, row.daysUntil, group.today ? 'Yes' : 'No', group.thisWeek ? 'Yes' : 'No',
      row.classes.map((cls) => `${cls.day || 'Day not recorded'} / ${cls.time || 'Time not recorded'} / ${cls.name}`).join('; ')])),
  ].map((row) => row.map(safe)));
}
