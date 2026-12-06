// The proxy contract. The iPad only ever talks to the studio
// proxy, never to Airtable. The proxy holds the Airtable token in a server env
// var scoped to base appDemohSDeqkOvhL, throttles to 5 req/s, batches up to 10
// records, and coalesces rapid present/undo on the same row.
//
// Reusable beyond the iPad: every call is scoped to the
// session's gym_id, auth is role-based (device / coach / admin, parent later),
// and the backend behind this interface is swappable (Airtable now, Postgres later).
//
// Phase 1 ships ONE implementation: MockProxyAdapter (src/api/mock), fixture
// TEST data inside the browser. HttpProxyAdapter (src/api/http) maps the same
// calls onto these routes once Gabe approves Phase 2:
//
//   POST  /api/auth                          { pin, role: studio|coach|admin } → session token
//   GET   /api/roster?date=YYYY-MM-DD        that date's classes (tabs) + roster rows
//   PATCH /api/attendance/:id                present_yes_no only for Present/undo;
//                                            Coach view: attendance_detail, record_coach_note,
//                                            in_class_coach_notes, notes_about_enrollment
//   POST  /api/attendance                    add to the roster AND mark Present
//   GET   /api/attendance/:id/student        Student view payload (no phones, no admin notes)
//                                            v1.7.4: built in the production proxy (iPad session)
//   GET   /api/attendance/:id/coach          Coach view payload (superset)
//                                            v1.7.4: built in the production proxy (iPad session + X-Coach-Token)
//   GET   /api/classes/:id/roster-changes    Coach notice list (needs a coach token)
//   GET   /api/students?q=&classId=&date=    active first, then inactive
//   POST  /api/students                      minimal Students + Guardians record, flagged for admin review
//   POST  /api/students/:id/photo            append to Students.main_photo (uploadAttachment)
//   POST  /api/enrollment-suggestions        Phase 1: stub queue for admin (no new table)
//   GET   /api/enrollment-suggestions        admin token
//   GET   /api/settings/pins                 admin token; Phase 2: Settings table (needs 💯)
//   PUT   /api/settings/pins/:role           admin token; role is studio|coach|admin
//   GET   /api/coach-schedule?date=          the time-clock staff (config timeClockStaff: Gabe, Milo,
//                                            Thea), who is on that day's classes, and class
//                                            start/end times
//   POST  /api/staff/:id/verify-pin          a coach's personal 4-digit PIN (clock in / out)
//   PUT   /api/staff/:id/pin                 admin token: set / change a personal clock-in PIN
//   PUT   /api/time-entries/:entry_id        upsert one time entry (idempotent by entry_id)
//   GET   /api/time-entries                  admin token: every entry, newest first
//   GET   /api/attendance/:id/membership     v1.5.0-dev (coach token): the student's ONE active
//                                            membership (Week 1–4 type, Sunday start date) and every
//                                            enrollment under it, siblings included; class switches and
//                                            waitlist spots are separate enrollment records
import type { RosterRole } from '../domain/roles';
import type { CoachSchedule, TimeEntry } from '../domain/timeTracking';

export type { CoachSchedule, TimeEntry };

export type PinRole = 'studio' | 'coach' | 'admin';

export interface AuthSession {
  token: string;
  /** device = unlocked with the studio passcode; coach/admin = elevated by PIN. */
  role: 'device' | 'coach' | 'admin';
  gymId: string;
  expiresAt: number;
  /** v1.14.2 (Gabe t314u): a refreshed PHONE coach session also renews the coach's personal session. */
  reviewer?: ReviewerSession;
  /** v1.14.27 (Gabe item 2): the coach whose OWN passcode opened this Coach-mode session (the Coach PIN dialog). */
  who?: { key: string; first: string; title: string };
}

export interface Attachment {
  id: string;
  url: string;
  filename?: string;
}

export interface ClassTab {
  id: string;
  /**
   * "4:00 Samurai Squad" in the demo build. v1.7.4 production: the friendly Classes.Class name
   * ("Mon 3:10pm Mini Ninjas"), never the raw "#01_Mon_3pm" code.
   */
  label: string;
  dayOfWeek?: string | null;
  ageGroup?: string | null;
  /** v1.8.1: class ID code ("ID_01") for the purchase-link lookup in trial texts. Never shown on the roster. */
  code?: string | null;
  /** Count only, no names. Names need the coach PIN. */
  rosterChangeCount: number;
}

/** One Current_Attendances row as the roster needs it. attendance_code is deliberately absent. */
export interface RosterRow {
  id: string;
  gymId: string;
  /** TEST record: the only kind Phase 1 may write to. */
  isTest: boolean;
  date: string;
  classId: string;
  studentId: string | null;
  /** Students.student (first + last), else student_name_as_text_field. */
  studentName: string;
  firstName: string | null;
  /** Students."Sounds like" — first name only. */
  soundsLike: string | null;
  /** Students."prefers to be called". */
  prefers: string | null;
  /** Students.main_photo; uploads append, so the newest is last. */
  photos: Attachment[];
  /** long_rank_name_belt_color_first (live Students.current_rank). */
  rank: string | null;
  /** From the enrollment for this class (status / default_attendance_detail) plus gym settings. */
  role: RosterRole;
  enrollmentId: string | null;
  /** presents_last_60_days_for_this_enrollment */
  presents60ThisEnrollment: number | null;
  /** presents_last_60_days_for_any_class (Students) */
  presents60AnyClass: number | null;
  /**
   * v1.9.0: when the student started attending, YYYY-MM-DD: the earliest first_day_of_class across
   * current and previous enrollments (plus the older Students."First Day Of Class"). Drives the "2y, 3mo"
   * tenure on the card. null/absent = unknown (the card shows no tenure, never a made-up one).
   */
  startedOn?: string | null;
  /** attendance_detail option name. */
  attendanceDetail: string | null;
  /**
   * v1.6.1: Current_Attendances.student_name_as_text_field (fldDemoQcwuFVMfVf), the "student name by
   * Zapier" text the booking zap writes (often "Name (Mom is …, phone)"). Read-only; shown in Coach view.
   */
  zapierName?: string | null;
  /** present_yes_no */
  present: boolean;
  /** v1.5.1-dev PROPOSED absent_yes_no. Never true together with present. */
  absent?: boolean;
  /**
   * v1.7.4: age in years from age_lookup ("7yrs" -> "7"). null when there is no DOB ("NaNyrs").
   * Optional so older cached rosters and the demo fixtures still fit.
   */
  age?: string | null;
  /** v1.7.4: the friendly class name of this row's class (same text as its tab). */
  className?: string | null;
  /** Nov 27 (MIMA_PAUSED_CHIP): true when this class's enrollment is currently paused. */
  paused?: boolean;
  /** Nov 27 (MIMA_PAUSED_CHIP): YYYY-MM-DD pause end date when >= today, or null. */
  pausedUntil?: string | null;
}

export interface RosterResponse {
  gymId: string;
  date: string;
  classes: ClassTab[];
  rows: RosterRow[];
}

export interface Guardian {
  id: string | null;
  name: string;
  relationship: string | null;
  phone: string | null;
}

export interface EnrollmentInfo {
  id: string;
  status: string;
  lastDayOfClass: string | null;
  className: string | null;
}

/** A current class enrollment shown on Student view (v1.4.5). No private fields. */
export interface AttendanceRate {
  percent: number;
  attended: number;
  possible: number;
  makeups: number;
  since: string | null;
  /**
   * v1.7.5 (production proxy): attended = regular classes attended + make-ups attended (raw, not capped);
   * percent is capped at 100. extra = attended above possible. owed = missed regular classes minus
   * make-ups attended (never below 0). missed / makeupDates name the dates and friendly class names.
   */
  regularAttended?: number;
  extra?: number;
  owed?: number;
  windowStart?: string;
  missed?: { date: string; className: string }[];
  makeupDates?: { date: string; className: string }[];
}

export interface StudentEnrollment {
  classId: string;
  className: string;
  label: string;
  dayOfWeek: string;
  time: string;
  enrollmentType: string;
  firstDayOfClass: string | null;
  attendanceRate: AttendanceRate;
}

/** Student view: a strict subset. No phones, admin notes, enrollment internals, or coach notes. */
export interface StudentFacing {
  row: RosterRow;
  /** Earliest Enrollments.first_day_of_class across current and previous enrollments. */
  startedAttending: string | null;
  /** Approximate lifetime total (Historical present-like + Current present_yes_no). */
  totalClassesApprox: number | null;
  /** The big number beside rank: presents_last_60_days_for_any_class. v1.7.4: null when it could not be read. */
  presents60AnyClass: number | null;
  /** All current class enrollments (day, time, class, type, 60-day rate). */
  enrollments: StudentEnrollment[];
  /** Overall 60-day % of possible classes (all current enrollments combined). */
  overallAttendance: AttendanceRate;
  /** v1.7.4 (production): the 60-day rate for this row's class only. */
  thisClassAttendance?: AttendanceRate | null;
  /**
   * v1.7.4 (production): parts the proxy could not read ('student' | 'enrollments' | 'attendance' |
   * 'lifetime'). The app shows those as greyed placeholders, never as a number.
   */
  unavailable?: string[];
  /** v1.12.0 (Gabe t266u): the parents' names + relationship (phone is always null here; phones need the coach PIN). */
  guardians?: Guardian[];
  /** v1.14.3 (Gabe t319u/t320u): attendance history for the pills in Student details. null = the records could not be read. */
  attendanceHistory?: AttendanceHistory | null;
}

/**
 * v1.14.3 (Gabe t319u + t320u, 20 Nov 2026): Student details > Attendance history. Read only (Current_Attendances rows the
 * Students' View already reads). Shared with the parent app ("Mindful Ohana") later: same shape, same component
 * (src/ui/AttendanceHistory.tsx). A record belongs to ONE class scope (a current enrollment's class) or to 'other'
 * (make-ups, trials, drop-ins and any row not tied to a current enrollment); 'all' is every record.
 */
/** v1.14.7 (Gabe 20 Nov 2026 3:25 PM): Move of the Day marks; `claimed` = students' own taps not confirmed by a coach yet. */
export interface MotdState {
  date: string;
  rowIds: string[];
  claimed?: string[];
  pending: boolean;
}
export type CurriculumStatus = 'did' | 'added' | 'differed';
export interface ClassEvaluation {
  classId: string;
  transcript: string;
  curriculum: { planned: string | null; status: CurriculumStatus | null; note: string | null };
  by: string;
  at: string;
}
export interface EvaluationPicks {
  transcript: string;
  curriculum: { status: CurriculumStatus | null; note: string };
  ratings: { rowId: string; rating: CoachRating }[];
  motd: string[];
}
/** v1.14.5 (Gabe 1:38 PM item 2): the rolling 3-week attendance report (server/rollingAttendance.mjs). */
export interface RollingReport {
  ok: boolean;
  error?: string;
  mode: 'dry' | 'create';
  runId: string;
  enabled: boolean;
  window: { from: string; to: string; weeks: number };
  counts: { enrollments: number; existingInWindow: number; create: number; exists: number; closed: number; beforeFirstDay: number; afterLastDay: number; paused?: number; problems: number; deleteCandidates: number };
  /** P-iPad-292: enrollments with a pause, and the dates skipped for it. */
  paused?: { enrollmentId: string; studentId: string; classId: string; status: string; pauseStarts: string | null; pauseEnds: string | null; skippedDates: string[] }[];
  closed: { date: string; title: string }[];
  problems: { enrollmentId: string; why: string }[];
  warnings: string[];
  creates: { studentId: string; classId: string; date: string; detail: string; week: string }[];
  deleteDryRun: { note: string; candidates: number; kept: Record<string, number> };
  created?: number;
}
export type HistoryStatus = 'present' | 'absent' | 'unmarked';
export interface AttendanceHistoryRecord {
  id: string;
  date: string;
  classId: string | null;
  className: string;
  /** A current enrollment's classId, or 'other'. */
  scope: string;
  status: HistoryStatus;
  /** 'Make-up' | 'Trial' | 'Drop-in' | 'Not enrolled' (Other rows only), else null. */
  tag: string | null;
}
export interface AttendanceHistoryScope {
  /** classId | 'other' | 'all' */
  key: string;
  label: string;
  kind: 'class' | 'other' | 'all';
  /** The existing 60-day rule (a make-up lowers the class % but not the overall %). null for 'other' (no %). */
  rate: AttendanceRate | null;
}
export interface AttendanceHistory {
  scopes: AttendanceHistoryScope[];
  /** Newest first; past and today only (future booked rows are left out). Hidden / paused / staff rows are left out. */
  records: AttendanceHistoryRecord[];
  /** true when older records were cut off (HISTORY_MAX). */
  truncated: boolean;
  /**
   * Absent / unmarked rows are complete from this date on (the Students' View read: the last 60 days plus every Present row).
   * Before it only Present rows are listed. null = complete.
   */
  fullFrom?: string | null;
}

