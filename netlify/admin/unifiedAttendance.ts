// @ts-expect-error existing server mappings are plain JavaScript
import { HIST, ROW_TAG_FIELDS, detailKind, isRecId, linkIds } from '../../server/mapping.mjs';
import type { ReportMark } from '../../src/admin/reportTypes';
import type { AdminStudentHistory, HistorySession } from '../../src/admin/studentHistoryTypes';
import type { AdminEnrollment } from '../../src/admin/types';

// @ts-expect-error existing schema module is plain JavaScript
import { HISTORY_DATA_FIELDS } from './dataViewFields.mjs';

export const {
  class: ARCHIVE_CLASS, detail: ARCHIVE_DETAIL, role: ARCHIVE_ROLE, enrollment: ARCHIVE_ENROLLMENT, credit: ARCHIVE_CREDIT,
} = HISTORY_DATA_FIELDS;

export const archiveReportFields = [HIST.date, HIST.student, HIST.code, ARCHIVE_CLASS, ARCHIVE_DETAIL, ARCHIVE_ROLE];
export const archiveHistoryFields = [...archiveReportFields, ARCHIVE_ENROLLMENT, ARCHIVE_CREDIT];

const attendedCodes = new Set([
  'present', 'p', 'p - present', 'pp - presumed present', 'at', 'at - attended trial',
  'at (minis class)', 'amu', 'amu - att. make-up', 'p (amu)', 'p (es)', 'drop in',
]);
const absentCodes = new Set(['absent', 'a', 'a - absent', 'n', 'n - not present']);
const priority: Record<ReportMark, number> = { unmarked: 0, absent: 1, present: 2 };

type Fields = Record<string, unknown>;
export type AttendanceRecord = { fields?: Fields };
export type CurrentFields = Record<'date' | 'student' | 'classLink' | 'detail' | 'present' | 'absent', string>;
type HistoryFields = CurrentFields & { enrollment: string };
type EnrollmentLink = { enrollmentId: string | null; inferred?: boolean; ambiguous?: boolean; fuzzy?: boolean };

interface SessionCandidate {
  date: string;
  classId: string | null;
  mark: ReportMark;
  kind: HistorySession['kind'];
  enrollmentId: string | null;
  source: 'current' | 'historical';
}

interface UnifiedSession extends Omit<SessionCandidate, 'source'> {
  source: HistorySession['source'];
  inferred?: boolean;
}

export function fieldText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && 'name' in value) return fieldText(value.name);
  return '';
}

