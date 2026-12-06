// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, hstTodayString, loadSecureConfig } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, SF, addDaysIso, classCodeOf, classInfoOf, classLabel, isRecId, linkIds } from '../../server/mapping.mjs';
// @ts-expect-error existing schema module is plain JavaScript
import { STUDENT_DATA_FIELDS } from './dataViewFields.mjs';
import { createAdminAirtable, createAdminHandler } from '../functions/admin-app';
import { readCache } from './readCache';
import { enrollmentStatusGroup } from '../../src/admin/enrollmentStatus';
import { classTimeOfDay, classWeekday, compareScheduledClasses } from '../../src/admin/adminClassSchedule';
import type { BirthdayClass, BirthdayStudent, BirthdaysReport } from '../../src/admin/birthdaysTypes';

type BirthdayRecord = { id: string; fields?: Record<string, unknown> };
type Client = ReturnType<typeof createAdminAirtable>;
const STUDENT_LINK = 'fldDemoTYEQJkdOCx';
const text = (raw: unknown): string => Array.isArray(raw) ? raw.map(text).filter(Boolean).join(', ')
  : raw && typeof raw === 'object' && 'name' in raw ? text(raw.name) : typeof raw === 'string' ? raw.trim() : '';
const ids = (raw: unknown): string[] => [...new Set<string>(linkIds(raw).filter(isRecId))];
// DOB is an Airtable date-only field. Reject impossible dates, timestamps and future DOBs.
function date(raw: unknown): string | null {
  const value = text(raw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return null;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value ? value : null;
}

/** Same local precedence as trialsWaitlistEnabled; never a finished-feature LIVE default. */
export function birthdaysEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_ADMIN_BIRTHDAYS ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}