/** Coach view: everything in StudentFacing plus the coach-only fields. */
export interface CoachDetail extends StudentFacing {
  /** This class's own numbers, shown alongside the overall ones. */
  thisClass: { label: string; presents60: number | null; startedOn: string | null } | null;
  enrollment: EnrollmentInfo | null;
  adminNotesToCoach: string | null;
  inClassCoachNotes: string;
  recordCoachNote: string | null;
  notesAboutEnrollment: string;
  pauseEndDate: string | null;
  /** Inclusive pause ranges from the linked enrollment, if any. */
  pauses: { start: string; end: string }[];
  guardians: Guardian[];
  age: string | null;
  studentDetails: string | null;
  recordCreatedBy: string | null;
  attendanceDateFriendly: string;
  className: string;
  adminReviewStatus: string | null;
}

/** Fields the app may PATCH on Current_Attendances. attendance_code is never writable. */
export interface AttendancePatch {
  present?: boolean;
  /** v1.5.1-dev PROPOSED absent_yes_no (mock only until Gabe approves the field). */
  absent?: boolean;
  attendanceDetail?: string;
  recordCoachNote?: string;
  inClassCoachNotes?: string;
  notesAboutEnrollment?: string;
}

export interface StudentSearchResult {
  studentId: string;
  fullName: string;
  /** "Sarah M." */
  displayName: string;
  /** Students.enrolled? = yes */
  active: boolean;
  /** "Mini Ninjas · Mon / Wed 3:10" or "Former student · last class 2025" */
  sub: string;
  photo: Attachment | null;
  alreadyOnRoster: boolean;
  enrolledInThisClass: boolean;
  /** Staff role known from any of their enrollments (current or past), e.g. an assistant with no class yet. */
  knownRole: 'assistant' | 'coach' | null;
  /** Sensible default the coach can change (defaultAddDetail). */
  defaultDetail: string;
}

export interface AddToRosterRequest {
  classId: string;
  date: string;
  studentId: string;
  attendanceDetail: string;
  /** New student: set admin_review_status_regarding_this_record = Admin To Review. */
  flagForAdminReview: boolean;
  /** Idempotency key so a retried request cannot create two rows. */
  clientRequestId: string;
}

export interface NewStudentRequest {
  firstName: string;
  lastName: string;
  /** Students.student; "Child of [guardian]" when the child's name is unknown. */
  fullName: string;
  provisionalLastName: boolean;
  guardianName: string;
  /** Required. */
  guardianPhone: string;
  classId: string;
  date: string;
  clientRequestId: string;
}

export interface NewStudentResponse {
  studentId: string;
  guardianId: string | null;
}

/** "Suggest as enrollment". Phase 1: stub queue for admin; nothing is enrolled. */
export interface EnrollmentSuggestionRequest {
  classId: string;
  date: string;
  /** Proposed type or role, an attendance_detail option name. */
  proposedDetail: string;
  studentId: string | null;
  /** For someone not in the database yet. */
  newStudent: { fullName: string; guardianName: string; guardianPhone: string } | null;
  source: 'add-student' | 'coach-view';
  notes: string;
  clientRequestId: string;
  /** t292: display text for Office (names only; no phones, no field ids). */
  studentName?: string;
  classLabel?: string;
  /** t292: the button that filed it ("Suggest as recurring assistant"). */
  label?: string;
}

export interface EnrollmentSuggestion extends EnrollmentSuggestionRequest {
  id: string;
  gymId: string;
  studentName: string;
  classLabel: string;
  requestedAt: string;
  status: 'queued';
  /** t292: who filed it (personal coach first name, else "coach session"). */
  by?: string;
}

/** t292: GET /api/detail-edit (is the Coach-mode type-pill write on, and which options it accepts). */
export interface DetailEditStatus {
  enabled: boolean;
  options: string[];
}

export interface PinSettings {
  length: number;
  studio: { set: boolean; updatedAt: string | null };
  coach: { set: boolean; updatedAt: string | null };
  admin: { set: boolean; updatedAt: string | null };
  /** Personal clock-in PINs, one per time-clock staff member. Admin sets and changes them. */
  staff: { staffId: string; key: string; label: string; set: boolean; updatedAt: string | null }[];
}

export interface RosterChangeItem {
  enrollmentId: string;
  studentName: string;
  kind: 'dropping' | 'switching' | 'switched' | 'leaving' | 'left';
  change: string;
  dateLabel: string;
}

export type ShareScope = 'class' | 'school';

export type ShareConsentStatus = 'requested' | 'coach_approved' | 'guardian_yes' | 'guardian_no';

export interface ShareDirectoryPerson {
  studentId: string;
  firstName: string;
  displayName: string;
  photoUrl: string | null;
}

export interface ContactShare {
  id: string;
  fromStudentId: string;
  fromFirstName: string;
  toStudentId: string;
  toFirstName: string;
  classId: string | null;
  requestedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  consentStatus: ShareConsentStatus;
  sharedPhone?: string | null;
}

export type StorePaymentStatus = 'Paid online' | 'Will Venmo' | 'Saw Venmo' | 'Still owes';

export type StoreCategory = 'uniform_rental' | 'gi' | 'belt' | 'tshirt' | 'other';

export interface StoreItem {
  id: string;
  category: StoreCategory;
  name: string;
  /** Cents. Null for a custom "Other" amount. */
  priceCents: number | null;
  currency: 'USD';
  /** "square" = live catalog snapshot; "placeholder" = not in the Square catalog. */
  source: 'square' | 'placeholder';
  variationName?: string;
}

export interface StoreSale {
  id: string;
  studentId: string;
  studentName: string;
  itemId: string;
  itemName: string;
  category: StoreCategory;
  priceCents: number;
  currency: 'USD';
  paymentStatus: StorePaymentStatus;
  recordedAt: string;
  /** Always true in Phase 1: TEST log only, nothing is charged. */
  mock: true;
}

// ---------- v1.5.0-dev: Week 1–4 memberships ----------
// Proposed Airtable mapping (proposal only): Memberships.week_type →
// weekType, Memberships.start_date (a Sunday) → startDate, Enrollments.membership_linked →
// MembershipEnrollment.membershipId, Enrollments.switched_from → switchedFromEnrollmentId,
// Enrollments.status "Waitlisted" → status / kind 'waitlist'.

export type MembershipWeekType = 1 | 2 | 3 | 4;

export interface Membership {
  id: string;
  gymId: string;
  /** Week 1, 2, 3 or 4 (the month's Sunday-start week its cycle starts on). */
  weekType: MembershipWeekType;
  /** YYYY-MM-DD, always a Sunday: the Sunday of the week the membership starts. */
  startDate: string;
  /** Only 'active' memberships are returned; a student has at most one. */
  status: 'active' | 'ended';
  /** "Samurai Squad 2x/week · sibling" */
  planName: string;
  priceCents: number | null;
  /** Free text from billing, e.g. "Next bill Dec 1" (TEST data). */
  billingNote: string | null;
  /** The billing system's id (TEST data). */
  externalBillingId: string | null;
  /** Everyone on this membership (siblings share one). */
  memberStudentIds: string[];
  memberNames: string[];
}

/** regular = a class enrollment; switch = the new class of a switch (its own record); waitlist = a waitlist spot. */
export type MembershipEnrollmentKind = 'regular' | 'switch' | 'waitlist';

export interface MembershipEnrollment {
  id: string;
  membershipId: string;
  studentId: string;
  studentName: string;
  classId: string;
  /** "Sun 4:00 Samurai Squad" */
  classLabel: string;
  dayOfWeek: string;
  time: string;
  /** Enrollments.status option name, including the new "Waitlisted". */
  status: string;
  kind: MembershipEnrollmentKind;
  /** Regular / Assisting / … */
  enrollmentType: string;
  /** first_day_of_class. Always shown. */
  startDate: string | null;
  /** last_day_of_class. Shown only when it exists. */
  endDate: string | null;
  notes: string | null;
  pauses: { start: string; end: string }[];
  /** For a switch: the enrollment it replaces. */
  switchedFromEnrollmentId: string | null;
  attendanceRate: AttendanceRate | null;
}

export interface MembershipDetail {
  membership: Membership | null;
  /** Every enrollment under the membership, all members (siblings) included. */
  enrollments: MembershipEnrollment[];
  /** The enrollment behind the record that was opened (highlighted). */
  currentEnrollmentId: string | null;
  /** The opened record's student (enrollments are grouped with this student first). */
  studentId: string | null;
}

/** v1.7.0: one Students record in the coach picker (the server returns nothing else). */
export interface CoachStudentPick {
  id: string;
  name: string;
  photo: string | null;
  /** Students.enrolled? = yes (Gabe 30 Nov: never the "active student" tag), or a parent participant / staff/advisor. Drop-ins and
   *  changing-schedule kids are findable in the default search but not active. */
  active: boolean;
  /** Optional short line: rank, age, class — only what the server could cheaply read. */
  detail?: string | null;
  /** v1.14.135: the rank and start date, so the row shows the belt and "Member since" like the roster. */
  rank?: string | null;
  startedOn?: string | null;
  /** Nov 27 (MIMA_PARENT_ENROLL_SEARCH): true when this person has a current "Parent Enrollment" enrollment. */
  parentEnrollment?: boolean;
}

/** v1.11.3: "New student from this booking" (placeholder-linked rows). GET info; POST creates ONE student and relinks ONE row. */
export interface PlaceholderGuardianPick {
  id: string;
  name: string;
  /** Last 4 digits only, to tell two guardians apart. */
  phoneEnds: string | null;
  hasEmail: boolean;
  match: 'phone' | 'email' | 'name';
}
export interface PlaceholderConvertInfo {
  /** false: the server flag MIMA_PLACEHOLDER_CONVERT is off (the action shows greyed, "Coming soon"). */
  enabled: boolean;
  prefill?: { firstName: string; lastName: string; guardianName: string; guardianPhoneEnds: string | null; guardianEmail: boolean; booked: string };
  studentMatches?: CoachStudentPick[];
  guardianMatches?: PlaceholderGuardianPick[];
}
/** t282u: one ranked suggestion for a placeholder booking (closest first). No phones or emails. */
export interface PlaceholderCandidate {
  id: string;
  name: string;
  belt: string | null;
  className: string | null;
  guardianFirst: string | null;
  active: boolean;
  strength: 'strong' | 'likely' | 'possible';
  /** Why it matched, strongest first (e.g. "Guardian phone matches the booking (…0101)"). */
  reasons: string[];
  /** That student already has a row for this card's class and date (the duplicate case). */
  alreadyOnClassRowId: string | null;
}
export interface PlaceholderResolveInfo {
  /** false: the relink write (MIMA_PLACEHOLDER_RESOLVE) is off; the list still shows. */
  enabled: boolean;
  booked: string;
  bookedNames: string[];
  guardianPhoneEnds: string[];
  hasEmail: boolean;
  candidates: PlaceholderCandidate[];
}
export interface PlaceholderResolveRequest {
  rowId: string;
  studentId: string;
}
export interface PlaceholderConvertRequest {
  rowId: string;
  firstName: string;
  lastName: string;
  guardianId?: string;
  confirmNew?: boolean;
}

