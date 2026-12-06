// Job O: pure list planning only. No transport, persistence, authentication or send operation.
import { PLACEHOLDER_STUDENT_ID } from '../domain/placeholder';
import { countsEnrollmentSpot, ENROLL_STATUS, validEnrollmentDate } from './enrollmentRules.mjs';
import { normalizePhone, dedupe } from './contactPrimitives.mjs';
import { sha256Hex } from '../lib/sha256';

export const CONTACT_LIST_FLAG = 'MIMA_CONTACT_LIST';
export const MAX_CONTACT_OPTIONS = 7;
export type Weekday = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';
const DAYS: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export type BookingKind = 'regular' | 'trial' | 'makeup' | 'drop-in';
export interface ContactSelection {
  mode: 'enrollment' | 'dated';
  classIds: readonly string[];
  weekdays: readonly Weekday[];
  dates: readonly string[];
  /** Dated selections default to all four student booking kinds; never coach rows. */
  bookingKinds?: readonly BookingKind[];
}
export interface ContactStudent { id: string; name: string; guardianIds: readonly string[] }
export interface ContactGuardian { id: string; name: string; phone?: string | null; email?: string | null; optedOut?: boolean }
export interface ContactClass { id: string; weekday: Weekday }
export interface ContactEnrollment {
  id: string; studentId: string; classId: string; status: string;
  firstDay?: string | null; lastDay?: string | null;
}
export interface ContactAttendance {
  id: string; studentId: string; classId: string; date: string; kind: BookingKind;
}
export interface StaffContact extends ContactGuardian { role: 'gabe' | 'coach' | 'staff'; active: boolean }
export interface RecipientInput {
  /** Union of independently filtered groups, e.g. Wed/Thu weekly + one Wednesday's bookings. */
  selections: readonly ContactSelection[];
  /** Explicit studio-local YYYY-MM-DD; never uses the machine's timezone or clock. */
  today: string;
  students: readonly ContactStudent[];
  guardians: readonly ContactGuardian[];
  classes: readonly ContactClass[];
  enrollments: readonly ContactEnrollment[];
  attendances: readonly ContactAttendance[];
  staff: readonly StaffContact[];
}
export { normalizePhone } from './contactPrimitives.mjs';
export type { NormalizedPhone } from './contactPrimitives.mjs';
/** Fullness intentionally excludes these three statuses; a notice must still reach them. */
export function isContactEnrolled(status: string): boolean {
  return countsEnrollmentSpot(status) || [ENROLL_STATUS.cancelling, ENROLL_STATUS.switching, ENROLL_STATUS.reducing]
    .some((s) => s.toLowerCase() === status.trim().toLowerCase());
}

export interface InclusionReason {
  source: 'enrollment' | 'dated' | 'staff'; recordId: string;
  studentId: string | null; studentName: string | null; classId: string | null; date: string | null;
}
export interface Recipient {
  phone: string; contactIds: string[]; names: string[]; emails: string[];
  studentIds: string[]; studentNames: string[]; reasons: InclusionReason[]; staffCopy: boolean;
}
export type ExclusionCode = 'placeholder' | 'no-phone' | 'bad-phone' | 'duplicate' | 'no-guardian' | 'not-enrolled' | 'opted-out';
export interface Exclusion {
  code: ExclusionCode; name: string; studentId: string | null; contactId: string | null; recordId: string;
}
export interface ContactCorrection { contactId: string; name: string; phone: ''; email: string; emailMoved: boolean }
export interface RecipientResolution {
  recipients: Recipient[];
  exclusions: Exclusion[];
  corrections: ContactCorrection[];
  counts: { candidates: number; recipients: number; guardianPhones: number; staffOnlyPhones: number; staffCopyPhones: number;
    excluded: number; byReason: Record<ExclusionCode, number> };
}
const sorted = (values: readonly string[]) => dedupe(values).sort();
// Code-point order avoids locale-dependent plan IDs between browsers and servers.
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const weekday = (date: string): Weekday => DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
function requireDate(date: string): void { if (!validEnrollmentDate(date)) throw new Error('Invalid studio date'); }
export function validateSelection(s: ContactSelection): void {
  if (!['enrollment', 'dated'].includes(s.mode) || !s.classIds.length || !s.weekdays.length ||
      s.classIds.some((id) => !id.trim()) || s.weekdays.some((d) => !DAYS.includes(d))) throw new Error('Choose classes and weekdays');
  s.dates.forEach(requireDate);
  if (s.mode === 'dated' && !s.dates.length) throw new Error('Choose dated classes');
  if (s.mode === 'enrollment' && s.dates.length) throw new Error('Weekly selections do not take dates');
  if (s.bookingKinds && (!s.bookingKinds.length || s.bookingKinds.some((k) => !['regular', 'trial', 'makeup', 'drop-in'].includes(k)))) {
    throw new Error('Invalid booking kinds');
  }
  if (s.mode === 'dated' && s.dates.some((date) => !s.weekdays.includes(weekday(date)))) throw new Error('Date and weekday disagree');
}

