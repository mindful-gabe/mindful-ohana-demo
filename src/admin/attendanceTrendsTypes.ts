export interface TrendWindow {
  from: string;
  to: string;
  scheduled: number;
  attended: number;
  rate: number | null;
}
export interface TrendMetrics {
  recent: TrendWindow;
  previous: TrendWindow;
  drop: number | null;
  absenceStreak: number;
  lastAttended: string | null;
  daysSinceLastAttended: number | null;
}
export interface EnrollmentTrend extends TrendMetrics {
  enrollmentId: string;
  studentId: string;
  studentName: string;
  classId: string;
  className: string;
  day: string;
}
export interface StudentTrend extends TrendMetrics {
  studentId: string;
  studentName: string;
  fallingClasses: { classId: string; className: string; drop: number }[];
}
export interface AttendanceTrendsReport {
  asOf: string;
  historyFrom: string;
  enrollments: EnrollmentTrend[];
  students: StudentTrend[];
}
export interface TrendFilters { classId: string; day: string; minimumDrop: number }
export function filterTrends(rows: EnrollmentTrend[], filters: TrendFilters) {
  return rows.filter((row) => (!filters.classId || row.classId === filters.classId) &&
    (!filters.day || row.day === filters.day) &&
    (filters.minimumDrop === 0 || row.drop !== null && row.drop >= filters.minimumDrop))
    .sort((a, b) => (b.drop ?? -Infinity) - (a.drop ?? -Infinity) ||
      a.studentName.localeCompare(b.studentName) || a.className.localeCompare(b.className) ||
      a.enrollmentId.localeCompare(b.enrollmentId));
}