/** v1.7.0: walk-in create (server writes the walk-in fields only). */
export interface WalkInRequest {
  studentId: string;
  classId: string;
  date: string;
  /** v1.7.8: one of WALKIN_DETAILS (default Make Up). */
  detail?: string;
  /** v1.7.8: retry of a new student's row (flags it Admin To Review). */
  newStudent?: boolean;
}

/** v1.7.8: Add student types (the attendance_detail options a coach may pick). Make Up first = default. */
/** t292 (Gabe t293u): + Assisting and Junior Assistant. Must equal server/mapping.mjs WALKIN_DETAILS (tests/t292.server.test.ts). */
export const WALKIN_DETAILS = ['Make Up', 'Trial', 'Drop In', 'Regular', 'New To Class', 'Observing', 'See Coach Note', 'Parent Enrollment', 'Assisting', 'Junior Assistant'] as const;

/** v1.7.8: Add student -> brand-new student (POST /api/students/new). */
export interface NewStudentAddRequest {
  firstName: string;
  lastName: string;
  guardianName: string;
  guardianPhone: string;
  classId: string;
  date: string;
  detail: string;
  /** The coach confirmed it is a different person than an inactive student with the same name. */
  confirmNew?: boolean;
}

export interface NewStudentResult {
  row: RosterRow;
  studentId: string;
  /** e.g. "guardian_not_saved" */
  warnings: string[];
}

/** v1.8.0: one guardian of a student, for proposed texts. phone is as stored in Airtable, e.g. "(808) 555-0142". */
export interface GuardianContact {
  name: string;
  phone: string | null;
  /** v1.14: the primary guardian (Students.guardian_1). */
  primary?: boolean;
}

/** v1.14: one recent message with the family (phones and emails removed by the server). */
export interface RecentMessage {
  direction: 'incoming' | 'outgoing';
  text: string;
  /** Studio-time date YYYY-MM-DD. */
  date: string;
}

/** v1.14: a studio closure from the website calendar (the iPad adds its own holiday list). */
/** v1.14.19 (Gabe item 2): weekdays that have classes (0 = Sunday) and closed dates, for the opening date and the date swipe. */
export interface ScheduleResponse {
  weekdays: number[];
  closures: string[];
  /** false = the server could not read the schedule (the app falls back to what it learned from loaded rosters) */
  complete: boolean;
  calendar?: 'ok' | 'not_configured' | 'failed';
}

export interface ClosuresResponse {
  status: 'ok' | 'not_configured' | 'failed';
  closures: { date: string; title: string; source: 'calendar' }[];
}

/** v1.8.3: whether in-app sending is on (no key -> off) and whether this is the TEST site (allowlist only). */
export interface SmsStatus {
  enabled: boolean;
  testOnly: boolean;
  /** v1.12.x: TEST without a Quo key runs the whole flow but sends nothing. */
  dryRun?: boolean;
  /** v1.14.4: false = ANTHROPIC_API_KEY is not set on this site, so Ask AI shows "not set up yet" instead of failing. */
  ai?: boolean;
}
export interface SmsSendResult {
  id: string | null;
  status: string;
  sentAt: string;
  repeat?: boolean;
}

/** v1.9.0: a coach who can sign in with a personal PIN to review and send family texts. */
export interface Reviewer {
  key: string;
  /** "Head Coach Gabe", "Coach Milo". Used in the sent text's signature. */
  label: string;
  title: string;
  first: string;
  head: boolean;
}
export interface ReviewersInfo {
  /** Empty = no personal PINs set up on the server yet (review cannot start). */
  reviewers: Reviewer[];
  smsEnabled: boolean;
  testOnly: boolean;
  dryRun?: boolean;
}
/** v1.14.25 coach login (server/coachSignIn.mjs). */
export interface OfflineCoachVerifier {
  key: string;
  first: string;
  title: string;
  N: number;
  r: number;
  p: number;
  length: number;
  salt: string;
  deviceSalt: string;
  verifier: string;
}

export interface LoginCoaches {
  offlineCoachPasscodes?: boolean;
  coaches: { key: string; first: string; title: string }[];
  pinLength: number;
  /** MIMA_SUGGEST_PIN_CHANGE (OFF by default). */
  suggestChange: boolean;
}
export interface CoachLogin extends AuthSession {
  clockNotice?: ClockNotice | null;
  trust?: string;
  coach: AuthSession;
  personal: ReviewerSession;
  coachTrust?: string;
  defaultPin: boolean;
  /** true only with the flag on AND a coach still on their starting PIN. Never forces anything. */
  suggestChange: boolean;
  /** v1.14.84: the site lands this sign-in in Coach Mode (MIMA_SIGNIN_COACH_MODE; TEST on, LIVE off). */
  coachMode?: boolean;
}
export interface ReviewerSession {
  clockNotice?: ClockNotice | null;
  token: string;
  expiresAt: number;
  reviewer: Reviewer;
  /** v1.13.2: true when the PIN just used is the default (first 4 letters of the first name): show a 'change your PIN' banner. */
  defaultPin?: boolean;
  /** v1.14.2 (Gabe t314u): a phone sign-in ({ phone: true }) also returns the Coach-mode session for the same coach. */
  coach?: AuthSession;
  /** v1.14.13: with { phone: true, remember: true }: this phone remembers the coach (no PIN again). */
  coachTrust?: string;
}
export interface ReviewSendRequest {
  to: string;
  /** The approved draft; the SERVER adds the reviewer's signature. */
  text: string;
  requestId: string;
  kind: string;
  /** The text as first proposed (audit: what the reviewer changed). */
  originalText?: string;
  approvedAt: string;
  student?: string;
  confirmDuplicate?: boolean;
  /** v1.14.65: the coach rewrote the text by hand: the server signs it without the AI note. */
  handEdited?: boolean;
}
export interface ReviewSendResult extends SmsSendResult {
  /** Exactly what went out (with the signature). */
  finalText: string;
  reviewer: string;
}
export interface ReviewAuditEntry {
  at: string;
  reviewer: string;
  reviewerLabel: string;
  kind: string;
  student: string | null;
  to: string | null;
  approvedAt: string | null;
  edited: boolean;
  originalText: string | null;
  finalText: string;
  result: string;
  quoId: string | null;
  quoStatus: string | null;
  test: boolean;
}

/** v1.8.5: one absent row, read only. quo: whether correspondence was checked. */
export interface AbsenceCheckResult {
  rowId: string;
  guardians: GuardianContact[];
  pronoun: Pronoun | null;
  quo: 'checked' | 'no_key' | 'failed';
  known: { snippet: string; source: 'quo' | 'airtable' } | null;
  textedToday: boolean;
  /** The row could not be read (deleted or not an attendance row): nothing to draft. */
  missing?: boolean;
  /** v1.14 (A1): a guardian is in the Students.guardian_1 slot. */
  primaryOnFile?: boolean;
  /** v1.14 (A4/A5): the student's own rows in the next two weeks, and the days their classes run (0 = Sunday). */
  upcoming?: { date: string; classLabel: string; makeup: boolean }[];
  weekdays?: number[];
  /** v1.14 (A5): a make-up already booked after the miss -> no absence text. */
  makeup?: { date: string; classLabel: string } | null;
  /** v1.14 (A6): the family said the student is on a break / stopping (last 30 days) -> a suggestion card, no absence text. */
  family?: { kind: 'break' | 'quit'; snippet: string; date: string } | null;
  enrollmentStatus?: string | null;
  recent?: RecentMessage[];
}

/** v1.8.1: Students.gender -> pronoun (He / She / They only; null = blank or anything else, never guessed). */
export type Pronoun = 'he' | 'she' | 'they';
export interface GuardiansInfo {
  guardians: GuardianContact[];
  pronoun: Pronoun | null;
}

/** v1.7.6: the three numbers a roster card shows for one 60-day rate. */
export interface CardRate {
  percent: number;
  attended: number;
  possible: number;
}

/** v1.7.7: GET /api/rates?date=&classId= (coach session). null for a card whose numbers could not be read. */
export interface ClassRatesResponse {
  date: string;
  classId: string;
  rates: Record<string, CardRates | null>;
}

/** v1.7.7: both rates on one card. */
export interface CardRatePair {
  thisClass: CardRate;
  allClasses: CardRate;
}

/**
 * v1.10.9 (Gabe t261u): the same pair worked out for each of the card's own marks, so tapping Present
 * (or un-marking) changes the % at once. Optional: an older proxy sends only the pair.
 */
export interface CardRates extends CardRatePair {
  byMark?: Record<'present' | 'absent' | 'blank', CardRatePair>;
}