/** Display at most seven choices; selected values and the underlying result set are not capped. */
export function contactOptions<T extends { id: string; label: string }>(options: readonly T[], search = '', page = 0) {
  if (!Number.isInteger(page) || page < 0) throw new Error('Invalid options page');
  const matches = options.filter((o) => o.label.toLowerCase().includes(search.trim().toLowerCase()));
  return { options: matches.slice(page * MAX_CONTACT_OPTIONS, (page + 1) * MAX_CONTACT_OPTIONS),
    total: matches.length, hasMore: matches.length > (page + 1) * MAX_CONTACT_OPTIONS, searchRequired: matches.length > MAX_CONTACT_OPTIONS };
}

interface Candidate { contact: ContactGuardian; studentId: string | null; reasons: InclusionReason[]; staff: boolean }
const exclusionCodes: readonly ExclusionCode[] = ['placeholder', 'no-phone', 'bad-phone', 'duplicate', 'no-guardian', 'not-enrolled', 'opted-out'];
function assemble(candidates: Candidate[], exclusions: Exclusion[], contacts: readonly ContactGuardian[] = candidates.map((c) => c.contact)): RecipientResolution {
  const byPhone = new Map<string, Recipient>();
  const corrections = new Map<string, ContactCorrection>();
  // STOP belongs to the phone, including when another sibling/staff record shares it.
  const optedOutPhones = new Set(contacts.filter((c) => c.optedOut).map((c) => normalizePhone(c.phone).phone).filter(Boolean));
  for (const c of candidates) {
    const p = normalizePhone(c.contact.phone, c.contact.email);
    const recordId = c.reasons[0].recordId;
    const exclude = (code: ExclusionCode) => exclusions.push({ code, name: c.contact.name, studentId: c.studentId, contactId: c.contact.id, recordId });
    if ((c.contact.phone ?? '').includes('@') && p.status === 'No Number') {
      corrections.set(c.contact.id, { contactId: c.contact.id, name: c.contact.name, phone: '', email: p.email, emailMoved: p.emailMoved });
    }
    if (c.contact.optedOut || optedOutPhones.has(p.phone)) { exclude('opted-out'); continue; }
    if (p.status !== 'Valid') { exclude(p.status === 'No Number' ? 'no-phone' : 'bad-phone'); continue; }
    let recipient = byPhone.get(p.phone);
    if (recipient) exclude('duplicate');
    else {
      recipient = { phone: p.phone, contactIds: [], names: [], emails: [], studentIds: [], studentNames: [], reasons: [], staffCopy: false };
      byPhone.set(p.phone, recipient);
    }
    recipient.contactIds = sorted([...recipient.contactIds, c.contact.id]);
    recipient.names = sorted([...recipient.names, c.contact.name]);
    recipient.emails = sorted([...recipient.emails, ...(p.email ? [p.email] : [])]);
    recipient.studentIds = sorted([...recipient.studentIds, ...(c.studentId ? [c.studentId] : [])]);
    recipient.studentNames = sorted([...recipient.studentNames, ...c.reasons.flatMap((r) => r.studentName ? [r.studentName] : [])]);
    recipient.staffCopy ||= c.staff;
    const reasons = new Map([...recipient.reasons, ...c.reasons].map((r) => [JSON.stringify(r), r]));
    recipient.reasons = [...reasons.entries()].sort(([a], [b]) => compare(a, b)).map(([, r]) => r);
  }
  const recipients = [...byPhone.values()].sort((a, b) => compare(a.phone, b.phone));
  exclusions.sort((a, b) => compare(JSON.stringify(a), JSON.stringify(b)));
  const byReason = Object.fromEntries(exclusionCodes.map((code) => [code, exclusions.filter((e) => e.code === code).length])) as Record<ExclusionCode, number>;
  return { recipients, exclusions, corrections: [...corrections.values()].sort((a, b) => compare(a.contactId, b.contactId)), counts: {
    // A candidate is a student/guardian pair, staff contact, or rejected source row/missing link.
    // Overlapping groups for the SAME source row/pair are coalesced before counting.
    candidates: recipients.length + exclusions.length, recipients: recipients.length,
    guardianPhones: recipients.filter((r) => r.studentIds.length > 0).length,
    staffOnlyPhones: recipients.filter((r) => r.studentIds.length === 0).length,
    staffCopyPhones: recipients.filter((r) => r.staffCopy).length,
    excluded: exclusions.length, byReason,
  } };
}
function staffCandidates(staff: readonly StaffContact[]): Candidate[] {
  return [...new Map(staff.filter((s) => s.active && ['gabe', 'coach', 'staff'].includes(s.role)).map((s) => [s.id, s])).values()]
    .sort((a, b) => compare(a.id, b.id)).map((s) => ({ contact: s, studentId: null, staff: true,
      reasons: [{ source: 'staff', recordId: s.id, studentId: null, studentName: null, classId: null, date: null }] }));
}
/** Standalone CC preview; resolveRecipients also adds these and dedupes against family phones. */
export function buildStaffCc(staff: readonly StaffContact[]): RecipientResolution { return assemble(staffCandidates(staff), [], staff); }

