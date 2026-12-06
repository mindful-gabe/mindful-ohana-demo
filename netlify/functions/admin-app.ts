import { classHealth, healthPage, healthParams, HEALTH_ATTENDANCE_DAYS } from '../admin/dataHealth';
import type { DataHealthIssue, DataHealthPage } from '../../src/admin/dataHealthTypes';
import { readCache } from '../admin/readCache';
import { getStore } from '@netlify/blobs';
// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, hstTodayString, loadSecureConfig, parsePinHash, verifySession } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { COACH_PINS_KEY, coachSessionGuard } from '../../server/coachPins.mjs';
import { canOpenAdmin } from '../../server/adminAccess.mjs';
import { createSquareStoreReader } from '../admin/squareStore';
// @ts-expect-error existing server module is plain JavaScript
import { BILLING_MEMBERSHIPS_TABLE, BM, membershipOf } from '../../server/memberships.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLASSES_TABLE, CLS, ENROLLMENTS_TABLE, ENR, GUARDIANS_TABLE, GUARDIAN_LINKS, NEW_GUARDIAN, HISTORICAL_TABLE, PICK_RANK_FIELD, PICK_START_FIELDS, SF, STU, STUDENTS_TABLE, STUDENT_ROW_FIELDS, addDaysIso, classCodeOf, classInfoOf, classLabel, fieldsFor, isCurrentEnrollment, isRecId, isTaggedRow, linkIds, parseAge, rateFor, startedAttending, studentEvents, studentRankOf, studentToPick, windowStartIso } from '../../server/mapping.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { createRateLimiter, createAirtableClient, UpstreamError } from '../../server/airtable.mjs';
import { buildStudentProfileSummary } from '../admin/studentProfileSummary';
import { buildBillingGaps } from '../admin/billingGaps';
import type { BillingGapsReport } from '../../src/admin/billingGapsTypes';
import { adminRateCard, readRatePlans } from '../admin/rateCard';
import { featureSettings } from '../admin/featureSettings';
import { guardianSearchParams, searchGuardians } from '../admin/guardianDirectory';
import { createContactsDirectoryHandler } from '../admin/contactsDirectory';
import { createFamiliesDirectoryHandler } from '../admin/familiesDirectory';
// @ts-expect-error existing schema module is plain JavaScript
import { CLASS_DATA_FIELDS, ENROLLMENT_DATA_FIELDS, STUDENT_DATA_FIELDS } from '../admin/dataViewFields.mjs';
import { countsTowardSpots, enrollmentStatusGroup, statusGroups } from '../../src/admin/enrollmentStatus';
import { flagOn } from '../../server/flagDefaults.mjs';
import { buildAttendanceReport } from '../admin/attendanceReport';
import { createAttendanceTrendsHandler } from '../admin/attendanceTrends';
import { createTrialsWaitlistHandler } from '../admin/trialsWaitlist';
import { createBirthdaysHandler } from '../admin/birthdays';
import { createRollingAttendanceHandler } from '../admin/rollingAttendance';
import { createFeatureFlagsViewHandler } from '../admin/featureFlagsView';
import { createAdminDeclutterHandler } from '../admin/adminDeclutter';
import { createAdminHomeHandler } from '../admin/adminHome';
import { allowlistedPhotos, createAdminPersonLineHandler, isAllowedPortraitUrl } from '../admin/adminPersonLine';
import { createAdminSidebarHandler } from '../admin/adminSidebar';
import { createDoTodayHandler } from '../admin/doToday';
import { createDoTodayRelevanceHandler } from '../admin/doTodayRelevance';
import { GROUP_TEXTS_STORE_NAME, createGroupTextsHandler, createNetlifyGroupTextsStore } from '../admin/groupTexts';
import { BILLING_JOBS_STORE_NAME, createBillingJobsHandler, createNetlifyBillingJobsStore } from '../admin/billingJobs';
import { createEnrollmentActionsHandler } from '../admin/enrollmentActions';
import { createPauseStudentHandler } from '../admin/pauseStudent';
import { archiveHistoryFields, archiveReportFields, buildStudentHistory, studentAttendanceCandidates } from '../admin/unifiedAttendance';
import type { EnrollmentDirectoryRow } from '../../src/admin/enrollmentDirectoryTypes';
import { ageFromBirthdate } from '../admin/studentAge';
import type { StudentDirectoryRow } from '../../src/admin/studentDirectoryTypes';
import { validReportRange } from '../../src/admin/reportTypes';
import type {
  AdminAccess, AdminBilling, AdminClass, AdminDayRoster, AdminEnrollment, AdminMembership, AdminStudent,
} from '../../src/admin/types';

export { readSquareAvailability } from '../admin/squareStore';

type RecordFields = Record<string, unknown>;
type AirtableRecord = { id: string; fields?: RecordFields };
type AirtablePage = { complete: boolean; records: AirtableRecord[] };
interface AirtableClient {
  missingEnrollmentClasses(fields: string[]): Promise<AirtablePage>;
  missingStudentBirthdates(fields: string[]): Promise<AirtablePage>;
  missingAttendanceEnrollments(from: string, to: string, fields: string[]): Promise<AirtablePage>;
  adminRatePlans(): Promise<AirtablePage>;
  adminClasses(fields: string[]): Promise<AirtablePage>;
  adminEnrollments(fields: string[], scope?: 'all' | 'day'): Promise<AirtablePage>;
  adminEnrollmentRecords(fields: string[], ids: string[]): Promise<AirtableRecord[]>;
  adminGuardians(fields: string[]): Promise<AirtablePage>;
  adminGuardianContacts(ids: string[], fields: string[]): Promise<AirtableRecord[]>;
  adminStudents(fields: string[]): Promise<AirtablePage>;
  adminMemberships(fields: string[]): Promise<AirtablePage>;
  archiveRowsBetween(from: string, to: string, fields: string[]): Promise<AirtablePage>;
  adminStudentHistory(currentIds: string[], historicalIds: string[], historicalFields: string[]): Promise<[AirtableRecord[], AirtableRecord[]]>;
  studentRecord(id: string, fields: string[]): Promise<AirtableRecord | null>;
  studentNames(ids: string[], fields?: string[]): Promise<AirtableRecord[]>;
  rowsBetween(start: string, end: string, fields: string[]): Promise<AirtablePage>;
}

