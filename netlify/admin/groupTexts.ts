// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, createLockout, hstTodayString, loadSecureConfig, lockId, parsePinHash, verifyPin, verifySession } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { COACH_PINS_KEY, coachSessionGuard, effectiveCoaches } from '../../server/coachPins.mjs';
import { canOpenAdmin } from '../../server/adminAccess.mjs';
import { flagOn } from '../../server/flagDefaults.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, F, GUARDIAN_LINKS, NEW_GUARDIAN, SF, classCodeOf, classInfoOf, classLabel, detailKind, isRecId, linkIds } from '../../server/mapping.mjs';
import { createAdminAirtable } from '../functions/admin-app';
import { readCache } from './readCache';
import { classTimeOfDay, classWeekday, compareScheduledClasses } from '../../src/admin/adminClassSchedule';
import {
  CONTACT_LIST_FLAG,
  resolveRecipients,
  validateSelection,
  type BookingKind,
  type ContactAttendance,
  type ContactClass,
  type ContactEnrollment,
  type ContactGuardian,
  type ContactSelection,
  type ContactStudent,
  type Recipient,
  type RecipientInput,
  type StaffContact,
  type Weekday,
} from '../../src/shared/contactList';
import {
  EXCLUSION_LABELS,
  type GroupTextsClassOption,
  type GroupTextsOptionsResponse,
  type GroupTextsPreviewResponse,
  type GroupTextsReasonView,
  type GroupTextsRecipientView,
} from '../../src/admin/groupTextsTypes';
import {
  LIST_ID_RE,
  buildPlanSnapshot,
  collectStaffMissingPhone,
  createGroupTextsListsService,
  groupTextsApproveEnabled,
  parseApproveBody,
  parseDryRunBody,
  parseSaveBody,
  staffCopyAvailabilityNote,
  type GroupTextsListStore,
  type PlanSnapshot,
} from './groupTextsLists';

export { GROUP_TEXTS_APPROVE_FLAG, GROUP_TEXTS_STORE_NAME, createMemoryGroupTextsStore, createNetlifyGroupTextsStore, groupTextsApproveEnabled } from './groupTextsLists';

type AirtableRecord = { id: string; fields?: Record<string, unknown> };
type Client = ReturnType<typeof createAdminAirtable>;

const STUDENT_LINK = 'fldDemoTYEQJkdOCx';
const MAX_SELECTIONS = 10;
const MAX_QUERY_LENGTH = 4096;
const MAX_BODY_BYTES = 65_536;
const MAX_CLASS_IDS = 50;
const MAX_DATES = 31;
const VALID_MODES = new Set(['enrollment', 'dated']);
const VALID_WEEKDAYS = new Set<Weekday>(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
const VALID_BOOKING_KINDS = new Set<BookingKind>(['regular', 'trial', 'makeup', 'drop-in']);
const FLAT_KEYS = new Set(['mode', 'weekdays', 'classIds', 'dates', 'bookingKinds', 'includeStaff']);
const MULTI_KEYS = new Set(['selections', 'includeStaff']);
const SELECTION_OBJECT_KEYS = new Set(['mode', 'weekdays', 'classIds', 'dates', 'bookingKinds']);

const text = (raw: unknown): string => Array.isArray(raw) ? raw.map(text).filter(Boolean).join(', ')
  : raw && typeof raw === 'object' && 'name' in raw ? text((raw as { name: unknown }).name)
  : typeof raw === 'string' ? raw.trim() : '';

const ids = (raw: unknown): string[] => [...new Set<string>(linkIds(raw).filter(isRecId))];

function isoDate(raw: unknown): string | null {
  const value = text(raw).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return null;
  const stamp = Date.parse(`${value}T12:00:00Z`);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value ? value : null;
}

/** Same precedence as MIMA_ADMIN_BIRTHDAYS: explicit 0/off/false disables, explicit 1/on/true enables,
 *  unset enables only for the TEST profile unless MIMA_FLAG_DEFAULTS=0; production defaults OFF. */
export function groupTextsEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_CONTACT_LIST ?? env[CONTACT_LIST_FLAG] ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}

/** Mask normalized phone to last 4 digits only ("***-0101"). Never return a full phone number. */
export function maskPhone(phone: string): string {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? `***-${digits.slice(-4)}` : '***';
}

function firstNameOf(fullName: string): string {
  const trimmed = fullName.trim();
  return trimmed ? trimmed.split(/\s+/)[0] : '';
}

function parseBoolParam(raw: string | null): boolean | null {
  if (raw === null) return true;
  const v = raw.trim().toLowerCase();
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return null;
}

