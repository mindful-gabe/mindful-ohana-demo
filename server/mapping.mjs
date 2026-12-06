// v1.5.2-dev TEST hookup: the ONLY Airtable fields this proxy writes, and the roster read mapping.
// Field IDs (returnFieldsByFieldId=true). The MiMA TEST copy keeps the live IDs (confirmed by Chief,
// 15 Nov 2026); absent_yes_no: fldDemokyOGSvrdpy (TEST is a LIVE duplicate since 22 Nov 2026; the old TEST-only ID fldDemoIDYovaNRnm is retired).

/** The two checkboxes on Current_Attendances the app may write. Nothing else, ever. */
export const WRITE_FIELDS = Object.freeze(['fldDemoRJZCnyniBR', 'fldDemokyOGSvrdpy']);
/** absent_yes_no (same ID on LIVE and TEST since the 22 Nov 2026 LIVE duplicate). */
export const LIVE_ABSENT_FIELD = 'fldDemokyOGSvrdpy';
/** Field map for a base: everything shared, absent_yes_no per base. */
export function fieldsFor(absentField = 'fldDemokyOGSvrdpy') {
  return Object.freeze({ ...F, absent: absentField });
}
export function writeFieldsFor(absentField = 'fldDemokyOGSvrdpy') {
  return Object.freeze(['fldDemoRJZCnyniBR', absentField]);
}
/** Human names for logs/tests: present_yes_no, absent_yes_no. */
export const FIELD_NAMES = Object.freeze({ fldDemoRJZCnyniBR: 'present_yes_no', fldDemokyOGSvrdpy: 'absent_yes_no' });

/**
 * v1.6.0 (Gabe, 16 Nov 2026): a coach can hide a row from the roster. The ONE value the server
 * will ever write to attendance_detail. It is an existing option the roster already filters
 * out (src/domain/attendanceDetail.ts treatment 'hide'); the live base has no "Hidden by Coach"
 * option (checked 16 Nov 2026), so no schema change is needed.
 */
export const HIDE_DETAIL = 'Hidden by Coach'; // v1.6.1 (was 'Zapier Misfire' in v1.6.0)
/** attendance_detail (single select). Written only by the hide action, only with HIDE_DETAIL. */
export const DETAIL_FIELD = 'fldDemorSfWeITcDx';

/** Hide body -> Airtable fields. Accepts exactly { attendanceDetail: HIDE_DETAIL }. */
export function hideToFields(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PayloadError('bad_request', 'Body must be a JSON object.');
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'attendanceDetail' || body.attendanceDetail !== HIDE_DETAIL) throw new PayloadError('field_not_allowed', 'The hide action only sets the hidden value.');
  return { [DETAIL_FIELD]: HIDE_DETAIL };
}

/**
 * v1.14.18 (Gabe, 22 Nov 2026: Sunday CLEANUP soft-delete): CLEANUP TAGS rows instead of deleting them. A tagged row is
 * treated as if it did not exist: the iPad never shows it and GENERATE may make a fresh row for that slot. Tags are only
 * read here (the Airtable CLEANUP script sets them; nothing untags automatically). The fields exist in the LIVE base only
 * (checked 22 Nov 2026); a base without them reads no tag field (asking Airtable for an unknown field fails the read).
 */
export const ROW_TAG_FIELDS = Object.freeze({
  appDemohSDeqkOvhL: Object.freeze({ flag: 'fldDemoZHoykdiCNX', on: 'fldDemoWghZbGORvd', run: 'fldDemoVuAQgtIQHb' }),
  // TEST = LIVE duplicate of 22 Nov 2026: same field IDs, so the same tag fields.
  appDemoQQnVtsJJwI: Object.freeze({ flag: 'fldDemoZHoykdiCNX', on: 'fldDemoWghZbGORvd', run: 'fldDemoVuAQgtIQHb' }),
});
/** True when the row carries the CLEANUP tag (checkbox tagged_for_deletion, by field ID). */
export function isTaggedRow(rec, flagField) {
  return !!flagField && rec?.fields?.[flagField] === true;
}

/** Never written and never returned. */
export const NEVER_WRITE = Object.freeze(['fldDemoDlyHcBZZkA', 'attendance_code']);

export const F = Object.freeze({
  date: 'fldDemoGnUMhzyagw', // attendance_date
  present: 'fldDemoRJZCnyniBR', // present_yes_no
  absent: 'fldDemokyOGSvrdpy', // absent_yes_no
  student: 'fldDemoNGvSZjUkeG', // student_linked
  studentName: 'fldDemoFUVCIYeraR', // student (from student)
  nameText: 'fldDemoQcwuFVMfVf', // student_name_as_text_field
  photo: 'fldDemolmLvtfqmVI', // photo_lookup
  rank: 'fldDemokSSEJJpvpt', // long_rank_name_belt_color_first (from student_linked)
  detail: 'fldDemorSfWeITcDx', // attendance_detail
  enrollment: 'fldDemokhjzjzRaPH', // enrollment_linked
  presents60: 'fldDemoEONaThXVmm', // presents_last_60_days_for_this_enrollment
  classLink: 'fldDemovHFTpZsbKZ', // class_linked
  className: 'fldDemotvAQmBPRvs', // class (simple name): raw code like "#01_Mon_3pm", never displayed as is
  age: 'fldDemowxTgOzAwhL', // v1.7.4 age_lookup (Students.age_calculated: "7yrs", or "NaNyrs" with no DOB)
});

/** The fields the roster read asks Airtable for (keeps attendance_code out of the response). */
export const READ_FIELDS = Object.freeze(Object.values(F));

export class PayloadError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.status = 400;
  }
}

/**
 * App patch -> Airtable fields. Accepts only { present?, absent? } booleans.
 *   Present -> present_yes_no=true,  absent_yes_no=false
 *   Absent  -> present_yes_no=false, absent_yes_no=true
 *   blank   -> present_yes_no=false, absent_yes_no=false
 * A lone { present: true } also clears Absent (and vice versa) so both are never true.
 */
export function patchToFields(patch, f = F) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new PayloadError('bad_request', 'Body must be a JSON object.');
  const keys = Object.keys(patch);
  if (keys.length === 0) throw new PayloadError('bad_request', 'Nothing to write.');
  for (const k of keys) {
    if (k !== 'present' && k !== 'absent') throw new PayloadError('field_not_allowed', `The TEST hookup only writes present/absent (got "${k}").`);
    if (typeof patch[k] !== 'boolean') throw new PayloadError('bad_request', `"${k}" must be true or false.`);
  }
  if (patch.present === true && patch.absent === true) throw new PayloadError('bad_request', 'Present and Absent cannot both be true.');
  const fields = {};
  if ('present' in patch) fields[f.present] = patch.present;
  if ('absent' in patch) fields[f.absent] = patch.absent;
  if (patch.present === true && !('absent' in patch)) fields[f.absent] = false;
  if (patch.absent === true && !('present' in patch)) fields[f.present] = false;
  const allowed = writeFieldsFor(f.absent);
  for (const k of Object.keys(fields)) if (!allowed.includes(k)) throw new PayloadError('field_not_allowed', k);
  return fields;
}