export function resolveRecipients(input: RecipientInput): RecipientResolution {
  requireDate(input.today);
  if (!input.selections.length) throw new Error('Choose at least one group');
  input.selections.forEach(validateSelection);
  const students = new Map(input.students.map((s) => [s.id, s]));
  const guardians = new Map(input.guardians.map((g) => [g.id, g]));
  const classes = new Map(input.classes.map((c) => [c.id, c]));
  if (input.selections.some((s) => s.classIds.some((id) => !classes.has(id)))) throw new Error('Unknown class');
  const reasons = new Map<string, InclusionReason[]>();
  const exclusions: Exclusion[] = [];
  const seenRows = new Set<string>();
  const accept = (source: 'enrollment' | 'dated', row: ContactEnrollment | ContactAttendance, enrolled: boolean) => {
    const key = `${source}:${row.id}`;
    if (seenRows.has(key)) return;
    seenRows.add(key);
    const name = students.get(row.studentId)?.name ?? 'Unknown student';
    const reject = (code: ExclusionCode) => exclusions.push({ code, name, studentId: row.studentId, contactId: null, recordId: row.id });
    if (row.studentId === PLACEHOLDER_STUDENT_ID) { reject('placeholder'); return; }
    if (!enrolled) { reject('not-enrolled'); return; }
    const reason: InclusionReason = { source, recordId: row.id, studentId: row.studentId, studentName: name,
      classId: row.classId, date: 'date' in row ? row.date : null };
    reasons.set(row.studentId, [...(reasons.get(row.studentId) ?? []), reason]);
  };
  for (const s of input.selections) {
    const matches = (classId: string) => s.classIds.includes(classId) && s.weekdays.includes(classes.get(classId)!.weekday);
    if (s.mode === 'enrollment') {
      for (const r of input.enrollments) if (s.classIds.includes(r.classId) && matches(r.classId)) {
        const datesValid = (!r.firstDay || validEnrollmentDate(r.firstDay)) && (!r.lastDay || validEnrollmentDate(r.lastDay));
        accept('enrollment', r, datesValid && isContactEnrolled(r.status) && (!r.firstDay || r.firstDay <= input.today) && (!r.lastDay || r.lastDay >= input.today));
      }
    } else {
      for (const r of input.attendances) if (s.classIds.includes(r.classId) && matches(r.classId) && s.dates.includes(r.date) &&
          validEnrollmentDate(r.date) && s.weekdays.includes(weekday(r.date)) &&
          (s.bookingKinds ?? ['regular', 'trial', 'makeup', 'drop-in']).includes(r.kind)) accept('dated', r, true);
    }
  }
  const candidates: Candidate[] = [];
  for (const [studentId, studentReasons] of [...reasons.entries()].sort(([a], [b]) => compare(a, b))) {
    studentReasons.sort((a, b) => compare(JSON.stringify(a), JSON.stringify(b)));
    const student = students.get(studentId);
    const ids = sorted(student?.guardianIds ?? []);
    for (const id of ids.length ? ids : ['']) {
      const guardian = guardians.get(id);
      if (!guardian) exclusions.push({ code: 'no-guardian', name: student?.name ?? 'Unknown student', studentId, contactId: id || null, recordId: studentReasons[0].recordId });
      else candidates.push({ contact: guardian, studentId, reasons: studentReasons, staff: false });
    }
  }
  return assemble([...candidates, ...staffCandidates(input.staff)], exclusions, [...input.guardians, ...input.staff]);
}