function splitListParams(values: string[]): string[] | null {
  const out: string[] = [];
  for (const raw of values) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) return null;
      out.push(trimmed);
    }
  }
  return out;
}

function parseSelectionObject(raw: unknown): ContactSelection | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!SELECTION_OBJECT_KEYS.has(key)) return null;
  }
  const mode = typeof record.mode === 'string' ? record.mode.trim() : '';
  if (!VALID_MODES.has(mode)) return null;
  if (!Array.isArray(record.weekdays) || !Array.isArray(record.classIds)) return null;
  if (record.dates !== undefined && !Array.isArray(record.dates)) return null;
  if (record.bookingKinds !== undefined && !Array.isArray(record.bookingKinds)) return null;
  if (mode === 'enrollment' && record.bookingKinds !== undefined) return null;

  const weekdays = record.weekdays.map((v) => typeof v === 'string' ? v.trim().toLowerCase() : '');
  const classIds = record.classIds.map((v) => typeof v === 'string' ? v.trim() : '');
  const dates = (record.dates ?? []).map((v) => typeof v === 'string' ? v.trim() : '');
  const bookingKinds = record.bookingKinds?.map((v) => typeof v === 'string' ? v.trim().toLowerCase() : '');

  if (weekdays.some((d) => !VALID_WEEKDAYS.has(d as Weekday))) return null;
  if (classIds.length === 0 || classIds.length > MAX_CLASS_IDS || classIds.some((id) => !id || id.length > 64)) return null;
  if (dates.length > MAX_DATES) return null;
  if (bookingKinds && bookingKinds.some((k) => !VALID_BOOKING_KINDS.has(k as BookingKind))) return null;

  const selection: ContactSelection = {
    mode: mode as 'enrollment' | 'dated',
    weekdays: [...new Set(weekdays)] as Weekday[],
    classIds: [...new Set(classIds)],
    dates: [...new Set(dates)],
    ...(bookingKinds ? { bookingKinds: [...new Set(bookingKinds)] as BookingKind[] } : {}),
  };
  try {
    validateSelection(selection);
    return selection;
  } catch {
    return null;
  }
}

export interface ParsedPreviewQuery {
  selections: ContactSelection[];
  includeStaff: boolean;
}

/** Strictly parses and validates GET /admin-api/group-texts/preview query params. Returns null on any invalid or unknown param. */
export function parsePreviewQuery(url: URL): ParsedPreviewQuery | null {
  if (!url.search || url.search.length > MAX_QUERY_LENGTH) return null;
  const params = url.searchParams;
  const keys = [...params.keys()];
  if (!keys.length) return null;

  if (params.getAll('includeStaff').length > 1) return null;
  const includeStaff = parseBoolParam(params.get('includeStaff'));
  if (includeStaff === null) return null;

  if (params.has('selections')) {
    if (keys.some((k) => !MULTI_KEYS.has(k))) return null;
    if (params.getAll('selections').length !== 1) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(params.get('selections') ?? '');
    } catch {
      return null;
    }
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > MAX_SELECTIONS) return null;
    const selections: ContactSelection[] = [];
    for (const item of parsed) {
      const s = parseSelectionObject(item);
      if (!s) return null;
      selections.push(s);
    }
    return { selections, includeStaff };
  }

  if (keys.some((k) => !FLAT_KEYS.has(k))) return null;
  if (params.getAll('mode').length !== 1) return null;
  const mode = (params.get('mode') ?? '').trim();
  if (!VALID_MODES.has(mode)) return null;
  if (mode === 'enrollment' && params.has('bookingKinds')) return null;

  const weekdaysRaw = splitListParams(params.getAll('weekdays'));
  const classIdsRaw = splitListParams(params.getAll('classIds'));
  const datesRaw = params.has('dates') ? splitListParams(params.getAll('dates')) : [];
  const bookingKindsRaw = params.has('bookingKinds') ? splitListParams(params.getAll('bookingKinds')) : undefined;

  if (!weekdaysRaw?.length || !classIdsRaw?.length || datesRaw === null || bookingKindsRaw === null) return null;

  const selection = parseSelectionObject({
    mode,
    weekdays: weekdaysRaw,
    classIds: classIdsRaw,
    dates: datesRaw,
    ...(bookingKindsRaw !== undefined ? { bookingKinds: bookingKindsRaw } : {}),
  });
  if (!selection) return null;
  return { selections: [selection], includeStaff };
}

/**
 * Builds active StaffContact entries from the existing coach PIN list (`effectiveCoaches`)
 * plus Gabe's phone when configured via `cfg.ownerApprovalPhone` (`MIMA_OWNER_APPROVAL_PHONE`).
 *
 * The repository currently has no Staff Airtable table or per-coach phone field, so non-Gabe
 * active staff carry `phone: null` (shown with "No phone on file" and excluded from texts).
 * Gabe is always included when `ownerApprovalPhone` is on file, even if not in the coach list.
 */