const first = (v) => (Array.isArray(v) ? v[0] ?? null : v ?? null);
const text = (v) => {
  const x = first(v);
  if (x == null) return null;
  if (typeof x === 'object' && 'name' in x) return String(x.name);
  return String(x);
};
const num = (v) => {
  const x = first(v);
  const n = typeof x === 'number' ? x : x == null ? NaN : Number(x);
  return Number.isFinite(n) ? n : null;
};

/** Simplified role for the TEST hookup: from today's attendance_detail (enrollment status is not read yet). */
export function roleFromDetail(label) {
  if (!label) return 'student';
  const l = String(label).toLowerCase();
  if (/head\s*coach/.test(l)) return 'head_coach';
  if (/^coach$|coaching staff|^coach\b/.test(l)) return 'coach';
  if (/junior\s*assist|\bjr\.?\s*assist/.test(l)) return 'junior_assistant';
  if (/assist/.test(l)) return 'assistant';
  return 'student';
}

/** One Airtable Current_Attendances record -> the app's RosterRow (src/api/contract.ts). */
export function recordToRow(rec, { gymId, date, isTestBase, fields: FF = F }) {
  const F = FF;
  const f = rec.fields || {};
  const studentName = text(f[F.studentName]) || text(f[F.nameText]) || 'Student';
  const photos = (Array.isArray(f[F.photo]) ? f[F.photo] : [])
    .filter((a) => a && a.url)
    .map((a) => ({ id: String(a.id ?? a.url), url: String(a.url), filename: a.filename ? String(a.filename) : undefined }));
  const present = f[F.present] === true;
  const detail = text(f[F.detail]);
  return {
    // v1.7.4: age from age_lookup ("7yrs" -> "7"; "NaNyrs" / empty -> null). className is filled by the roster read.
    age: parseAge(f[F.age]),
    className: null,
    id: rec.id,
    gymId,
    isTest: isTestBase === true,
    date: f[F.date] ? String(f[F.date]).slice(0, 10) : date,
    classId: text(f[F.classLink]) || `class:${text(f[F.className]) || 'unknown'}`,
    studentId: text(f[F.student]),
    studentName,
    firstName: studentName.split(/\s+/)[0] || null,
    soundsLike: null,
    prefers: null,
    photos,
    rank: text(f[F.rank]),
    role: roleFromDetail(detail),
    enrollmentId: text(f[F.enrollment]),
    presents60ThisEnrollment: num(f[F.presents60]),
    presents60AnyClass: null,
    startedOn: null, // v1.9.0: filled by applyStudentFacts (tenure on the card)
    attendanceDetail: detail,
    zapierName: text(f[F.nameText]),
    present,
    absent: !present && f[F.absent] === true,
  };
}

function classMinutes(label) {
  // Same rule as src/domain/roster.ts classTimeMinutes: "4:00 Samurai Squad" or "#01_Mon_3pm".
  const l = label || '';
  const m = /(\d{1,2}):(\d{2})\s*(am|pm)?/i.exec(l) ?? /(?<!\d)(\d{1,2})()\s*(am|pm)(?![a-z])/i.exec(l);
  if (!m) return 24 * 60;
  let h = Number(m[1]);
  const ap = (m[3] || '').toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  else if (ap === 'am' && h === 12) h = 0;
  else if (!ap && h >= 1 && h <= 7) h += 12;
  return h * 60 + (m[2] ? Number(m[2]) : 0);
}

/** Records -> RosterResponse (tabs from class_linked + the "class" simple name). */
export function recordsToRoster(records, { gymId, date, isTestBase, fields = F }) {
  const rows = records.map((r) => recordToRow(r, { gymId, date, isTestBase, fields }));
  const tabs = new Map();
  records.forEach((r, i) => {
    const id = rows[i].classId;
    if (!tabs.has(id)) tabs.set(id, { id, label: text((r.fields || {})[F.className]) || 'Class', dayOfWeek: null, ageGroup: null, rosterChangeCount: 0 });
  });
  const classes = [...tabs.values()].sort((a, b) => classMinutes(a.label) - classMinutes(b.label) || a.label.localeCompare(b.label));
  return { gymId, date, classes, rows };
}

/** Airtable formula for one Honolulu calendar date. `date` must already be validated as YYYY-MM-DD. */
export function dateFormula(date, dateFieldName = 'attendance_date') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new PayloadError('bad_request', 'date must be YYYY-MM-DD.');
  if (!/^[A-Za-z0-9_ ]+$/.test(dateFieldName)) throw new PayloadError('bad_request', 'bad date field name');
  return `DATETIME_FORMAT({${dateFieldName}}, 'YYYY-MM-DD') = '${date}'`;
}

// ---------------- v1.7.0 (Gabe, 16 Nov 2026): coach "Change student" and "Add walk-in" ----------------
/** Tables the coach-only routes may READ (Students for the picker / ID check, Classes for the ID check). */
export const STUDENTS_TABLE = 'tblDemoYbCKcAQWGf';
export const CLASSES_TABLE = 'tblDemoSCRuFZWgTH';
/** Students fields the picker reads (name formula, main_photo, enrolled? formula, type multi-select). */
export const SF = Object.freeze({
  name: 'fldDemoanOklPBrtX', // student (first & " " & last)
  first: 'fldDemoGBkxrkzESK', // first_name
  last: 'fldDemoDfDwqWDFou', // last_name
  photo: 'fldDemotSFyTotrZn', // main_photo
  enrolled: 'fldDemohdbCjvlnYN', // enrolled? ("yes"/"no"); = ENROLLED_FIELD
  type: 'fldDemoOpchgloHXk', // type_student_or_prospect
  age: 'fldDemoWdXjjjACku', // age_calculated
  rank: 'fldDemoKTfdDOUabq', // rank as a text field
  classes: 'fldDemoqgPSAYIuoQ', // simple class name lookup from enrollments
});
/** Formula names for the search (filterByFormula needs field names). */
export const SF_NAMES = Object.freeze({
  name: 'student',
  first: 'first_name',
  last: 'last_name',
  enrolled: 'enrolled?',
  type: 'type_student_or_prospect',
});
// Gabe 30 Nov 2026 (relayed by DSB): an ACTIVE student / member is identified ONLY by the Students formula field
// "enrolled?" (fldDemohdbCjvlnYN, "yes" when the student has an active enrollment record), never by the
// "active student" type tag (some tags are never cleared). Retention, Office, the pickers and Do Today share this.
export const ENROLLED_FIELD = 'fldDemohdbCjvlnYN';
export const ENROLLED_FIELD_NAME = 'enrolled?';
/** filterByFormula: enrolled? = "yes" (blank counts as no). */
export const ENROLLED_FORMULA = `{${ENROLLED_FIELD_NAME}}&"" = "yes"`;
/** The enrolled? cell value -> boolean (only "yes", any case / spacing; blank, "no", a lookup list etc. are false). */
export function isEnrolledValue(v) {
  const one = Array.isArray(v) && v.length === 1 ? v[0] : v;
  return typeof one === 'string' && /^yes$/i.test(one.trim());
}
/** Students fields (by field id) -> enrolled? = yes. */
export const isEnrolledStudent = (fields) => isEnrolledValue((fields || {})[ENROLLED_FIELD]);

/**
 * "Active-ish" pool for the placeholder "Find the booked student" ranking (prospects and drop-ins included, since
 * bookings are often for them). Gabe 30 Nov: no "active student" tag here; enrolled students come from enrolled?.
 */
