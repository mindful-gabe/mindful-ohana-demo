// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, hstTodayString, loadSecureConfig, parsePinHash } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { COACH_PINS_KEY, effectiveCoaches } from '../../server/coachPins.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { BILLING_MEMBERSHIPS_TABLE, BM, membershipOf } from '../../server/memberships.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, GUARDIAN_FIELDS, GUARDIAN_LINKS, NEW_GUARDIAN, SF, STU, classCodeOf, classInfoOf, classLabel, isCurrentEnrollment, isRecId, linkIds, parseAge, startedAttending, studentToPick } from '../../server/mapping.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { UpstreamError } from '../../server/airtable.mjs';
import { flagDefaultsOn } from '../../server/flagDefaults.mjs';
import { createAdminAirtable, createAdminHandler } from '../functions/admin-app';
import { readCache } from './readCache';
import { ageFromBirthdate } from './studentAge';
// @ts-expect-error existing schema module is plain JavaScript
import { STUDENT_DATA_FIELDS } from './dataViewFields.mjs';
import { classTimeOfDay, classWeekday, compareScheduledClasses } from '../../src/admin/adminClassSchedule';
import { enrollmentStatusGroup } from '../../src/admin/enrollmentStatus';
import type { DirectoryStaff } from '../../src/admin/contactsDirectoryTypes';
import {
  familyIssues,
  normalizePhoneDigits,
  type FamiliesDirectoryReport,
  type FamilyStatus,
  type FamilyGuardian,
  type FamilyHousehold,
  type FamilyMembershipSummary,
  type FamilyStudent,
  type FamilyStudentClass,
} from '../../src/admin/familiesDirectoryTypes';

type FamilyRecord = { id: string; fields?: Record<string, unknown> };
type Client = ReturnType<typeof createAdminAirtable>;

const STUDENT_LINK = 'fldDemoTYEQJkdOCx';
const MEMBER_FIELDS = [BM.name, BM.status, BM.statusApp, BM.monthlyRate, BM.billingSystem, BM.members, BM.enrollments];

const text = (raw: unknown): string =>
  Array.isArray(raw) ? raw.map(text).filter(Boolean).join(', ')
    : raw && typeof raw === 'object' && 'name' in raw ? text((raw as { name?: unknown }).name)
    : typeof raw === 'string' ? raw.trim() : '';

const ids = (raw: unknown): string[] => linkIds(raw).filter(isRecId);

