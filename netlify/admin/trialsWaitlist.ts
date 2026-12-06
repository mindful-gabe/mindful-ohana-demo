// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, hstTodayString, loadSecureConfig } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, PICK_RANK_FIELD, PICK_START_FIELDS, SF, addDaysIso, classCodeOf, classInfoOf, classLabel, isRecId, linkIds, startedAttending, studentRankOf } from '../../server/mapping.mjs';
// @ts-expect-error existing schema module is plain JavaScript
import { CLASS_DATA_FIELDS, STUDENT_DATA_FIELDS } from './dataViewFields.mjs';
import { createAdminAirtable, createAdminHandler, STUDENT_LOOKUP_BATCH_LIMIT } from '../functions/admin-app';
import { allowlistedPhotos } from './adminPersonLine';
import { readCache } from './readCache';
import { ageFromBirthdate } from './studentAge';
import { countsTowardSpots, enrollmentStatusGroup } from '../../src/admin/enrollmentStatus';
import { classTimeOfDay, classWeekday, compareScheduledClasses } from '../../src/admin/adminClassSchedule';
import { compareWaiting, type TrialWaitlistClass, type TrialsWaitlistReport } from '../../src/admin/trialsWaitlistTypes';

type WaitlistRecord = { id: string; createdTime?: string; fields?: Record<string, unknown> };
type Client = ReturnType<typeof createAdminAirtable>;
const STUDENT_LINK = 'fldDemoTYEQJkdOCx';
const WAITLIST_STUDENT_FIELDS = [
  SF.name, SF.first, SF.last, PICK_RANK_FIELD, SF.rank, SF.photo, ...PICK_START_FIELDS, STUDENT_DATA_FIELDS.dob,
];
const text = (raw: unknown): string => Array.isArray(raw) ? raw.map(text).filter(Boolean).join(', ')
  : raw && typeof raw === 'object' && 'name' in raw ? text(raw.name) : typeof raw === 'string' ? raw.trim() : '';
const ids = (raw: unknown): string[] => [...new Set<string>(linkIds(raw).filter(isRecId))];
const count = (raw: unknown): number | null => typeof raw === 'number' && Number.isSafeInteger(raw) ? raw : null;
function date(raw: unknown): string | null {
  const value = text(raw).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value ? value : null;
}

/** Local TEST-only default, exactly the attendanceTrendsEnabled precedence. */
export function trialsWaitlistEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_ADMIN_WAITLIST ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}

export function buildTrialsWaitlist({ today, classes, enrollments, students, timezone = 'Pacific/Honolulu' }: {
  today: string; classes: WaitlistRecord[]; enrollments: WaitlistRecord[]; students: WaitlistRecord[]; timezone?: string;
}): TrialsWaitlistReport {
  const weekStart = addDaysIso(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7)) as string;
  const week = { from: weekStart, to: addDaysIso(weekStart, 6) as string };
  const studentMap = new Map(students.map((row) => [row.id, row.fields ?? {}]));
  const classMap = new Map<string, TrialWaitlistClass>();
  for (const record of classes) {
    const info = classInfoOf(record);
    const code = classCodeOf(info.name, info.simpleName) as string | null;
    if (code === 'ID_99' || /^(?:#?14|ID_14)\s*[-–]\s*credit\b/i.test(info.name.trim())) continue;
    const fields = record.fields ?? {};
    const name = classLabel(info.name, info.simpleName) as string;
    const scheduled = { name, code, status: info.active || 'Status not recorded', dayOfWeek: text(fields[CLS.day]) };
    const minutes = classTimeOfDay(scheduled);
    // classOverview is private in admin-app.ts. Keep this rule identical; parity is fixture-tested.
    const capacity = count(fields[CLASS_DATA_FIELDS.capacity]);
    const filled = count(fields[CLASS_DATA_FIELDS.filled]);
    const available = count(fields[CLASS_DATA_FIELDS.available]) ?? (capacity === null || filled === null ? null : capacity - filled);
    classMap.set(record.id, { ...scheduled, id: record.id, day: classWeekday(scheduled) ?? '',
      time: minutes < 1440 ? `${Math.floor(minutes / 60) % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${minutes >= 720 ? 'PM' : 'AM'}` : '',
      capacity, filled, available, readyToOffer: false, enrollments: [] });
  }
  const seen = new Set<string>();
  for (const { id: enrollmentId, fields = {}, createdTime } of enrollments) {
    const rawStatus = text(fields[ENR.status]);
    if (enrollmentStatusGroup(rawStatus) !== 'Trial / waitlist' || countsTowardSpots(rawStatus)) continue;
    const last = date(fields[ENR.lastDay]);
    if (last && last < today) continue;
    const status = /^waitlisted$/i.test(rawStatus) ? 'Waitlisted' as const : 'Trial' as const;
    const startDate = date(fields[ENR.firstDay]);
    // Airtable's record metadata survives the shared read client. No guessed field IDs.
    const stamp = createdTime && /^\d{4}-\d{2}-\d{2}T/.test(createdTime) && date(createdTime) ? Date.parse(createdTime) : NaN;
    const createdDate = Number.isFinite(stamp) ? hstTodayString(stamp, timezone) as string : null;
    const waitingSince = createdDate ?? startDate;
    const daysWaiting = waitingSince ? Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${waitingSince}T12:00:00Z`)) / 86400000)) : null;
    for (const classId of ids(fields[ENR.classLink])) {
      const cls = classMap.get(classId);
      if (!cls) continue;
      for (const studentId of ids(fields[STUDENT_LINK])) {
        const key = `${classId}:${enrollmentId}:${studentId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const student = studentMap.get(studentId) ?? {};
        const age = ageFromBirthdate(date(student[STUDENT_DATA_FIELDS.dob]), today);
        cls.enrollments.push({ enrollmentId, studentId, studentName: text(student[SF.name]) ||
          [text(student[SF.first]), text(student[SF.last])].filter(Boolean).join(' ') || 'Unnamed student',
          photos: allowlistedPhotos({ id: studentId, fields: student }, SF.photo),
          rank: studentRankOf(student, { fallbackToText: true }),
          startedOn: startedAttending(student, []),
          status, enrollmentStatus: rawStatus, startDate, createdDate, waitingSince, daysWaiting,
          age: age.age, birthMonth: age.birthMonth });
      }
    }
  }
  const result = [...classMap.values()].sort(compareScheduledClasses);
  for (const cls of result) {
    cls.enrollments.sort(compareWaiting);
    cls.readyToOffer = cls.available !== null && cls.available > 0 && cls.enrollments.some((row) => row.status === 'Waitlisted');
  }
  const unique = [...new Map(result.flatMap((cls) => cls.enrollments).map((row) => [`${row.enrollmentId}:${row.studentId}`, row])).values()];
  return { asOf: today, week, classes: result, totals: {
    trialsThisWeek: unique.filter((row) => row.status === 'Trial' && row.startDate && row.startDate >= week.from && row.startDate <= week.to).length,
    waitlisted: unique.filter((row) => row.status === 'Waitlisted').length,
    classesWithOpenSpots: result.filter((cls) => cls.available !== null && cls.available > 0).length,
  } };
}