export const ACTIVE_TYPES = Object.freeze(['drop-in student', 'active prospect', 'scheduled prospect - contact as scheduled', 'changing_class_schedule']);
/**
 * Non-student roles findable in the default ("Active students") picker AND shown as active (v1.14.60, Auntie Mary).
 * Gabe 30 Nov 2026: no "active student" tag anywhere (a stale tag leaked unenrolled students in); enrolled? decides.
 */
// v1.14.60 (Gabe 23 Nov, Auntie Mary): parent participants and staff/advisors are findable too ("parent" matches any type that
// contains it, e.g. "parent participant"). Matching is by FIND (substring), so the exact tag spelling does not have to be known.
export const DEFAULT_PICKER_TYPES = Object.freeze(['parent', 'staff/advisor']);
/**
 * Non-student roles (v1.14.60, Auntie Mary): parent participants and staff/advisors keep `active` on a pick so they are
 * not shown as INACTIVE students. They are not students, so the Gabe 30 Nov enrolled?-only rule does not apply to them.
 */
export const NON_STUDENT_ACTIVE_TYPES = DEFAULT_PICKER_TYPES;
/**
 * DSB review F1 (30 Nov): drop-ins and kids between schedules stay FINDABLE in the default search (coaches check them in from it),
 * but they are NOT active (studentToPick: enrolled? or a non-student role), so they show "not active" and default to Drop In.
 */
export const DEFAULT_PICKER_SEARCH_EXTRA = Object.freeze(['drop-in student', 'changing_class_schedule']);

/** The exact attendance_detail option a walk-in row gets (existing option "Make Up", selDemomRjkxhQuIO). */
export const WALKIN_DETAIL = 'Make Up';
/** Current_Attendances fields the walk-in create may write. Nothing else (never attendance_code). */
export const WALKIN = Object.freeze({
  student: 'fldDemoNGvSZjUkeG', // student_linked
  classLink: 'fldDemovHFTpZsbKZ', // class_linked
  date: 'fldDemoGnUMhzyagw', // attendance_date
  detail: 'fldDemorSfWeITcDx', // attendance_detail
  present: 'fldDemoRJZCnyniBR', // present_yes_no
  role: 'fldDemorwnnKrMePt', // student/coach select ("student"), as the generator and the Zapier zap set it
  source: 'fldDemoEhFWQwRpqt', // who created the row (the zap writes "Zapier Booking Processor")
  note: 'fldDemovhGHaPsylq', // creation note (the zap writes "Created by Zapier Booking Processor on M/D/YY")
});
export const WALKIN_SOURCE = 'iPad Attendance App (coach walk-in)';

export const isRecId = (v) => typeof v === 'string' && /^rec[A-Za-z0-9]{14}$/.test(v);

/** Change student body -> fields. Accepts exactly { studentId } and writes ONLY student_linked. */
export function studentToFields(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PayloadError('bad_request', 'Body must be a JSON object.');
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'studentId' || !isRecId(body.studentId)) throw new PayloadError('field_not_allowed', 'Only studentId is accepted.');
  return { [WALKIN.student]: [body.studentId] };
}

/** "11/16/26" */
export function mdyy(date) {
  const [y, m, d] = date.split('-');
  return `${Number(m)}/${Number(d)}/${y.slice(2)}`;
}

/** Walk-in creation note. "on" is today (HST, when the coach added it); "for" is the attendance date when they differ. */
export function walkInNote(attendanceDate, addedOnDate) {
  const added = mdyy(addedOnDate);
  if (attendanceDate > addedOnDate) return `Planned: added ahead on the iPad by a coach on ${added} for ${mdyy(attendanceDate)}`;
  if (attendanceDate === addedOnDate) return `Walk-in added on the iPad by a coach on ${added}`;
  return `Walk-in added on the iPad by a coach on ${added} for ${mdyy(attendanceDate)}`;
}

/**
 * v1.7.8 (Gabe, 16 Nov 2026: "Add student should be functional"): the attendance types a coach may pick
 * when adding someone (the attendance_detail options, minus staff, deprecated, placeholder,
 * hidden and withdrawn ones). Make Up stays the default.
 * t292 (Gabe t293u): Assisting and Junior Assistant added (existing options; the row's role select stays "student").
 */
export const WALKIN_DETAILS = Object.freeze(['Make Up', 'Trial', 'Drop In', 'Regular', 'New To Class', 'Observing', 'See Coach Note', 'Parent Enrollment', 'Assisting', 'Junior Assistant']);

/** Walk-in body -> fields. Accepts exactly { studentId, classId, date }. todayHst (YYYY-MM-DD) is the server's today, used only in the note. */
export function walkInToFields(body, todayHst) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PayloadError('bad_request', 'Body must be a JSON object.');
  const keys = Object.keys(body).sort();
  // v1.7.8: `newStudent: true` = the retry after a new student saved but its row did not (adds Admin To Review).
  const base = keys.filter((k) => k !== 'newStudent');
  if ('newStudent' in body && body.newStudent !== true) throw new PayloadError('bad_request', 'newStudent must be true.');
  const okKeys = base.join(',') === 'classId,date,studentId' || base.join(',') === 'classId,date,detail,studentId';
  if (!okKeys) throw new PayloadError('field_not_allowed', 'Only studentId, classId, date and detail are accepted.');
  if ('detail' in body && !WALKIN_DETAILS.includes(body.detail)) throw new PayloadError('field_not_allowed', 'That attendance type is not allowed here.');
  if (!isRecId(body.studentId) || !isRecId(body.classId) || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) throw new PayloadError('bad_request', 'Bad studentId, classId or date.');
  if (!todayHst || !/^\d{4}-\d{2}-\d{2}$/.test(todayHst)) throw new PayloadError('bad_request', 'Bad today.');
  return {
    [WALKIN.student]: [body.studentId],
    [WALKIN.classLink]: [body.classId],
    [WALKIN.date]: body.date,
    [WALKIN.detail]: body.detail || WALKIN_DETAIL,
    // v1.14.134 (MIMA_ADD_STUDENT_PLANNED): a row added ahead for a planned date is left unmarked (Present only today or earlier)
    ...(body.date <= todayHst ? { [WALKIN.present]: true } : {}),
    [WALKIN.role]: 'student',
    [WALKIN.source]: WALKIN_SOURCE,
    [WALKIN.note]: walkInNote(body.date, todayHst),
    ...(body.newStudent === true ? { [WALKIN.source]: 'iPad Attendance App (coach new student)', [ADMIN_REVIEW_FIELD]: 'Admin To Review' } : {}),
  };
}
const ADMIN_REVIEW_FIELD = 'fldDemoXafdymnevW';