export interface MessageInput {
  template: string;
  variables?: Readonly<Record<string, string>>;
  /** Additional dates and year overrides for yearless prose (otherwise the studio's current year). */
  referencedDates?: readonly string[];
  requiresLink?: boolean;
}
export type MessageWarning = { code: 'past-date' | 'invalid-date' | 'missing-variable' | 'missing-link' | 'empty-message'; value: string };
export interface MessagePreview { messages: { phone: string; text: string }[]; warnings: MessageWarning[] }
function messageDates(text: string, today: string, references: readonly string[]): string[] {
  const dates = [...references, ...(text.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? [])];
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const namedDate = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/gi;
  for (const match of text.matchAll(namedDate)) {
    const monthDay = `${String(months.indexOf(match[1].slice(0, 3).toLowerCase()) + 1).padStart(2, '0')}-${match[2].padStart(2, '0')}`;
    const year = match[3] ?? references.find((d) => validEnrollmentDate(d) && d.slice(5) === monthDay)?.slice(0, 4) ?? today.slice(0, 4);
    dates.push(`${year}-${monthDay}`);
  }
  return dates;
}
export function previewMessage(input: MessageInput, recipients: readonly Recipient[], today: string): MessagePreview {
  requireDate(today);
  const warnings = new Map<string, MessageWarning>();
  const warn = (code: MessageWarning['code'], value: string) => warnings.set(`${code}:${value}`, { code, value });
  const render = (recipient?: Recipient) => {
    const variables: Record<string, string> = { ...input.variables,
      guardian: recipient?.names[0] ?? '', 'guardian first name': recipient?.names[0]?.split(/\s+/)[0] ?? '',
      student: recipient?.studentNames.join(', ') ?? '', 'student first name': recipient?.studentNames.map((s) => s.split(/\s+/)[0]).join(', ') ?? '' };
    const text = input.template.replace(/\{([^{}]+)\}/g, (match, key: string) => {
      const value = Object.prototype.hasOwnProperty.call(variables, key) ? variables[key] : '';
      if (!value.trim()) { warn('missing-variable', key); if (/link|url/i.test(key)) warn('missing-link', key); return match; }
      return value;
    });
    if (!text.trim()) warn('empty-message', 'message');
    if (input.requiresLink && !/https?:\/\/[^\s{}]+/i.test(text)) warn('missing-link', 'message');
    for (const date of messageDates(text, today, input.referencedDates ?? [])) {
      if (!validEnrollmentDate(date)) warn('invalid-date', date);
      else if (date < today) warn('past-date', date);
    }
    return text;
  };
  const messages = recipients.map((r) => ({ phone: r.phone, text: render(r) }));
  if (!recipients.length) render();
  return { messages, warnings: [...warnings.values()].sort((a, b) => compare(JSON.stringify(a), JSON.stringify(b))) };
}

