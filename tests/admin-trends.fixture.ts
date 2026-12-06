// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, F, SF } from '../server/mapping.mjs';
import { buildAttendanceTrends } from '../netlify/admin/attendanceTrends';
export const trendIds = { student: 'rec' + 's'.repeat(14), classId: 'rec' + 'c'.repeat(14), enrollment: 'rec' + 'e'.repeat(14) };
export const trendToday = '2026-11-22';
export function trendAttendance(date: string, present = false, detail = 'Regular', extra: Record<string, unknown> = {}) {
  return { id: `row-${date}-${detail}`, fields: {
    [F.date]: date, [F.student]: [trendIds.student], [F.classLink]: [trendIds.classId],
    [F.enrollment]: [trendIds.enrollment], [F.present]: present, [F.detail]: detail, ...extra,
  } };
}
export function trendInput() {
  return {
    today: trendToday, fields: F,
    classes: [{ id: trendIds.classId, fields: { [CLS.name]: 'ID_01 - Mon 4pm - Sample class', [CLS.day]: 'Monday', [CLS.active]: 'Active: Current' } }],
    enrollments: [{ id: trendIds.enrollment, fields: {
      fldDemoTYEQJkdOCx: [trendIds.student], [ENR.classLink]: [trendIds.classId], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2026-01-01',
    } }],
    students: [{ id: trendIds.student, fields: { [SF.name]: 'Sample Learner' } }],
    current: [trendAttendance('2026-09-28', true), trendAttendance('2026-10-05', true),
      trendAttendance('2026-10-12', true), trendAttendance('2026-10-19', true),
      trendAttendance('2026-10-26', true), trendAttendance('2026-11-02'), trendAttendance('2026-11-09'), trendAttendance('2026-11-16')],
  };
}
export function trendReport() { return buildAttendanceTrends(trendInput()); }