/** v1.9.0: Office mode for Renee. One Students record (prospect, trial, or someone with an action due). */
export interface OfficeItem {
  id: string;
  name: string;
  firstName: string | null;
  lastName: string | null;
  age: string | null;
  enrolled: boolean;
  types: string[];
  prospect: boolean;
  warmth: string | null;
  temp: string | null;
  leadSource: string | null;
  inquiryDate: string | null;
  trialDate: string | null;
  trialing: boolean;
  actionNeeded: string | null;
  actionNeededBy: string | null;
  lastActionAt: string | null;
  lastActionOn: string | null;
  lastActionType: string | null;
  commNote: string | null;
  createdOn: string | null;
  interest: string | null;
  classes: string[];
  gender: string | null;
}
export interface OfficeNote {
  id: string;
  title: string;
  regarding: string | null;
  byGabe: string | null;
  byRenee: string | null;
  status: string | null;
  open: boolean;
  modifiedOn: string | null;
}
export interface OfficeToday {
  today: string;
  items: OfficeItem[];
  notes: OfficeNote[];
  /** false: Airtable had more than the app reads at once (300 people). */
  complete: boolean;
  notesOk: boolean;
  /** Office never writes from this read (writes go through officeAction, proposal P2, off by default). */
  writes: false;
}
/** v1.10.10 (Gabe t259u): Office > Passwords & PINs. */
export type AdminPinTarget = 'studio' | 'coach' | 'admin';
export interface AdminPinInfo {
  target: AdminPinTarget;
  label: string;
  set: boolean;
  /** 'app' = changed in this screen; 'setup' = the value set up on the server; 'none' = not set. */
  source: 'app' | 'setup' | 'none';
  changedAt: number | null;
  rules: { min: number; max: number };
}
export interface AdminPinAuditEntry {
  at: number;
  action: 'set' | 'reset';
  target: AdminPinTarget;
  by: string;
  /** Short HMAC tag of the device's IP (not the IP). */
  ip: string;
  warnings: string[];
}
export interface AdminPinsStatus {
  enabled: boolean;
  pins: AdminPinInfo[];
  audit: AdminPinAuditEntry[];
}
export interface AdminPinChange {
  action: 'set' | 'reset';
  target: AdminPinTarget;
  currentAdminPin: string;
  newPin?: string;
  confirmPin?: string;
}
export interface AdminPinChangeResult extends AdminPinsStatus {
  ok: true;
  action: 'set' | 'reset';
  target: AdminPinTarget;
  warnings: string[];
}
export interface OfficeStatus {
  /** MIMA_CONTACT_SHARE; missing status fails closed. */
  contactShare?: boolean;
  /** v1.14.72: why contact share is off ('flag_unset' | 'flag_value' | 'base' | 'no_store'), null when on. Never a value. */
  contactShareOff?: string | null;
  enabled: boolean;
  /** v1.14.40: purchasing is on for this site (MIMA_PURCHASES). Missing = off, so the Purchase button stays hidden. */
  purchases?: boolean;
  /** v1.14.35 (Gabe item 9): the coach keys who may open Admin and Office when the site names them; missing = Gabe and Renee. */
  adminPeople?: string[] | null;
  /** v1.14.36 (Gabe item 8): Office opens inside Admin (MIMA_ADMIN_OFFICE + the Admin app on). Missing = the old Office sheet. */
  adminOffice?: boolean;
  /** v1.15 hook: the 'Admin / View enrollments' menu item may show (MIMA_ADMIN_APP=1). Missing = off. */
  adminApp?: boolean;
  /** v1.14.64: one "Admin" tile for every coach (MIMA_ADMIN_HUB; TEST on, LIVE off). Missing = the old tiles. */
  adminHub?: boolean;
  /** v1.14.64: Admin > Messages lists Airtable Action Items (MIMA_ACTION_ITEMS; TEST on, LIVE off). Missing = off. */
  actionItems?: boolean;
  /** v1.14.64: "Close" on an Action Item writes Airtable (MIMA_ACTION_ITEMS_WRITES=1 only). Missing = read only. */
  actionItemsWrites?: boolean;
  /** v1.14.69 (queue E phase 3): Quo text history in the item detail (read only; TEST with MIMA_ACTION_ITEMS_QUO=1 + the Quo key). */
  actionItemsQuo?: boolean;
  /** v1.14.93: the redraft is on here (MIMA_ACTION_ITEMS_REDRAFT + writes; TEST only). Missing = false. */
  actionItemsRedraft?: boolean;
  /** Redraft requests (Submit response) allowed: TEST only. LIVE sends false; the Redraft button is hidden. */
  actionItemsRedraftRequests?: boolean;
  /** v1.14.113: the Admin sidebar's Inbox opens Messages filtered to the Admin Inbox (MIMA_INBOX_IN_MESSAGES). */
  inboxInMessages?: boolean;
  /** Dec 4, 2026: two-pane Work Items and Office Inbox in Admin (MIMA_ADMIN_TWO_PANE; TEST on, LIVE off). */
  adminTwoPane?: boolean;
  /** Existing-field writes allowed from two-pane screens: strictly TEST profile only, never LIVE. */
  adminTwoPaneWrites?: boolean;
  admin: boolean;
  adminPinSet: boolean;
  /** v1.9.1 (P2): Office may write its 5 Students fields (MIMA_OFFICE_WRITES=1). Missing = false. */
  writes?: boolean;
  /** v1.9.1: retention + progression lists are on for this site. Missing = false. */
  retention?: boolean;
  /** v1.9.3: Lost & Found is on for this site (MIMA_LOST_FOUND). Missing = false. */
  lostFound?: boolean;
  /** v1.9.4: Office > Memberships (READ only) is on for this site (MIMA_OFFICE_MEMBERSHIPS). Missing = false. */
  memberships?: boolean;
  /** v1.10.10: Office > Passwords & PINs is on for this site (MIMA_ADMIN_PINS). Missing = false. */
  adminPins?: boolean;
  /** v1.13.0: coach clock-in / My hours is on for this site (MIMA_PAYROLL_CLOCK). Missing = on. */
  payrollClock?: boolean;
  clockV2?: boolean;
  /** v1.14.64: any coach clocks in/out with their own PIN; Coach Mode is not changed (MIMA_ANY_COACH_CLOCK; TEST on, LIVE off). */
  anyCoachClock?: boolean;
  /** v1.11.0: Office is off but Passwords & PINs is on (LIVE): the Office button opens only the PINs screen. Missing = false. */
  pinsOnly?: boolean;
  /** v1.9.5: Office "Today" home is on for this site (MIMA_OFFICE_TODAY). Missing = false. */
  home?: boolean;
  /** v1.9.6: Office › Added by hand (READ only) is on for this site (MIMA_OFFICE_WALKINS). Missing = false. */
  walkIns?: boolean;
  /** v1.9.7: Office Print / export is on for this site (MIMA_OFFICE_PRINT). Missing = false. */
  print?: boolean;
  /** v1.9.8: Office class sign-in sheets (paper backup) are on for this site (MIMA_OFFICE_SIGNIN). Missing = false. */
  signin?: boolean;
  /** v1.9.9: Office belt review sheets (print) are on for this site (MIMA_OFFICE_BELTS). Missing = false. */
  belts?: boolean;
  /** v1.10.0: coach Promotions screen (MIMA_COACH_PROMOTIONS). Missing = false. */
  promotions?: boolean;
  /** v1.10.0: the promoted? tick may be written (MIMA_PROMOTION_WRITES). Missing = false. */
  promotionWrites?: boolean;
  /** v1.10.0: Student of the Month marks (MIMA_SOTM; on-device unless sotmWrites). Missing = false. */
  sotm?: boolean;
  /** v1.14.70: the star menu in Student details / Student view and its Purchase options (MIMA_STAR_MENU; TEST on, LIVE off). Missing = false. */
  starMenu?: boolean;
  /** Nov 27 (MIMA_PAUSED_CHIP; TEST on, LIVE off). Missing = false. */
  pausedChip?: boolean;
  /** Nov 27 (MIMA_PARENT_ENROLL_SEARCH; TEST on, LIVE off). Missing = false. */
  parentEnrollSearch?: boolean;
  /** Nov 27 (MIMA_CONTACT_SHARE_VIEW + MIMA_CONTACT_SHARE; TEST on, LIVE off). Missing = false. */
  contactShareView?: boolean;
  /** A3 (Gabe's 7-option rule): Coach tools menu has <= 7 top-level options with an in-menu "More" sub-list (MIMA_COACH_MENU_NESTED; TEST on, LIVE off). Missing = false. */
  coachMenuNested?: boolean;
  /** Nov 28 : past-date editing banner, finish/lock summary & class-day calendar dots (MIMA_PAST_EDIT_SESSION; TEST on, LIVE off). Missing = false. */
  pastEditSession?: boolean;
  /** v1.14.134 (MIMA_ADD_STUDENT_PLANNED; TEST on, LIVE off): Add student on planned dates (row created unmarked). */
  addStudentPlanned?: boolean;
  /** v1.10.0: SOTM marks create a Rank_Promotion_Events row (MIMA_SOTM_WRITES, TEST base only). Missing = false. */
  sotmWrites?: boolean;
}

/** v1.10.0: a student on the Promotions screen (no phones, no notes). */
export interface PromotionPerson {
  id: string;
  name: string;
  firstName: string | null;
  /** Current rank (Students "rank as a text field"). */
  rank: string | null;
  /** static_is_promotion_due when filled and not "NO…"; null = not due. */
  due: string | null;
  /** static_promotion_suggested (text). */
  nextRank: string | null;
  lastPromotion: string | null;
  startedOn: string | null;
  presents60Any: number | null;
  /** v1.10.1: the due lookup reads "NO - PROMOTED THIS MONTH (date)". */
  alreadyPromoted?: boolean;
  /** ISO date parsed from that "(date)", when it parses. */
  promotedOn?: string | null;
  /** The raw "(date)" text. */
  promotedText?: string | null;
  /** v1.14.119 (MIMA_PROMO_ELIGIBILITY): 60-day attendance vs Gabe's 50% rule; null = couldn't check; absent = flag off. */
  eligibility?: PromotionEligibility | null;
}
/** v1.14.119: one student's promotion eligibility (read only). percent null when there were no classes in the window. */
export interface PromotionEligibility {
  percent: number | null;
  attended: number;
  possible: number;
  eligible: boolean;
  reason: 'no_classes' | 'below' | null;
}
/** Why a row can't be ticked; null = it can. */
export type PromotionBlock = 'not_due' | 'already_ticked' | 'promoted_this_month' | 'not_today' | 'promotion_to_blank' | 'promotion_to_many' | 'promotion_to_unknown' | 'promotion_to_na' | 'promotion_to_tbc' | 'already_promoted' | 'not_present' | 'month_unknown' | null;
/** v1.10.0: one of the selected date’s Current_Attendances rows (students only). */
export interface PromotionRow {
  rowId: string;
  studentId: string;
  name: string;
  classId: string;
  className: string | null;
  detail: string | null;
  rank: string | null;
  startedOn: string | null;
  presents60Class: number | null;
  presents60Any: number | null;
  /** promoted? is already ticked on this row. */
  promoted: boolean;
  present: boolean;
  date: string;
  /** Award date from the linked promotion event, when available. */
  awardedOn?: string;
  /** Exact promotion event creation time; date-only fields cannot prove a 24-hour window. */
  recordedAt?: string;
  /** The row's promotion_to rank name (read only), when it is exactly one real rank. */
  promotionTo: string | null;
  /** Short Ranks name of promotion_to ("3 Yellow (GW)"), only to compare with static_promotion_suggested. */
  promotionToShort?: string | null;
  /** v1.10.1: Current_Attendances.promotion_event as Airtable set it (read only), e.g. "Nominated for Rank Promotion". */
  promotionEvent?: string | null;
  blocked: PromotionBlock;
}
export interface PastSotm {
  id: string;
  studentId: string;
  date: string | null;
  name: string | null;
}
export interface PromotionBoard {
  /** Job M rollout, computed on the server; missing preserves the original flow. */
  promoPractice?: boolean;
  /** Practice switch visibility: TEST coaches, otherwise Gabe/Renee only. */
  promoPracticeAllowed?: boolean;
  today: string;
  /** Present when viewing earlier recorded promotions. */
  viewDate?: string;
  due: string[];
  /** Students promoted this month (null = couldn't check; no ticks then). */
  promotedThisMonth: string[] | null;
  people: Record<string, PromotionPerson>;
  rows: PromotionRow[];
  classes: { id: string; label: string }[];
  pastSotm: PastSotm[];
  complete: boolean;
  writes: boolean;
  /** Server authorization for promotion undo on this site. */
  promotionUndo?: boolean;
  sotm: boolean;
  sotmWrites: boolean;
  readAt: string;
  /** v1.14.119 (MIMA_PROMO_ELIGIBILITY): present when the flag is on. complete=false when some students couldn't be checked. */
  eligibilityRule?: { minPercent: number; days: number; complete: boolean };
}
export interface PromotionAwardResult {
  ok: true;
  duplicate?: boolean;
  entry: { id: string; at: string; rowId: string; studentId: string; promotionTo?: string | null; result: string };
}
export interface PromotionCheck {
  rowId: string;
  promoted: boolean;
  eventFound: boolean;
  events: number;
  rankChanged: boolean;
  rankMatches: boolean;
  rankText: string | null;
  beforeRankText: string | null;
  expectedRank: string | null;
  at: string;
}
/** The app only unticks promoted? on the CA row; Airtable's N1a/N1b do the undo and set undo_status. */
export interface PromotionUndoResult {
  ok: true;
  duplicate?: boolean;
  /** v1.10.7: 'Untick sent' (the app only unticks promoted?; Airtable's N1a/N1b do the undo). */
  status?: string;
}
export interface PromotionUndoCheck {
  rowId: string;
  /** Rank_Promotion_Events.undo_status as the automations set it (read only). null until N1a runs. */
  status: 'Undo Requested' | 'Undone' | 'Undo Blocked' | null;
  reason: string | null;
  /** The event's promotion_event (read only), 'Promotion Undone' when N1b finished. */
  eventStatus?: string | null;
  /** The CA row's promotion_event (read only). */
  rowEvent?: string | null;
  /** Present after Airtable reports Undone. */
  dueRestored?: boolean;
  at: string;
}
export interface SotmAwardResult {
  ok: true;
  duplicate?: boolean;
  entry: { id: string; studentId: string; date: string; result: string };
}