const isoDate = (raw: unknown): string | null => {
  const s = text(raw).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

/** Allowlist Airtable portrait URLs only (mirrors rosterPortrait in admin-app.ts). */
function safePortrait(record: FamilyRecord): string | null {
  const { photo } = studentToPick(record);
  if (!photo) return null;
  try {
    const url = new URL(photo);
    if (
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      /^(v\d+\.airtableusercontent\.com|dl\.airtable\.com)$/.test(url.hostname)
    ) {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Feature flag MIMA_ADMIN_FAMILIES:
 * ON by default on TEST (unless explicitly 0/off/false or MIMA_FLAG_DEFAULTS=0),
 * OFF by default on LIVE / production (unless explicitly 1/on/true).
 */
export function familiesDirectoryEnabled(env: NodeJS.ProcessEnv, profile = ''): boolean {
  const value = String(env.MIMA_ADMIN_FAMILIES ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}

/**
 * The family-directory status of one enrollment, or null when it does not make a current family.
 * Reducing Soon is still enrolled (fewer classes), like Switching / Cancelling Soon, so it counts.
 * Paused enrollments: whether to include them is undecided, pending DSB/Gabe. Current behavior is to omit every pause,
 * spot held ("Enrolled! - Paused", "Enrolled! - Paused for Summer") or released ("Paused - Spot Not Held"), so this
 * returns null for them. This is directory membership only: spot / capacity counting stays in enrollmentRules.
 */
export function familyEnrollmentStatus(raw: string): FamilyStatus | null {
  const normalized = raw.replace(/^enrolled(?!\!)/i, 'Enrolled!');
  if (/^enrolled! - switching soon/i.test(normalized)) return 'Switching soon';
  if (/^enrolled! - cancell?ing soon/i.test(normalized)) return 'Cancelling soon';
  if (/^enrolled! - reducing soon/i.test(normalized)) return 'Reducing soon';
  if (enrollmentStatusGroup(normalized) === 'Active') return 'Active';
  if (/^(onboarding\/trial|trial)$/i.test(raw)) return 'Trial';
  return null;
}

function isActiveMembershipStatus(status: string | null): boolean {
  return /^active$/i.test((status ?? '').trim());
}

function lastWord(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : parts[0] ?? '';
}

function buildFamilyLabel(guardians: FamilyGuardian[], students: FamilyStudent[], guardianRecords: Map<string, FamilyRecord>): { label: string; sortKey: string } {
  const guardianLasts: string[] = [];
  for (const g of guardians) {
    const rawLast = text(guardianRecords.get(g.id)?.fields?.[NEW_GUARDIAN.last]);
    const ln = rawLast || lastWord(g.name);
    if (ln && ln !== 'unavailable' && !guardianLasts.some((x) => x.toLowerCase() === ln.toLowerCase())) {
      guardianLasts.push(ln);
    }
  }
  if (guardianLasts.length === 1) {
    return { label: `${guardianLasts[0]} family`, sortKey: guardianLasts[0].toLowerCase() };
  }
  if (guardianLasts.length > 1) {
    const shown = guardianLasts.slice(0, 2).join(' / ');
    return { label: `${shown} family`, sortKey: guardianLasts[0].toLowerCase() };
  }
  const studentLasts: string[] = [];
  for (const s of students) {
    const ln = s.lastName || lastWord(s.studentName);
    if (ln && !studentLasts.some((x) => x.toLowerCase() === ln.toLowerCase())) studentLasts.push(ln);
  }
  if (studentLasts.length >= 1) {
    return { label: `${studentLasts.slice(0, 2).join(' / ')} family`, sortKey: studentLasts[0].toLowerCase() };
  }
  const fallback = students[0]?.studentName || guardians[0]?.name || 'Unnamed family';
  return { label: fallback, sortKey: fallback.toLowerCase() };
}

export function buildFamiliesDirectory({
  today,
  classes,
  enrollments,
  students,
  guardians,
  memberships = null,
  staff = [],
  includeTrials = false,
}: {
  today: string;
  classes: FamilyRecord[];
  enrollments: FamilyRecord[];
  students: FamilyRecord[];
  guardians: FamilyRecord[];
  memberships?: FamilyRecord[] | null;
  staff?: DirectoryStaff[];
  includeTrials?: boolean;
}): FamiliesDirectoryReport {
  const studentMap = new Map(students.filter(({ id }) => isRecId(id)).map((record) => [record.id, record]));
  const guardianMap = new Map(guardians.filter(({ id }) => isRecId(id)).map((record) => [record.id, record]));
  const classMap = new Map(classes.map((record) => [record.id, record]));

  // Collect all guardian links per student (both Students.guardian_1..3 and Guardians.students inverse links).
  const studentGuardianLinks = new Map<string, Set<string>>();
  for (const { id, fields = {} } of students) {
    studentGuardianLinks.set(id, new Set<string>(GUARDIAN_LINKS.flatMap((key: string) => ids(fields[key]))));
  }
  for (const { id, fields = {} } of guardians) {
    for (const studentId of ids(fields[NEW_GUARDIAN.students])) {
      const set = studentGuardianLinks.get(studentId) ?? new Set<string>();
      set.add(id);
      studentGuardianLinks.set(studentId, set);
    }
  }

  // Track earliest non-hidden enrollment first_day_of_class across ALL enrollments (for "Member since YYYY").
  const earliestStartByStudent = new Map<string, string>();
  const studentRows = new Map<string, FamilyStudent>();

  for (const { id: enrollmentId, fields = {} } of enrollments) {
    const status = text(fields[ENR.status]);
    const first = isoDate(fields[ENR.firstDay]);
    const last = isoDate(fields[ENR.lastDay]);
    const isHidden = /hidden|zapier misfire|placeholder|chose not to enroll/i.test(status);

    for (const studentId of ids(fields[STUDENT_LINK])) {
      if (!isHidden && first) {
        const existing = earliestStartByStudent.get(studentId);
        if (!existing || first < existing) earliestStartByStudent.set(studentId, first);
      }

      const kind = familyEnrollmentStatus(status);
      if (
        !kind ||
        (kind === 'Trial' && !includeTrials) ||
        (first && first > today) ||
        (last && last < today) ||
        (kind !== 'Trial' && !isCurrentEnrollment(status.replace(/^enrolled(?!\!)/i, 'Enrolled!'), last, today))
      ) {
        continue;
      }

      const record = studentMap.get(studentId);
      if (
        !record ||
        /hidden|never contact|placeholder/i.test(text(record.fields?.[SF.type])) ||
        /placeholder/i.test(text(record.fields?.[SF.name]))
      ) {
        continue;
      }

      const sf = record.fields ?? {};
      const firstName = text(sf[SF.first]);
      const lastName = text(sf[SF.last]);
      const studentName = text(sf[SF.name]) || [firstName, lastName].filter(Boolean).join(' ') || 'Unnamed student';
      const age = ageFromBirthdate(isoDate(sf[STUDENT_DATA_FIELDS.dob]), today).age ?? parseAge(sf[SF.age]);

      const row: FamilyStudent = studentRows.get(studentId) ?? {
        studentId,
        studentName,
        firstName,
        lastName,
        photo: safePortrait(record),
        rank: text(sf[SF.rank]) || null,
        age,
        startedOn: null,
        classes: [],
        guardianIds: [...(studentGuardianLinks.get(studentId) ?? [])],
      };

      const classIds = ids(fields[ENR.classLink]);
      for (const classId of classIds.length ? classIds : ['unassigned']) {
        const cls = classMap.get(classId);
        const info = cls ? classInfoOf(cls) : null;
        const code = info ? classCodeOf(info.name, info.simpleName) : null;
        if (code === 'ID_99' || (info && /^(?:#?14|ID_14)\s*[-–]\s*credit\b/i.test(info.name))) continue;
        const name = info ? (classLabel(info.name, info.simpleName) as string) : 'Unknown class';
        const scheduled = { name, code, status: info?.active ?? '', dayOfWeek: text(cls?.fields?.[CLS.day]) };
        const minutes = classTimeOfDay(scheduled);
        const entry: FamilyStudentClass = {
          ...scheduled,
          id: classId,
          enrollmentId,
          contactStatus: kind,
          day: classWeekday(scheduled) ?? '',
          time:
            minutes < 1440
              ? `${minutes % 720 < 60 ? 12 : Math.floor((minutes % 720) / 60)}:${String(minutes % 60).padStart(2, '0')} ${minutes >= 720 ? 'PM' : 'AM'}`
              : '',
        };
        if (!row.classes.some((item) => item.id === classId && item.contactStatus === kind)) {
          row.classes.push(entry);
        }
      }
      if (row.classes.length) studentRows.set(studentId, row);
    }
  }

  for (const row of studentRows.values()) {
    const sf = studentMap.get(row.studentId)?.fields;
    const rosterStart = startedAttending(sf, []) as string | null;
    const enrollmentStart = earliestStartByStudent.get(row.studentId) ?? null;
    row.startedOn =
      rosterStart && enrollmentStart
        ? (rosterStart < enrollmentStart ? rosterStart : enrollmentStart)
        : (rosterStart ?? enrollmentStart);
    row.classes.sort(compareScheduledClasses);
  }

  // Union-Find over eligible students sharing ANY guardian record ID.
  // Phone equality NEVER merges two families.
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let cur = id;
    while (parent.has(cur)) cur = parent.get(cur)!;
    return cur;
  };
  const guardianOwner = new Map<string, string>();
  for (const student of studentRows.values()) {
    for (const gId of student.guardianIds) {
      const first = guardianOwner.get(gId);
      if (first) {
        const ra = find(first);
        const rb = find(student.studentId);
        if (ra !== rb) parent.set(rb, ra);
      } else {
        guardianOwner.set(gId, student.studentId);
      }
    }
  }

  // Group eligible students by household root.
  const householdsByRoot = new Map<string, FamilyStudent[]>();
  for (const student of studentRows.values()) {
    const r = find(student.studentId);
    const list = householdsByRoot.get(r) ?? [];
    list.push(student);
    householdsByRoot.set(r, list);
  }

  // Parse memberships (if table is accessible on this base), deduplicated per household.
  const membershipsAvailable = memberships !== null;
  const membershipsByStudent = new Map<string, FamilyMembershipSummary[]>();
  if (memberships) {
    for (const record of memberships) {
      const m = membershipOf(record);
      const summary: FamilyMembershipSummary = {
        id: m.id,
        name: m.plan || m.name || 'Membership',
        status: m.status || null,
        monthlyRate: m.monthlyRate ?? null,
        billingSystem: m.billingSystem || null,
        active: isActiveMembershipStatus(m.status),
        coveredStudentIds: [...new Set<string>(m.studentIds)],
      };
      for (const studentId of summary.coveredStudentIds) {
        const list = membershipsByStudent.get(studentId) ?? [];
        list.push(summary);
        membershipsByStudent.set(studentId, list);
      }
    }
  }

  const families: FamilyHousehold[] = [];
  for (const [rootId, famStudents] of householdsByRoot) {
    famStudents.sort((a, b) => a.studentName.localeCompare(b.studentName) || a.studentId.localeCompare(b.studentId));

    // Collect distinct guardians across all students in this household.
    const guardianIdSet = new Set<string>();
    for (const s of famStudents) {
      for (const gId of s.guardianIds) guardianIdSet.add(gId);
    }

    const famGuardians: FamilyGuardian[] = [...guardianIdSet].map((gId) => {
      const gf = guardianMap.get(gId)?.fields ?? {};
      const name = [text(gf[NEW_GUARDIAN.first]), text(gf[NEW_GUARDIAN.last])].filter(Boolean).join(' ') || 'Guardian name unavailable';
      const phone = text(gf[NEW_GUARDIAN.phone]) || null;
      const email = text(gf[NEW_GUARDIAN.email]) || null;
      const relSet = new Set<string>();
      for (const s of famStudents) {
        const sf = studentMap.get(s.studentId)?.fields ?? {};
        GUARDIAN_LINKS.forEach((key: string, idx: number) => {
          if (ids(sf[key]).includes(gId)) {
            const rel = text(sf[GUARDIAN_FIELDS[idx].relationship]);
            if (rel) relSet.add(rel);
          }
        });
      }
      return {
        id: gId,
        name,
        relationships: [...relSet],
        phone,
        email,
        missingPhone: !phone,
        missingEmail: !email,
      };
    }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

    // Deduplicate memberships across siblings in the same household (active first, then name).
    const famMembershipMap = new Map<string, FamilyMembershipSummary>();
    const studentIdSet = new Set(famStudents.map((s) => s.studentId));
    for (const s of famStudents) {
      for (const m of membershipsByStudent.get(s.studentId) ?? []) {
        if (!famMembershipMap.has(m.id)) {
          famMembershipMap.set(m.id, {
            ...m,
            coveredStudentIds: m.coveredStudentIds.filter((id) => studentIdSet.has(id)),
          });
        }
      }
    }
    const famMemberships = [...famMembershipMap.values()].sort(
      (a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name),
    );

    const { label, sortKey } = buildFamilyLabel(famGuardians, famStudents, guardianMap);
    families.push({
      id: `fam:${rootId}`,
      label,
      sortKey,
      students: famStudents,
      guardians: famGuardians,
      memberships: famMemberships,
      flags: {
        noGuardian: famGuardians.length === 0,
        missingPhone: famGuardians.some((g) => g.missingPhone),
        missingEmail: famGuardians.some((g) => g.missingEmail),
        duplicatePhoneFamilies: 0,
      },
    });
  }

  // Compute duplicate-phone counts across distinct families.
  const phoneToFamilies = new Map<string, Set<string>>();
  for (const fam of families) {
    for (const g of fam.guardians) {
      const digits = normalizePhoneDigits(g.phone);
      if (!digits) continue;
      const set = phoneToFamilies.get(digits) ?? new Set<string>();
      set.add(fam.id);
      phoneToFamilies.set(digits, set);
    }
  }
  for (const fam of families) {
    const others = new Set<string>();
    for (const g of fam.guardians) {
      const digits = normalizePhoneDigits(g.phone);
      if (!digits) continue;
      for (const otherId of phoneToFamilies.get(digits) ?? []) {
        if (otherId !== fam.id) others.add(otherId);
      }
    }
    fam.flags.duplicatePhoneFamilies = others.size;
  }

  families.sort((a, b) => a.sortKey.localeCompare(b.sortKey) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));

  // Deduplicated totals across all families.
  const uniqueGuardians = new Set<string>();
  const activeMembershipsCounted = new Set<string>();
  let activeMonthlyCents = 0;
  let familiesWithIssues = 0;
  let multiChildFamilies = 0;
  let totalStudents = 0;

  for (const fam of families) {
    totalStudents += fam.students.length;
    if (fam.students.length >= 2) multiChildFamilies += 1;
    if (familyIssues(fam.flags).length > 0) familiesWithIssues += 1;
    for (const g of fam.guardians) uniqueGuardians.add(g.id);
    for (const m of fam.memberships) {
      if (m.active && m.monthlyRate !== null && !activeMembershipsCounted.has(m.id)) {
        activeMembershipsCounted.add(m.id);
        activeMonthlyCents += Math.round(m.monthlyRate * 100);
      }
    }
  }

  return {
    asOf: today,
    families,
    staff: [...staff].sort((a, b) => a.name.localeCompare(b.name)),
    membershipsAvailable,
    totals: {
      families: families.length,
      multiChildFamilies,
      students: totalStudents,
      guardians: uniqueGuardians.size,
      familiesWithIssues,
      activeMonthlyTotalCents: membershipsAvailable ? activeMonthlyCents : null,
    },
  };
}

export function createFamiliesDirectoryReader(client: Client, now = Date.now) {
  const cache = readCache<Omit<FamiliesDirectoryReport, 'staff'>>(60_000, 2, now);
  return (today: string, includeTrials = false) =>
    cache(`${today}:${includeTrials}`, async () => {
      try {
        const full = (page: { complete: boolean; records: FamilyRecord[] }) => {
          if (!page.complete) throw new Error('Incomplete families read');
          return page.records;
        };
        const [classes, enrollments, students, guardians, memberships] = await Promise.all([
          client.adminClasses(Object.values<string>(CLS)).then(full),
          client.adminEnrollments([STUDENT_LINK, ENR.classLink, ENR.status, ENR.firstDay, ENR.lastDay], 'all').then(full),
          client
            .adminStudents([
              SF.name,
              SF.first,
              SF.last,
              SF.type,
              SF.rank,
              SF.photo,
              SF.age,
              STU.firstDayCurrent,
              STU.firstDayPrevious,
              STU.firstDayLegacy,
              STUDENT_DATA_FIELDS.dob,
              ...GUARDIAN_LINKS,
              ...GUARDIAN_FIELDS.map((entry: { relationship: string }) => entry.relationship),
            ])
            .then(full),
          client.adminGuardians(Object.values<string>(NEW_GUARDIAN)).then(full),
          BILLING_MEMBERSHIPS_TABLE
            ? client
                .adminMemberships(MEMBER_FIELDS)
                .then(full)
                .catch((error: unknown) => {
                  if (error instanceof UpstreamError) {
                    const { status, upstreamStatus } = error as { status: number; upstreamStatus?: number };
                    if ([403, 404].includes(upstreamStatus ?? status)) return null;
                  }
                  throw error;
                })
            : Promise.resolve(null),
        ]);
        return buildFamiliesDirectory({ today, classes, enrollments, students, guardians, memberships, includeTrials });
      } catch {
        throw new Error('Families directory unavailable');
      }
    });
}

export function createFamiliesDirectoryHandler({
  env,
  store,
  fetchImpl = fetch,
  now = Date.now,
  client,
}: {
  env: NodeJS.ProcessEnv;
  store: { get(key: string): Promise<unknown> };
  fetchImpl?: typeof fetch;
  now?: () => number;
  client?: Client;
}) {
  const cfg = loadSecureConfig(env);
  const authorize = createAdminHandler({ env, store, fetchImpl, now });
  const read = createFamiliesDirectoryReader(client ?? createAdminAirtable(cfg, fetchImpl), now);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number) => json(status, { error: 'admin_request_failed' });

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const statusOnly = url.pathname === '/admin-api/families/status';
    if (!statusOnly && url.pathname !== '/admin-api/families') return denied(404);
    if (req.method !== 'GET') return denied(405);
    const params = [...url.searchParams];
    if (statusOnly ? !!url.search : params.length > 1 || params.some(([key, value]) => key !== 'includeTrials' || !/^[01]$/.test(value))) {
      return denied(400);
    }
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') {
      return denied(403);
    }
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);

    const enabled = familiesDirectoryEnabled(env, cfg.profile);
    if (!statusOnly && !enabled) return denied(404);

    try {
      const accessUrl = new URL(url);
      accessUrl.pathname = '/admin-api/access';
      accessUrl.search = '';
      const access = await authorize(new Request(accessUrl, { method: 'GET', headers: req.headers }));
      if (!access.ok) return access;
      if (!(await (access.json() as Promise<{ authorized: boolean }>)).authorized) return denied(403);
      if (statusOnly) return json(200, { enabled });

      const settings = await store.get(COACH_PINS_KEY);
      const { list } = await effectiveCoaches(cfg, { get: async () => settings }, parsePinHash);
      const staff: DirectoryStaff[] = list.map((entry: { key: string; first: string; title: string }) => ({
        id: entry.key,
        name: entry.first,
        role: entry.title,
      }));
      const report = await read(hstTodayString(now(), cfg.timezone), url.searchParams.get('includeTrials') === '1');
      return json(200, { ...report, staff });
    } catch {
      return denied(503);
    }
  };
}