export function createAdminAirtable(
  cfg: ReturnType<typeof loadSecureConfig>, fetchImpl: typeof fetch, limiter?: (fn: () => Promise<unknown>) => Promise<unknown>,
): AirtableClient {
  const schedule = limiter ?? createRateLimiter(cfg.rps);
  const client = createAirtableClient(cfg, {
    fetchImpl: (url: URL | RequestInfo, init: RequestInit) => fetchImpl(url, { ...init, signal: AbortSignal.timeout(5_000) }),
    limiter: schedule, allowAdminReads: true,
  });
  const { listAll, readByIds } = client.adminRead;
  const attendanceFields = fieldsFor(cfg.fields.absent);
  const tagged = cfg.fields.tagged;
  const currentHistoryFields = STUDENT_ROW_FIELDS.map((key: keyof typeof attendanceFields) => attendanceFields[key]);
  if (tagged) currentHistoryFields.push(tagged);
  return {
    missingEnrollmentClasses: (fields) => listAll(ENROLLMENTS_TABLE, 'NOT({class_linked})', fields, { maxPages: 50 }),
    missingStudentBirthdates: (fields) => listAll(STUDENTS_TABLE, 'NOT({birthdate_DOB})', fields, { maxPages: 50 }),
    missingAttendanceEnrollments: async (from, to, fields) => {
      const result: AirtablePage = await listAll(cfg.table,
        `AND(NOT({enrollment_linked}), IS_AFTER({attendance_date}, '${addDaysIso(from, -1)}'), IS_BEFORE({attendance_date}, '${addDaysIso(to, 1)}'))`,
        tagged ? [...fields, tagged] : fields, { maxPages: 50 });
      return { ...result, records: result.records.filter((record) => !isTaggedRow(record, tagged)) };
    },
    adminRatePlans: () => readRatePlans(cfg, fetchImpl, schedule),
    adminClasses: (fields) => listAll(CLASSES_TABLE, '', fields, { maxPages: 20 }),
    adminEnrollments: (fields, scope) => listAll(ENROLLMENTS_TABLE,
      scope === 'all' ? '' : scope === 'day' ? dayRosterEnrollmentFormula : enrolledFormula, fields, { maxPages: 30 }),
    adminEnrollmentRecords: (fields, ids) => readByIds(ENROLLMENTS_TABLE, ids, fields),
    adminGuardians: (fields) => listAll(GUARDIANS_TABLE, '', fields, { maxPages: 50 }),
    adminGuardianContacts: (ids, fields) => readByIds(GUARDIANS_TABLE, ids, fields),
    adminStudents: (fields) => listAll(STUDENTS_TABLE, '', fields, { maxPages: 50 }),
    adminMemberships: (fields) => listAll(BILLING_MEMBERSHIPS_TABLE, '', fields, { maxPages: 30 }),
    archiveRowsBetween: (from, to, fields) => listAll(HISTORICAL_TABLE,
      `AND(IS_AFTER({date}, '${addDaysIso(from, -1)}'), IS_BEFORE({date}, '${addDaysIso(to, 1)}'))`,
      fields, { maxPages: 30 }),
    adminStudentHistory: (currentIds, historicalIds, historicalFields) => Promise.all([
      readByIds(cfg.table, currentIds, currentHistoryFields)
        .then((rows: AirtableRecord[]) => rows.filter((row) => !isTaggedRow(row, tagged))),
      readByIds(HISTORICAL_TABLE, historicalIds, historicalFields),
    ]),
    studentRecord: client.studentRecord,
    studentNames: (ids, fields = NAME_FIELDS) => readByIds(STUDENTS_TABLE, ids, fields),
    rowsBetween: client.rowsBetween,
  };
}

const { capacity: CAPACITY, filled: FILLED, available: AVAILABLE } = CLASS_DATA_FIELDS;
const ENROLLMENT_STUDENT = 'fldDemoTYEQJkdOCx';
const CURRENT_ROWS = 'fldDemorhALfUABLK';
const HISTORICAL_ROWS = 'fldDemoMlrKOKKOfL';
const ENROLLMENT_FIELDS = [ENROLLMENT_STUDENT, ENR.classLink, ENR.status, ENR.firstDay, ENR.lastDay];
const NAME_FIELDS = [SF.name, SF.first, SF.last];
const DAY_STUDENT_FIELDS = [...NAME_FIELDS, SF.rank, SF.photo];
const PERSON_FIELDS = [...NAME_FIELDS, PICK_RANK_FIELD, SF.rank, SF.photo, ...PICK_START_FIELDS];
const enrolledFormula = 'FIND("enrolled", LOWER({status}&""))';
const additionalDayStatuses = [
  'assistant', 'junior assistant', 'assisting', 'assisting - paused', 'coach', 'coaching staff', 'head coach',
  'parent enrollment', 'waitlisted', 'onboarding/trial', 'paused - spot not held',
];
const dayRosterEnrollmentFormula = `OR(${[enrolledFormula, ...additionalDayStatuses.map(
  (status) => `LOWER(TRIM({status}&""))="${status}"`,
)].join(', ')})`;
const MEMBER_FIELDS = [BM.name, BM.status, BM.statusApp, BM.monthlyRate, BM.billingSystem, BM.members, BM.enrollments];

function value(raw: unknown): string {
  if (Array.isArray(raw)) return raw.map(value).filter(Boolean).join(', ');
  if (raw && typeof raw === 'object' && 'name' in raw) return value(raw.name);
  return typeof raw === 'string' ? raw.trim() : '';
}