// ---------------------------------------------------------------------------------------------
// v1.7.8: Add student -> brand-new student.
// Three creates, in this order, each with an exact field allowlist (typecast off):
//   1. Students: first_name, last_name, notes_about_student ("Added from iPad attendance … needs admin review.")
//   2. Guardians: first_name, last_name, phone, students (link -> fills Students.guardian_1)
//   3. Current_Attendances: the walk-in row (student, class, date, type, Present, source, note) + admin_review = Admin To Review
// Never: attendance_code, enrollment_linked, an Enrollment, run_automation.
export const NEW_STUDENT = Object.freeze({ first: 'fldDemoGBkxrkzESK', last: 'fldDemoDfDwqWDFou', notes: 'fldDemoLlvEhlIoaE' });
export const GUARDIANS_TABLE = 'tblDemoYzEzPfdHry';
/** v1.8.0: Students.guardian_1 / guardian_2 / guardian_3 links (checked in both bases, 16 Nov 2026). */
export const GUARDIAN_LINKS = Object.freeze(['fldDemonUmkYYivIQ', 'fldDemobmGqXotVHR', 'fldDemorEzneJNNav']);
export const NEW_GUARDIAN = Object.freeze({ first: 'fldDemoGuUXsqqGPT', last: 'fldDemobGQEKwlEMh', phone: 'fldDemoLGGfDkUdCu', students: 'fldDemoBCujxVWrJU', email: 'fldDemoDjmwMfypAq' });
export const ADMIN_REVIEW = Object.freeze({ field: 'fldDemoXafdymnevW', value: 'Admin To Review' });
export const NEW_STUDENT_SOURCE = 'iPad Attendance App (coach new student)';

const NAME_RE = /^[\p{L}\p{M} .'’-]+$/u;
export function cleanName(v, max = 40) {
  if (v == null || v === '') return '';
  if (typeof v !== 'string') throw new PayloadError('bad_request', 'Names must be text.');
  const s = v.trim().replace(/\s+/g, ' ');
  if (!s) return '';
  if (s.length > max || !NAME_RE.test(s)) throw new PayloadError('bad_request', 'Names can only have letters, spaces, apostrophes, hyphens and periods.');
  return s;
}

/** US phone -> "(808) 555-0134". 10 digits, or 11 starting with 1. null if not valid. */
export function formatUsPhone(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  const ten = d.length === 11 && d[0] === '1' ? d.slice(1) : d;
  if (ten.length !== 10) return null;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

/** "Maya" -> {first:'Maya', last:''}; "Maya de la Cruz" -> first 'Maya', last 'de la Cruz' (maximal last name). */
export function splitPersonName(full) {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] || '', last: parts.slice(1).join(' ') };
}

/**
 * Validate a new-student body and build the three field sets. Body keys (exactly these, confirmNew optional):
 * firstName, lastName, guardianName, guardianPhone, classId, date, detail, confirmNew.
 */