type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
interface PlanContent { selections: ContactSelection[]; today: string; resolution: RecipientResolution; preview: MessagePreview }
export type ContactPlan = DeepReadonly<{ id: string; state: 'draft' | 'previewed' | 'approved'; content: PlanContent;
  approval: { role: 'renee' | 'gabe'; explicit: true } | null }>;
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => compare(a, b))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
function freeze<T>(value: T): DeepReadonly<T> {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value as DeepReadonly<T>;
}
const contentId = (content: unknown) => `contact-list-v1-${sha256Hex(canonical(content))}`;
export function createContactPlan(input: RecipientInput, message: MessageInput): ContactPlan {
  const resolution = resolveRecipients(input);
  // Project whitelisted data only. Never retain caller records or arbitrary properties.
  const selections = input.selections.map((s) => ({ mode: s.mode, classIds: sorted(s.classIds),
    weekdays: sorted(s.weekdays) as Weekday[], dates: sorted(s.dates),
    ...(s.mode === 'dated' ? { bookingKinds: sorted(s.bookingKinds ?? ['regular', 'trial', 'makeup', 'drop-in']) as BookingKind[] } : {}) }));
  const groups = [...new Map(selections.map((s) => [canonical(s), s])).entries()].sort(([a], [b]) => compare(a, b)).map(([, s]) => s);
  const content: PlanContent = { selections: groups, today: input.today, resolution, preview: previewMessage(message, resolution.recipients, input.today) };
  return freeze({ id: contentId(content), state: 'draft', content, approval: null });
}
function checkPlan(plan: ContactPlan): void {
  if (plan.id !== contentId(plan.content) || !['draft', 'previewed', 'approved'].includes(plan.state)) throw new Error('Changed plan; rebuild and preview');
}
export function markContactPlanPreviewed(plan: ContactPlan): ContactPlan {
  checkPlan(plan);
  if (plan.state !== 'draft') throw new Error('Only a draft can be previewed');
  return freeze({ id: plan.id, state: 'previewed', content: plan.content, approval: null });
}
/** verifiedRole MUST come from the server's verified identity, never a request-body role/display name.
 * This is a domain policy check, not authentication or a persisted authorization proof.
 */
export function approveContactPlan(plan: ContactPlan, verifiedRole: string, explicitApproval: boolean): ContactPlan {
  checkPlan(plan);
  if (plan.state !== 'previewed') throw new Error('Preview required');
  if (!['renee', 'gabe'].includes(verifiedRole) || explicitApproval !== true) throw new Error('Explicit Renee or Gabe approval required');
  if (!plan.content.resolution.recipients.length || plan.content.preview.warnings.length) throw new Error('Resolve preview warnings and recipients first');
  return freeze({ id: plan.id, state: 'approved', content: plan.content, approval: { role: verifiedRole as 'renee' | 'gabe', explicit: true } });
}
/** Planning eligibility only. There is deliberately no sent state or send function. */
export function isContactPlanSendable(plan: ContactPlan): boolean {
  checkPlan(plan);
  return plan.state === 'approved' && plan.approval?.explicit === true && ['renee', 'gabe'].includes(plan.approval.role) &&
    plan.content.preview.warnings.length === 0 && plan.content.resolution.recipients.length > 0;
}