export function buildStaffContactsFromCoaches(
  coaches: readonly { key: string; title: string; first: string }[],
  ownerApprovalPhone: string | null,
): StaffContact[] {
  const gabePhone = typeof ownerApprovalPhone === 'string' && ownerApprovalPhone.trim() ? ownerApprovalPhone.trim() : null;
  const result: StaffContact[] = [];
  let sawGabe = false;

  for (const entry of coaches) {
    const key = String(entry.key ?? '').trim().toLowerCase();
    if (!key) continue;
    const isGabe = key === 'gabe';
    if (isGabe) sawGabe = true;
    const role: StaffContact['role'] = isGabe ? 'gabe' : entry.title === 'Office' ? 'staff' : 'coach';
    const name = String(entry.first ?? '').trim() || key;
    result.push({
      id: `staff:${key}`,
      name,
      phone: isGabe ? gabePhone : null,
      role,
      active: true,
    });
  }

  if (!sawGabe && gabePhone) {
    result.push({
      id: 'staff:gabe',
      name: 'Gabe',
      phone: gabePhone,
      role: 'gabe',
      active: true,
    });
  }

  return result;
}

export async function readStaffFromConfigAndStore(
  cfg: ReturnType<typeof loadSecureConfig>,
  store: { get(key: string): Promise<unknown> },
): Promise<StaffContact[]> {
  const { list } = await effectiveCoaches(cfg, store, parsePinHash);
  return buildStaffContactsFromCoaches(list, cfg.ownerApprovalPhone ?? null);
}