export function rowDate(value: unknown): string | null {
  const date = fieldText(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date ? date : null;
}

export function firstLink(value: unknown): string | null {
  return (linkIds(value) as string[]).find(isRecId) ?? null;
}

export function betterMark(a: ReportMark, b: ReportMark): ReportMark {
  return priority[b] > priority[a] ? b : a;
}

export function currentMark(row: Fields, fields: CurrentFields): ReportMark {
  return row[fields.present] === true ? 'present' : row[fields.absent] === true ? 'absent' : 'unmarked';
}

export function archiveMark(code: string): ReportMark {
  return attendedCodes.has(code) ? 'present' : absentCodes.has(code) ? 'absent' : 'unmarked';
}

export function archiveStudentKind(row: Fields, code: string) {
  if (code === 'credit' || /^(ap\b|assisting\b)/i.test(code) || /coach|assist|staff/i.test(fieldText(row[ARCHIVE_ROLE]))) return null;
  return attendanceKind(row[ARCHIVE_DETAIL], code);
}

export function attendanceKind(detailValue: unknown, code = ''): HistorySession['kind'] | null {
  const detail = fieldText(detailValue);
  const kind = detailKind(detail);
  if (kind !== 'regular' && kind !== 'makeup') return null;
  if (/^(at\b|attended trial\b)/i.test(code) || (/trial/i.test(detail) && !/make\s?up/i.test(detail))) return 'trial';
  if (kind === 'makeup' || /^(amu\b|p \(amu\)|drop in)/i.test(code) || /^makeup or trial\?|^unknown \(/i.test(detail)) return 'makeup';
  return 'regular';
}

function enrollmentOrder(a: AdminEnrollment, b: AdminEnrollment) {
  return (b.firstDay ?? '').localeCompare(a.firstDay ?? '') || a.id.localeCompare(b.id);
}

export function inferEnrollment(session: Pick<SessionCandidate, 'date' | 'classId' | 'kind'>, enrollments: AdminEnrollment[]): EnrollmentLink {
  if (!session.classId) return { enrollmentId: null };
  const possible = enrollments.filter(({ classId }) => classId === session.classId);
  const within = possible.filter(({ firstDay, lastDay }) =>
    (!firstDay || firstDay <= session.date) && (!lastDay || session.date <= lastDay)).sort(enrollmentOrder);
  if (within.length) return { enrollmentId: within[0].id, inferred: true, ambiguous: within.length > 1 };
  if (session.kind !== 'regular') return { enrollmentId: null };

  const time = Date.parse(session.date);
  const nearest = possible.map((enrollment) => {
    const first = enrollment.firstDay ? Math.abs(time - Date.parse(enrollment.firstDay)) : Infinity;
    const last = enrollment.lastDay ? Math.abs(time - Date.parse(enrollment.lastDay)) : Infinity;
    return { enrollment, days: Math.min(first, last) / 86_400_000 };
  }).filter(({ days }) => days <= 31)
    .sort((a, b) => a.days - b.days || enrollmentOrder(a.enrollment, b.enrollment))[0];
  return nearest ? { enrollmentId: nearest.enrollment.id, inferred: true, fuzzy: true } : { enrollmentId: null };
}

const tagField = ROW_TAG_FIELDS.appDemohSDeqkOvhL.flag;
export function studentAttendanceCandidates({ studentId, current, archive, fields, today }: {
  studentId: string;
  current: AttendanceRecord[];
  archive: AttendanceRecord[];
  fields: HistoryFields;
  today: string;
}) {
  const rows: SessionCandidate[] = [];
  const enrollmentIds = new Set<string>();
  const credits: AdminStudentHistory['credits'] = [];
  for (const { fields: record = {} } of current) {
    if (record[tagField] === true || !linkIds(record[fields.student]).includes(studentId)) continue;
    const enrollmentId = firstLink(record[fields.enrollment]);
    if (enrollmentId) enrollmentIds.add(enrollmentId);
    const date = rowDate(record[fields.date]);
    const kind = attendanceKind(record[fields.detail]);
    if (!date || date > today || !kind) continue;
    rows.push({ date, kind, mark: currentMark(record, fields), source: 'current',
      classId: firstLink(record[fields.classLink]), enrollmentId });
  }
  let missingHistoricalDate = 0;
  for (const { fields: record = {} } of archive) {
    if (!linkIds(record[HIST.student]).includes(studentId)) continue;
    const enrollmentId = firstLink(record[ARCHIVE_ENROLLMENT]);
    if (enrollmentId) enrollmentIds.add(enrollmentId);
    const date = rowDate(record[HIST.date]);
    if (!date) {
      missingHistoricalDate += 1;
      continue;
    }
    if (date > today) continue;
    const code = fieldText(record[HIST.code]).toLowerCase();
    if (code === 'credit') {
      const count = Number(record[ARCHIVE_CREDIT]);
      credits.push({ date, credits: Number.isFinite(count) ? count : 0 });
      continue;
    }
    const kind = archiveStudentKind(record, code);
    if (!kind) continue;
    rows.push({ date, kind, mark: archiveMark(code), source: 'historical',
      classId: firstLink(record[ARCHIVE_CLASS]), enrollmentId });
  }
  if (process.env.NODE_ENV === 'development' && missingHistoricalDate) {
    console.debug('Admin historical attendance with missing or invalid dates', { count: missingHistoricalDate });
  }
  return { rows, enrollmentIds, credits: credits.sort((a, b) => b.date.localeCompare(a.date)) };
}

export function buildStudentHistory(rows: SessionCandidate[], credits: AdminStudentHistory['credits'],
  enrollments: AdminEnrollment[], className: (id: string | null) => string): AdminStudentHistory {
  const byDateClass = new Map<string, { current?: SessionCandidate; historical?: SessionCandidate }>();
  for (const row of rows) {
    const key = `${row.classId ?? ''}|${row.date}`;
    const entry = byDateClass.get(key) ?? {};
    const previous = entry[row.source];
    entry[row.source] = previous
      ? { ...previous, mark: betterMark(previous.mark, row.mark), enrollmentId: previous.enrollmentId ?? row.enrollmentId }
      : row;
    byDateClass.set(key, entry);
  }

  const validEnrollments = new Set(enrollments.map(({ id }) => id));
  const unified: UnifiedSession[] = [];
  const inferenceCounts = { ambiguous: 0, fuzzy: 0 };
  for (const { current, historical } of byDateClass.values()) {
    const row = current ?? historical;
    if (!row) continue;
    const explicit = [current?.enrollmentId, historical?.enrollmentId].find((id) => id && validEnrollments.has(id));
    const link: EnrollmentLink = explicit ? { enrollmentId: explicit } : inferEnrollment(row, enrollments);
    if (link.ambiguous) inferenceCounts.ambiguous += 1;
    if (link.fuzzy) inferenceCounts.fuzzy += 1;
    unified.push({
      ...row,
      mark: current && historical ? betterMark(current.mark, historical.mark) : row.mark,
      source: current && historical ? 'both' : row.source,
      enrollmentId: link.enrollmentId,
      inferred: link.inferred || undefined,
    });
  }
  if (process.env.NODE_ENV === 'development' && (inferenceCounts.ambiguous || inferenceCounts.fuzzy)) {
    console.debug('Admin attendance inferred links', inferenceCounts);
  }
  unified.sort((a, b) => b.date.localeCompare(a.date) || className(a.classId).localeCompare(className(b.classId)));
  const attended = unified.filter(({ mark }) => mark === 'present');
  const byClass = new Map<string | null, AdminStudentHistory['byClass'][number]>();
  const unassigned = new Map<string | null, AdminStudentHistory['unassigned'][number]>();
  const byEnrollment = new Map<string, HistorySession[]>();
  for (const { classId, enrollmentId, ...session } of unified) {
    if (enrollmentId) {
      const sessions = byEnrollment.get(enrollmentId) ?? [];
      sessions.push(session);
      byEnrollment.set(enrollmentId, sessions);
    }
    if (session.mark !== 'present') continue;
    const hit = byClass.get(classId) ?? { classId, className: className(classId), attended: 0, first: null, last: session.date };
    hit.attended += 1;
    hit.first = session.date;
    byClass.set(classId, hit);
    if (!enrollmentId) {
      const entry = unassigned.get(classId) ?? { classId, className: className(classId), sessions: [] };
      entry.sessions.push(session);
      unassigned.set(classId, entry);
    }
  }

  return {
    credits,
    totals: {
      attended: attended.length,
      absent: unified.filter(({ mark }) => mark === 'absent').length,
      unmarked: unified.filter(({ mark }) => mark === 'unmarked').length,
      makeups: attended.filter(({ kind }) => kind === 'makeup').length,
      trials: attended.filter(({ kind }) => kind === 'trial').length,
      firstAttended: attended[attended.length - 1]?.date ?? null, lastAttended: attended[0]?.date ?? null, classesEver: byClass.size,
    },
    byClass: [...byClass.values()].sort((a, b) => a.className.localeCompare(b.className)),
    unassigned: [...unassigned.values()].sort((a, b) => a.className.localeCompare(b.className)),
    byEnrollment: [...enrollments].sort(enrollmentOrder).map(({ id, className, status, firstDay, lastDay }) => {
      const sessions = byEnrollment.get(id) ?? [];
      const present = sessions.filter(({ mark }) => mark === 'present');
      return {
        enrollmentId: id, className, status, firstDay, lastDay, attended: present.length, first: present[present.length - 1]?.date ?? null,
        last: present[0]?.date ?? null, unmarked: sessions.filter(({ mark }) => mark === 'unmarked').length,
        absent: sessions.filter(({ mark }) => mark === 'absent').length, sessions,
      };
    }),
    sessions: attended.map(({ date, classId, enrollmentId }) => ({
      date, classId, className: className(classId), enrollmentIds: enrollmentId ? [enrollmentId] : [],
    })),
  };
}
