// @ts-expect-error existing server module is plain JavaScript
import { HIST, isRecId, linkIds } from '../../server/mapping.mjs';
import type { AttendanceReport, AttendanceReportRow, ReportMark } from '../../src/admin/reportTypes';
import {
  ARCHIVE_CLASS, archiveMark, archiveStudentKind, attendanceKind, betterMark, currentMark, fieldText, firstLink, rowDate,
  type AttendanceRecord, type CurrentFields,
} from './unifiedAttendance';

type PendingRow = Omit<AttendanceReportRow, 'studentName' | 'sessions'> & {
  sessions: Map<string, ReportMark>;
};

export async function buildAttendanceReport({
  from, to, current, archive, fields, className, studentNames,
}: {
  from: string;
  to: string;
  current: AttendanceRecord[];
  archive: AttendanceRecord[];
  fields: CurrentFields;
  className: (id: string | null) => string;
  studentNames: (ids: string[]) => Promise<Map<string, string>>;
}): Promise<AttendanceReport> {
  const rows = new Map<string, PendingRow>();
  function add(dateField: unknown, students: unknown, classes: unknown, mark: ReportMark) {
    const date = rowDate(dateField);
    if (!date || date < from || date > to) return;
    const classId = firstLink(classes);

    for (const studentId of linkIds(students) as string[]) {
      if (!isRecId(studentId)) continue;
      const key = `${studentId}:${classId ?? ''}`;
      const row = rows.get(key) ?? {
        studentId, classId, className: className(classId), present: 0, absent: 0, unmarked: 0,
        sessions: new Map<string, ReportMark>(),
      };
      const previous = row.sessions.get(date);
      // One student/class/day. Prefer a recorded mark and preserve evidence of attendance.
      if (!previous || mark !== previous && betterMark(previous, mark) === mark) {
        if (previous) row[previous] -= 1;
        row[mark] += 1;
        row.sessions.set(date, mark);
      }
      rows.set(key, row);
    }
  }

  for (const { fields: record = {} } of current) {
    if (!attendanceKind(record[fields.detail])) continue;
    const mark = currentMark(record, fields);
    add(record[fields.date], record[fields.student], record[fields.classLink], mark);
  }

  for (const { fields: record = {} } of archive) {
    const code = fieldText(record[HIST.code]).toLowerCase();
    if (!archiveStudentKind(record, code)) continue;
    const mark = archiveMark(code);
    add(record[HIST.date], record[HIST.student], record[ARCHIVE_CLASS], mark);
  }

  const ids = [...new Set([...rows.values()].map((row) => row.studentId))];
  const names = ids.length ? await studentNames(ids) : new Map<string, string>();
  return {
    from, to,
    rows: [...rows.values()].map(({ sessions, ...row }) => ({
      ...row, studentName: names.get(row.studentId) ?? 'Unnamed student',
      sessions: [...sessions].sort(([a], [b]) => b.localeCompare(a)).map(([date, mark]) => ({ date, mark })),
    })).sort((a, b) => a.studentName.localeCompare(b.studentName) ||
      a.className.localeCompare(b.className) || a.studentId.localeCompare(b.studentId)),
  };
}