/** v1.9.6: a Current_Attendances row added by hand (no enrollment_linked; not made by the booking zap). */
export interface WalkInRow {
  id: string;
  date: string;
  studentId: string | null;
  name: string;
  classId: string | null;
  detail: string | null;
  present: boolean;
  absent: boolean;
  /** 'ipad' = Add student / walk-in on the iPad; 'other' = added in Airtable or by another automation. */
  source: 'ipad' | 'other';
  /** Airtable createdTime (ISO), when the row was made. */
  createdAt: string | null;
}
export interface WalkInStudent {
  id: string;
  name: string;
  types: string[];
  enrolled: boolean;
}
export interface WalkInEnrollment {
  id: string;
  studentId: string | null;
  classId: string | null;
  status: string | null;
  firstDay: string | null;
  lastDay: string | null;
  current: boolean;
}
/** [date, classId, attendance_detail, present 0/1, absent 0/1, has enrollment 0/1] */
export type WalkInEvent = [string, string, string, number, number, number];
export interface OfficeWalkIns {
  today: string;
  days: number;
  rows: WalkInRow[];
  students: WalkInStudent[];
  enrollments: WalkInEnrollment[];
  history: Record<string, WalkInEvent[]>;
  classNames: Record<string, string>;
  complete: boolean;
  readAt: string;
  cachedForMs?: number;
}

/** v1.9.4: one Billing_Memberships row, READ only. Money in dollars; null = blank in Airtable. */
export interface OfficeMembership {
  id: string;
  name: string;
  plan: string | null;
  status: string | null;
  active: boolean;
  monthlyRate: number | null;
  listRate: number | null;
  /** 1 = 100%. */
  scholarshipPercent: number | null;
  scholarshipAmount: number | null;
  discounts: string[];
  billingSystem: string | null;
  weekType: string | null;
  startDate: string | null;
  endDate: string | null;
  studentIds: string[];
  enrollmentCount: number;
  memberCount: number | null;
  membersCheck: string | null;
  membersLevel: CheckLevel;
  payerId: string | null;
  payerName: string | null;
  billableCount: number | null;
  expectedRate: number | null;
  rateDifference: number | null;
  rateCheck: string | null;
  rateLevel: CheckLevel;
}
/** ok = "OK…", info = "n/a…", warn = "⚠…" or anything else, unknown = blank. */
export type CheckLevel = 'ok' | 'info' | 'warn' | 'unknown';
export interface OfficeUnbilledEnrollment {
  id: string;
  studentId: string | null;
  classId: string | null;
  className?: string | null;
  status: string | null;
  membershipCheck: string | null;
  activeMembershipCount: number | null;
}
export interface OfficePerson {
  id: string;
  name: string | null;
  first: string | null;
  last: string | null;
}
export interface OfficeMemberships {
  memberships: OfficeMembership[];
  unbilledEnrollments: OfficeUnbilledEnrollment[];
  students: OfficePerson[];
  payers: OfficePerson[];
  complete: boolean;
  readAt: string;
  cachedForMs?: number;
}

/** v1.9.3: a parent's "This might be ours" request from the public /lost page (Office / admin only). */
export interface LostFoundClaim {
  id: string;
  at: string;
  name: string;
  phone: string;
  message: string;
}
/** v1.9.3: one left-behind item (photos live in the function's Blobs store; no student names anywhere). */
export interface LostFoundItem {
  id: string;
  foundOn: string;
  createdAt: string;
  note: string;
  photos: number;
  photoUrls?: string[];
  status: 'unclaimed' | 'claimed' | 'donated';
  claimedBy: string | null;
  statusAt: string | null;
  claims?: LostFoundClaim[];
  claimCount?: number;
}

/** v1.9.1 (P2): one Office write. Only the five Students follow-up fields; the note is appended, never replaced. */
export interface OfficeActionInput {
  requestId: string;
  recordAction?: string;
  note?: string;
  actionNeeded?: string;
  actionNeededBy?: string;
  by?: string;
}
export interface OfficeLogEntry {
  id: string;
  at: string;
  requestId: string;
  studentId: string;
  by: string | null;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  result: 'pending' | 'applied' | 'failed';
  undoneAt?: string;
}
export interface OfficeActionResult {
  ok: boolean;
  duplicate?: boolean;
  entry: OfficeLogEntry;
}

/** v1.9.1: an active student for the retention / progression lists (no phones). */
export interface RetentionStudent {
  id: string;
  name: string;
  firstName: string | null;
  gender: string | null;
  rank: string | null;
  age: string | null;
  presents60: number | null;
  lastPromotion: string | null;
  startedOn: string | null;
  active: boolean;
  /** v1.14.129: Students.main_photo (the latest one), so Check-ins and Messages can show the student like the roster. */
  photos?: Attachment[];
}
export interface RetentionEnrollment {
  id: string;
  studentId: string | null;
  classId: string | null;
  className: string | null;
  status: string;
  paused: boolean;
  firstDay: string | null;
  lastDay: string | null;
  pauseStart: string | null;
  pauseEnd: string | null;
  current: boolean;
}
export interface RetentionStudents {
  today: string;
  students: RetentionStudent[];
  enrollments: RetentionEnrollment[];
  complete: boolean;
  windows: number;
}
/** [date, kind ('r' regular | 'm' make-up | 'p' paused row), present 0/1, absent 0/1, classId]. */
export type RetentionEvent = [string, 'r' | 'm' | 'p', 0 | 1, 0 | 1, string];
export interface RetentionWindow {
  w: number;
  from: string;
  to: string;
  presentOnly: boolean;
  events: Record<string, RetentionEvent[]>;
  complete: boolean;
}

// ---------- v1.12.x (Gabe t266u / t267u): coach notes, coach PINs, feedback, purchases ----------
export interface CoachNotes {
  /** Current_Attendances.in_class_coach_notes (this class/day), newest entry first. */
  rowNotes: string;
  /** Students.notes_about_student (the student's file); null = no student linked. */
  studentNotes: string | null;
  studentId: string | null;
  /** admin_notes_to_coach_for_review_during_attendance (read only). */
  adminNotes: string | null;
  writable: boolean;
}
export type NoteScope = 'row' | 'student';
export interface CoachNoteResult {
  ok: true;
  scope: NoteScope;
  entry: string;
  notes: string;
  by: string;
  personal: boolean;
  repeat?: boolean;
}
export interface CoachPinEntry {
  key: string;
  title: string;
  first: string;
  staffId: string | null;
  source: 'setup' | 'app' | 'disabled';
  head?: boolean;
  changedAt?: number | null;
  /** v1.14.34 (Gabe item 7): reset to the starting PIN by the head coach; the coach must choose a new one at next sign-in. */
  mustChange?: boolean;
}

/** v1.13.0 (Gabe t278u): coach clock-in and My hours. The server computes rounding and pay; the iPad only shows it. */
export type PayType = 'Standard' | 'Event';
export type PayrollClockInput = { action: 'in' | 'out' | 'edit'; payType?: PayType; requestId: string; shiftId?: string; month?: string; field?: 'in' | 'out'; time?: string; /** v1.14.57: chosen clock-in time (ISO), -2h/+1h from now. */ inAt?: string };
export type ClockNotice = { kind: 'in' | 'out'; name: string; shift: PayrollShift; month: string; already?: boolean } | { kind: 'outside'; name: string } | { kind: 'ask'; name: string } | { kind: 'not_in'; name: string } | { kind: 'error'; message: string };
export interface CoachNotification { id: string; type: 'passcode' | 'clock'; coachKey?: string; coachName?: string; createdAt: string; text?: string; shiftId?: string }
export interface PayrollShift {
  needs_review?: boolean;
  clock_out_method?: string | null;
  clock_in_tapped_at?: string | null;
  clock_out_tapped_at?: string | null;
  edits?: { at: string; by: string; reason: string; before: { inAt: string; outAt: string | null } | null }[];
  id: string;
  inAt: string;
  outAt: string | null;
  payType: PayType;
  status: 'done' | 'open' | 'needs_fix' | 'needs_review' | 'voided';
  source: 'clock' | 'admin';
  minutes: number;
  roundedMinutes: number;
  hours: number;
  /** v1.14.2: null = this pay name has no rate (Gabe): hours only, $0. */
  rateCents: number | null;
  payCents: number;
  counted: boolean;
  edited: boolean;
  /** v1.14.2 (Gabe t312u): true when a counted shift under 15 minutes is paid as 15. */
  minimumApplied?: boolean;
}
export interface PayrollTotals {
  roundedMinutes: number;
  hours: number;
  payCents: number;
  shifts?: number;
}
export interface PayrollMe {
  enabled: boolean;
  month: string;
  months: string[];
  roundMinutes: number;
  /** v1.14.2: a counted shift under this many minutes is paid as this many. */
  minShiftMinutes?: number;
  tz: string;
  me: { key: string; label: string; mapped: boolean };
  /** Only the signed-in coach's OWN rate. standardCents null = no rate (hours recorded only). */
  rate: { standardCents: number | null; eventsCents: number | null } | null;
  open: PayrollShift | null;
  shifts: PayrollShift[];
  totals: PayrollTotals;
  /** v1.14.120 (MIMA_CONTRACTOR_APP): show the weekly Statement tab. */
  contractorApp?: boolean;
}
/** v1.14.121 (MIMA_CONTRACTOR_APP): one paperwork item from the Contractor Welcome Kit. */
export interface PaperworkItem { key: string; label: string; help: string; link: string | null }
/** Only done / not-done + date (never a document, tax number or bank detail). */
export type PaperworkDone = Record<string, { done: true; at: string; by: string | null }>;
export interface ContractorPaperwork { items: PaperworkItem[]; mine: PaperworkDone }
/** v1.14.126 (MIMA_CONTRACTOR_APP): one time-off note (written note only). */
export interface TimeOffNote { id: string; from: string; to: string; note: string; at: string; withdrawnAt: string | null }
export interface TimeOffAll { items: (TimeOffNote & { coachKey: string; label: string })[] }
export interface ContractorPaperworkAll { items: PaperworkItem[]; people: { key: string; label: string; done: PaperworkDone; missing: string[] }[] }
/** Contractor app part 3 (MIMA_CONTRACTOR_APP): read-only pay history across past months & weeks. */
export interface ContractorPayHistorySummary {
  roundedMinutes: number;
  hours: number;
  payCents: number;
  shifts: number;
  standardMinutes: number;
  standardPayCents: number;
  eventMinutes: number;
  eventPayCents: number;
  notCounted: number;
}
export interface ContractorPayHistoryMonth extends ContractorPayHistorySummary {
  /** YYYY-MM */
  month: string;
}
export interface ContractorPayHistoryWeek extends ContractorPayHistorySummary {
  /** Sunday YYYY-MM-DD (studio time zone). */
  start: string;
  /** Saturday YYYY-MM-DD (studio time zone). */
  end: string;
  /** True when the Sunday–Saturday week extends outside the loaded window. */
  partial: boolean;
}
export interface ContractorPayHistory {
  tz: string;
  roundMinutes: number;
  minShiftMinutes: number;
  currentYear: number;
  availableYears: number[];
  year: number | null;
  months: ContractorPayHistoryMonth[];
  weeks: ContractorPayHistoryWeek[];
  totals: ContractorPayHistorySummary;
  ytd: (ContractorPayHistorySummary & { year: number }) | null;
  me: { key: string; label: string; mapped: boolean };
  rate: { standardCents: number | null; eventsCents: number | null } | null;
}
/** Contractor app part 4 (MIMA_CONTRACTOR_APP): a coach's own upcoming classes, weekly schedule, and profile photo/tenure. */
export interface ContractorProfile {
  key: string;
  label: string;
  name: string;
  title: string;
  photos: Attachment[];
  rank: string | null;
  startedOn: string | null;
}
export interface ContractorWeeklyClass {
  classId: string;
  label: string;
  day: string;
  weekday: number;
  timeMinutes: number;
  timeText: string | null;
  durationMinutes: number;
  role: string;
  status: string;
  firstDay: string | null;
  lastDay: string | null;
  pauseStarts: string | null;
  pauseEnds: string | null;
}
export type ContractorClassState = 'scheduled' | 'closed' | 'paused' | 'time_off';
export interface ContractorUpcomingItem {
  classId: string;
  label: string;
  timeMinutes: number;
  timeText: string | null;
  durationMinutes: number;
  role: string;
  state: ContractorClassState;
  source: 'regular' | 'cover';
  closureTitle: string | null;
  timeOffNote: string | null;
}
export interface ContractorUpcomingDay {
  date: string;
  weekday: number;
  dayName: string;
  isToday: boolean;
  isTomorrow: boolean;
  closure: string | null;
  timeOff: { from: string; to: string; note: string } | null;
  items: ContractorUpcomingItem[];
}
export interface ContractorNextClass extends ContractorUpcomingItem {
  date: string;
  dayName: string;
  isToday: boolean;
  isTomorrow: boolean;
}
export interface ContractorClassesSummary {
  weeklyClasses: number;
  weeklyMinutes: number;
  thisWeekClasses: number;
  thisWeekMinutes: number;
  next4WeeksClasses: number;
  next4WeeksMinutes: number;
  timeOffAffectedClasses: number;
  closedClasses: number;
}
export interface ContractorClasses {
  tz: string;
  today: string;
  days: number;
  matched: boolean;
  profile: ContractorProfile;
  nextClass: ContractorNextClass | null;
  summary: ContractorClassesSummary;
  weekly: ContractorWeeklyClass[];
  upcoming: ContractorUpcomingDay[];
  closuresInWindow: { date: string; title: string }[];
  calendarStatus: 'ok' | 'not_configured';
}
export interface PayrollAdminCoach {
  exportMapping?: { name: string; email: string } | null;
  key: string;
  label: string;
  title: string;
  payName: string | null;
  mapped: boolean;
  open: PayrollShift | null;
  needsFix: boolean;
  shifts: PayrollShift[];
  totals: PayrollTotals;
}
export interface PayrollAdminView {
  enabled: boolean;
  month: string;
  months: string[];
  roundMinutes: number;
  tz: string;
  minShiftMinutes?: number;
  rates: { name: string; standardCents: number | null; eventsCents: number | null; custom: boolean }[];
  coaches: PayrollAdminCoach[];
  totals: PayrollTotals;
  audit: { at: string; by: string; what: string }[];
}
export type PayrollAdminInput =
  | { action: 'saveRate'; name: string; standard: string; events?: string; currentAdminPin: string; month?: string }
  | { action: 'removeRate'; name: string; currentAdminPin: string; month?: string }
  | { action: 'setMap'; exportName?: string; email?: string; coachKey: string; payName: string | null; currentAdminPin: string; month?: string }
  | { action: 'fixShift' | 'addShift' | 'voidShift'; coachKey: string; shiftId?: string; fromMonth?: string; inDate?: string; inTime?: string; outDate?: string; outTime?: string; payType?: PayType; reason: string; month?: string };
