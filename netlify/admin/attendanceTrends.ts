// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, hstTodayString, loadSecureConfig } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, HIST, SF, addDaysIso, classCodeOf, classInfoOf, classLabel, fieldsFor, isCurrentEnrollment, isRecId, isTaggedRow, linkIds, rateFor, rowKind, studentEvents, windowStartIso } from '../../server/mapping.mjs';
import { createAdminAirtable, createAdminHandler } from '../functions/admin-app';
// @ts-expect-error existing schema module is plain JavaScript
import { ENROLLMENT_DATA_FIELDS } from './dataViewFields.mjs';
import { readCache } from './readCache';
import { ARCHIVE_CLASS, ARCHIVE_DETAIL, ARCHIVE_ENROLLMENT, archiveHistoryFields, archiveMark, archiveStudentKind, fieldText, rowDate, type AttendanceRecord, type CurrentFields } from './unifiedAttendance';
import { classWeekday } from '../../src/admin/adminClassSchedule';
import type { AttendanceTrendsReport, EnrollmentTrend, TrendMetrics, TrendWindow } from '../../src/admin/attendanceTrendsTypes';

type TrendRecord = AttendanceRecord & { id: string };
type Config = ReturnType<typeof loadSecureConfig>;
type Client = ReturnType<typeof createAdminAirtable>;
type Event = { date: string; classId: string; enrollmentId: string; present: boolean; absent: boolean; detail: string };
const STUDENT_LINK = 'fldDemoTYEQJkdOCx';

// Local exception to the global finished-feature defaults: new trends is TEST-only by default.
export function attendanceTrendsEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_ADMIN_TRENDS ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}

