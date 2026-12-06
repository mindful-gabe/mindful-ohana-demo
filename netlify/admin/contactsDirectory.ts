// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, hstTodayString, loadSecureConfig, parsePinHash } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { COACH_PINS_KEY, effectiveCoaches } from '../../server/coachPins.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, GUARDIAN_FIELDS, GUARDIAN_LINKS, NEW_GUARDIAN, SF, classCodeOf, classInfoOf, classLabel, isCurrentEnrollment, isRecId, linkIds } from '../../server/mapping.mjs';
import { flagDefaultsOn } from '../../server/flagDefaults.mjs';
import { createAdminAirtable, createAdminHandler } from '../functions/admin-app';
import { readCache } from './readCache';
import { classTimeOfDay, classWeekday, compareScheduledClasses } from '../../src/admin/adminClassSchedule';
import { enrollmentStatusGroup } from '../../src/admin/enrollmentStatus';
import type { ContactClass, ContactRow, ContactStatus, ContactsDirectoryReport, DirectoryStaff } from '../../src/admin/contactsDirectoryTypes';

type ContactRecord = { id: string; fields?: Record<string, unknown> };
type Client = ReturnType<typeof createAdminAirtable>;
const STUDENT = 'fldDemoTYEQJkdOCx';
const text = (raw: unknown): string => Array.isArray(raw) ? raw.map(text).filter(Boolean).join(', ')
  : typeof raw === 'string' ? raw.trim() : '';
const ids = (raw: unknown): string[] => linkIds(raw).filter(isRecId);
const phoneKey = (raw: string | null) => {
  const digits = (raw ?? '').replace(/\D/g, '');
  return digits.length === 11 && digits[0] === '1' ? digits.slice(1) : digits;
};