export function buildClassOptions(records: AirtableRecord[]): GroupTextsClassOption[] {
  const scheduledList: {
    id: string; name: string; code: string | null; status: string; dayOfWeek: string;
    weekday: Weekday; dayLabel: string; time: string;
  }[] = [];

  for (const record of records) {
    const info = classInfoOf(record);
    const code = classCodeOf(info.name, info.simpleName) as string | null;
    if (code === 'ID_99' || /^(?:#?14|ID_14)\s*[-–]\s*credit\b/i.test(String(info.name ?? '').trim())) continue;
    if (info.active && /^inactive/i.test(String(info.active).trim())) continue;
    const name = classLabel(info.name, info.simpleName) as string;
    const scheduled = {
      name, code, status: info.active || 'Status not recorded', dayOfWeek: text(record.fields?.[CLS.day]),
    };
    const dayLabel = classWeekday(scheduled);
    if (!dayLabel) continue;
    const weekday = dayLabel.slice(0, 3).toLowerCase() as Weekday;
    if (!VALID_WEEKDAYS.has(weekday)) continue;
    const minutes = classTimeOfDay(scheduled);
    const time = minutes < 1440
      ? `${Math.floor(minutes / 60) % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${minutes >= 720 ? 'PM' : 'AM'}`
      : '';
    scheduledList.push({ ...scheduled, id: record.id, weekday, dayLabel, time });
  }

  scheduledList.sort(compareScheduledClasses);
  return scheduledList.map(({ id, name, weekday, dayLabel, time, code }) => ({
    id, label: name, weekday, dayLabel, time, code,
  }));
}

export function bookingKindFromDetail(rawDetail: unknown): BookingKind | null {
  const detail = text(rawDetail);
  const kind = detailKind(detail);
  if (kind === 'hide' || kind === 'staff' || kind === 'paused') return null;
  if (/\btrial\b|^t\s*[-–]\s*trial$/i.test(detail)) return 'trial';
  if (/make[\s-]*up|^mu\s*[-–]/i.test(detail)) return 'makeup';
  if (/drop[\s-]*in|^di\s*[-–]/i.test(detail)) return 'drop-in';
  return 'regular';
}

function projectReason(
  reason: Recipient['reasons'][number],
  classLabelById: Map<string, string>,
): GroupTextsReasonView {
  const cls = reason.classId ? classLabelById.get(reason.classId) ?? reason.classId : null;
  const studentFirstName = reason.studentName ? firstNameOf(reason.studentName) : null;
  if (reason.source === 'staff') {
    return { source: 'staff', classId: null, classLabel: null, date: null, studentFirstName: null, label: 'Staff copy' };
  }
  if (reason.source === 'dated') {
    const label = ['Coming on', reason.date, cls ? `· ${cls}` : ''].filter(Boolean).join(' ');
    return { source: 'dated', classId: reason.classId, classLabel: cls, date: reason.date, studentFirstName, label };
  }
  const label = ['Enrolled', cls ? `· ${cls}` : ''].filter(Boolean).join(' ');
  return { source: 'enrollment', classId: reason.classId, classLabel: cls, date: null, studentFirstName, label };
}

function projectRecipient(
  recipient: Recipient,
  index: number,
  classLabelById: Map<string, string>,
): GroupTextsRecipientView {
  const guardianName = recipient.names.join(' / ') || 'Guardian';
  const studentFirstNames = [...new Set(recipient.studentNames.map(firstNameOf).filter(Boolean))];
  return {
    id: `r-${index + 1}`,
    guardianName,
    guardianFirstName: firstNameOf(recipient.names[0] ?? guardianName) || 'Friend',
    studentFirstNames,
    maskedPhone: maskPhone(recipient.phone),
    staffCopy: recipient.staffCopy,
    reasons: recipient.reasons.map((reason) => projectReason(reason, classLabelById)),
  };
}

function prepareRecipientInput({
  today,
  selections,
  includeStaff,
  classes,
  enrollments,
  attendances,
  students,
  guardians,
  staff,
  optOutField,
}: {
  today: string;
  selections: ContactSelection[];
  includeStaff: boolean;
  classes: AirtableRecord[];
  enrollments: AirtableRecord[];
  attendances: AirtableRecord[];
  students: AirtableRecord[];
  guardians: AirtableRecord[];
  staff: StaffContact[] | null;
  optOutField?: string | null;
}): {
  recipientInput: RecipientInput;
  classLabelById: Map<string, string>;
  staffAvailable: boolean;
  staffNote: string | null;
  staffMissingPhone: ReturnType<typeof collectStaffMissingPhone>;
} {
  const classOptions = buildClassOptions(classes);
  const classLabelById = new Map(classOptions.map((c) => [c.id, c.label]));
  const contactClasses: ContactClass[] = classOptions.map((c) => ({ id: c.id, weekday: c.weekday }));

  // Combine guardian links from Students.guardian_1..3 and reverse Guardians.students links.
  const reverseGuardianLinks = new Map<string, Set<string>>();
  const contactGuardians: ContactGuardian[] = [];
  for (const record of guardians) {
    const f = record.fields ?? {};
    const name = [text(f[NEW_GUARDIAN.first]), text(f[NEW_GUARDIAN.last])].filter(Boolean).join(' ') || 'Unnamed guardian';
    const phone = text(f[NEW_GUARDIAN.phone]) || null;
    const email = text(f[NEW_GUARDIAN.email]) || null;
    const optedOut = optOutField ? f[optOutField] === true : false;
    contactGuardians.push({ id: record.id, name, phone, email, optedOut });
    for (const studentId of ids(f[NEW_GUARDIAN.students])) {
      const set = reverseGuardianLinks.get(studentId) ?? new Set<string>();
      set.add(record.id);
      reverseGuardianLinks.set(studentId, set);
    }
  }

  const contactStudents: ContactStudent[] = students.map((record) => {
    const f = record.fields ?? {};
    const name = text(f[SF.name]) || [text(f[SF.first]), text(f[SF.last])].filter(Boolean).join(' ') || 'Unnamed student';
    const guardianIds = [...new Set<string>([
      ...GUARDIAN_LINKS.flatMap((fieldId: string) => ids(f[fieldId])),
      ...(reverseGuardianLinks.get(record.id) ?? []),
    ])];
    return { id: record.id, name, guardianIds };
  });

  const contactEnrollments: ContactEnrollment[] = [];
  for (const record of enrollments) {
    const f = record.fields ?? {};
    const studentIds = ids(f[STUDENT_LINK]);
    const classIds = ids(f[ENR.classLink]);
    const status = text(f[ENR.status]);
    const firstDay = isoDate(f[ENR.firstDay]);
    const lastDay = isoDate(f[ENR.lastDay]);
    for (const studentId of studentIds) {
      for (const classId of classIds) {
        const rowId = studentIds.length === 1 && classIds.length === 1 ? record.id : `${record.id}:${studentId}:${classId}`;
        contactEnrollments.push({ id: rowId, studentId, classId, status, firstDay, lastDay });
      }
    }
  }

  const contactAttendances: ContactAttendance[] = [];
  for (const record of attendances) {
    const f = record.fields ?? {};
    const kind = bookingKindFromDetail(f[F.detail]);
    if (!kind) continue;
    const attendanceDate = isoDate(f[F.date]);
    if (!attendanceDate) continue;
    const studentIds = ids(f[F.student]);
    const classIds = ids(f[F.classLink]);
    for (const studentId of studentIds) {
      for (const classId of classIds) {
        const rowId = studentIds.length === 1 && classIds.length === 1 ? record.id : `${record.id}:${studentId}:${classId}`;
        contactAttendances.push({ id: rowId, studentId, classId, date: attendanceDate, kind });
      }
    }
  }

  const staffMissingPhone = collectStaffMissingPhone(staff);
  const { available: staffAvailable, note: staffNote } = staffCopyAvailabilityNote(staff, staffMissingPhone);
  const activeStaff = staffAvailable && includeStaff && staff ? staff : [];

  return {
    recipientInput: {
      today,
      selections,
      classes: contactClasses,
      students: contactStudents,
      guardians: contactGuardians,
      enrollments: contactEnrollments,
      attendances: contactAttendances,
      staff: activeStaff,
    },
    classLabelById,
    staffAvailable,
    staffNote,
    staffMissingPhone,
  };
}

export function buildGroupTextsPreview({
  today,
  selections,
  includeStaff,
  classes,
  enrollments,
  attendances,
  students,
  guardians,
  staff,
  optOutField,
}: {
  today: string;
  selections: ContactSelection[];
  includeStaff: boolean;
  classes: AirtableRecord[];
  enrollments: AirtableRecord[];
  attendances: AirtableRecord[];
  students: AirtableRecord[];
  guardians: AirtableRecord[];
  staff: StaffContact[] | null;
  optOutField?: string | null;
}): GroupTextsPreviewResponse {
  const {
    recipientInput,
    classLabelById,
    staffAvailable,
    staffNote,
    staffMissingPhone,
  } = prepareRecipientInput({
    today,
    selections,
    includeStaff,
    classes,
    enrollments,
    attendances,
    students,
    guardians,
    staff,
    optOutField,
  });

  const resolution = resolveRecipients(recipientInput);

  const projected = resolution.recipients.map((r, i) => ({
    raw: r,
    view: projectRecipient(r, i, classLabelById),
  }));

  const familyRecipients = projected.filter(({ raw }) => raw.studentIds.length > 0).map(({ view }) => view);
  const staffCopyRecipients = projected
    .filter(({ raw }) => raw.staffCopy)
    .map(({ raw, view }) => ({ ...view, alsoFamily: raw.studentIds.length > 0 }));

  const families = resolution.counts.guardianPhones;
  const staffOnly = resolution.counts.staffOnlyPhones;
  const totalTexts = resolution.counts.recipients;
  const summary = `${families} ${families === 1 ? 'family' : 'families'} + ${staffOnly} staff = ${totalTexts} ${totalTexts === 1 ? 'text' : 'texts'}`;

  return {
    previewOnly: true,
    asOf: today,
    selections,
    counts: {
      families,
      staff: staffOnly,
      staffCopyTotal: resolution.counts.staffCopyPhones,
      totalTexts,
      excluded: resolution.counts.excluded,
      candidates: resolution.counts.candidates,
      byReason: resolution.counts.byReason,
      summary,
    },
    recipients: familyRecipients,
    staffCopy: {
      available: staffAvailable,
      included: staffAvailable && includeStaff,
      note: staffNote,
      recipients: staffCopyRecipients,
      missingPhone: staffAvailable && includeStaff ? staffMissingPhone : [],
    },
    exclusions: resolution.exclusions.map((e) => ({
      code: e.code,
      reasonLabel: EXCLUSION_LABELS[e.code],
      name: e.name,
      studentId: e.studentId,
      contactId: e.contactId,
    })),
    corrections: resolution.corrections.map((c) => ({
      contactId: c.contactId,
      name: c.name,
      suggestedEmail: c.email,
      emailMoved: c.emailMoved,
    })),
  };
}

export class GroupTextsBadInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GroupTextsBadInputError';
  }
}