function metrics(events: Event[], today: string, historyFrom: string): TrendMetrics {
  const recentFrom = addDaysIso(today, -27) as string;
  const previousTo = addDaysIso(today, -28) as string;
  const previousFrom = addDaysIso(today, -55) as string;
  const eligible = events.filter((event) => rowDate(event.date) && rowKind(event) === 'regular');
  function window(from: string, to: string): TrendWindow {
    // Keep the real studio "today" for today's unmarked rule in BOTH windows.
    const rate = rateFor(eligible.filter((event) => event.date >= from && event.date <= to), { today });
    return { from, to, scheduled: rate.possible, attended: rate.attended, rate: rate.possible ? rate.percent : null };
  }
  const recent = window(recentFrom, today);
  const previous = window(previousFrom, previousTo);
  const sessions = new Map<string, { date: string; present: boolean }>();
  for (const event of eligible) {
    if (!event.date || event.date < historyFrom || event.date > today ||
        event.date === today && !event.present && !event.absent) continue;
    const key = `${event.classId}:${event.date}`;
    sessions.set(key, { date: event.date, present: event.present || !!sessions.get(key)?.present });
  }
  const sorted = [...sessions.values()].sort((a, b) => b.date.localeCompare(a.date));
  const lastAttended = sorted.find((session) => session.present)?.date ?? null;
  // At the student level, a day's attended class interrupts a run before any same-day miss.
  const lastIndex = lastAttended ? sorted.findIndex((session) => session.date === lastAttended) : sorted.length;
  const absenceStreak = sorted.slice(0, lastIndex).filter((session) => !session.present).length;
  return {
    recent, previous, drop: recent.rate === null || previous.rate === null ? null : previous.rate - recent.rate,
    absenceStreak,
    lastAttended, daysSinceLastAttended: lastAttended
      ? Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${lastAttended}T12:00:00Z`)) / 86400000) : null,
  };
}

export function buildAttendanceTrends({ today, classes, enrollments, students, current, archive = [], fields, taggedField }: {
  today: string; classes: TrendRecord[]; enrollments: TrendRecord[]; students: TrendRecord[];
  current: TrendRecord[]; archive?: TrendRecord[]; fields: CurrentFields & { enrollment: string }; taggedField?: string;
}): AttendanceTrendsReport {
  const historyFrom = '1900-01-01';
  const names = new Map(students.map(({ id, fields: f = {} }) => [id,
    fieldText(f[SF.name]) || [fieldText(f[SF.first]), fieldText(f[SF.last])].filter(Boolean).join(' ') || 'Unnamed student']));
  const classMap = new Map(classes.map((record) => [record.id, record]));
  const historical = archive.flatMap(({ id, fields: f = {} }) => {
    const code = fieldText(f[HIST.code]).toLowerCase();
    if (archiveStudentKind(f, code) !== 'regular') return [];
    return [{ id, fields: {
      [fields.date]: f[HIST.date], [fields.student]: f[HIST.student],
      [fields.classLink]: f[ARCHIVE_CLASS], [fields.enrollment]: f[ARCHIVE_ENROLLMENT],
      [fields.detail]: f[ARCHIVE_DETAIL], [fields.present]: archiveMark(code) === 'present',
      [fields.absent]: archiveMark(code) === 'absent',
    } }];
  });
  const rows = [...current.filter((record) => !isTaggedRow(record, taggedField)), ...historical];
  const eventsByEnrollment = new Map<string, AttendanceRecord[]>();
  for (const record of rows) {
    const id = linkIds(record.fields?.[fields.enrollment])[0] as string | undefined;
    if (id) eventsByEnrollment.set(id, [...(eventsByEnrollment.get(id) ?? []), record]);
  }
  const result: EnrollmentTrend[] = [];
  const byStudent = new Map<string, Event[]>();
  for (const { id, fields: f = {} } of enrollments) {
    const status = fieldText(f[ENR.status]).replace(/^enrolled(?!\!)/i, 'Enrolled!');
    const first = rowDate(f[ENR.firstDay]);
    const last = rowDate(f[ENR.lastDay]);
    const pauseStart = rowDate(f[ENROLLMENT_DATA_FIELDS.pauseStart]);
    const pauseEnd = rowDate(f[ENROLLMENT_DATA_FIELDS.pauseEnd]);
    if (!/^enrolled!/i.test(status) || /paused|spot not held/i.test(status) ||
        !isCurrentEnrollment(status, last, today) || first && first > today ||
        pauseStart && pauseStart < today && (!pauseEnd || today < pauseEnd)) continue;
    const classId = linkIds(f[ENR.classLink])[0] as string | undefined;
    const record = classId ? classMap.get(classId) : undefined;
    if (!classId || !record) continue;
    const info = classInfoOf(record);
    const code = classCodeOf(info.name, info.simpleName);
    if (code === 'ID_99' || /^(?:#?14|ID_14)\s*[-–]\s*credit\b/i.test(info.name.trim())) continue;
    const className = classLabel(info.name, info.simpleName) as string;
    for (const studentId of new Set<string>(linkIds(f[STUDENT_LINK]))) {
      if (!isRecId(studentId)) continue;
      const events: Event[] = studentEvents(eventsByEnrollment.get(id) ?? [], studentId, fields)
        .filter((event: Event) => event.enrollmentId === id && event.classId === classId &&
          (!first || event.date >= first) && (!last || event.date <= last) &&
          !(pauseStart && event.date > pauseStart && (!pauseEnd || event.date < pauseEnd)));
      const studentName = names.get(studentId) ?? 'Unnamed student';
      result.push({ enrollmentId: id, studentId, studentName, classId, className,
        day: classWeekday({ name: className, status: info.active, code, dayOfWeek: fieldText(record.fields?.[CLS.day]) }) ?? '',
        ...metrics(events, today, historyFrom) });
      byStudent.set(studentId, [...(byStudent.get(studentId) ?? []), ...events]);
    }
  }
  return {
    asOf: today, historyFrom: rows.reduce((earliest, row) => {
      const date = rowDate(row.fields?.[fields.date]);
      return date && date < earliest ? date : earliest;
    }, windowStartIso(today) as string), enrollments: result,
    students: [...byStudent].map(([studentId, events]) => ({
      studentId, studentName: names.get(studentId) ?? 'Unnamed student', ...metrics(events, today, historyFrom),
      fallingClasses: [...new Map(result.filter((row) => row.studentId === studentId)
        .map((row) => [row.classId, row.className])).entries()].flatMap(([classId, className]) => {
          const { drop } = metrics(events.filter((event) => event.classId === classId), today, historyFrom);
          return drop !== null && drop > 0 ? [{ classId, className, drop }] : [];
        }).sort((a, b) => b.drop - a.drop || a.className.localeCompare(b.className)),
    })),
  };
}

export function createAttendanceTrendsReader(client: Client, cfg: Config, now = Date.now) {
  const cache = readCache<AttendanceTrendsReport>(45_000, 1, now);
  const fields = fieldsFor(cfg.fields.absent);
  const full = (page: { complete: boolean; records: TrendRecord[] }) => {
    if (!page.complete) throw new Error('Incomplete trends read');
    return page.records;
  };
  return (today: string) => cache(today, async () => {
    const [classes, enrollments, students, current, recentArchive] = await Promise.all([
      client.adminClasses(Object.values<string>(CLS)).then(full),
      client.adminEnrollments([STUDENT_LINK, ENR.classLink, ENR.status, ENR.firstDay, ENR.lastDay,
        ENROLLMENT_DATA_FIELDS.pauseStart, ENROLLMENT_DATA_FIELDS.pauseEnd], 'all').then(full),
      client.adminStudents([SF.name, SF.first, SF.last, 'fldDemorhALfUABLK', 'fldDemoMlrKOKKOfL']).then(full),
      client.rowsBetween(windowStartIso(today), today,
        [fields.date, fields.student, fields.classLink, fields.enrollment, fields.detail, fields.present, fields.absent,
          ...(cfg.fields.tagged ? [cfg.fields.tagged] : [])]).then(full),
      client.archiveRowsBetween(windowStartIso(today), today, archiveHistoryFields).then(full),
    ]);
    const input = { today, classes, enrollments, students, current, archive: recentArchive, fields, taggedField: cfg.fields.tagged };
    // An observed recent present ends the streak; older rows cannot change it. Backfill only
    // students with an active enrollment whose latest attendance is still unknown.
    const activeIds = new Set(buildAttendanceTrends(input).enrollments.filter((row) => !row.lastAttended).map((row) => row.studentId));
    const activeStudents = students.filter(({ id }) => activeIds.has(id));
    const ids = (key: string): string[] => [...new Set<string>(activeStudents.flatMap(({ fields: f = {} }) => linkIds(f[key])))];
    const [linkedCurrent, archive] = activeStudents.length ? await client.adminStudentHistory(
      ids('fldDemorhALfUABLK'), ids('fldDemoMlrKOKKOfL'), archiveHistoryFields,
    ) : [[], []];
    return buildAttendanceTrends({ ...input, current: [...current, ...linkedCurrent], archive: [...recentArchive, ...archive] });
  });
}

export function createAttendanceTrendsHandler({ env, store, fetchImpl = fetch, now = Date.now, client }: {
  env: NodeJS.ProcessEnv; store: { get(key: string): Promise<unknown> }; fetchImpl?: typeof fetch;
  now?: () => number; client?: Client;
}) {
  const cfg = loadSecureConfig(env);
  const authorize = createAdminHandler({ env, store, fetchImpl, now });
  const read = createAttendanceTrendsReader(client ?? createAdminAirtable(cfg, fetchImpl), cfg, now);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number) => json(status, { error: 'admin_request_failed' });
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const statusOnly = url.pathname === '/admin-api/attendance-trends/status';
    if (!statusOnly && url.pathname !== '/admin-api/attendance-trends') return denied(404);
    if (req.method !== 'GET') return denied(405);
    if (url.search) return denied(400);
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') return denied(403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);
    const enabled = attendanceTrendsEnabled(env, cfg.profile);
    if (!statusOnly && !enabled) return denied(404);
    try {
      // The shared data-free access route rechecks all three sessions and current coach settings.
      const accessUrl = new URL(req.url);
      accessUrl.pathname = '/admin-api/access';
      const access = await authorize(new Request(accessUrl, { method: 'GET', headers: req.headers }));
      if (!access.ok) return access;
      if (!(await access.json() as { authorized: boolean }).authorized) return denied(403);
      const time = now();
      if (statusOnly) return json(200, { enabled });
      return json(200, await read(hstTodayString(time, cfg.timezone)));
    } catch { return denied(503); }
  };
}