// Exception to finished-feature defaults: TEST only; local harness defaults off.
export function contactsDirectoryEnabled(env: NodeJS.ProcessEnv, profile = '') {
  const value = String(env.MIMA_ADMIN_CONTACTS ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && !!(env.NETLIFY || env.SITE_ID) && env.MIMA_LOCAL_HARNESS !== '1' && flagDefaultsOn(env);
}
function contactStatus(raw: string): ContactStatus | null {
  const normalized = raw.replace(/^enrolled(?!\!)/i, 'Enrolled!');
  if (/^enrolled! - switching soon/i.test(normalized)) return 'Switching soon';
  if (/^enrolled! - cancell?ing soon/i.test(normalized)) return 'Cancelling soon';
  if (enrollmentStatusGroup(normalized) === 'Active') return 'Active';
  if (/^(onboarding\/trial|trial)$/i.test(raw)) return 'Trial';
  return null;
}

export function buildContactsDirectory({ today, classes, enrollments, students, guardians, staff = [], includeTrials = false }: {
  today: string; classes: ContactRecord[]; enrollments: ContactRecord[]; students: ContactRecord[];
  guardians: ContactRecord[]; staff?: DirectoryStaff[]; includeTrials?: boolean;
}): ContactsDirectoryReport {
  const studentMap = new Map(students.filter(({ id }) => isRecId(id)).map((record) => [record.id, record]));
  const guardianMap = new Map(guardians.filter(({ id }) => isRecId(id)).map((record) => [record.id, record]));
  const links = new Map<string, Set<string>>();
  for (const { id, fields = {} } of students) links.set(id, new Set<string>(GUARDIAN_LINKS.flatMap((key: string) => ids(fields[key]))));
  for (const { id, fields = {} } of guardians) for (const studentId of ids(fields[NEW_GUARDIAN.students])) {
    const list = links.get(studentId) ?? new Set<string>(); list.add(id); links.set(studentId, list);
  }
  // Connected components of shared guardian IDs identify families, including siblings
  // whose guardian slots differ. Phone equality NEVER merges two families.
  const parents = new Map<string, string>();
  const root = (id: string): string => {
    let current = id;
    while (parents.has(current)) current = parents.get(current)!;
    return current;
  };
  const owner = new Map<string, string>();
  for (const [studentId, linked] of links) for (const guardianId of linked) {
    const first = owner.get(guardianId);
    if (first && root(first) !== root(studentId)) parents.set(root(studentId), root(first));
    else if (!first) owner.set(guardianId, studentId);
  }
  const classMap = new Map(classes.map((record) => [record.id, record]));
  const rows = new Map<string, ContactRow>();
  for (const { id: enrollmentId, fields = {} } of enrollments) {
    const status = text(fields[ENR.status]);
    const kind = contactStatus(status);
    const first = text(fields[ENR.firstDay]).slice(0, 10), last = text(fields[ENR.lastDay]).slice(0, 10);
    if (!kind || kind === 'Trial' && !includeTrials || first && first > today || last && last < today ||
      kind !== 'Trial' && !isCurrentEnrollment(status.replace(/^enrolled(?!\!)/i, 'Enrolled!'), last, today)) continue;
    for (const studentId of ids(fields[STUDENT])) {
      const record = studentMap.get(studentId);
      if (!record || /hidden|never contact|placeholder/i.test(text(record.fields?.[SF.type])) ||
        /placeholder/i.test(text(record.fields?.[SF.name]))) continue;
      const row: ContactRow = rows.get(studentId) ?? {
        studentId, studentName: text(record.fields?.[SF.name]) ||
          [text(record.fields?.[SF.first]), text(record.fields?.[SF.last])].filter(Boolean).join(' ') || 'Unnamed student',
        classes: [], guardians: [], emergencyContact: null,
        flags: { noGuardian: false, missingPhone: false, missingEmail: false, duplicatePhoneFamilies: 0 },
      };
      const classIds = ids(fields[ENR.classLink]);
      // Keep current students with a broken class link visible for contact-gap review.
      for (const classId of classIds.length ? classIds : ['unassigned']) {
        const cls = classMap.get(classId);
        const info = cls ? classInfoOf(cls) : null;
        const code = info ? classCodeOf(info.name, info.simpleName) : null;
        if (code === 'ID_99' || info && /^(?:#?14|ID_14)\s*[-–]\s*credit\b/i.test(info.name)) continue;
        const name = info ? classLabel(info.name, info.simpleName) as string : 'Unknown class';
        const scheduled = { name, code, status: info?.active ?? '', dayOfWeek: text(cls?.fields?.[CLS.day]) };
        const minutes = classTimeOfDay(scheduled);
        const entry: ContactClass = { ...scheduled, id: classId, enrollmentId, contactStatus: kind,
          day: classWeekday(scheduled) ?? '', time: minutes < 1440
            ? `${minutes % 720 < 60 ? 12 : Math.floor(minutes % 720 / 60)}:${String(minutes % 60).padStart(2, '0')} ${minutes >= 720 ? 'PM' : 'AM'}` : '' };
        if (!row.classes.some((item) => item.id === classId && item.contactStatus === kind)) row.classes.push(entry);
      }
      if (row.classes.length) rows.set(studentId, row);
    }
  }
  for (const row of rows.values()) {
    const fields = studentMap.get(row.studentId)?.fields ?? {};
    row.classes.sort(compareScheduledClasses);
    row.guardians = [...(links.get(row.studentId) ?? [])].map((id) => {
      const f = guardianMap.get(id)?.fields ?? {};
      const slots: number[] = GUARDIAN_LINKS.flatMap((key: string, index: number) => ids(fields[key]).includes(id) ? [index] : []);
      return { id, name: [text(f[NEW_GUARDIAN.first]), text(f[NEW_GUARDIAN.last])].filter(Boolean).join(' ') || 'Guardian name unavailable',
        phone: text(f[NEW_GUARDIAN.phone]) || null, email: text(f[NEW_GUARDIAN.email]) || null,
        relationship: slots.map((index) => text(fields[GUARDIAN_FIELDS[index].relationship])).filter(Boolean).join('; ') || null,
        preferredContact: null };
    });
    row.flags.noGuardian = !row.guardians.length;
    row.flags.missingPhone = row.guardians.some((guardian) => !guardian.phone);
    row.flags.missingEmail = row.guardians.some((guardian) => !guardian.email);
  }
  const phoneFamilies = new Map<string, Set<string>>();
  for (const row of rows.values()) for (const guardian of row.guardians) {
    const phone = phoneKey(guardian.phone);
    if (!phone) continue;
    const families = phoneFamilies.get(phone) ?? new Set<string>(); families.add(root(row.studentId)); phoneFamilies.set(phone, families);
  }
  for (const row of rows.values()) {
    const others = new Set<string>();
    for (const guardian of row.guardians) for (const family of phoneFamilies.get(phoneKey(guardian.phone)) ?? []) {
      if (family !== root(row.studentId)) others.add(family);
    }
    row.flags.duplicatePhoneFamilies = others.size;
  }
  return { asOf: today, students: [...rows.values()].sort((a, b) => a.studentName.localeCompare(b.studentName)),
    staff: [...staff].sort((a, b) => a.name.localeCompare(b.name)),
    availability: { emergencyContact: false, preferredContact: false } };
}

export function createContactsDirectoryReader(client: Client, now = Date.now) {
  const cache = readCache<Omit<ContactsDirectoryReport, 'staff'>>(60_000, 2, now);
  return (today: string, includeTrials = false) => cache(`${today}:${includeTrials}`, async () => {
    try {
      const full = (page: { complete: boolean; records: ContactRecord[] }) => {
        if (!page.complete) throw new Error('Incomplete contacts read');
        return page.records;
      };
      const [classes, enrollments, students, guardians] = await Promise.all([
        client.adminClasses(Object.values<string>(CLS)).then(full),
        client.adminEnrollments([STUDENT, ENR.classLink, ENR.status, ENR.firstDay, ENR.lastDay], 'all').then(full),
        client.adminStudents([SF.name, SF.first, SF.last, SF.type, ...GUARDIAN_LINKS,
          ...GUARDIAN_FIELDS.map((entry: { relationship: string }) => entry.relationship)]).then(full),
        client.adminGuardians(Object.values<string>(NEW_GUARDIAN)).then(full),
      ]);
      return buildContactsDirectory({ today, classes, enrollments, students, guardians, includeTrials });
    } catch { throw new Error('Contacts directory unavailable'); }
  });
}

export function createContactsDirectoryHandler({ env, store, fetchImpl = fetch, now = Date.now, client }: {
  env: NodeJS.ProcessEnv; store: { get(key: string): Promise<unknown> }; fetchImpl?: typeof fetch;
  now?: () => number; client?: Client;
}) {
  const cfg = loadSecureConfig(env);
  const authorize = createAdminHandler({ env, store, fetchImpl, now });
  const read = createContactsDirectoryReader(client ?? createAdminAirtable(cfg, fetchImpl), now);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number) => json(status, { error: 'admin_request_failed' });
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const statusOnly = url.pathname === '/admin-api/contacts/status';
    if (!statusOnly && url.pathname !== '/admin-api/contacts') return denied(404);
    if (req.method !== 'GET') return denied(405);
    const params = [...url.searchParams];
    if (statusOnly ? !!url.search : params.length > 1 || params.some(([key, value]) => key !== 'includeTrials' || !/^[01]$/.test(value))) return denied(400);
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') return denied(403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);
    const enabled = contactsDirectoryEnabled(env, cfg.profile);
    if (!statusOnly && !enabled) return denied(404);
    try {
      const accessUrl = new URL(url); accessUrl.pathname = '/admin-api/access'; accessUrl.search = '';
      const access = await authorize(new Request(accessUrl, { method: 'GET', headers: req.headers }));
      if (!access.ok) return access;
      if (!(await access.json() as { authorized: boolean }).authorized) return denied(403);
      if (statusOnly) return json(200, { enabled });
      // Re-read current coach settings; only project public name/role, never PIN metadata.
      const settings = await store.get(COACH_PINS_KEY);
      const { list } = await effectiveCoaches(cfg, { get: async () => settings }, parsePinHash);
      const staff: DirectoryStaff[] = list.map((entry: { key: string; first: string; title: string }) =>
        ({ id: entry.key, name: entry.first, role: entry.title }));
      const report = await read(hstTodayString(now(), cfg.timezone), url.searchParams.get('includeTrials') === '1');
      return json(200, { ...report, staff });
    } catch { return denied(503); }
  };
}