export interface CoachPinsStatus {
  enabled: boolean;
  pinLength: number;
  titles: string[];
  coaches: CoachPinEntry[];
  disabled: CoachPinEntry[];
}
export interface CoachPinChange {
  action: 'save' | 'disable' | 'reset';
  key: string;
  first?: string;
  title?: string;
  staffId?: string | null;
  newPin?: string;
  confirmPin?: string;
  currentAdminPin: string;
}
export interface FeedbackInput {
  text: string;
  kind?: 'bug' | 'idea' | 'other';
  screen?: string;
  appVersion?: string;
  screenshot?: string | null;
  requestId: string;
}
export interface FeedbackItem {
  id: string;
  at: string;
  kind: string;
  text: string;
  screen: string | null;
  /** v1.14 F: 'build' (head coach) or 'review'. */
  queue?: 'build' | 'review' | null;
  /** v1.14.1 "Dev replies": answers from the app team, only to the coach who sent it. */
  replies?: { at: string; text: string; by: string }[];
}
/**
 * v1.12.4 (Gabe t274u/t275u): the iPad only RECORDS sales. No Square charges or payment links in the app.
 *   paid   = already paid (cash / check / card in person / other)
 *   venmo  = paying by Venmo
 *   charge = a consent text goes to the guardian (coach's personal PIN, studio Quo line); a clear YES puts the sale in
 *            Spark Bot's billing queue for Gabe to approve. The app never charges.
 */
export type SaleMethod = 'paid' | 'venmo' | 'charge';
export type PaidKind = 'cash' | 'check' | 'card-in-person' | 'other';
export type ConsentStatus = 'none' | 'pending' | 'yes' | 'no' | 'expired' | 'needs-review';
export type SaleBilling = 'paid' | 'venmo' | 'awaiting-consent' | 'awaiting-owner-approval' | 'awaiting-spark-charge' | 'held-needs-person' | 'charged' | 'declined' | 'expired' | 'needs-review';
/** v1.14.16 (Gabe t372u): Gabe approves every charge by text during the testing phase. */
export interface SaleOwnerApproval {
  status: 'to-send' | 'waiting' | 'approved' | 'held' | 'auto';
  code?: string;
  reason?: string | null;
  dryRun?: boolean;
  lastError?: string | null;
}
export interface StoreConfig {
  enabled: boolean;
  mode: 'off' | 'on';
  methods: { paid: boolean; venmo: boolean; charge: boolean };
  maxCents: number;
  today?: string;
  items: { key: string; name: string; priceCents: number | null }[];
}
export interface SaleRequest {
  requestId: string;
  studentId: string;
  studentName: string;
  rowId?: string | null;
  itemKey: string;
  discountCents: number;
  method: SaleMethod;
  paidKind?: PaidKind;
  note?: string;
  payerName?: string;
  /** charge only: the guardian's phone as stored (must be a guardian of this student). */
  payerPhone?: string;
  /** charge only: the consent text as the coach edited it (the server adds the coach signature). */
  consentText?: string;
  confirmDuplicate?: boolean;
  soldOn?: string;
  /** The total the coach confirmed; the server refuses if its own total differs. */
  expectCents: number;
}
export interface SaleConsent {
  status: ConsentStatus;
  text?: string;
  sentAt?: string;
  dryRun?: boolean;
  replyText?: string | null;
  replyAt?: string | null;
  decidedBy?: string | null;
  reason?: string | null;
}
export interface SaleRecord {
  id: string;
  at: string;
  soldOn?: string;
  byLabel: string;
  studentName: string;
  item: string;
  listCents: number;
  discountCents: number;
  totalCents: number;
  method: SaleMethod;
  paidKind: PaidKind | null;
  payerName?: string | null;
  payerPhoneLast4?: string | null;
  billing: SaleBilling;
  consent: SaleConsent;
  ownerApproval?: SaleOwnerApproval;
  receipt?: { status: string; at: string } | null;
  test?: boolean;
}