function day(raw: unknown): string | null {
  const date = value(raw).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

function count(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isSafeInteger(raw) ? raw : null;
}

function names(record: AirtableRecord) {
  const fields = record.fields ?? {};
  const first = value(fields[SF.first]);
  const last = value(fields[SF.last]);
  return { id: record.id, first, last, name: value(fields[SF.name]) || [first, last].filter(Boolean).join(' ') || 'Unnamed student' };
}

function fullRecords(result: AirtablePage): AirtableRecord[] {
  if (!result.complete) throw new Error('Incomplete Airtable response');
  return result.records;
}

// At MiMA's ~2,000 students, a scan takes ~20 pages. Above 500 IDs, 25-ID batches take more requests.
export const STUDENT_LOOKUP_BATCH_LIMIT = 500;

function isScheduleClass(record: AirtableRecord) {
  const { name, simpleName } = classInfoOf(record);
  return classCodeOf(name, simpleName) !== 'ID_99' &&
    !/^(?:#?14|ID_14)\s*[-–]\s*credit\b/i.test(name.trim());
}

function enrollmentFieldsOf(fields: RecordFields) {
  const classId: string | null = linkIds(fields[ENR.classLink])[0] ?? null;
  return {
    classId, status: value(fields[ENR.status]),
    firstDay: day(fields[ENR.firstDay]), lastDay: day(fields[ENR.lastDay]),
  };
}

function* enrollmentLinksOf(records: AirtableRecord[]): Generator<Omit<AdminEnrollment, 'className'>> {
  const seen = new Set<string>();
  for (const { id, fields = {} } of records) {
    const parsed = enrollmentFieldsOf(fields);
    for (const studentId of linkIds(fields[ENROLLMENT_STUDENT]).filter(isRecId)) {
      const key = `${id}:${studentId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      yield { id, studentId, ...parsed };
    }
  }
}

function enrollmentsOf(records: AirtableRecord[], label: (classId: string | null) => string): AdminEnrollment[] {
  return Array.from(enrollmentLinksOf(records), (entry) => ({ ...entry, className: label(entry.classId) }));
}

function currentEnrollment(enrollment: Pick<AdminEnrollment, 'status' | 'firstDay' | 'lastDay'>, today: string) {
  const status = enrollment.status.replace(/^enrolled(?!\!)/i, 'Enrolled!');
  return /^enrolled!/i.test(status) && !/spot not held/i.test(status) &&
    (!enrollment.firstDay || enrollment.firstDay <= today) &&
    isCurrentEnrollment(status, enrollment.lastDay, today);
}

function isDayEnrollment(entry: AdminEnrollment, today: string) {
  if (entry.firstDay && entry.firstDay > today || entry.lastDay && entry.lastDay < today) return false;
  return currentEnrollment(entry, today) || additionalDayStatuses.includes(entry.status.toLowerCase()) ||
    enrollmentStatusGroup(entry.status) === 'Not held';
}

function rosterPortrait(record: AirtableRecord): string | null {
  return isAllowedPortraitUrl(studentToPick(record).photo);
}

function membershipList(records: AirtableRecord[], enrollments: AdminEnrollment[]) {
  const byStudent = new Map<string, AdminMembership[]>();
  const enrollmentById = new Map(enrollments.map((enrollment) => [`${enrollment.studentId}:${enrollment.id}`, enrollment]));
  for (const record of records) {
    const member = membershipOf(record);
    const ids: string[] = linkIds(record.fields?.[BM.enrollments]);
    for (const studentId of new Set<string>(member.studentIds)) {
      const list = byStudent.get(studentId) ?? [];
      list.push({
        id: member.id, name: member.plan || member.name, status: member.status,
        monthlyRate: member.monthlyRate, billingSystem: member.billingSystem,
        enrollments: ids.flatMap((id) => {
          const enrollment = enrollmentById.get(`${studentId}:${id}`);
          return enrollment ? [enrollment] : [];
        }),
      });
      byStudent.set(studentId, list);
    }
  }
  return byStudent;
}

export function createAdminData(client: AirtableClient, absentField: string, now = Date.now) {
  const fields = fieldsFor(absentField);
  const reportFields = [fields.date, fields.student, fields.classLink, fields.detail, fields.present, fields.absent];
  const attendanceFields = [...reportFields, fields.enrollment];
  const cachedClasses = readCache<AirtableRecord[]>(10 * 60_000, 1, now);
  const classRecords = () => cachedClasses('classes', () => client.adminClasses(
    [...Object.values<string>(CLS), ...Object.values<string>(CLASS_DATA_FIELDS)],
  ).then(fullRecords));
  const cachedEnrollments = readCache<AirtableRecord[]>(60_000, 4, now);
  const currentEnrollments = () => cachedEnrollments('current', () => client.adminEnrollments(ENROLLMENT_FIELDS).then(fullRecords));
  const allEnrollments = () => cachedEnrollments('all', () => client.adminEnrollments(
    [...ENROLLMENT_FIELDS, ...Object.values<string>(ENROLLMENT_DATA_FIELDS)], 'all',
  ).then(fullRecords));
  const cachedWindow = readCache<AirtableRecord[]>(45_000, 1, now);
  const recentAttendance = (today: string) => cachedWindow(today, () =>
    client.rowsBetween(windowStartIso(today), today, attendanceFields).then(fullRecords));
  const cachedGuardians = readCache<AirtablePage>(2 * 60_000, 1, now);
  const guardianIndex = (fields: string[]) => cachedGuardians(fields.join(','), async () => {
    const records = fullRecords(await client.adminGuardians(fields));
    return { records, complete: true };
  });
  const cachedStudentLinks = readCache<AirtablePage>(90_000, 1, now);
  const studentLinks = (fields: string[]) => cachedStudentLinks(fields.join(','), async () => {
    const records = fullRecords(await client.adminStudents(fields));
    return { records, complete: true };
  });
  const cachedMemberships = readCache<AirtableRecord[] | null>(90_000, 1, now);
  const membershipRecords = () => cachedMemberships('memberships', () =>
    client.adminMemberships(MEMBER_FIELDS).then(fullRecords).catch((error) => {
      if (error instanceof UpstreamError) {
        const { status, upstreamStatus } = error as { status: number; upstreamStatus?: number };
        if ([403, 404].includes(upstreamStatus ?? status)) return null;
      }
      throw error;
    }));
  type StudentPerson = { name: string; rank: string | null; photos: { id: string; url: string }[]; startedOn: string | null };
  // Keep the complete directory scan available to the other person joins.
  let directoryStudents: { expires: number; byId: Map<string, AirtableRecord> } | undefined;
  const cachedDirectoryStudents = readCache<AirtableRecord[]>(60_000, 1, now);
  const directoryStudentRecords = () => cachedDirectoryStudents('students', () =>
    client.adminStudents([...NAME_FIELDS, SF.age, SF.enrolled, PICK_RANK_FIELD, SF.rank, SF.photo, ...PICK_START_FIELDS, SF.type, STU.enrollments,
      ...Object.values<string>(STUDENT_DATA_FIELDS), ...GUARDIAN_LINKS]).then(fullRecords).then((records) => {
        directoryStudents = { expires: now() + 60_000, byId: new Map(records.map((record) => [record.id, record])) };
        return records;
      }));
  const cachedPersonBatches = readCache<Map<string, StudentPerson>>(60_000, 8, now);
  const cachedPeople = readCache<Map<string, StudentPerson>>(5 * 60_000, 1, now);
  const studentPersonIndex = () => cachedPeople('people', () => client.adminStudents(PERSON_FIELDS).then(fullRecords).then(peopleById));
  const studentNameIndex = () => studentPersonIndex().then((people) => new Map([...people].map(([id, person]) => [id, person.name])));
  // Gabe 23 Nov 2026: Billing needs "enrolled?" too (active students = enrolled "yes", the Students list's default), in the
  // same one names scan the billing read already did.
  const cachedBillingStudents = readCache<{ id: string; name: string; enrolled: boolean }[]>(5 * 60_000, 1, now);
  const billingStudentIndex = () => cachedBillingStudents('billing-students', () => client.adminStudents([...NAME_FIELDS, SF.enrolled])
    .then(fullRecords)
    .then((records) => records.map((record) => ({ id: record.id, name: names(record).name, enrolled: /^yes$/i.test(value(record.fields?.[SF.enrolled])) }))));

  function namesById(records: AirtableRecord[]) {
    return new Map(records.map((record) => {
      const { id, name } = names(record);
      return [id, name];
    }));
  }

  function peopleById(records: AirtableRecord[]) {
    return new Map<string, StudentPerson>(records.map((record) => {
      const { id, name } = names(record);
      const recordFields = record.fields ?? {};
      return [id, {
        name,
        rank: studentRankOf(recordFields, { fallbackToText: true }),
        photos: allowlistedPhotos(record, SF.photo),
        startedOn: startedAttending(recordFields, []),
      }];
    }));
  }

  async function joinStudents<T>(
    ids: string[],
    index: (records: AirtableRecord[]) => Map<string, T>,
    batchRead: (ids: string[]) => Promise<Map<string, T>>,
    fullRead: () => Promise<Map<string, T>>,
  ) {
    const snapshot = directoryStudents && directoryStudents.expires > now() ? directoryStudents.byId : undefined;
    const hits: AirtableRecord[] = [];
    const misses: string[] = [];
    for (const id of new Set(ids)) {
      const record = snapshot?.get(id);
      if (record) hits.push(record);
      else misses.push(id);
    }
    const joined = index(hits);
    if (misses.length) {
      const fetched = misses.length <= STUDENT_LOOKUP_BATCH_LIMIT ? await batchRead(misses) : await fullRead();
      for (const id of misses) {
        const value = fetched.get(id);
        if (value !== undefined) joined.set(id, value);
      }
    }
    return joined;
  }

  function namesFor(ids: string[]) {
    return joinStudents(ids, namesById, (missing) => client.studentNames(missing).then(namesById), studentNameIndex);
  }

  function peopleFor(ids: string[]) {
    return joinStudents(ids, peopleById, (missing) =>
      cachedPersonBatches(missing.sort().join(','), () => client.studentNames(missing, PERSON_FIELDS).then(peopleById)),
    studentPersonIndex);
  }

  function classLabels(records: AirtableRecord[]) {
    const labels = new Map(records.map((record) => {
      const info = classInfoOf(record);
      return [record.id, classLabel(info.name, info.simpleName)];
    }));
    return (id: string | null) => (id && labels.get(id)) || 'Unknown class';
  }

  function classOverview(record: AirtableRecord): Omit<AdminClass, 'enrollments' | 'heldNotCounted'> {
    const info = classInfoOf(record);
    const capacity = count(record.fields?.[CAPACITY]);
    const filled = count(record.fields?.[FILLED]);
    const available = count(record.fields?.[AVAILABLE]) ?? (capacity === null || filled === null ? null : capacity - filled);
    return {
      id: record.id, name: classLabel(info.name, info.simpleName), code: classCodeOf(info.name, info.simpleName),
      status: info.active || 'Status not recorded', capacity, filled, available, overbooked: available !== null && available < 0,
      dayOfWeek: value(record.fields?.[CLS.day]),
      ageGroup: value(record.fields?.[CLASS_DATA_FIELDS.ageGroup]),
      location: value(record.fields?.[CLASS_DATA_FIELDS.location]),
      availabilityLabel: value(record.fields?.[CLASS_DATA_FIELDS.availability]),
    };
  }

  const issueRows = readCache<AirtableRecord[]>(90_000, 4, now);

  return {
    async dataHealth(issue: Exclude<DataHealthIssue, 'negative-spots' | 'square-mismatch'>, page: number, today: string): Promise<DataHealthPage> {
      if (issue === 'student-dob') {
        const rows = await issueRows(issue, async () => fullRecords(await client.missingStudentBirthdates(
          [...NAME_FIELDS, STUDENT_DATA_FIELDS.dob],
        )).filter((row) => !value(row.fields?.[STUDENT_DATA_FIELDS.dob])));
        const result = healthPage(rows.map(names).sort((a, b) => a.name.localeCompare(b.name)), page);
        return { ...result, items: result.items.map(({ id, name }) => ({ id, title: name, detail: 'Date of birth missing', student: { id, name } })) };
      }

      if (issue === 'enrollment-class') {
        const rows = await issueRows(issue, async () => fullRecords(await client.missingEnrollmentClasses(
          [ENROLLMENT_STUDENT, ENR.classLink, ENR.status, ENR.firstDay, ENR.lastDay],
        )).filter((row) => !linkIds(row.fields?.[ENR.classLink]).length)
          .sort((a, b) => (day(b.fields?.[ENR.firstDay]) ?? '').localeCompare(day(a.fields?.[ENR.firstDay]) ?? '') || a.id.localeCompare(b.id)));
        const result = healthPage(rows, page);
        const ids = result.items.map((row) => linkIds(row.fields?.[ENROLLMENT_STUDENT]).find(isRecId));
        const students = await namesFor(ids.filter((id): id is string => Boolean(id)));
        return { ...result, items: result.items.map(({ id, fields }, index) => {
          const studentId = ids[index];
          const name = studentId ? students.get(studentId) : undefined;
          return { id, title: name ?? 'Student unavailable', detail: value(fields?.[ENR.status]) || 'Status not recorded',
            date: day(fields?.[ENR.firstDay]) ?? undefined, ...(studentId && name ? { student: { id: studentId, name } } : {}) };
        }) };
      }

      const from = addDaysIso(today, 1 - HEALTH_ATTENDANCE_DAYS);
      const rows = await issueRows(`${issue}:${today}`, async () => fullRecords(await client.missingAttendanceEnrollments(from, today,
        [fields.date, fields.student, fields.classLink, fields.enrollment, fields.detail],
      )).filter((row) => {
        const date = day(row.fields?.[fields.date]);
        return date && date >= from && date <= today && !linkIds(row.fields?.[fields.enrollment]).length;
      }).sort((a, b) => (day(b.fields?.[fields.date]) ?? '').localeCompare(day(a.fields?.[fields.date]) ?? '') || a.id.localeCompare(b.id)));
      const result = healthPage(rows, page);
      const ids = result.items.map((row) => linkIds(row.fields?.[fields.student]).find(isRecId));
      const [students, classes] = await Promise.all([namesFor(ids.filter((id): id is string => Boolean(id))), classRecords()]);
      const label = classLabels(classes);
      return { ...result, period: { from, to: today }, items: result.items.map(({ id, fields: row }, index) => {
        const studentId = ids[index];
        const name = studentId ? students.get(studentId) : undefined;
        const classId = linkIds(row?.[fields.classLink]).find(isRecId) ?? null;
        return { id, title: name ?? 'Student unavailable', detail: [label(classId), value(row?.[fields.detail])].filter(Boolean).join(' · '),
          date: day(row?.[fields.date]) ?? undefined, ...(studentId && name ? { student: { id: studentId, name } } : {}) };
      }) };
    },

    async classSummary() {
      return (await classRecords()).filter(isScheduleClass).map(classOverview);
    },

    async dayRosters(today: string): Promise<AdminDayRoster[]> {
      const [classes, records] = await Promise.all([
        classRecords(),
        client.adminEnrollments(ENROLLMENT_FIELDS, 'day').then(fullRecords),
      ]);
      const label = classLabels(classes);
      const rosterEntries = enrollmentsOf(records, label).filter((entry) => entry.classId && isDayEnrollment(entry, today));
      const students = await client.studentNames([...new Set(rosterEntries.map(({ studentId }) => studentId))], DAY_STUDENT_FIELDS);
      const studentCards = new Map(students.map((record) => [record.id, {
        studentName: names(record).name, rank: value(record.fields?.[SF.rank]) || null, photo: rosterPortrait(record),
      }]));
      const byClass = new Map<string, AdminDayRoster['enrollments']>();
      for (const { id, studentId, classId, status } of rosterEntries) {
        if (!classId) continue;
        const roster = byClass.get(classId) ?? [];
        const student = studentCards.get(studentId) ?? { studentName: 'Unknown student', rank: null, photo: null };
        roster.push({ id, studentId, status, ...student });
        byClass.set(classId, roster);
      }
      return classes.filter(isScheduleClass).map((record) => {
        const info = classInfoOf(record);
        return {
          id: record.id, name: label(record.id), status: info.active || 'Status not recorded',
          code: classCodeOf(info.name, info.simpleName), dayOfWeek: value(record.fields?.[CLS.day]),
          enrollments: byClass.get(record.id) ?? [],
        };
      });
    },

    async enrollmentDirectory(today: string, scope: 'current' | 'all'): Promise<EnrollmentDirectoryRow[]> {
      const recordsRead = scope === 'all' ? allEnrollments() : cachedEnrollments('directory-current', () => client.adminEnrollments(
        [...ENROLLMENT_FIELDS, ...Object.values<string>(ENROLLMENT_DATA_FIELDS)],
      ).then(fullRecords));
      const directoryRead = recordsRead.then(async (records) => {
        const enrollments = Array.from(enrollmentLinksOf(records)).filter((e) => scope === 'all' || currentEnrollment(e, today));
        const fieldsByEnrollment = new Map(records.map(({ id, fields = {} }) => [id, fields]));
        const referencedIds = [...new Set<string>(records.flatMap(({ fields = {} }) => [
          ...linkIds(fields[ENROLLMENT_DATA_FIELDS.switchedFrom]), ...linkIds(fields[ENROLLMENT_DATA_FIELDS.switchedTo]),
        ]).filter((id) => !fieldsByEnrollment.has(id)))];
        const [studentPeople, references] = await Promise.all([
          peopleFor(enrollments.map(({ studentId }) => studentId)),
          referencedIds.length ? client.adminEnrollmentRecords([ENR.classLink], referencedIds) : [],
        ]);
        for (const { id, fields = {} } of references) fieldsByEnrollment.set(id, fields);
        return { records, enrollments, studentPeople, fieldsByEnrollment };
      });
      const [{ records, enrollments, studentPeople, fieldsByEnrollment }, classes, window] = await Promise.all([
        directoryRead,
        classRecords(),
        recentAttendance(today),
      ]);
      if (process.env.NODE_ENV === 'development') {
        const unlinked = records.filter(({ fields }) => !linkIds(fields?.[ENROLLMENT_STUDENT]).some(isRecId)).length;
        if (unlinked) console.debug('Admin enrollments without a student', { count: unlinked });
      }
      const label = classLabels(classes);
      const classInfo = new Map(classes.map((row) => [row.id, classInfoOf(row)]));
      const classDays = new Map(classes.map((row) => [row.id, value(row.fields?.[CLS.day])]));
      const attendanceByEnrollment = new Map<string, AirtableRecord[]>();
      for (const record of window) {
        for (const enrollmentId of linkIds(record.fields?.[fields.enrollment])) {
          const list = attendanceByEnrollment.get(enrollmentId) ?? [];
          list.push(record);
          attendanceByEnrollment.set(enrollmentId, list);
        }
      }

      function linkedClasses(value: unknown) {
        return [...new Set<string>(linkIds(value).map((id: string) => label(linkIds(fieldsByEnrollment.get(id)?.[ENR.classLink])[0] ?? null)))];
      }
      return enrollments.map((enrollment) => {
        const { id, studentId, classId, status } = enrollment;
        const raw = fieldsByEnrollment.get(id) ?? {};
        const info = classId ? classInfo.get(classId) : null;
        const person = studentPeople.get(studentId);
        const studentName = person?.name ?? 'Unknown student';
        const events = studentEvents(attendanceByEnrollment.get(id) ?? [], studentId, fields)
          .filter((event: { enrollmentId: string | null }) => event.enrollmentId === id);
        const rate = rateFor(events, { today, classId, from: enrollment.firstDay });
        return {
          ...enrollment, className: label(classId), studentName,
          photos: person?.photos ?? [],
          rank: person?.rank ?? null,
          startedOn: person?.startedOn ?? null,
          classCode: info ? classCodeOf(info.name, info.simpleName) : null,
          dayOfWeek: classId ? classDays.get(classId) ?? '' : '', statusGroup: enrollmentStatusGroup(status),
          pauseStart: day(raw[ENROLLMENT_DATA_FIELDS.pauseStart]), pauseEnd: day(raw[ENROLLMENT_DATA_FIELDS.pauseEnd]),
          countsTowardSpots: countsTowardSpots(status) && !/placeholder/i.test(studentName),
          membershipLinked: linkIds(raw[ENROLLMENT_DATA_FIELDS.membership]).length > 0,
          switchedFrom: linkedClasses(raw[ENROLLMENT_DATA_FIELDS.switchedFrom]),
          switchedTo: linkedClasses(raw[ENROLLMENT_DATA_FIELDS.switchedTo]),
          rate: { present: rate.attended, possible: rate.possible },
        };
      }).sort((a, b) => Number(!classInfo.has(a.classId ?? '')) - Number(!classInfo.has(b.classId ?? '')) ||
        (a.classCode ?? '~').localeCompare(b.classCode ?? '~') ||
        statusGroups.indexOf(a.statusGroup) - statusGroups.indexOf(b.statusGroup) ||
        a.studentName.localeCompare(b.studentName) || a.id.localeCompare(b.id));
    },

    async classes(today: string): Promise<AdminClass[]> {
      const [records, enrollmentRecords, window] = await Promise.all([
        classRecords(), currentEnrollments(),
        recentAttendance(today),
      ]);
      const label = classLabels(records);
      const enrolled = enrollmentsOf(enrollmentRecords, label).filter((e) => currentEnrollment(e, today));
      const studentNames = await namesFor(enrolled.map(({ studentId }) => studentId));
      const rowsByEnrollment = new Map<string, AirtableRecord[]>();
      for (const record of window) {
        for (const id of linkIds(record.fields?.[fields.enrollment])) {
          const list = rowsByEnrollment.get(id) ?? [];
          list.push(record);
          rowsByEnrollment.set(id, list);
        }
      }

      return records.filter(isScheduleClass).map((record) => {
        const enrollmentRows = enrolled.filter((enrollment) => enrollment.classId === record.id);
        const heldNotCounted = enrollmentRows.filter(({ status }) => !countsTowardSpots(status) &&
          ['Active', 'Leaving'].includes(enrollmentStatusGroup(status))).length;
        return {
          ...classOverview(record), heldNotCounted,
          enrollments: enrollmentRows.map((e) => {
            const events = studentEvents(rowsByEnrollment.get(e.id) ?? [], e.studentId, fields);
            const rate = rateFor(events.filter((event: { enrollmentId: string | null }) => event.enrollmentId === e.id), { today, classId: e.classId, from: e.firstDay });
            return {
              ...e, studentName: studentNames.get(e.studentId) || 'Unnamed student',
              rate: { percent: rate.percent, attended: rate.attended, possible: rate.possible },
            };
          }).sort((a, b) => {
            const score = (entry: typeof a) => entry.rate?.possible ? entry.rate.percent : Infinity;
            return score(a) - score(b) || a.studentName.localeCompare(b.studentName);
          }),
        };
      }).sort((a, b) => {
        const priority = (status: string) => status === 'Active: Current' ? 0 : status.startsWith('Active:') ? 1 : 2;
        return priority(a.status) - priority(b.status) ||
          (a.code ?? '~').localeCompare(b.code ?? '~') || a.name.localeCompare(b.name);
      });
    },

    guardians: (query: NonNullable<ReturnType<typeof guardianSearchParams>>) => searchGuardians({
      readGuardians: guardianIndex,
      readStudents: studentLinks,
      readContacts: client.adminGuardianContacts,
    }, query),

    async attendanceReport(from: string, to: string) {
      const [classes, current, archive] = await Promise.all([
        classRecords(),
        client.rowsBetween(from, to, reportFields).then(fullRecords),
        client.archiveRowsBetween(from, to, archiveReportFields).then(fullRecords),
      ]);
      return buildAttendanceReport({
        from, to, current, archive, fields, className: classLabels(classes),
        studentNames: namesFor,
      });
    },

    async rateCard() {
      return adminRateCard(fullRecords(await client.adminRatePlans()));
    },

    async studentNames() {
      return [...await studentNameIndex()].map(([id, name]) => ({ id, name }));
    },

    async studentDirectory(today: string): Promise<StudentDirectoryRow[]> {
      const [students, classes, enrollments, guardians] = await Promise.all([
        directoryStudentRecords(),
        classRecords(),
        currentEnrollments(),
        guardianIndex([NEW_GUARDIAN.first, NEW_GUARDIAN.last, NEW_GUARDIAN.students]).then(fullRecords),
      ]);
      const guardiansById = new Map<string, string>();
      const guardianIdsByStudent = new Map<string, string[]>();
      for (const { id, fields = {} } of guardians) {
        guardiansById.set(id, [value(fields[NEW_GUARDIAN.first]), value(fields[NEW_GUARDIAN.last])]
          .filter(Boolean).join(' ') || 'Unnamed guardian');
        for (const studentId of linkIds(fields[NEW_GUARDIAN.students])) {
          const linked = guardianIdsByStudent.get(studentId) ?? [];
          linked.push(id);
          guardianIdsByStudent.set(studentId, linked);
        }
      }
      const enrollmentsByStudent = new Map<string, StudentDirectoryRow['enrollments']>();
      for (const enrollment of enrollmentsOf(enrollments, classLabels(classes))) {
        if (!currentEnrollment(enrollment, today)) continue;
        const linked = enrollmentsByStudent.get(enrollment.studentId) ?? [];
        linked.push({
          id: enrollment.id, classId: enrollment.classId, className: enrollment.className,
          firstDay: enrollment.firstDay, lastDay: enrollment.lastDay,
        });
        enrollmentsByStudent.set(enrollment.studentId, linked);
      }
      return students.map((record) => {
        const { id, name, last } = names(record);
        const fields = record.fields ?? {};
        const birthdate = ageFromBirthdate(day(fields[STUDENT_DATA_FIELDS.dob]), today);
        const linked = enrollmentsByStudent.get(id) ?? [];
        const enrollmentCount = new Set([...linkIds(fields[STU.enrollments]),
          ...linkIds(fields[STUDENT_DATA_FIELDS.previousEnrollments]), ...linked.map(({ id }) => id)]).size;
        const type = fields[SF.type];
        const types = (Array.isArray(type) ? type : [type]).map(value).filter(Boolean);
        const guardianIds = new Set<string>([
          ...GUARDIAN_LINKS.flatMap((key: string) => linkIds(fields[key])), ...(guardianIdsByStudent.get(id) ?? []),
        ]);
        return {
          id, name, lastName: last, ...birthdate, enrolled: /^yes$/i.test(value(fields[SF.enrolled])),
          enrollmentCount, types, rank: studentRankOf(fields, { fallbackToText: true }) ?? '',
          photos: allowlistedPhotos(record, SF.photo),
          startedOn: startedAttending(fields, []),
          guardians: [...guardianIds].map((key) => guardiansById.get(key) ?? 'Guardian name unavailable'),
          enrollments: linked.sort((a, b) => a.className.localeCompare(b.className)),
        };
      }).sort((a, b) => a.lastName.localeCompare(b.lastName) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    },

    async billingGaps(today: string): Promise<BillingGapsReport> {
      const membershipRows = await membershipRecords();
      if (!membershipRows) return { available: false, students: [], memberships: [] };
      const [records, classes] = await Promise.all([
        cachedEnrollments('billing-gap-links', () => client.adminEnrollments(
          [...ENROLLMENT_FIELDS, ENROLLMENT_DATA_FIELDS.membership],
        ).then(fullRecords)),
        classRecords(),
      ]);
      const active = enrollmentsOf(records, classLabels(classes)).filter((entry) =>
        enrollmentStatusGroup(entry.status) === 'Active' && currentEnrollment(entry, today));
      const memberships = membershipRows.map((record) => {
        const member = membershipOf(record);
        return {
          id: member.id, name: member.name, status: member.status, studentIds: member.studentIds,
          enrollmentIds: linkIds(record.fields?.[BM.enrollments]) as string[],
        };
      });
      const names = await namesFor([...active.map(({ studentId }) => studentId), ...memberships.flatMap(({ studentIds }) => studentIds)]);
      const inverseLinks = new Map(records.map(({ id, fields }) =>
        [id, linkIds(fields?.[ENROLLMENT_DATA_FIELDS.membership]) as string[]]));
      return buildBillingGaps(active, memberships, inverseLinks, names);
    },

    async billing(): Promise<AdminBilling> {
      const [students, records] = await Promise.all([billingStudentIndex(), membershipRecords()]);
      let memberships: Map<string, AdminMembership[]> | null = null;
      if (records) {
        const ids = [...new Set<string>(records.flatMap((record) => linkIds(record.fields?.[BM.enrollments])).filter(isRecId))];
        const [classes, enrollmentRecords] = await Promise.all([
          classRecords(),
          ids.length > 500 ? allEnrollments().then((rows) => {
            const wanted = new Set(ids);
            return rows.filter(({ id }) => wanted.has(id));
          }) : client.adminEnrollmentRecords(ENROLLMENT_FIELDS, ids),
        ]);
        memberships = membershipList(records, enrollmentsOf(enrollmentRecords, classLabels(classes)));
      }
      return {
        students: students.map(({ id, name, enrolled }) => ({
          id, name, enrolled, memberships: memberships ? memberships.get(id) ?? [] : null,
        })).sort((a, b) => a.name.localeCompare(b.name)),
      };
    },

    async student(id: string, today: string): Promise<AdminStudent | null> {
      const record = await client.studentRecord(id, [
        ...NAME_FIELDS, SF.age, SF.rank, SF.type, STU.enrollments, STUDENT_DATA_FIELDS.dob, STUDENT_DATA_FIELDS.previousEnrollments, CURRENT_ROWS, HISTORICAL_ROWS,
        ...GUARDIAN_LINKS,
      ]);
      if (!record) return null;
      const data = record.fields ?? {};
      const [classes, [current, archive], memberships, guardianPage] = await Promise.all([
        classRecords(),
        client.adminStudentHistory(linkIds(data[CURRENT_ROWS]), linkIds(data[HISTORICAL_ROWS]), archiveHistoryFields),
        membershipRecords(),
        guardianIndex([NEW_GUARDIAN.first, NEW_GUARDIAN.last, NEW_GUARDIAN.students]).catch(() => null),
      ]);
      const { rows, credits, enrollmentIds: sessionEnrollments } = studentAttendanceCandidates({ studentId: id, current, archive, fields, today });
      const enrollmentIds = [...new Set<string>([
        ...linkIds(data[STU.enrollments]), ...linkIds(data[STUDENT_DATA_FIELDS.previousEnrollments]),
        ...sessionEnrollments,
      ])];
      const enrollmentRecords = await client.adminEnrollmentRecords(ENROLLMENT_FIELDS, enrollmentIds);
      const label = classLabels(classes);
      const enrollments = enrollmentRecords.flatMap(({ id: enrollmentId, fields = {} }) => {
        const linked = linkIds(fields[ENROLLMENT_STUDENT]).filter(isRecId);
        if (linked.length && !linked.includes(id)) return [];
        const entry = enrollmentFieldsOf(fields);
        return [{ id: enrollmentId, studentId: id, ...entry, className: label(entry.classId) }];
      }).sort((a, b) => (b.firstDay ?? '').localeCompare(a.firstDay ?? '') || a.className.localeCompare(b.className));
      const history = buildStudentHistory(rows, credits, enrollments, label);
      const rank = value(data[SF.rank]);
      const studentMemberships = memberships ? membershipList(memberships, enrollments).get(id) ?? [] : null;
      const summary = buildStudentProfileSummary({
        studentId: id, rank,
        directGuardianIds: GUARDIAN_LINKS.flatMap((key: string) => linkIds(data[key])),
        guardianRows: guardianPage?.records.map(({ id, fields = {} }) => ({
          id, name: [value(fields[NEW_GUARDIAN.first]), value(fields[NEW_GUARDIAN.last])].filter(Boolean).join(' ') || 'Unnamed guardian',
          studentIds: linkIds(fields[NEW_GUARDIAN.students]),
        })) ?? null,
        currentEnrollments: enrollments.filter((entry) => currentEnrollment(entry, today)),
        memberships: studentMemberships,
      });
      const age = ageFromBirthdate(day(data[STUDENT_DATA_FIELDS.dob]), today).age ?? parseAge(data[SF.age]);
      return {
        ...names(record), age: age === null ? null : Number(age), rank, status: value(data[SF.type]),
        enrollments, memberships: studentMemberships, summary,
        ...history,
      };
    },

  };
}

const BASE_PATH = '/admin-api';
// v1.14.18 (Gabe t387u): ON by default; MIMA_ADMIN_APP=0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (off).
const adminAppEnabled = (env: NodeJS.ProcessEnv) => flagOn(env, 'MIMA_ADMIN_APP', false);

// v1.14.35 (Gabe 22 Nov 3:10 PM, item 9): Admin is limited to Gabe and Renee (server/adminAccess.mjs; MIMA_ADMIN_PEOPLE overrides).
// Before, any Coach / Assistant Coach title could read Admin.
function canReadAdmin(entry: { key: string; title: string; first?: string }, env: NodeJS.ProcessEnv) {
  return canOpenAdmin(entry, env);
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
const denied = (status: number) => json(status, { error: 'admin_request_failed' });

type CoachStore = { get(key: string): Promise<unknown> };
interface HandlerOptions {
  env: NodeJS.ProcessEnv;
  store: CoachStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
  data?: ReturnType<typeof createAdminData>;
}

export function createAdminHandler({ env, store, fetchImpl = fetch, now = Date.now, data }: HandlerOptions) {
  if (!adminAppEnabled(env)) return async () => denied(404);

  const cfg = loadSecureConfig(env);
  const db = data ?? createAdminData(createAdminAirtable(cfg, fetchImpl), cfg.fields.absent, now);
  const enrollmentsOn = readCache<EnrollmentDirectoryRow[]>(60_000, 2, now);
  const studentsOn = readCache<StudentDirectoryRow[]>(90_000, 1, now);
  const rostersOn = readCache<AdminClass[]>(45_000, 1, now);
  const dayRostersOn = readCache<AdminDayRoster[]>(45_000, 1, now);
  const rateCardOn = readCache<Awaited<ReturnType<typeof db.rateCard>>>(90_000, 1, now);
  const billingGapsOn = readCache<BillingGapsReport>(90_000, 1, now);
  const billingOn = readCache<AdminBilling>(90_000, 1, now);
  const studentOn = readCache<AdminStudent | null>(30_000, 24, now);
  const reportOn = readCache<Awaited<ReturnType<typeof db.attendanceReport>>>(60_000, 12, now);
  const square = createSquareStoreReader(cfg.squareToken, env.SQUARE_LOCATION_ID?.trim() ?? '', fetchImpl, now);

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const path = url.pathname;
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') return denied(403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);
    if (!path.startsWith(`${BASE_PATH}/`)) return denied(404);
    if (req.method !== 'GET') return denied(405);
    const route = path.slice(BASE_PATH.length);
    const studentMatch = /^\/students\/(rec[A-Za-z0-9]{14})$/.exec(route);
    if (!studentMatch && !['/access', '/classes', '/square', '/billing', '/attendance-report', '/guardians', '/feature-settings', '/students', '/enrollments', '/enrollments-by-day', '/store-catalog', '/data-health', '/student-names', '/rate-card', '/billing-gaps'].includes(route)) return denied(404);
    if (url.search && route !== '/attendance-report' && route !== '/guardians' && route !== '/enrollments' && route !== '/classes' && route !== '/data-health') return denied(400);

    const time = now();
    const verify = (token: string | null) => verifySession(token, cfg.secret, { now: time, gymId: cfg.gymId, tz: cfg.timezone });
    const device = verify(/^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? null);
    if (device?.r !== 'device') return denied(401);
    const coach = verify(req.headers.get('x-coach-token'));
    if (!coach || !['coach', 'admin'].includes(coach.r)) return denied(403);

    try {
      // Read strongly consistent coach settings first so a storage failure cannot re-enable a revoked PIN.
      const settings = await store.get(COACH_PINS_KEY);
      const guard = coachSessionGuard(cfg, { get: async (key: string) => key === COACH_PINS_KEY ? settings : store.get(key) }, parsePinHash);
      const coachRevocation = await guard.revocation(coach);
      if (coachRevocation) return coachRevocation === 'signed_out' ? json(401, { error: 'signed_out' }) : denied(403);
      const personal = verify(req.headers.get('x-reviewer-token'));
      const personalRevocation = personal?.r === 'reviewer' ? await guard.revocation(personal) : null;
      if (personalRevocation) return personalRevocation === 'signed_out' ? json(401, { error: 'signed_out' }) : denied(403);
      const { list, pins } = await guard.effective();
      const eligible = list.filter((entry: { key: string; title: string; mustChange?: boolean }) =>
        canReadAdmin(entry, env) && !entry.mustChange && pins[entry.key] && (!coach.s || coach.s === entry.key));
      if (coach.s && !eligible.length) return denied(403);
      const identity: { key: string; title: string } | undefined = personal?.r === 'reviewer'
        ? eligible.find((entry: { key: string }) => entry.key === personal.s)
        : undefined;
      if (route === '/access') {
        const coaches: AdminAccess['coaches'] = eligible.map(({ key, first }: { key: string; first: string }) => ({ key, first }));
        return json(200, { authorized: !!identity, coaches } satisfies AdminAccess);
      }
      if (!identity) return denied(403);

      if (route === '/feature-settings') return json(200, featureSettings(env, cfg.profile as 'test' | 'production', cfg.baseId));
      if (route === '/guardians') {
        const query = guardianSearchParams(url.searchParams);
        return query ? json(200, await db.guardians(query)) : denied(400);
      }
      const today = hstTodayString(time, cfg.timezone);
      if (route === '/data-health') {
        const query = healthParams(url.searchParams);
        if (!query) return denied(400);
        const { issue, page } = query;
        if (issue === 'negative-spots' || issue === 'square-mismatch') {
          const [classes, checks] = await Promise.all([
            db.classSummary(), issue === 'square-mismatch' ? square.classAvailability() : Promise.resolve({}),
          ]);
          return json(200, classHealth(classes, issue, page, checks));
        }
        return json(200, await db.dataHealth(issue, page, today));
      }
      if (route === '/enrollments-by-day') return json(200, await dayRostersOn(today, () => db.dayRosters(today)));
      if (route === '/enrollments') {
        const scope = url.searchParams.get('scope') ?? 'current';
        if ([...url.searchParams.keys()].some((key) => key !== 'scope') ||
            url.searchParams.getAll('scope').length > 1 || (scope !== 'current' && scope !== 'all')) return denied(400);
        return json(200, await enrollmentsOn(`${today}:${scope}`, () => db.enrollmentDirectory(today, scope)));
      }
      if (route === '/classes') {
        const view = url.searchParams.get('view');
        if (url.search && ([...url.searchParams].length !== 1 || (view !== 'summary' && view !== 'rosters'))) return denied(400);
        if (view === 'summary') return json(200, await db.classSummary());
        const rosters = () => rostersOn(today, () => db.classes(today));
        if (view === 'rosters') return json(200, await rosters());
        const [classes, checks] = await Promise.all([rosters(), square.classAvailability()]);
        return json(200, classes.map((entry) => ({ ...entry, square: entry.code ? checks[entry.code] ?? null : null })));
      }
      if (route === '/attendance-report') {
        const from = url.searchParams.get('from') ?? '';
        const to = url.searchParams.get('to') ?? '';
        if ([...url.searchParams].length !== 2 || !validReportRange(from, to, today)) return denied(400);
        return json(200, await reportOn(`${from}:${to}`, () => db.attendanceReport(from, to)));
      }
      if (route === '/student-names') return json(200, await db.studentNames());
      if (route === '/students') return json(200, await studentsOn(today, () => db.studentDirectory(today)));
      if (route === '/rate-card') return json(200, await rateCardOn('rates', db.rateCard));
      if (route === '/billing-gaps') return json(200, await billingGapsOn(today, () => db.billingGaps(today)));
      if (route === '/billing') return json(200, await billingOn('billing', db.billing));
      if (route === '/store-catalog') return json(200, await square.catalog());
      if (route === '/square') return json(200, await square.classAvailability());
      if (!studentMatch) return denied(404);
      const student = await studentOn(`${today}:${studentMatch[1]}`, () => db.student(studentMatch[1], today));
      return student ? json(200, student) : denied(404);
    } catch (error) {
      if (error instanceof UpstreamError && (error as { status?: number }).status === 404) return denied(404);
      return denied(503);
    }
  };
}

declare const Netlify: { env: { toObject(): NodeJS.ProcessEnv } } | undefined;

let handler: ReturnType<typeof createAdminHandler> | undefined;
let trendsHandler: ReturnType<typeof createAttendanceTrendsHandler> | undefined;
let flagsViewHandler: ReturnType<typeof createFeatureFlagsViewHandler> | undefined;
let declutterHandler: ReturnType<typeof createAdminDeclutterHandler> | undefined;
let adminHomeHandler: ReturnType<typeof createAdminHomeHandler> | undefined;
let adminPersonLineHandler: ReturnType<typeof createAdminPersonLineHandler> | undefined;
let contactsHandler: ReturnType<typeof createContactsDirectoryHandler> | undefined;
let familiesHandler: ReturnType<typeof createFamiliesDirectoryHandler> | undefined;
let waitlistHandler: ReturnType<typeof createTrialsWaitlistHandler> | undefined;
let birthdaysHandler: ReturnType<typeof createBirthdaysHandler> | undefined;
let rollingAttendanceHandler: ReturnType<typeof createRollingAttendanceHandler> | undefined;
let sidebarHandler: ReturnType<typeof createAdminSidebarHandler> | undefined;
let doTodayHandler: ReturnType<typeof createDoTodayHandler> | undefined;
let doTodayRelevanceHandler: ReturnType<typeof createDoTodayRelevanceHandler> | undefined;
let groupTextsHandler: ReturnType<typeof createGroupTextsHandler> | undefined;
let billingJobsHandler: ReturnType<typeof createBillingJobsHandler> | undefined;
let enrollmentActionsHandler: ReturnType<typeof createEnrollmentActionsHandler> | undefined;
let pauseStudentHandler: ReturnType<typeof createPauseStudentHandler> | undefined;

export default async function adminApp(req: Request) {
  try {
    const env = typeof Netlify === 'undefined' ? process.env : { ...process.env, ...Netlify.env.toObject() };
    if (!adminAppEnabled(env)) return denied(404);
    const path = new URL(req.url).pathname;
    if (path.startsWith('/admin-api/group-texts')) {
      if (!groupTextsHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        const listsBlobs = getStore({ name: GROUP_TEXTS_STORE_NAME, consistency: 'strong' });
        groupTextsHandler = createGroupTextsHandler({
          env,
          store: {
            get: (key) => store.get(key, { type: 'json' }),
            set: async (key, val) => { await store.setJSON(key, val); },
          },
          listsStore: createNetlifyGroupTextsStore(listsBlobs),
        });
      }
      return await groupTextsHandler(req);
    }
    if (path.startsWith('/admin-api/billing-jobs')) {
      if (!billingJobsHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        const jobsBlobs = getStore({ name: BILLING_JOBS_STORE_NAME, consistency: 'strong' });
        billingJobsHandler = createBillingJobsHandler({
          env,
          store: {
            get: (key) => store.get(key, { type: 'json' }),
            set: async (key, val) => { await store.setJSON(key, val); },
          },
          jobsStore: createNetlifyBillingJobsStore(jobsBlobs),
        });
      }
      return await billingJobsHandler(req);
    }
    if (path === '/admin-api/pause-student' || path.startsWith('/admin-api/pause-student/')) {
      if (!pauseStudentHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        pauseStudentHandler = createPauseStudentHandler({
          env,
          store: {
            get: (key) => store.get(key, { type: 'json' }),
            set: async (key, value) => {
              await store.setJSON(key, value);
            },
          },
          onMutated: () => {
            handler = undefined;
            waitlistHandler = undefined;
            trendsHandler = undefined;
            familiesHandler = undefined;
          },
        });
      }
      return await pauseStudentHandler(req);
    }
    if (path.startsWith('/admin-api/enrollment-actions/')) {
      if (!enrollmentActionsHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        enrollmentActionsHandler = createEnrollmentActionsHandler({
          env,
          store: {
            get: (key) => store.get(key, { type: 'json' }),
            set: async (key, value) => {
              await store.setJSON(key, value);
            },
          },
          onMutated: () => {
            handler = undefined;
            waitlistHandler = undefined;
            rollingAttendanceHandler = undefined;
            familiesHandler = undefined;
          },
        });
      }
      return await enrollmentActionsHandler(req);
    }
    if (path === '/admin-api/do-today/status') {
      if (!doTodayHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        doTodayHandler = createDoTodayHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      }
      return await doTodayHandler(req);
    }
    if (path === '/admin-api/do-today/relevance-status') {
      if (!doTodayRelevanceHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        doTodayRelevanceHandler = createDoTodayRelevanceHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      }
      return await doTodayRelevanceHandler(req);
    }
    if (path === '/admin-api/admin-home/status') {
      if (!adminHomeHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        adminHomeHandler = createAdminHomeHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      }
      return await adminHomeHandler(req);
    }
    if (path === '/admin-api/admin-person-line/status') {
      if (!adminPersonLineHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        adminPersonLineHandler = createAdminPersonLineHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      }
      return await adminPersonLineHandler(req);
    }
    if (path === '/admin-api/admin-sidebar/status') {
      if (!sidebarHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        sidebarHandler = createAdminSidebarHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      }
      return await sidebarHandler(req);
    }
    if (path === '/admin-api/birthdays' || path === '/admin-api/birthdays/status') {
      if (!birthdaysHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        birthdaysHandler = createBirthdaysHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      }
      return await birthdaysHandler(req);
    }
    if (path === '/admin-api/rolling-attendance' || path === '/admin-api/rolling-attendance/status') {
      if (!rollingAttendanceHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        rollingAttendanceHandler = createRollingAttendanceHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      }
      return await rollingAttendanceHandler(req);
    }
    if (path === '/admin-api/trials-waitlist' || path === '/admin-api/trials-waitlist/status') {
      if (!waitlistHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        waitlistHandler = createTrialsWaitlistHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      }
      return await waitlistHandler(req);
    }
    if (path === '/admin-api/contacts' || path === '/admin-api/contacts/status') {
      if (!contactsHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        contactsHandler = createContactsDirectoryHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      }
      return await contactsHandler(req);
    }
    if (path === '/admin-api/families' || path === '/admin-api/families/status') {
      if (!familiesHandler) {
        const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
        familiesHandler = createFamiliesDirectoryHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      }
      return await familiesHandler(req);
    }
    if (!handler || !trendsHandler || !flagsViewHandler || !declutterHandler) {
      const store = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
      handler = createAdminHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      trendsHandler = createAttendanceTrendsHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      flagsViewHandler = createFeatureFlagsViewHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
      declutterHandler = createAdminDeclutterHandler({ env, store: { get: (key) => store.get(key, { type: 'json' }) } });
    }
    if (new URL(req.url).pathname.startsWith('/admin-api/attendance-trends')) return await trendsHandler(req);
    if (new URL(req.url).pathname.startsWith('/admin-api/feature-flags')) return await flagsViewHandler(req);
    if (new URL(req.url).pathname.startsWith('/admin-api/admin-declutter')) return await declutterHandler(req);
    return await handler(req);
  } catch {
    return denied(503);
  }
}

export const config = {
  path: '/admin-api/*',
  rateLimit: { windowLimit: 300, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
