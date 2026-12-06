import { toCsv } from '../domain/officePrint';
import type { AttendanceTrendsReport, EnrollmentTrend } from './attendanceTrendsTypes';

export function attendanceTrendsCsv(report: AttendanceTrendsReport, rows: EnrollmentTrend[], byStudent = false) {
  const visible = new Set(rows.map((row) => row.studentId));
  const exportRows = byStudent ? report.students.filter((row) => visible.has(row.studentId))
    .sort((a, b) => (b.drop ?? -Infinity) - (a.drop ?? -Infinity) || a.studentName.localeCompare(b.studentName))
    .map((row) => ({ ...row, className: 'All active enrollments', day: '',
      falling: row.fallingClasses.map((item) => `${item.className} (${item.drop} points)`).join('; ') }))
    : rows.map((row) => ({ ...row, falling: '' }));
  return toCsv([
    ['As of', 'Student', 'Class', 'Day', 'Previous from', 'Previous to', 'Previous scheduled', 'Previous attended',
      'Previous rate (%)', 'Recent from', 'Recent to', 'Recent scheduled', 'Recent attended', 'Recent rate (%)',
      'Drop (percentage points)', 'Current absence streak', 'Last attended', 'Days since last attended', 'Classes with falling rates'],
    ...exportRows.map((row) => [report.asOf, row.studentName, row.className, row.day,
      row.previous.from, row.previous.to, row.previous.scheduled, row.previous.attended, row.previous.rate ?? 'No scheduled sessions',
      row.recent.from, row.recent.to, row.recent.scheduled, row.recent.attended, row.recent.rate ?? 'No scheduled sessions',
      row.drop ?? '', row.absenceStreak, row.lastAttended ?? 'No recorded attendance', row.daysSinceLastAttended ?? '', row.falling]),
  ]);
}