/** v1.14.104 (item 17): how long the preview keeps its copy of Students / Guardians / Enrollments. */
export const GROUP_TEXTS_TABLE_CACHE_MS = 5 * 60_000;

export function createGroupTextsReader(
  client: Client,
  {
    now = Date.now,
    optOutField = null,
    readStaff,
  }: {
    now?: () => number;
    optOutField?: string | null;
    readStaff?: () => Promise<StaffContact[] | null>;
  } = {},
) {
  const classesCache = readCache<AirtableRecord[]>(10 * 60_000, 1, now);
  // v1.14.104 (CALAHR on TEST 1.14.95, item 17: the "Clean" list took ~20 s): the whole Students / Guardians / Enrollments tables
  // were read page by page again whenever the 60 s copy had run out, i.e. on nearly every preview. The preview is display only, and
  // approving a plan re-reads everything fresh (rebuildPlan fresh: true), so the preview may use a 5-minute copy.
  const enrollmentsCache = readCache<AirtableRecord[]>(GROUP_TEXTS_TABLE_CACHE_MS, 1, now);
  const studentsCache = readCache<AirtableRecord[]>(GROUP_TEXTS_TABLE_CACHE_MS, 1, now);
  const guardiansCache = readCache<AirtableRecord[]>(GROUP_TEXTS_TABLE_CACHE_MS, 1, now);
  const attendanceCache = readCache<AirtableRecord[]>(60_000, 8, now);

  const full = (page: { complete: boolean; records: AirtableRecord[] }) => {
    if (!page.complete) throw new Error('Incomplete group-texts read');
    return page.records;
  };

  const fetchClasses = () => client.adminClasses(Object.values<string>(CLS)).then(full);
  const fetchEnrollments = () => client.adminEnrollments([STUDENT_LINK, ENR.classLink, ENR.status, ENR.firstDay, ENR.lastDay], 'all').then(full);
  const fetchStudents = () => client.adminStudents([SF.name, SF.first, SF.last, ...GUARDIAN_LINKS]).then(full);
  const fetchGuardians = () => {
    const guardianFields = [
      NEW_GUARDIAN.first, NEW_GUARDIAN.last, NEW_GUARDIAN.phone, NEW_GUARDIAN.email, NEW_GUARDIAN.students,
      ...(optOutField ? [optOutField] : []),
    ];
    return client.adminGuardians(guardianFields).then(full);
  };
  const fetchAttendances = (from: string, to: string) =>
    client.rowsBetween(from, to, [F.date, F.student, F.classLink, F.detail]).then(full);

  const readClasses = (fresh = false) => fresh ? fetchClasses() : classesCache('classes', fetchClasses);
  const readEnrollments = (fresh = false) => fresh ? fetchEnrollments() : enrollmentsCache('enrollments', fetchEnrollments);
  const readStudents = (fresh = false) => fresh ? fetchStudents() : studentsCache('students', fetchStudents);
  const readGuardians = (fresh = false) => fresh ? fetchGuardians() : guardiansCache('guardians', fetchGuardians);
  const readAttendances = (from: string, to: string, fresh = false) =>
    fresh ? fetchAttendances(from, to) : attendanceCache(`${from}:${to}`, () => fetchAttendances(from, to));

  async function readAllForSelections(selections: ContactSelection[], fresh: boolean) {
    const needsEnrollments = selections.some((s) => s.mode === 'enrollment');
    const allDates = [...new Set(selections.flatMap((s) => s.mode === 'dated' ? s.dates : []))].sort();
    const [classes, enrollments, attendances, students, guardians, staff] = await Promise.all([
      readClasses(fresh),
      needsEnrollments ? readEnrollments(fresh) : Promise.resolve([]),
      allDates.length ? readAttendances(allDates[0], allDates[allDates.length - 1], fresh) : Promise.resolve([]),
      readStudents(fresh),
      readGuardians(fresh),
      readStaff ? readStaff() : Promise.resolve(null),
    ]);
    return { classes, enrollments, attendances, students, guardians, staff };
  }

  return {
    async options(today: string): Promise<GroupTextsOptionsResponse> {
      // v1.14.104 (item 17): opening the screen starts reading the big tables in the background (not awaited), so they are
      // usually ready by the time the coach has picked the classes. Errors are dropped here; the preview reads again if needed.
      for (const warm of [() => readStudents(false), () => readGuardians(false), () => readEnrollments(false)]) void warm().catch(() => {});
      const [classes, staff] = await Promise.all([
        readClasses(false),
        readStaff ? readStaff() : Promise.resolve(null),
      ]);
      const staffMissingPhone = collectStaffMissingPhone(staff);
      const { available, note } = staffCopyAvailabilityNote(staff, staffMissingPhone);
      return {
        asOf: today,
        classes: buildClassOptions(classes),
        staffCopyAvailable: available,
        staffCopyNote: note,
        staffMissingPhone,
        optOutFieldConfigured: Boolean(optOutField),
      };
    },
    async preview(today: string, query: ParsedPreviewQuery): Promise<GroupTextsPreviewResponse> {
      const data = await readAllForSelections(query.selections, false);
      try {
        return buildGroupTextsPreview({
          today,
          selections: query.selections,
          includeStaff: query.includeStaff,
          ...data,
          optOutField,
        });
      } catch (error) {
        if (error instanceof Error && /Unknown class|Choose|Invalid|Date and weekday|Weekly selections/.test(error.message)) {
          throw new GroupTextsBadInputError(error.message);
        }
        throw error;
      }
    },
    async buildSnapshot({
      today,
      selections,
      includeStaff,
      template,
      referencedDates,
      fresh,
    }: {
      today: string;
      selections: ContactSelection[];
      includeStaff: boolean;
      template: string;
      referencedDates: readonly string[];
      fresh: boolean;
    }): Promise<PlanSnapshot> {
      const data = await readAllForSelections(selections, fresh);
      try {
        const prepared = prepareRecipientInput({
          today,
          selections,
          includeStaff,
          ...data,
          optOutField,
        });
        return buildPlanSnapshot({
          recipientInput: prepared.recipientInput,
          template,
          referencedDates,
          includeStaff,
          rawStaff: data.staff,
          classLabelById: prepared.classLabelById,
        });
      } catch (error) {
        if (error instanceof Error && /Unknown class|Choose|Invalid|Date and weekday|Weekly selections/.test(error.message)) {
          throw new GroupTextsBadInputError(error.message);
        }
        throw error;
      }
    },
  };
}