export function buildBirthdays({ today, classes, enrollments, students }: {
  today: string; classes: BirthdayRecord[]; enrollments: BirthdayRecord[]; students: BirthdayRecord[];
}): BirthdaysReport {
  const weekStart = addDaysIso(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7)) as string;
  const week = { from: weekStart, to: addDaysIso(weekStart, 6) as string };
  const window = { from: today, to: addDaysIso(today, 30) as string };
  const classMap = new Map<string, BirthdayClass>();
  for (const record of classes) {
    const info = classInfoOf(record);
    const code = classCodeOf(info.name, info.simpleName) as string | null;
    if (code === 'ID_99' || /^(?:#?14|ID_14)\s*[-–]\s*credit\b/i.test(info.name.trim())) continue;
    const scheduled = { name: classLabel(info.name, info.simpleName) as string, code,
      status: info.active || 'Status not recorded', dayOfWeek: text(record.fields?.[CLS.day]) };
    const minutes = classTimeOfDay(scheduled);
    classMap.set(record.id, { ...scheduled, id: record.id, day: classWeekday(scheduled) ?? '',
      time: minutes < 1440 ? `${Math.floor(minutes / 60) % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${minutes >= 720 ? 'PM' : 'AM'}` : '' });
  }
  const studentClasses = new Map<string, Set<string>>();
  for (const { fields = {} } of enrollments) {
    // Current grouping is shared with the directory, including held pauses and leaving soon.
    if (!['Active', 'Paused (spot held)', 'Leaving'].includes(enrollmentStatusGroup(text(fields[ENR.status])))) continue;
    const first = date(fields[ENR.firstDay]), last = date(fields[ENR.lastDay]);
    if ((first && first > today) || (last && last < today)) continue;
    for (const studentId of ids(fields[STUDENT_LINK])) {
      const linked = studentClasses.get(studentId) ?? new Set<string>();
      for (const classId of ids(fields[ENR.classLink])) if (classMap.has(classId)) linked.add(classId);
      // Missing class metadata must not hide a current student's birthday or missing-DOB count.
      studentClasses.set(studentId, linked);
    }
  }
  const studentMap = new Map(students.map((record) => [record.id, record.fields ?? {}]));
  const groups = new Map<string, BirthdayStudent[]>();
  let noBirthdayOnFile = 0;
  for (const [studentId, linked] of studentClasses) {
    const fields = studentMap.get(studentId) ?? {};
    const dob = date(fields[STUDENT_DATA_FIELDS.dob]);
    if (!dob || dob > today) { noBirthdayOnFile++; continue; }
    const birthYear = Number(dob.slice(0, 4)), monthDay = dob.slice(5);
    const observed = (year: number) => {
      const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
      return `${year}-${monthDay === '02-29' && !leap ? '02-28' : monthDay}`;
    };
    let year = Number(today.slice(0, 4));
    if (observed(year) < today) year++;
    const next = observed(year);
    if (next > window.to) continue;
    const daysUntil = Math.round((Date.parse(`${next}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
    const rows = groups.get(next) ?? [];
    // Explicit projection: no full DOB, birth year, contact fields or raw Airtable records leave this function.
    rows.push({ studentId, studentName: text(fields[SF.name]) ||
      [text(fields[SF.first]), text(fields[SF.last])].filter(Boolean).join(' ') || 'Unnamed student',
      birthdayMonthDay: next.slice(5), turningAge: year - birthYear, daysUntil,
      classes: [...linked].map((id) => classMap.get(id)!).sort(compareScheduledClasses) });
    groups.set(next, rows);
  }
  const dates = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => ({
    date, today: date === today, thisWeek: date >= week.from && date <= week.to,
    students: rows.sort((a, b) => a.studentName.localeCompare(b.studentName) || a.studentId.localeCompare(b.studentId)),
  }));
  const usedClasses = new Set([...studentClasses.values()].flatMap((linked) => [...linked]));
  return { asOf: today, window, week, classes: [...usedClasses].map((id) => classMap.get(id)!).sort(compareScheduledClasses), dates,
    totals: { upcoming: dates.reduce((n, group) => n + group.students.length, 0),
      today: dates.filter((group) => group.today).reduce((n, group) => n + group.students.length, 0),
      thisWeek: dates.filter((group) => group.thisWeek).reduce((n, group) => n + group.students.length, 0),
      noBirthdayOnFile } };
}

export function createBirthdaysReader(client: Client, now = Date.now) {
  const cache = readCache<BirthdaysReport>(60_000, 1, now);
  const full = (page: { complete: boolean; records: BirthdayRecord[] }) => {
    if (!page.complete) throw new Error('Incomplete birthdays read');
    return page.records;
  };
  return (today: string) => cache(today, async () => {
    const [classes, enrollments, students] = await Promise.all([
      client.adminClasses(Object.values<string>(CLS)).then(full),
      client.adminEnrollments([STUDENT_LINK, ENR.classLink, ENR.status, ENR.firstDay, ENR.lastDay], 'all').then(full),
      client.adminStudents([SF.name, SF.first, SF.last, STUDENT_DATA_FIELDS.dob]).then(full),
    ]);
    return buildBirthdays({ today, classes, enrollments, students });
  });
}

export function createBirthdaysHandler({ env, store, fetchImpl = fetch, now = Date.now, client }: {
  env: NodeJS.ProcessEnv; store: { get(key: string): Promise<unknown> }; fetchImpl?: typeof fetch;
  now?: () => number; client?: Client;
}) {
  const cfg = loadSecureConfig(env);
  const authorize = createAdminHandler({ env, store, fetchImpl, now });
  const read = createBirthdaysReader(client ?? createAdminAirtable(cfg, fetchImpl), now);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number) => json(status, { error: 'admin_request_failed' });
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const statusOnly = url.pathname === '/admin-api/birthdays/status';
    if (!statusOnly && url.pathname !== '/admin-api/birthdays') return denied(404);
    if (req.method !== 'GET') return denied(405);
    if (url.search) return denied(400);
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') return denied(403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);
    const enabled = birthdaysEnabled(env, cfg.profile);
    if (!statusOnly && !enabled) return denied(404);
    try {
      const accessUrl = new URL(url); accessUrl.pathname = '/admin-api/access';
      const access = await authorize(new Request(accessUrl, { method: 'GET', headers: req.headers }));
      if (!access.ok) return access;
      if (!(await access.json() as { authorized: boolean }).authorized) return denied(403);
      if (statusOnly) return json(200, { enabled });
      return json(200, await read(hstTodayString(now(), 'Pacific/Honolulu')));
    } catch { return denied(503); }
  };
}