export interface ProxyApi {
  readonly mode: 'mock' | 'http';
  readonly gymId: string;
  /** v1.14.13: { remember: true } with the studio passcode also returns a device trust token (`trust`). */
  /** v1.14.35 (Gabe item 9): `personal` = the signed-in coach's personal session, sent with the Admin PIN (Admin is Gabe and Renee only). */
  auth(pin: string, role: PinRole, opts?: { remember?: boolean; personal?: string | null }): Promise<AuthSession & { trust?: string; offlineCoachPasscodes?: boolean }>;
  /** v1.14.43 (CALAHR C): Gabe's / Renee's personal session opens Office with no second PIN (server-enforced, MIMA_ADMIN_PEOPLE). */
  officeFromSession?(personal: string): Promise<AuthSession>;
  /** v1.14.13 (Gabe: a code once per device, ever): trade a device trust token for today's device session. */
  authTrusted(trust: string): Promise<AuthSession>;
  /** v1.14.13: on a phone, trade the coach trust for a Coach-mode + personal session as that coach (needs the device session). */
  coachTrusted(trust: string): Promise<ReviewerSession>;
  /** v1.14.25 (Gabe 22 Nov): the coach login: names for the picker (never PINs). No session needed. */
  loginCoaches(): Promise<LoginCoaches>;
  offlineCoaches?(deviceTrust: string): Promise<{ coaches: OfflineCoachVerifier[] }>;
  setDeviceToken?(token: string | null): void;
  /** v1.14.133: coach photos for the sign-in picker (trusted device only; coach key -> photo URL). */
  coachPhotos(deviceTrust: string): Promise<{ photos: Record<string, string> }>;
  /** v1.14.25: the coach's name + own PIN -> device session + Coach-mode session + personal session (+ trusts with remember). */
  coachLogin(coach: string, pin: string, opts?: { remember?: boolean; activate?: boolean }): Promise<CoachLogin>;
  /** v1.14.25: "Change my PIN" (any coach): the current PIN first; 4 letters or digits, never a trivial one. */
  changeMyPin(body: { coach: string; currentPin: string; newPin: string; confirmPin: string }): Promise<{ ok: true; coach: string }>;
  /** v1.14.13: "Sign out this device": the server forgets the trust tokens. */
  signOutDevice(tokens: { device?: string | null; coach?: string | null }): Promise<{ ok: true }>;
  getRoster(date: string): Promise<RosterResponse>;
  /** v1.14.19: class weekdays + closed dates (device session). */
  getSchedule(): Promise<ScheduleResponse>;
  /** coachToken: sent as X-Coach-Token; the server needs it for a planned (future) date (Gemini H1, v1.14.43). */
  patchAttendance(id: string, patch: AttendancePatch, coachToken?: string): Promise<RosterRow>;
  /** v1.6.0: coach "Hide from roster". Sets attendance_detail to the hidden value only (coach session required). */
  hideAttendance(id: string, coachToken: string): Promise<RosterRow>;
  /** v1.7.0 (coach session): search Students for the picker. all=false: active-ish only. */
  coachSearchStudents(q: string, all: boolean, coachToken: string): Promise<CoachStudentPick[]>;
  /** v1.7.0 (coach session): set student_linked only. 409 ApiError (code duplicate, .row) if that student already has a row there. */
  changeStudent(id: string, studentId: string, coachToken: string): Promise<RosterRow>;
  /** v1.11.3 (coach session, READ only): pre-fill + possible duplicates for a placeholder-linked row. */
  getPlaceholderConvert(rowId: string, coachToken: string): Promise<PlaceholderConvertInfo>;
  /** t282u: ranked existing students for a placeholder booking (read only). */
  getPlaceholderResolve(rowId: string, coachToken: string): Promise<PlaceholderResolveInfo>;
  /** t282u: relink ONLY this row's student_linked to the chosen student (flag MIMA_PLACEHOLDER_RESOLVE). 409 duplicate unless confirmed. */
  resolvePlaceholder(req: PlaceholderResolveRequest, coachToken: string): Promise<{ row: RosterRow; duplicateRowId: string | null }>;
  /** v1.11.3 (coach session): ONE Students create (+ guardian_1) and ONE relink of that row. 409 ApiError carries .matches-less message. */
  convertPlaceholder(req: PlaceholderConvertRequest, coachToken: string): Promise<{ row: RosterRow; studentId: string }>;
  /** v1.7.1 (coach session): add a walk-in (Make Up, Present) to today or a past date (HST). 409 duplicate carries .row. */
  addWalkIn(req: WalkInRequest, coachToken: string): Promise<RosterRow>;
  /** v1.7.8 (coach session): create a brand-new student + guardian and add them Present to this class. */
  addNewStudent(req: NewStudentAddRequest, coachToken: string): Promise<NewStudentResult>;
  addToRoster(req: AddToRosterRequest): Promise<RosterRow>;
  /** v1.14.60: bring ONE row hidden by a coach back as a Make Up, marked Present (e.g. a paused student who came anyway). */
  unhideToMakeup(rowId: string, coachToken: string): Promise<RosterRow>;
  getStudentFacing(attendanceId: string): Promise<StudentFacing>;
  /** v1.14.4: the full Attendance history (every row), only on "Show older classes". Read only. */
  getAttendanceHistory(attendanceId: string): Promise<AttendanceHistory | null>;
  /** v1.7.4: the production proxy needs the coach session (X-Coach-Token) for this read. */
  getCoachDetail(attendanceId: string, coachToken?: string): Promise<CoachDetail>;
  /** v1.8.0: renew a still-valid coach session while the coach is active (Coach mode times out on inactivity only). */
  refreshCoachSession(coachToken: string): Promise<AuthSession>;
  /** v1.8.0 (coach session, read only): the student's guardians (names + phones) for proposed texts. */
  getGuardians(attendanceId: string, coachToken: string): Promise<GuardiansInfo>;
  /** v1.8.5 (coach session, read only): absence check for absent rows of a completed class. */
  checkAbsences(rowIds: string[], coachToken: string): Promise<AbsenceCheckResult[]>;
  /** v1.8.4 (iPad session, read only): live Square prices (cents) by Square item id; live=false -> none. */
  getStorePrices(): Promise<{ live: boolean; prices: Record<string, number>; priceList?: boolean }>;
  /** v1.8.3 (iPad session): is in-app Quo sending on? */
  getSmsStatus(): Promise<SmsStatus>;
  /** v1.8.3 (coach session): send ONE approved text from the studio Quo line. Same requestId -> never sent twice. */
  sendSms(req: { to: string; text: string; requestId: string; confirmDuplicate?: boolean }, coachToken: string): Promise<SmsSendResult>;
  /** v1.9.0 (iPad session): who can review today (names only) and whether sending is on. */
  getReviewers(): Promise<ReviewersInfo>;
  /** v1.9.0: a personal reviewer PIN -> a 30-minute reviewer session for that one person. */
  reviewerAuth(reviewer: string, pin: string, opts?: { phone?: boolean; remember?: boolean; clockAction?: 'in' | 'out' | 'identify' }): Promise<ReviewerSession>;
  /** v1.9.0: send ONE individually approved text, signed by the reviewer on the server, with an audit-log entry. */
  reviewSend(req: ReviewSendRequest, reviewerToken: string): Promise<ReviewSendResult>;
  /** v1.9.0: the day's review audit log (numbers masked). */
  getReviewLog(date: string, reviewerToken: string): Promise<ReviewAuditEntry[]>;
  /** v1.9.0 (iPad session): is Office mode on for this site? */
  getOfficeStatus(coachToken?: string): Promise<OfficeStatus>;
  /** v1.9.0 (admin session, READ only): prospects, trials, actions due and open Notes_To_Renee. */
  getOfficeToday(adminToken: string): Promise<OfficeToday>;
  /** v1.9.0 (admin session, read only): a student's guardians, for drafting a text from Office. */
  getOfficeGuardians(studentId: string, adminToken: string): Promise<GuardiansInfo>;
  /** v1.14.52 (CALAHR round 4, item 1): guardians for up to 25 students in one request (Follow-ups list). */
  getOfficeGuardiansBatch(studentIds: string[], adminToken: string): Promise<Record<string, GuardiansInfo>>;
  /** v1.9.1 (P2, admin session, MIMA_OFFICE_WRITES=1 only): write one follow-up mark; logged for undo. */
  officeAction(studentId: string, input: OfficeActionInput, adminToken: string): Promise<OfficeActionResult>;
  /** v1.9.1 (P2): put back the "before" values of one logged write (409 if someone changed the fields since). */
  officeUndo(logId: string, adminToken: string): Promise<OfficeActionResult>;
  /** v1.9.4 (admin session, read only): Billing_Memberships + names + billable enrollments with no membership. */
  getOfficeMemberships(adminToken: string): Promise<OfficeMemberships>;
  /** v1.9.6 (admin session, read only): rows added by hand in the last 14 days + their history. */
  getOfficeWalkIns(adminToken: string): Promise<OfficeWalkIns>;
  /** v1.12.x (Gabe t266u, coach session): this row's and the student's notes (+ admin notes, read only). */
  getCoachNotes(rowId: string, coachToken: string): Promise<CoachNotes>;
  /** v1.12.x: add ONE note on top of one notes field (old text kept). personalToken = the coach's name on the note. */
  addCoachNote(rowId: string, input: { scope: NoteScope; text: string; requestId: string }, coachToken: string, personalToken?: string | null): Promise<CoachNoteResult>;
  /** v1.12.x (Gabe t267u, admin session): personal coach PINs (names only; never PINs or hashes). */
  /** v1.13.0 (t278u): coach clock-in / My hours (personal PIN) and the Admin's rates, mapping and shift fixes. */
  getNotifications(mine: boolean, coachToken: string, personalToken?: string): Promise<{ items: CoachNotification[] }>;
  getPayrollMe(month: string | null, personalToken: string): Promise<PayrollMe>;
  /** v1.14.121 (MIMA_CONTRACTOR_APP): own paperwork checklist (personal passcode). */
  getContractorPaperwork(personalToken: string): Promise<ContractorPaperwork>;
  markContractorPaperwork(input: { item: string; done: boolean }, personalToken: string): Promise<ContractorPaperwork>;
  /** v1.14.121: everyone's paperwork ticks (Admin session). */
  getContractorPaperworkAll(adminToken: string): Promise<ContractorPaperworkAll>;
  /** v1.14.126: own time-off notes (personal passcode) and everyone's upcoming ones (Admin session). */
  getTimeOff(personalToken: string): Promise<{ items: TimeOffNote[] }>;
  writeTimeOff(input: { from: string; to: string; note?: string } | { id: string; withdraw: true }, personalToken: string): Promise<{ items: TimeOffNote[] }>;
  getTimeOffAll(adminToken: string): Promise<TimeOffAll>;
  /** Contractor app part 3 (MIMA_CONTRACTOR_APP): own read-only pay history across past months & weeks (personal passcode). */
  getContractorPayHistory(year: number | null, personalToken: string): Promise<ContractorPayHistory>;
  /** Contractor app part 4 (MIMA_CONTRACTOR_APP): own read-only upcoming classes & weekly schedule (personal passcode). */
  getContractorClasses(personalToken: string): Promise<ContractorClasses>;
  payrollClock(input: PayrollClockInput, personalToken: string): Promise<{ ok: true; repeat?: boolean } & PayrollMe>;
  getPayrollAdmin(month: string | null, adminToken: string): Promise<PayrollAdminView>;
  /** v1.14.5: rolling 3-week attendance. Dry run (read only) and create (only with MIMA_ROLLING_GENERATE=1). Admin session. */
  getRollingPlan(adminToken: string): Promise<RollingReport>;
  runRolling(input: { confirm: string; acceptBuiltInClosures: boolean }, adminToken: string): Promise<RollingReport>;
  payrollAdmin(input: PayrollAdminInput, adminToken: string): Promise<{ ok: true } & PayrollAdminView>;
  getCoachPins(adminToken: string): Promise<CoachPinsStatus>;
  changeCoachPin(input: CoachPinChange, adminToken: string): Promise<CoachPinsStatus>;
  /** v1.12.x (Gabe t267u, personal PIN): in-app feedback. */
  /** v1.14: queue = 'build' for the head coach's own feedback, 'review' for everyone else. */
  sendFeedback(input: FeedbackInput, personalToken: string): Promise<{ ok: true; id: string; queue?: 'build' | 'review' }>;
  myFeedback(personalToken: string): Promise<FeedbackItem[]>;
  /** v1.12.x (Gabe t266u): purchases. */
  getStoreConfig(coachToken: string): Promise<StoreConfig>;
  getConsentTemplate(req: { itemKey: string; discountCents: number; studentFirst: string; parentFirst: string; soldOn?: string }, coachToken: string): Promise<{ text: string }>;
  getOpenSales(coachToken: string): Promise<SaleRecord[]>;
  checkConsents(coachToken: string): Promise<{ checked: number; changed: string[]; quo: string; sales: SaleRecord[] }>;
  resolveConsent(saleId: string, decision: 'yes' | 'no' | 'expired', coachToken: string, personalToken: string): Promise<{ ok: true; sale: SaleRecord }>;
  /** TEST base only: pretend the parent replied. */
  simulateConsent(saleId: string, reply: string, coachToken: string): Promise<{ ok: true; sale: SaleRecord }>;
  /** v1.14.16, TEST site only: pretend Gabe replied to his approval text ("YES <code>" approves; anything else holds). */
  simulateOwnerReply(reply: string, coachToken: string): Promise<{ ok: true; approved: string[]; held: string[]; sales: SaleRecord[] }>;
  recordSale(req: SaleRequest, coachToken: string, personalToken: string): Promise<{ ok: true; sale: SaleRecord; repeat?: boolean }>;
  getSales(date: string, coachToken: string): Promise<SaleRecord[]>;
  /** v1.10.10 (Gabe t259u, admin session): which PINs are set, where they come from, and the change log. Never PINs or hashes. */
  getAdminPins(adminToken: string): Promise<AdminPinsStatus>;
  /** v1.10.10: change (or reset to the setup value) one PIN. The current Admin PIN must be typed again every time. */
  changeAdminPin(input: AdminPinChange, adminToken: string): Promise<AdminPinChangeResult>;
  /** v1.9.1 (coach or admin session, read only): active students + current enrollments. */
  getRetentionStudents(coachToken: string): Promise<RetentionStudents>;
  /** v1.9.1: one 30-day window of compact attendance events (w = 0 is the last 30 days). */
  getRetentionWindow(w: number, coachToken: string): Promise<RetentionWindow>;
  /** v1.9.1: a student's guardians, for drafting a check-in (coach or admin session). */
  getRetentionGuardians(studentId: string, coachToken: string): Promise<GuardiansInfo>;
  /** v1.14.52 (CALAHR round 4, item 1): guardians for up to 25 students in one request (Check-ins list). */
  getRetentionGuardiansBatch(studentIds: string[], coachToken: string): Promise<Record<string, GuardiansInfo>>;
  /** v1.10.0 (coach session, READ only): who is due a promotion + today's rows + past Student of the Month. */
  getPromotionBoard(coachToken: string, date?: string): Promise<PromotionBoard>;
  /** v1.10.0 (coach session, MIMA_PROMOTION_WRITES): tick promoted? on ONE of today's rows. Never unticks. */
  awardPromotion(rowId: string, requestId: string, coachToken: string): Promise<PromotionAwardResult>;
  /** v1.10.0 (coach session, READ only): did the automation log the event and change the rank? */
  checkPromotion(rowId: string, coachToken: string): Promise<PromotionCheck>;
  /** v1.10.7: unticks promoted? (that is ALL the app writes; never undo_status) once the server has re-read the row (S5 set, promotion_event = Promotion Recorded). Off unless the server enables undo for the site. */
  requestPromotionUndo(rowId: string, requestId: string, coachToken: string): Promise<PromotionUndoResult>;
  /** v1.10.7: reads undo_status, the event's promotion_event and the blocked reason back (read only). */
  checkPromotionUndo(rowId: string, coachToken: string): Promise<PromotionUndoCheck>;
  /** v1.10.0 (coach session, MIMA_SOTM_WRITES, TEST base only): one Student of the Month event row. */
  awardSotm(studentId: string, requestId: string, coachToken: string): Promise<SotmAwardResult>;
  /** v1.12.0 (Gabe t268u): Move of the Day marks for a date (iPad session; pending server store, no Airtable field yet). */
  getMoveOfDay(date: string): Promise<MotdState>;
  /** v1.12.0: mark / unmark one row as Move of the Day (coach session). A coach mark also confirms a student's claim. */
  setMoveOfDay(rowId: string, date: string, on: boolean, coachToken: string): Promise<MotdState>;
  /** v1.14.7 (Gabe 3:25 PM): a STUDENT claims Move of the Day on the locked screen (iPad session only, no PIN); on=false takes back an unconfirmed claim. */
  claimMoveOfDay(rowId: string, date: string, on: boolean): Promise<MotdState>;
  /** v1.13.0 (Gabe t291u): coach ratings for a date. v1.14.7: COACH session only (coach-only data). */
  getRatings(date: string, coachToken: string): Promise<{ date: string; ratings: CoachRatingEntry[]; pending: boolean }>;
  /** v1.14.7 (Gabe 3:25 PM): end-of-day class evaluations (coach session). */
  getEvaluations(date: string, coachToken: string): Promise<{ date: string; evaluations: ClassEvaluation[] }>;
  saveEvaluation(input: { date: string; classId: string; transcript: string; curriculum: { planned?: string | null; status: CurriculumStatus | null; note?: string } }, coachToken: string): Promise<{ ok: true; date: string; evaluations: ClassEvaluation[] }>;
  /** v1.14.7: AI turns dictation into a transcript + picks (503 ai_not_configured without the key). */
  aiEvaluation(input: { transcript: string; instruction?: string; planned?: string | null; students: { rowId: string; name: string }[] }, coachToken: string): Promise<EvaluationPicks>;
  /** v1.13.0: set or clear (null) today's / a past day's rating for one card (coach session). */
  setRating(rowId: string, date: string, rating: CoachRating | null, coachToken: string): Promise<{ date: string; ratings: CoachRatingEntry[]; pending: boolean }>;
  /** v1.14.64 (coach session): the open Airtable Action Items, most urgent first. Read only. */
  getActionItems(coachToken: string): Promise<ActionItemsList>;
  /** v1.14.67 (queue E, coach session): one item's detail. */
  getActionItem(id: string, coachToken: string): Promise<{ item: ActionItemDetail; writes: boolean }>;
  /** v1.14.67 (coach session + the coach's own PIN): Save / Redraft / Send / Action / Close / Reopen. TEST only (403 elsewhere). */
  writeActionItem(id: string, write: ActionItemWrite, coachToken: string, personalToken: string): Promise<ActionItemWriteResult>;
  /** v1.14.69 (coach session): Quo text history for one item. READ ONLY; 404 quo_history_off / 503 quo_not_configured. */
  getActionItemRecent(id: string, coachToken: string): Promise<ActionItemRecent>;
  /** v1.9.3 Lost & Found (coach session): add an item, add a photo to it, list items (claims only for admin). */
  createLostItem(input: { note?: string; foundOn?: string; requestId: string }, coachToken: string): Promise<{ item: LostFoundItem; duplicate?: boolean }>;
  uploadLostPhoto(itemId: string, photo: Blob, coachToken: string): Promise<{ item: LostFoundItem }>;
  listLostItems(coachToken: string): Promise<{ items: LostFoundItem[]; publicPath: string; keepDays: number }>;
  /** v1.9.3 (admin session): Unclaimed / Claimed by X / Donated. */
  setLostStatus(itemId: string, status: LostFoundItem['status'], claimedBy: string | null, adminToken: string): Promise<{ item: LostFoundItem }>;
  /** v1.8.0 (coach session): Claude rewrites a proposed text per the coach's instruction (needs ANTHROPIC_API_KEY on the server). */
  aiRewrite(text: string, instruction: string, coachToken: string): Promise<string>;
  /** v1.7.6 (coach session): both 60-day rates for every card of one class on one date (Coach-mode cards). */
  getClassRates(date: string, classId: string, coachToken: string): Promise<ClassRatesResponse>;
  /** v1.5.0-dev: the student's one active membership and every enrollment under it. */
  getMembership(attendanceId: string): Promise<MembershipDetail>;
  getRosterChanges(classId: string, date: string, coachToken: string): Promise<RosterChangeItem[]>;
  searchStudents(q: string, classId: string, date: string): Promise<StudentSearchResult[]>;
  createStudent(req: NewStudentRequest): Promise<NewStudentResponse>;
  /** v1.8.2: the production server needs the coach session (X-Coach-Token) and appends to Students.main_photo. */
  uploadPhoto(studentId: string, file: Blob, filename: string, clientRequestId: string, coachToken?: string): Promise<Attachment>;
  /** t269u: the current profile photo's bytes (coach session), to re-crop it. 404 when there is none. */
  getCurrentPhoto(studentId: string, coachToken: string): Promise<Blob>;
  /** t292: production needs the coach session (X-Coach-Token). duplicate = already filed (same request, or same student+class+type in 7 days). */
  suggestEnrollment(req: EnrollmentSuggestionRequest, coachToken?: string): Promise<{ id: string; status: 'queued'; duplicate?: boolean }>;
  /** v1.14 (A4): closures from the studio calendar between two dates (coach session). */
  getClosures(from: string, to: string, coachToken: string): Promise<ClosuresResponse>;
  /** v1.14 (A6): the last 3 messages with this row's family (coach session). */
  getRecentMessages(rowId: string, coachToken: string): Promise<{ status: 'ok' | 'no_key' | 'failed'; messages: RecentMessage[] }>;
  /** v1.14 (A8): a question about the person on a card; the server builds the context. Nothing is sent. */
  aiAsk(rowId: string, question: string, coachToken: string): Promise<{ answer: string }>;
  /** t292: is the Coach-mode type-pill write on (server flag MIMA_DETAIL_EDIT, off by default)? */
  getDetailEdit(): Promise<DetailEditStatus>;
  /** t292: set ONLY this row's attendance_detail to an allowlisted option (coach session + personal coach PIN). */
  setAttendanceDetail(id: string, detail: string, coachToken: string, personalToken: string): Promise<RosterRow>;
  listSuggestions(adminToken: string): Promise<EnrollmentSuggestion[]>;
  getPinSettings(adminToken: string): Promise<PinSettings>;
  updatePin(role: 'studio' | 'coach' | 'admin', newPin: string, adminToken: string): Promise<PinSettings>;
  /** Staff time tracking. */
  getCoachSchedule(date: string): Promise<CoachSchedule>;
  verifyStaffPin(staffId: string, pin: string): Promise<{ staffId: string; ok: true }>;
  updateStaffPin(staffId: string, newPin: string, adminToken: string): Promise<PinSettings>;
  upsertTimeEntry(entry: TimeEntry): Promise<TimeEntry>;
  listTimeEntries(adminToken: string): Promise<TimeEntry[]>;
  // v1.14.71: the old contact-share calls (/api/contact-share, /approve, mock-guardian-reply) were removed: the server never
  // served them. Contact share uses src/api/contactShare.ts (/api/contact-share/requests, /check, /drafts) only.
  listStoreItems(): Promise<StoreItem[]>;
  recordStoreSale(req: {
    studentId: string;
    itemId: string;
    itemName: string;
    category: StoreCategory;
    priceCents: number;
    paymentStatus: StorePaymentStatus;
    clientRequestId: string;
  }): Promise<StoreSale>;
  listStoreSales(studentId: string): Promise<StoreSale[]>;
}