interface AuthIdentity {
  key: string;
  first: string;
  title: string;
}

type AuthOutcome =
  | { ok: true; identity: AuthIdentity; pinHash: unknown }
  | { ok: false; response: Response };

async function authorizeAdminIdentity({
  req,
  cfg,
  env,
  store,
  now,
  json,
  denied,
}: {
  req: Request;
  cfg: ReturnType<typeof loadSecureConfig>;
  env: NodeJS.ProcessEnv;
  store: { get(key: string): Promise<unknown> };
  now: () => number;
  json: (status: number, body: unknown) => Response;
  denied: (status: number) => Response;
}): Promise<AuthOutcome> {
  if (!flagOn(env, 'MIMA_ADMIN_APP', false)) return { ok: false, response: denied(404) };
  const time = now();
  const verify = (token: string | null) => verifySession(token, cfg.secret, { now: time, gymId: cfg.gymId, tz: cfg.timezone });
  const device = verify(/^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? null);
  if (device?.r !== 'device') return { ok: false, response: denied(401) };
  const coach = verify(req.headers.get('x-coach-token'));
  if (!coach || !['coach', 'admin'].includes(coach.r)) return { ok: false, response: denied(403) };

  const settings = await store.get(COACH_PINS_KEY);
  const guard = coachSessionGuard(cfg, { get: async (key: string) => key === COACH_PINS_KEY ? settings : store.get(key) }, parsePinHash);
  const coachRevocation = await guard.revocation(coach);
  if (coachRevocation) return { ok: false, response: coachRevocation === 'signed_out' ? json(401, { error: 'signed_out' }) : denied(403) };
  const personal = verify(req.headers.get('x-reviewer-token'));
  const personalRevocation = personal?.r === 'reviewer' ? await guard.revocation(personal) : null;
  if (personalRevocation) return { ok: false, response: personalRevocation === 'signed_out' ? json(401, { error: 'signed_out' }) : denied(403) };
  const { list, pins } = await guard.effective();
  const eligible = list.filter((entry: { key: string; title: string; first: string; mustChange?: boolean }) =>
    canOpenAdmin(entry, env) && !entry.mustChange && pins[entry.key] && (!coach.s || coach.s === entry.key));
  if (coach.s && !eligible.length) return { ok: false, response: denied(403) };
  const identity: AuthIdentity | undefined = personal?.r === 'reviewer'
    ? eligible.find((entry: { key: string }) => entry.key === personal.s)
    : undefined;
  if (!identity) return { ok: false, response: denied(403) };
  return { ok: true, identity, pinHash: pins[identity.key] };
}