export function newStudentToParts(body, todayHst) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PayloadError('bad_request', 'Body must be a JSON object.');
  const allowed = ['classId', 'confirmNew', 'date', 'detail', 'firstName', 'guardianName', 'guardianPhone', 'lastName'];
  for (const k of Object.keys(body)) if (!allowed.includes(k)) throw new PayloadError('field_not_allowed', k);
  if (!isRecId(body.classId) || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.date || ''))) throw new PayloadError('bad_request', 'Bad classId or date.');
  if (!todayHst || !/^\d{4}-\d{2}-\d{2}$/.test(todayHst)) throw new PayloadError('bad_request', 'Bad today.');
  const detail = body.detail == null ? 'Make Up' : body.detail;
  if (!WALKIN_DETAILS.includes(detail)) throw new PayloadError('field_not_allowed', 'That attendance type is not allowed here.');
  if ('confirmNew' in body && typeof body.confirmNew !== 'boolean') throw new PayloadError('bad_request', 'confirmNew must be true or false.');
  let first = cleanName(body.firstName);
  let last = cleanName(body.lastName, 60);
  // Only all-lowercase typing is capitalized ("maya" -> "Maya"); deliberate casing (Silverwood, de la Cruz) stays.
  const tidy = (v) => (v && v === v.toLowerCase() ? v.replace(/(^|[\s'’-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : v);
  first = tidy(first);
  last = tidy(last);
  const guardianName = tidy(cleanName(body.guardianName, 60));
  if (!guardianName) throw new PayloadError('bad_request', "Enter the guardian's name.");
  const phone = formatUsPhone(body.guardianPhone);
  if (!phone) throw new PayloadError('bad_phone', 'A 10-digit guardian phone is required.');
  const g = splitPersonName(guardianName);
  let provisional = false;
  if (!first) {
    // unknown child name -> "Child of [guardian name]".
    if (!guardianName) throw new PayloadError('bad_request', 'Enter the student\'s first name, or the guardian\'s name.');
    first = 'Child of';
    last = guardianName;
    provisional = true;
  } else if (!last && g.last) {
    last = g.last; // provisional last name from the guardian (flagged for admin review)
    provisional = true;
  }
  const displayName = `${first} ${last}`.trim();
  const note = `Added from iPad attendance on ${mdyy(todayHst)}${body.date !== todayHst ? ` for ${mdyy(body.date)}` : ''}, needs admin review.${provisional ? ' Name is provisional.' : ''}`;
  return {
    displayName,
    student: { [NEW_STUDENT.first]: first, [NEW_STUDENT.last]: last, [NEW_STUDENT.notes]: note },
    guardian: { [NEW_GUARDIAN.first]: g.first, [NEW_GUARDIAN.last]: g.last, [NEW_GUARDIAN.phone]: phone },
    row: (studentId) => ({
      [WALKIN.student]: [studentId],
      [WALKIN.classLink]: [body.classId],
      [WALKIN.date]: body.date,
      [WALKIN.detail]: detail,
      [WALKIN.present]: true,
      [WALKIN.role]: 'student',
      [WALKIN.source]: NEW_STUDENT_SOURCE,
      [WALKIN.note]: `New student added on the iPad by a coach on ${mdyy(todayHst)}${body.date !== todayHst ? ` for ${mdyy(body.date)}` : ''}`,
      [ADMIN_REVIEW.field]: ADMIN_REVIEW.value,
    }),
    confirmNew: body.confirmNew === true,
  };
}

/** Picker search text: letters, spaces, apostrophes, hyphens, periods; 1-40 chars. */
export function cleanQuery(q) {
  const s = String(q ?? '').trim().replace(/\s+/g, ' ');
  if (!s || s.length > 40 || !/^[\p{L}\p{M} .'’-]+$/u.test(s)) return null;
  return s;
}

/** filterByFormula for the picker (names only; the query is already restricted to safe characters). */
export function studentSearchFormula(q, { all = false, mode = 'any' } = {}) {
  const esc = q.toLowerCase().replace(/["\\]/g, '');
  // mode: 'starts' = first or last starts with q; 'contains' = full name contains q;
  // 'any' = both (default, used by tests). The server fetches starts and contains separately
  // so a 25-record cap cannot hide a starts-with match behind earlier contains hits.
  const starts = `OR(FIND("${esc}", LOWER({${SF_NAMES.first}}&""))=1, FIND("${esc}", LOWER({${SF_NAMES.last}}&""))=1)`;
  const contains = `FIND("${esc}", LOWER({${SF_NAMES.name}}&""))`;
  const name = mode === 'starts' ? starts : mode === 'contains' ? contains : `OR(${starts}, ${contains})`;
  if (all) return name;
  const active = [ENROLLED_FORMULA, ...[...DEFAULT_PICKER_SEARCH_EXTRA, ...DEFAULT_PICKER_TYPES].map((t) => `FIND("${t}", LOWER({${SF_NAMES.type}}&""))`)];
  return `AND(${name}, OR(${active.join(', ')}))`;
}

function flattenText(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(flattenText).filter(Boolean).join(', ');
  if (typeof v === 'object') return String(v.name ?? v.id ?? '');
  return String(v);
}

/** Students record -> { id, name, photo, active, detail } (nothing else leaves the server). */
/** The first non-empty text of a field (a lookup gives a list; a text field a string). */
const firstText = (v) => (Array.isArray(v) ? v : [v]).map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? x.name ?? '' : '')).map((x) => String(x).trim()).find(Boolean) ?? '';

/**
 * Shared student rank parser (v1.14.137 / Admin person line): reads Students.long_rank_name_belt_color_first
 * (PICK_RANK_FIELD), the roster's belt-color-first lookup ("Gray Belt, 1 White Stripe").
 * When fallbackToText is true (Admin directories), falls back to SF.rank ("rank as a text field") only if
 * PICK_RANK_FIELD is empty. Returns null when empty.
 */
export function studentRankOf(fields, { fallbackToText = false } = {}) {
  const f = fields || {};
  return firstText(f[PICK_RANK_FIELD]) || (fallbackToText ? firstText(f[SF.rank]) : '') || null;
}

export function studentToPick(rec) {
  const f = rec.fields || {};
  const photos = Array.isArray(f[SF.photo]) ? f[SF.photo] : [];
  const last = photos[photos.length - 1];
  const url = last ? last.thumbnails?.large?.url || last.thumbnails?.small?.url || last.url : null;
  const types = (Array.isArray(f[SF.type]) ? f[SF.type] : []).map((t) => (typeof t === 'object' && t ? t.name : String(t)));
  // Gabe 30 Nov 2026: a STUDENT is active only when enrolled? = yes (was enrolled OR a picker tag such as "active student",
  // "drop-in student" or "changing_class_schedule"). Parent participants / staff/advisors are not students (v1.14.60).
  const active = isEnrolledValue(f[SF.enrolled]) || types.some((t) => NON_STUDENT_ACTIVE_TYPES.some((d) => String(t).toLowerCase().includes(d)));
  const first = flattenText(f[SF.first]);
  const lastName = flattenText(f[SF.last]);
  const ageRaw = flattenText(f[SF.age]);
  const ageNum = Number.parseFloat(ageRaw);
  const age = Number.isFinite(ageNum) ? String(Math.round(ageNum)) : '';
  const rank = flattenText(f[SF.rank]).split(/[|,\n]/)[0].trim();
  // v1.7.4: never show the raw "#01_Mon_3pm" code in the picker line.
  const klass = prettifySimpleName(flattenText(f[SF.classes]).split(/[|,]/)[0].trim()) || '';
  const detail = [rank, age, klass].filter(Boolean).join(' · ') || null;
  const name = String(f[SF.name] ?? '').trim() || [first, lastName].filter(Boolean).join(' ') || 'Student';
  // v1.14.135: rank and startedOn so the picker row matches the roster (belt + Member since); same start rule as startedAttending
  const starts = [f[STU.firstDayCurrent], f[STU.firstDayPrevious], f[STU.firstDayLegacy]].flatMap((v) => (Array.isArray(v) ? v : v ? [v] : []))
    .map((d) => String(d).slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  return { id: rec.id, name, photo: url ? String(url) : null, active, detail, rank: studentRankOf(f), startedOn: starts[0] ?? null, first, last: lastName };
}

/** Rank picker results: starts-with on first or last, then contains, then name. Dedupe by id. */
export function rankStudentPicks(picks, q) {
  const needle = String(q || '').trim().toLowerCase();
  const seen = new Set();
  const out = [];
  for (const p of picks || []) {
    if (!p || !p.id || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  const starts = (s) => (s || '').trim().toLowerCase().startsWith(needle);
  const score = (p) => {
    if (needle && starts(p.first)) return 0;
    if (needle && starts(p.last)) return 1;
    if (needle && (p.name || '').toLowerCase().startsWith(needle)) return 2;
    return 3;
  };
  out.sort((a, b) => score(a) - score(b) || (a.name || '').localeCompare(b.name || ''));
  return out.map(({ first, last, ...rest }) => rest); // first/last stay on the server
}

// ---------------- v1.7.4 (Gabe, 16 Nov 2026): age, friendly class names, 60-day counts, percentages ----------------
/** New READ-ONLY tables for the Students' View / Coach view reads. Never written. */
export const ENROLLMENTS_TABLE = 'tblDemouxUHCNlnbX';
export const HISTORICAL_TABLE = 'tblDemopToUGowiRc';

/** Students fields the v1.7.4 reads may request (never phones, never birthdate_DOB). */
export const STU = Object.freeze({
  name: 'fldDemoanOklPBrtX', // student (full name; also what ARRAYJOIN({student_linked}) returns)
  age: 'fldDemoWdXjjjACku', // age_calculated ("7yrs" / "NaNyrs")
  presents60Any: 'fldDemomFWQdVcUKF', // presents_last_60_days_for_any_class (number rollup)
  firstDayCurrent: 'fldDemokNhkQNPExl', // first_day_of_class (from enrollments_linked_field)
  firstDayPrevious: 'fldDemoglMadgfDDS', // first_day_of_class (from classes_previously_enrolled_in)
  firstDayLegacy: 'fldDemoXHhJxXOYZf', // v1.9.0: Students."First Day Of Class" (older hand-entered date; mostly empty)
  enrollments: 'fldDemoofxtKcmxeY', // enrollments_linked_field
});
/** Guardian first name + relationship (Coach view only). No phone numbers in v1.7.4. */
export const GUARDIAN_FIELDS = Object.freeze([
  Object.freeze({ name: 'fldDemoBtwKVejEuG', relationship: 'fldDemomkhblsCVAb' }),
  Object.freeze({ name: 'fldDemocqTAMqRUEw', relationship: 'fldDemoduziIRFwLM' }),
  Object.freeze({ name: 'fldDemoKogqlpyYyR', relationship: 'fldDemomztrLYErJs' }),
]);
/** Classes fields (friendly name source; simple_name only as a prettified fallback). */
export const CLS = Object.freeze({
  name: 'fldDemoTlTjehkjWX', // Class: "ID_01 - Mon 3:10pm - Mini Ninjas"
  simpleName: 'fldDemoYDZxEDuULF', // simple_name: "#01_Mon_3pm"
  day: 'fldDemogACBpmIYPe', // day_of_week
  active: 'fldDemoVjQSTgbQeO', // active_or_inactive
});
/** Enrollments fields (My classes). */
export const ENR = Object.freeze({
  classLink: 'fldDemoeFWHxbNLBq',
  status: 'fldDemoqJSITiVjfF',
  firstDay: 'fldDemomgEDiquecf',
  lastDay: 'fldDemoJDzLfbHsfn',
  presents60: 'fldDemoSEXBISaUKt',
});
/** Historical_Attendances fields. attendance_code here is that table's OWN field, read only, never returned. */
export const HIST = Object.freeze({ student: 'fldDemoGgYbuiFlAW', date: 'fldDemoRgDsHcmmOs', code: 'fldDemoHhOcsNpTnZ' });
/** The only present-like Historical codes in the data ("Absent (or Class Hasn't Happened Yet)" is the other one). */
export const HIST_PRESENT_CODES = Object.freeze(['Present', 'CREDIT']);
/** Current_Attendances fields for the per-student reads (no attendance_code). */
export const STUDENT_ROW_FIELDS = Object.freeze(['date', 'present', 'absent', 'student', 'detail', 'classLink', 'enrollment']);

/** "7yrs" -> "7". Anything else ("NaNyrs", "", missing) -> null. */
export function parseAge(v) {
  const s = text(v);
  const m = /^\s*(\d{1,3})\s*yrs\s*$/.exec(s ?? '');
  return m ? String(Number(m[1])) : null;
}

/**
 * Classes.Class -> what the app shows. "ID_01 - Mon 3:10pm - Mini Ninjas" -> "Mon 3:10pm Mini Ninjas",
 * "ID_99 - Trial or Makeup" -> "Trial or Makeup". Drops "CLASS ENDS SOON" and "Max NN". Real times are kept.
 */
export function friendlyClassName(raw) {
  let s = text(raw);
  if (!s || !s.trim()) return null;
  s = s.trim().replace(/^ID_\w+\s*-\s*/i, '');
  const parts = s
    .split(/\s+-\s+/)
    .map((p) => p.trim())
    .filter((p) => p && !/^CLASS ENDS SOON$/i.test(p) && !/^Max\s*\d+$/i.test(p));
  const out = parts
    .join(' ')
    .replace(/\s+-\s*(CLASS ENDS SOON|Max\s*\d+)\s*$/i, '')
    .replace(/(\d):(am|pm)\b/gi, '$1$2') // "3:pm" (a typo in an inactive class) -> "3pm"
    .replace(/\s+/g, ' ')
    .trim();
  if (!out || /^ID_/i.test(out) || /^#\d/.test(out)) return null;
  return out;
}

/** Fallback only: Classes.simple_name "#01_Mon_3pm" -> "Mon 3pm", "#04_Tue_3:10pm" -> "Tue 3:10pm". Never returns a "#NN_" code. */
export function prettifySimpleName(raw) {
  const s = text(raw);
  if (!s || !s.trim()) return null;
  const out = s
    .trim()
    .replace(/^#+\d*[a-z]?_?/i, '')
    .replace(/^ID_\w+\s*-\s*/i, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return out || null;
}

/** The label for a class: Classes.Class (friendly), else the prettified simple name, else "Class". */
export function classLabel(classField, simpleName) {
  return friendlyClassName(classField) || prettifySimpleName(simpleName) || 'Class';
}

/**
 * v1.8.1: the class ID code for purchase links ("ID_01 - Mon 3:10pm - Mini Ninjas" -> "ID_01"; fallback
 * simple_name "#01_Mon_3pm" -> "ID_01"). Used only to look up a purchase link, never shown on the roster.
 */
export function classCodeOf(classField, simpleName) {
  const a = /^\s*ID_(\w+?)\s*-/i.exec(text(classField) || '');
  if (a) return `ID_${a[1]}`;
  const b = /^\s*#(\d+)_/.exec(text(simpleName) || '');
  return b ? `ID_${b[1].padStart(2, '0')}` : null;
}

/**
 * v1.8.2: the profile photo. Students.main_photo (fldDemotSFyTotrZn) is the ONLY field the photo route
 * writes, and only by APPENDING through Airtable's content API (uploadAttachment). Never a PATCH of the attachment
 * array, never a delete. The roster shows the newest attachment.
 */
export const PHOTO_FIELD = SF.photo;
/**
 * t269u (Gabe 18 Nov 2026): Students.old_photos (fldDemoqBaKfmNDSX, multipleAttachments; confirmed by ID in the live
 * and TEST bases, read-only). Before a new or re-cropped photo is saved, the current photo is APPENDED here (content API
 * uploadAttachment, the same append-only path as main_photo). Nothing is ever removed from either field.
 */
export const OLD_PHOTOS_FIELD = 'fldDemoqBaKfmNDSX';
/** Airtable's content API takes up to 5 MB per uploadAttachment. */
export const ATTACHMENT_UPLOAD_MAX = 5 * 1024 * 1024;
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024;
/** A safe attachment filename ("ipad-ph-abc.jpg"); anything odd becomes "ipad-photo.jpg". */
export function safePhotoName(v, type) {
  const ext = type === 'image/png' ? 'png' : 'jpg';
  const base = String(v ?? '').trim().replace(/\.(jpe?g|png)$/i, '');
  return /^[A-Za-z0-9._-]{1,60}$/.test(base) ? `${base}.${ext}` : `ipad-photo.${ext}`;
}
/** True when the bytes really are a JPEG / PNG of the declared type. */
export function photoBytesOk(buf, type) {
  if (!buf || buf.length < 8) return false;
  if (type === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (type === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  return false;
}

/** v1.8.1: Students.gender (fldDemoLJnijOUpbs, single select, same ID in TEST and LIVE). Only He / She / They count. */
export const STUDENT_GENDER = 'fldDemoLJnijOUpbs';
export function pronounOf(v) {
  const s = String(text(v) || '').trim().replace(/[`'’]+$/, '').toLowerCase();
  return s === 'he' ? 'he' : s === 'she' ? 'she' : s === 'they' ? 'they' : null;
}

/** Classes record -> { name, simpleName, day, active } (cached by the client). */
export function classInfoOf(rec) {
  const f = rec.fields || {};
  return { name: text(f[CLS.name]), simpleName: text(f[CLS.simpleName]), day: text(f[CLS.day]), active: text(f[CLS.active]) };
}

/** Puts friendly labels (and day_of_week) on the tabs and rows, then re-sorts the tabs by class time. */
export function applyClassInfo(roster, infoById = new Map()) {
  for (const t of roster.classes) {
    const i = infoById.get(t.id);
    t.code = classCodeOf(i?.name, i?.simpleName || t.label);
    t.label = classLabel(i?.name, i?.simpleName || t.label);
    if (i?.day) t.dayOfWeek = i.day;
  }
  roster.classes.sort((a, b) => classMinutes(a.label) - classMinutes(b.label) || a.label.localeCompare(b.label));
  const byId = new Map(roster.classes.map((t) => [t.id, t.label]));
  for (const r of roster.rows) r.className = byId.get(r.classId) ?? null;
  return roster;
}

/** Fills presents60AnyClass from the Students batch read. Students not in the map keep null (never a fake 0). */
export function applyStudentCounts(roster, countsById = new Map()) {
  for (const r of roster.rows) {
    if (r.studentId && countsById.has(r.studentId)) r.presents60AnyClass = countsById.get(r.studentId);
  }
  return roster;
}

/** v1.9.0: the Students fields the roster batch read asks for (60-day count + the start-date sources for tenure). */
/** v1.14.135: the Students start-date fields the picker search also reads (Member since on the picker row). */
export const PICK_START_FIELDS = Object.freeze([STU.firstDayCurrent, STU.firstDayPrevious, STU.firstDayLegacy]);
/**
 * v1.14.137 (CALAHR BLOCKER on TEST 1.14.135: every Add student result showed "No rank on file"): the picker's belt uses the SAME
 * rank source as the roster and Check-ins: Students.long_rank_name_belt_color_first ("Gray Belt, 1 White Stripe"), which the belt
 * drawing understands. The old "rank as a text field" is not in that form, so no belt could be drawn from it.
 */
export const PICK_RANK_FIELD = 'fldDemoLYmoHsCiGR';
export const ROSTER_STUDENT_FIELDS = Object.freeze([STU.presents60Any, STU.firstDayCurrent, STU.firstDayPrevious, STU.firstDayLegacy]);

/** v1.9.0: one Students record -> { presents60Any, startedOn } for the roster card (tenure "2y, 3mo"). */
export function studentFactsOf(rec) {
  const v = rec?.fields?.[STU.presents60Any];
  const n = typeof v === 'number' ? v : Array.isArray(v) && typeof v[0] === 'number' ? v[0] : null;
  return { presents60Any: n !== null && Number.isFinite(n) ? n : null, startedOn: startedAttending(rec?.fields, []) };
}

/**
 * v1.9.0: fills presents60AnyClass and startedOn from the Students batch read (Map id -> studentFactsOf).
 * Unknown stays null (never a fake 0, never a made-up start date).
 */
export function applyStudentFacts(roster, factsById = new Map()) {
  for (const r of roster.rows) {
    const f = r.studentId ? factsById.get(r.studentId) : null;
    if (!f) continue;
    if (f.presents60Any !== null) r.presents60AnyClass = f.presents60Any;
    r.startedOn = f.startedOn ?? null;
  }
  return roster;
}

/** OR(RECORD_ID()='rec…', …). Every id is checked with isRecId first; anything else is dropped. */
export function recordIdFormula(ids) {
  const ok = [...new Set((ids || []).filter(isRecId))];
  if (!ok.length) return null;
  return ok.length === 1 ? `RECORD_ID()='${ok[0]}'` : `OR(${ok.map((id) => `RECORD_ID()='${id}'`).join(',')})`;
}

/** Chunks for the batch reads (keeps each formula short). */
export function chunk(list, size = 25) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * A safe piece of the student's name for FIND() in a formula: the longest run of letters, spaces,
 * periods, apostrophes and hyphens (the cleanQuery allowlist), at most 40 characters. Quotes and
 * backslashes can never get through. null when nothing usable is left (then no name filter is used).
 */
export function formulaNameFragment(name) {
  const runs = String(name ?? '')
    .split(/[^\p{L}\p{M} .'’-]+/u)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  if (!runs.length) return null;
  const best = runs.sort((a, b) => b.length - a.length)[0].slice(0, 40).trim();
  if (!/^[\p{L}\p{M} .'’-]+$/u.test(best) || /["\\]/.test(best)) return null;
  return best;
}

/** The student's Current_Attendances rows: the last 60 HST days (with a margin) plus every Present row (lifetime count). */
export function studentRowsFormula(fragment) {
  const recent = `IS_AFTER({attendance_date}, DATEADD(TODAY(), -61, 'days'))`;
  const which = `OR(${recent}, {present_yes_no})`;
  return fragment ? `AND(FIND("${fragment}", ARRAYJOIN({student_linked})), ${which})` : recent;
}

/** The student's present-like Historical_Attendances rows. */
export function historicalFormula(fragment) {
  const codes = `OR(${HIST_PRESENT_CODES.map((c) => `{attendance_code}="${c}"`).join(', ')})`;
  return `AND(FIND("${fragment}", ARRAYJOIN({student_linked})), ${codes})`;
}

export const linkIds = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? x.id : x)).filter((x) => typeof x === 'string') : []);

// attendance_detail kinds for the percentages (server copy of src/domain/attendanceDetail.ts; a test keeps them equal).
const HIDE_DETAILS = new Set([
  'Recently Withdrawn (Switched/Cancelled)',
  'Chose Not To Enroll',
  'Zapier Misfire',
  'Hidden by Coach',
  'DEPRECATED - un - unexpected',
  'DEPRECATED - ea - explained or expected absence',
  'DEPRECATED - -',
  '— PLACEHOLDER —',
  'DEPRECATED: Enrolled!',
]);
const MAKEUP_LIKE = new Set(['Make Up', 'Makeup', 'mu - make-up', 'DEPRECATED - mu - make-up', 'Trial', 'TRIAL', 't - trial', 'Drop In', 'Drop-in', 'di - drop-in', 'DEPRECATED - di - drop-in']);
// v1.14: the same names in any letter case ("MU - make-up").
const MAKEUP_LIKE_LOWER = new Set([...MAKEUP_LIKE].map((x) => x.toLowerCase()));

/** 'hide' | 'staff' | 'makeup' (Make Up / Trial / Drop In) | 'paused' | 'regular'. */
export function detailKind(detail) {
  const d = String(detail ?? '').trim();
  if (!d) return 'regular';
  if (HIDE_DETAILS.has(d)) return 'hide';
  if (roleFromDetail(d) !== 'student') return 'staff';
  if (MAKEUP_LIKE.has(d) || MAKEUP_LIKE_LOWER.has(d.toLowerCase())) return 'makeup';
  if (/deprecated|placeholder/i.test(d)) return 'hide';
  if (/paused/i.test(d)) return 'paused';
  return 'regular';
}

/** Current_Attendances records -> this student's events. Keeps only rows whose student_linked has the exact id. */
export function studentEvents(records, studentId, f = F) {
  return (records || [])
    .filter((r) => linkIds(r.fields?.[f.student]).includes(studentId))
    .map((r) => {
      const x = r.fields || {};
      const present = x[f.present] === true;
      return {
        id: r.id,
        date: x[f.date] ? String(x[f.date]).slice(0, 10) : '',
        present,
        absent: !present && x[f.absent] === true,
        classId: linkIds(x[f.classLink])[0] ?? null,
        detail: text(x[f.detail]),
        // v1.7.5: rows the enrollment automation generates carry enrollment_linked; make-up / walk-in rows do not.
        enrollmentId: linkIds(x[f.enrollment])[0] ?? null,
      };
    });
}

/** "YYYY-MM-DD" + n days. */
export function addDaysIso(date, n) {
  const t = Date.parse(`${date}T12:00:00Z`) + n * 86400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * v1.7.5 (Gabe, 16 Nov 2026): is this row a regularly scheduled class or a make-up?
 *   'excluded' - hidden, paused and staff rows (never count);
 *   'makeup'   - Make Up / Trial / Drop In (and aliases), "Makeup or trial?", "Unknown (Makeup, Trial,
 *                Supposed To Be Their Regular?)", or any row with no enrollment_linked (walk-ins and
 *                bookings are not generated from an enrollment): counts only when attended;
 *   'regular'  - every other row (generated from an enrollment): counts as a possible class.
 */
export function rowKind(e) {
  const kind = detailKind(e.detail);
  if (kind === 'hide' || kind === 'paused' || kind === 'staff') return 'excluded';
  if (kind === 'makeup') return 'makeup';
  const d = String(e.detail ?? '').trim();
  if (/^makeup or trial\?$/i.test(d) || /^unknown \(/i.test(d)) return 'makeup';
  if (!e.enrollmentId) return 'makeup';
  return 'regular';
}

/** v1.7.7: a coach / assistant card's own rows. Staff rows count like regular rows; hidden and paused never count. */
export function staffRowKind(e) {
  const kind = detailKind(e.detail);
  if (kind === 'hide' || kind === 'paused') return 'excluded';
  if (kind === 'staff') return e.enrollmentId ? 'regular' : 'makeup';
  return rowKind(e);
}

/** v1.7.7: Current_Attendances rows in the 60-day window for several students (one name fragment each). */
export function rosterRatesFormula(fragments) {
  const recent = `IS_AFTER({attendance_date}, DATEADD(TODAY(), -61, 'days'))`;
  const ok = (fragments || []).filter((f) => typeof f === 'string' && /^[\p{L}\p{M} .'’-]+$/u.test(f) && !/["\\]/.test(f));
  if (!ok.length) return null;
  return `AND(${recent}, OR(${ok.map((f) => `FIND("${f}", ARRAYJOIN({student_linked}))`).join(', ')}))`;
}

/** The 60-day window, today-59 through today (HST dates). */
export function windowStartIso(today) {
  return addDaysIso(today, -59);
}

/**
 * The 60-day attendance rate (Gabe, 16 Nov 2026, v1.7.5 rule):
 *   possible (denominator) = regularly scheduled classes in the window: rows before today, plus
 *     today's row once it is marked Present or Absent;
 *   attended (numerator)  = regular classes attended + make-ups attended (raw, not capped);
 *   a missed / no-show make-up adds nothing to either side;
 *   percent = attended / possible, capped at 100 (extra = attended above possible, shown separately);
 *   missed = the regular classes not attended; makeupDates = the make-ups attended;
 *   owed = missed - make-ups attended (never below 0).
 * The same rows on the same class and date count once. classId limits it to one class; `from` (an
 * enrollment's first_day_of_class, for My classes) leaves out rows before that enrollment started.
 *
 * v1.7.7 (Gabe, 16 Nov 2026): make-ups count ONLY toward "all classes", never toward one class's rate
 * (classId set): a class's rate is that enrollment's own scheduled classes attended / possible, so a
 * missed class still shows there even after a make-up. Make-ups still fill the gap in "all classes".
 * `staff` (a coach / assistant card) counts that person's staff rows like regular rows; student cards
 * leave staff rows out, as before.
 */
export function rateFor(events, { today, classId = null, since = null, from = null, staff = false }) {
  const countMakeups = !classId;
  const start = from && from > windowStartIso(today) ? from : windowStartIso(today);
  const regular = new Map();
  const makeup = new Map();
  for (const e of events || []) {
    if (!e.date || e.date < start || e.date > today) continue;
    if (classId && e.classId !== classId) continue;
    const kind = staff ? staffRowKind(e) : rowKind(e);
    if (kind === 'excluded') continue;
    const key = `${e.classId}:${e.date}`;
    if (kind === 'makeup') {
      if (e.present && countMakeups) makeup.set(key, { date: e.date, classId: e.classId });
      continue;
    }
    if (e.date === today && !e.present && !e.absent) continue;
    const prev = regular.get(key);
    regular.set(key, { date: e.date, classId: e.classId, present: !!(e.present || prev?.present) });
  }
  const regs = [...regular.values()];
  const possible = regs.length;
  const regularAttended = regs.filter((r) => r.present).length;
  const makeups = makeup.size;
  const attended = regularAttended + makeups;
  const percent = possible === 0 ? 0 : Math.min(100, Math.round((attended / possible) * 100));
  const byDate = (a, b) => a.date.localeCompare(b.date);
  const missed = regs.filter((r) => !r.present).map(({ date, classId: c }) => ({ date, classId: c })).sort(byDate);
  const makeupDates = [...makeup.values()].sort(byDate);
  return {
    percent,
    attended,
    possible,
    makeups,
    since,
    regularAttended,
    extra: Math.max(0, attended - possible),
    // One class's rate has no make-ups in it, so "owed" there is just its missed classes; the
    // all-classes rate subtracts the make-ups attended anywhere.
    owed: Math.max(0, missed.length - makeups),
    windowStart: windowStartIso(today),
    missed,
    makeupDates,
  };
}

/** Swaps class IDs for friendly class names in a rate's date lists (what leaves the server). */
export function describeRate(rate, labelOf) {
  const swap = (list) => list.map((x) => ({ date: x.date, className: labelOf(x.classId) }));
  return { ...rate, missed: swap(rate.missed), makeupDates: swap(rate.makeupDates) };
}

/** Current_Attendances present rows (all dates), hidden rows left out. */
export function currentPresentCount(events) {
  return (events || []).filter((e) => e.present && detailKind(e.detail) !== 'hide').length;
}

/** Historical present-like rows for exactly this student (name filter first, then this ID check). */
export function historicalPresentCount(records, studentId) {
  return (records || []).filter((r) => linkIds(r.fields?.[HIST.student]).includes(studentId) && HIST_PRESENT_CODES.includes(text(r.fields?.[HIST.code]) ?? '')).length;
}

/** v1.10.8: earliest date among this student's present-like Historical rows (YYYY-MM-DD) or null. */
export function historicalEarliestDate(records, studentId) {
  const dates = (records || [])
    .filter((r) => linkIds(r.fields?.[HIST.student]).includes(studentId) && HIST_PRESENT_CODES.includes(text(r.fields?.[HIST.code]) ?? ''))
    .map((r) => String(r.fields?.[HIST.date] ?? '').slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  return dates[0] ?? null;
}

/**
 * v1.10.8: the earliest of every known start: Historical_Attendances (earliest present), enrollments' first_day_of_class,
 * old Students."First Day Of Class", else the earliest present Current row. `historicalEarliest` may be null.
 */
export function earliestKnownStart(studentFields, events, historicalEarliest) {
  const fromStudent = startedAttending(studentFields, events);
  const all = [historicalEarliest, fromStudent].filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  return all[0] ?? null;
}

/**
 * Earliest first_day_of_class across current and previous enrollments (v1.9.0: plus the older hand-entered
 * Students."First Day Of Class"); else the earliest present date; else null.
 */
export function startedAttending(studentFields, events) {
  const dates = [...asList(studentFields?.[STU.firstDayCurrent]), ...asList(studentFields?.[STU.firstDayPrevious]), ...asList(studentFields?.[STU.firstDayLegacy])]
    .map((d) => String(d).slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  if (dates.length) return dates[0];
  const seen = (events || []).filter((e) => e.present && /^\d{4}-\d{2}-\d{2}$/.test(e.date)).map((e) => e.date).sort();
  return seen[0] ?? null;
}
function asList(v) {
  if (v == null) return [];
  return Array.isArray(v) ? v.flatMap(asList) : [typeof v === 'object' ? v.name ?? '' : v];
}

/** A current enrollment: an enrolled-like (or role) status, not withdrawn/cancelled/waitlisted/previous, last day not passed. */
export function isCurrentEnrollment(status, lastDay, today) {
  const s = String(status ?? '').trim();
  const role = /^(assistant|junior assistant|parent enrollment|coach|coaching staff|head coach)$/i.test(s);
  if (!role && !/^enrolled!/i.test(s)) return false;
  if (/withdrawn|cancell?ed\b|without (a )?spot|wait\s*-?list|previously|deprecated/i.test(s)) return false;
  if (lastDay && String(lastDay).slice(0, 10) < today) return false;
  return true;
}

/** Guardian cards from the Students lookups: first name + relationship only (never a phone). */
export function guardiansOf(studentFields) {
  const out = [];
  GUARDIAN_FIELDS.forEach((g, i) => {
    const name = text(studentFields?.[g.name]);
    if (!name || !name.trim()) return;
    out.push({ id: `guardian-${i + 1}`, name: name.trim(), relationship: text(studentFields?.[g.relationship]), phone: null });
  });
  return out;
}

export { classMinutes };