/** Network unreachable (airplane mode, wifi drop). Writes stay queued and retry. */
export class NetworkError extends Error {
  /** v1.9.2: true when the request was sent but gave up waiting (wifi up, server/Airtable slow). Still retried like no wifi. */
  readonly timedOut: boolean;
  constructor(message = 'Network unavailable', timedOut = false) {
    super(message);
    this.name = 'NetworkError';
    this.timedOut = timedOut;
  }
}

/**
 * v1.10.2 (old-iPad incident 18 Nov 2026): the server answered 2xx but the body was not JSON (an HTML error page,
 * a captive-portal page, or an empty body). Before, res.json() threw a bare "SyntaxError" that looked like an app bug.
 * Not an ApiError on purpose, so the sync queue keeps treating it exactly like before (a retryable unknown error).
 */
export class BadResponseError extends Error {
  constructor(readonly status: number, readonly kind: 'html' | 'empty' | 'other') {
    super(kind === 'html' ? 'The server sent a web page instead of data.' : kind === 'empty' ? 'The server sent an empty answer.' : 'The server sent data the app could not read.');
    this.name = 'BadResponseError';
  }
}

/** The proxy answered with an error. */
export class ApiError extends Error {
  /** v1.7.0: a 409 duplicate carries the existing row. */
  row?: RosterRow;
  /** v1.7.8: a 409 possible_match / existing_student carries the matching students. */
  matches?: CoachStudentPick[];
  /** v1.7.8: a 502 row_not_saved carries the student that WAS created (retry only the row). */
  studentId?: string;
  studentName?: string;
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  get retryable(): boolean {
    return this.status === 429 || this.status >= 500;
  }
}

/** Never sent by the app, in any phase. */
export const NEVER_WRITE_FIELDS = [
  'attendance_code', // fldDemoDlyHcBZZkA
  'run_automation',
  'copy_attendance_automation',
  'Attendance Status', // fldDemoGxVLShaMFg
] as const;

/** v1.13.0 (Gabe t291u): the three coach ratings (green, orange, red). */
export type CoachRating = 'excellent' | 'poor' | 'unacceptable';
export interface CoachRatingEntry {
  classId: string;
  studentId: string;
  rowId: string;
  rating: CoachRating;
}

/** Admin > Messages sections. */
export type ActionItemSection = 'today' | 'upcoming' | 'waiting' | 'closed';
/** v1.14.64 / v1.14.67 (queue E): one Airtable Action Item row as Messages shows it (summary only: no long text, no phones). */
export interface ActionItem {
  id: string;
  title: string;
  detail: string;
  studentIds: string[];
  students?: string[];
  category: string;
  priority: 'Critical' | 'High' | 'Normal' | 'Low';
  neededBy: string | null;
  whenDue: string | null;
  source: string | null;
  assignedTo: string | null;
  draftedBy: string | null;
  status: string;
  created: string | null;
  /** v1.14.67 */
  closedAt?: string | null;
  section?: ActionItemSection;
  overdue?: boolean;
  redraftRequested?: boolean;
  sendRequested?: boolean;
  actRequested?: boolean;
  recipient?: 'Guardian 1' | 'Guardian 2' | 'Both' | null;
}
/** v1.14.67: one item's detail (coach session; phones and emails removed by the server, long text capped). */
export interface ActionItemDetail extends ActionItem {
  studentType: string | null;
  guardian1: string | null;
  guardian2: string | null;
  guardian1Log: string;
  guardian2Log: string;
  aiLog: string;
  proposedSms: string;
  proposedActions: string;
  actionReport: string;
  sentAt: string | null;
  quoSent: boolean;
  addResponse: string;
  sendValue: string | null;
  actValue: string | null;
}
export interface ActionItemsList {
  items: ActionItem[];
  complete: boolean;
  /** true only with MIMA_ACTION_ITEMS_WRITES exactly "1" on the site's own base (TEST or LIVE) */
  writes: boolean;
  today?: string;
}
export type ActionItemWrite =
  | { op: 'response'; text: string; redraft?: boolean }
  | { op: 'send'; recipient: 'Guardian 1' | 'Guardian 2' | 'Both' }
  | { op: 'act' }
  | { op: 'close' }
  | { op: 'reopen'; status: 'Open' | 'Waiting on parent' };
/** v1.14.69 (queue E phase 3): the family's last 30 days of Quo texts for an item (newest first, max 10, phones/emails removed). */
export interface ActionItemRecent {
  messages: { guardian: string; direction: 'incoming' | 'outgoing'; text: string; at: string }[];
  complete: boolean;
  /** who the reply goes to (Proposed recipient), with the number for a filled-in Open in Quo (coach session only) */
  quoTo: { name: string; phone: string }[];
  days: number;
}
export interface ActionItemWriteResult { ok: true; id: string; item: ActionItemDetail | null; previousStatus: string;
  /** v1.14.94: a Redraft was applied at once (new reply in, old one in the AI chat log) or only requested (left for the bot). */
  redraft?: 'applied' | 'requested'; message?: string }
