export const MAX_REPORT_DAYS = 90;

const DAY_MS = 86_400_000;

function realDate(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : NaN;
}

export function validReportRange(from: string, to: string, today: string) {
  const days = (realDate(to) - realDate(from)) / DAY_MS + 1;
  return days >= 1 && days <= MAX_REPORT_DAYS && to <= today;
}

export type ReportMark = 'present' | 'absent' | 'unmarked';

export interface AttendanceReportRow {
  studentId: string;
  studentName: string;
  classId: string | null;
  className: string;
  present: number;
  absent: number;
  unmarked: number;
  sessions: { date: string; mark: ReportMark }[];
}

export interface AttendanceReport {
  from: string;
  to: string;
  rows: AttendanceReportRow[];
}