export function createTrialsWaitlistReader(client: Client, now = Date.now, timezone = 'Pacific/Honolulu') {
  const cache = readCache<TrialsWaitlistReport>(60_000, 1, now);
  const full = (page: { complete: boolean; records: WaitlistRecord[] }) => {
    if (!page.complete) throw new Error('Incomplete trials and waitlist read');
    return page.records;
  };
  return (today: string) => cache(today, async () => {
    const enrollmentRead = client.adminEnrollments([STUDENT_LINK, ENR.classLink, ENR.status, ENR.firstDay, ENR.lastDay], 'all').then(full);
    const studentsRead = enrollmentRead.then(async (rows) => {
      const studentIds = new Set(rows.filter(({ fields = {} }) =>
        enrollmentStatusGroup(text(fields[ENR.status])) === 'Trial / waitlist' &&
        !countsTowardSpots(text(fields[ENR.status])) &&
        (!date(fields[ENR.lastDay]) || date(fields[ENR.lastDay])! >= today),
      ).flatMap(({ fields = {} }) => ids(fields[STUDENT_LINK])));
      if (!studentIds.size) return [];
      if (studentIds.size <= STUDENT_LOOKUP_BATCH_LIMIT) {
        return client.studentNames([...studentIds], WAITLIST_STUDENT_FIELDS);
      }
      const students = full(await client.adminStudents(WAITLIST_STUDENT_FIELDS));
      return students.filter(({ id }) => studentIds.has(id));
    });
    const [classes, enrollments, students] = await Promise.all([
      client.adminClasses([...new Set([...Object.values<string>(CLS), ...Object.values<string>(CLASS_DATA_FIELDS)])]).then(full),
      enrollmentRead,
      studentsRead,
    ]);
    return buildTrialsWaitlist({ today, classes, enrollments, students, timezone });
  });
}

export function createTrialsWaitlistHandler({ env, store, fetchImpl = fetch, now = Date.now, client }: {
  env: NodeJS.ProcessEnv; store: { get(key: string): Promise<unknown> }; fetchImpl?: typeof fetch;
  now?: () => number; client?: Client;
}) {
  const cfg = loadSecureConfig(env);
  const authorize = createAdminHandler({ env, store, fetchImpl, now });
  const read = createTrialsWaitlistReader(client ?? createAdminAirtable(cfg, fetchImpl), now, cfg.timezone);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number) => json(status, { error: 'admin_request_failed' });
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const statusOnly = url.pathname === '/admin-api/trials-waitlist/status';
    if (!statusOnly && url.pathname !== '/admin-api/trials-waitlist') return denied(404);
    if (req.method !== 'GET') return denied(405);
    if (url.search) return denied(400);
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') return denied(403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);
    const enabled = trialsWaitlistEnabled(env, cfg.profile);
    if (!statusOnly && !enabled) return denied(404);
    try {
      const accessUrl = new URL(url); accessUrl.pathname = '/admin-api/access';
      const access = await authorize(new Request(accessUrl, { method: 'GET', headers: req.headers }));
      if (!access.ok) return access;
      if (!(await access.json() as { authorized: boolean }).authorized) return denied(403);
      if (statusOnly) return json(200, { enabled });
      return json(200, await read(hstTodayString(now(), cfg.timezone)));
    } catch { return denied(503); }
  };
}