async function readJsonBody(req: Request): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const ct = String(req.headers.get('content-type') ?? '').toLowerCase();
  if (!ct.includes('application/json')) return { ok: false };
  const raw = await req.text();
  if (!raw || Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

function clientIp(req: Request): string {
  return (
    req.headers.get('x-nf-client-connection-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

export function createGroupTextsHandler({
  env,
  store,
  listsStore,
  fetchImpl = fetch,
  now = Date.now,
  client,
  readStaff,
}: {
  env: NodeJS.ProcessEnv;
  store: { get(key: string): Promise<unknown>; set?(key: string, value: unknown): Promise<void> };
  listsStore?: GroupTextsListStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
  client?: Client;
  readStaff?: () => Promise<StaffContact[] | null>;
}) {
  const cfg = loadSecureConfig(env);
  const optOutField = typeof cfg.contactShareOptOutField === 'string' && /^fld[A-Za-z0-9]{14}$/.test(cfg.contactShareOptOutField.trim())
    ? cfg.contactShareOptOutField.trim()
    : null;
  const resolvedReadStaff = readStaff ?? (() => readStaffFromConfigAndStore(cfg, store));
  const reader = createGroupTextsReader(client ?? createAdminAirtable(cfg, fetchImpl), {
    now,
    optOutField,
    readStaff: resolvedReadStaff,
  });
  const listsService = listsStore
    ? createGroupTextsListsService({
        listsStore,
        rebuildPlan: (params) => reader.buildSnapshot(params),
        now,
      })
    : null;
  const lockout = typeof store.set === 'function'
    ? createLockout(store, cfg.secret, { now })
    : null;

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number) => json(status, { error: 'admin_request_failed' });

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const path = url.pathname;
    const isStatus = path === '/admin-api/group-texts/status';
    const isOptions = path === '/admin-api/group-texts/options';
    const isPreview = path === '/admin-api/group-texts/preview';
    const isLists = path === '/admin-api/group-texts/lists';
    const listMatch = /^\/admin-api\/group-texts\/list\/([^/]+)$/.exec(path);
    const isSave = path === '/admin-api/group-texts/save';
    const isApprove = path === '/admin-api/group-texts/approve';
    const isDryRun = path === '/admin-api/group-texts/dry-run';

    const isGetRoute = isStatus || isOptions || isPreview || isLists || Boolean(listMatch);
    const isPostRoute = isSave || isApprove || isDryRun;
    if (!isGetRoute && !isPostRoute) return denied(404);
    if (isGetRoute && req.method !== 'GET') return denied(405);
    if (isPostRoute && req.method !== 'POST') return denied(405);
    if (!isPreview && url.search) return denied(400);

    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') return denied(403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);

    if (!flagOn(env, 'MIMA_ADMIN_APP', false)) return denied(404);
    const enabled = groupTextsEnabled(env, cfg.profile);
    const approveEnabled = groupTextsApproveEnabled(env, cfg.profile, enabled);

    const isApproveRoute = isLists || Boolean(listMatch) || isSave || isApprove || isDryRun;
    if ((isOptions || isPreview) && !enabled) return denied(404);
    if (isApproveRoute && !approveEnabled) return denied(404);

    if (listMatch && !LIST_ID_RE.test(listMatch[1])) return denied(400);

    try {
      const auth = await authorizeAdminIdentity({ req, cfg, env, store, now, json, denied });
      if (!auth.ok) return auth.response;

      if (isStatus) return json(200, { enabled, approveEnabled });
      const today = hstTodayString(now(), cfg.timezone);

      if (isOptions) return json(200, await reader.options(today));
      if (isPreview) {
        const parsedQuery = parsePreviewQuery(url);
        if (!parsedQuery) return denied(400);
        return json(200, await reader.preview(today, parsedQuery));
      }

      if (!listsService) return denied(503);

      if (isLists) return json(200, { lists: await listsService.listAll() });
      if (listMatch) {
        const found = await listsService.getOne(listMatch[1]);
        return found ? json(200, { list: found }) : json(404, { error: 'list_not_found' });
      }

      const body = await readJsonBody(req);
      if (!body.ok) return denied(400);

      if (isSave) {
        const parsed = parseSaveBody(body.value, parseSelectionObject, MAX_SELECTIONS);
        if (!parsed) return denied(400);
        const result = await listsService.saveList(today, auth.identity, parsed);
        return json(result.status, result.body);
      }

      if (isApprove) {
        const parsed = parseApproveBody(body.value);
        if (!parsed) return denied(400);

        const lid = lockId(clientIp(req), req.headers.get('x-mima-device'));
        if (lockout) {
          const [devWait, acctWait] = await Promise.all([lockout.wait(lid), lockout.accountWait(auth.identity.key)]);
          const waitMs = Math.max(devWait, acctWait);
          if (waitMs > 0) return json(429, { error: 'locked_out', retryAfterMs: waitMs });
        }

        // Fresh personal PIN of the signed-in Admin person (Gabe or Renee).
        const pinOk = verifyPin(parsed.pin, auth.pinHash);
        if (!pinOk) {
          if (lockout) await Promise.all([lockout.fail(lid), lockout.accountFail(auth.identity.key)]);
          return json(422, { error: 'wrong_pin' });
        }
        if (lockout) await Promise.all([lockout.success(lid), lockout.accountSuccess(auth.identity.key)]);

        const result = await listsService.approveList(today, auth.identity, {
          listId: parsed.listId,
          confirmCount: parsed.confirmCount,
        });
        return json(result.status, result.body);
      }

      if (isDryRun) {
        const parsed = parseDryRunBody(body.value);
        if (!parsed) return denied(400);
        const result = await listsService.runDryRun(auth.identity, parsed.listId);
        return json(result.status, result.body);
      }

      return denied(404);
    } catch (error) {
      if (error instanceof GroupTextsBadInputError) return denied(400);
      return denied(503);
    }
  };
}
