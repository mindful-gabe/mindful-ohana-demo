import type { PayrollClockInput, CoachNotification, ActionItem, ActionItemDetail, ActionItemRecent, ActionItemsList, ActionItemWrite, ActionItemWriteResult } from '../contract';
import { COACH_HIDE_DETAIL } from '../../domain/hideRow';
// MockProxyAdapter: an in-browser stand-in for the studio proxy. It implements
// the same ProxyApi the Phase 2 HTTP adapter will, over fixture TEST data kept
// in IndexedDB, scoped by gym_id. It makes no network calls at all.
//
// What it simulates, so Phase 1 can be tested in class:
//  - proxy latency, offline (navigator.onLine or Test tools), server errors
//  - the Phase 1 write guard: writes are refused unless the record is TEST
//  - role resolution from enrollments (plus the Head Coach gym setting)
//  - the record_coach_note automation (prepend to Coach Notes, clear the select,
//    flag Admin To Review) a few seconds after a quick note
//  - PIN settings (studio / coach / admin, 4 digits) as a stub "Settings" record
//  - the "Suggest as enrollment" stub queue (no new table; admin can list it)
//  - idempotent creates (clientRequestId) and duplicate blocking
//  - staff time tracking: the time-clock staff and the day's
//    classes, personal clock-in PINs, and a time-entries table (kept under its
//    own key so the daily TEST reseed does not wipe hours; seeded with past nights)
import type { ContractorPaperwork, ContractorPaperworkAll, PaperworkDone, TimeOffAll, TimeOffNote, PayrollAdminInput, PayrollAdminView, PayrollMe, PayrollShift, PayType, ContractorPayHistory, ContractorPayHistorySummary, ContractorClasses, ContractorWeeklyClass, ContractorUpcomingDay, ContractorUpcomingItem } from '../contract';
import type { CoachNoteResult, CoachNotes, CoachPinChange, CoachPinsStatus, FeedbackInput, FeedbackItem, NoteScope, SaleRecord, SaleRequest, StoreConfig } from '../contract';
import { get, set, del, keys } from 'idb-keyval';
import { DEMO_OFFICE_GUARDIANS, demoOffice } from './officeFixtures';
import { demoMemberships } from './membershipFixtures';
import { readAdminFixtures } from './adminFixtures';
import { demoWalkIns } from './walkInFixtures';
import { demoPromotionBoard, withDemoEligibility } from './promotionFixtures';
import type { ClassEvaluation, CoachRating, CoachRatingEntry, CurriculumStatus, EvaluationPicks, RollingReport } from '../contract';
import type { CoachLogin, LoginCoaches } from '../contract';
import type { AdminPinChange, AdminPinChangeResult, AdminPinsStatus, AdminPinTarget, OfficeMemberships, OfficeWalkIns, PromotionAwardResult, PromotionBoard, PromotionCheck, PromotionUndoCheck, PromotionUndoResult, SotmAwardResult } from '../contract';
import { DEMO_RETENTION_GUARDIANS, demoRetentionStudents, demoRetentionWindow } from './retentionFixtures';
import {
  ApiError,
  NetworkError,
  NEVER_WRITE_FIELDS,
  type AddToRosterRequest,
  type Attachment,
  type AttendancePatch,
  type AuthSession,
  type ClassRatesResponse,
  type GuardiansInfo,
  type AbsenceCheckResult,
  type SmsSendResult,
  type SmsStatus,
  type ReviewersInfo,
  type ReviewerSession,
  type ReviewSendResult,
  type ReviewAuditEntry,
  type OfficeStatus,
  type OfficeActionInput,
  type OfficeActionResult,
  type OfficeLogEntry,
  type RetentionStudents,
  type RetentionWindow,
  type OfficeToday,
  type CoachDetail,
  type Membership,
  type MembershipDetail,
  type MembershipEnrollment,
  type EnrollmentSuggestion,
  type EnrollmentSuggestionRequest,
  type DetailEditStatus,
  type ClosuresResponse,
  type ScheduleResponse,
  type RecentMessage,
  type NewStudentRequest,
  type NewStudentAddRequest,
  type NewStudentResult,
  type PlaceholderConvertInfo,
  type PlaceholderConvertRequest,
  type PlaceholderResolveInfo,
  type PlaceholderResolveRequest,
  type NewStudentResponse,
  type PinRole,
  type PinSettings,
  type ProxyApi,
  type RosterChangeItem,
  type RosterResponse,
  type RosterRow,
  type CoachStudentPick,
  type WalkInRequest,
  type StudentFacing,
  type StudentSearchResult,
  type CoachSchedule,
  type TimeEntry,
  type StudentEnrollment,
  type StoreItem,
  type StoreSale,
  type StoreCategory,
  type StorePaymentStatus,
  type LostFoundItem,
} from '../contract';
import { defaultAddDetail, DETAIL_EDIT_OPTIONS, isMakeupDetail, lookupDetail } from '../../domain/attendanceDetail';
import { SUGGEST_DEDUPE_MS, SUGGEST_STATUSES, suggestionKey } from '../../domain/suggest';
import { PLACEHOLDER_STUDENT_ID } from '../../domain/placeholder';
import { isCannedCoachNote } from '../../domain/coachNotes';
import { computeRosterChanges, isStayingEnrollment, type NoticeEnrollment } from '../../domain/notice';
import { isVisible, classTimeMinutes } from '../../domain/roster';
import { resolveRole, roleFromLabel, roleFromStatus } from '../../domain/roles';
import { addDays, dateInTz, formatFull, weekdayIndex, shortWeekday, todayInStudioTz, toZonedIso, zonedTimeToMs } from '../../domain/dates';
import {
  adminEditEntry,
  clockIn,
  clockOutSelf,
  closeEntry,
  lastClassEndMs,
  touchLastSeen,
  type StaffMember,
  type ScheduledClass,
} from '../../domain/timeTracking';
import { shortName } from '../../domain/names';
import { possibleClassDates, ratesForEnrollments, type AttendanceEvent, type EnrollmentRateInput } from '../../domain/attendanceRate';
import { enrollmentTypeLabel, sortEnrollments } from '../../domain/enrollments';
import { buildAttendanceHistory, type HistoryEvent } from '../../domain/attendanceHistory';
import { isWaitlisted } from '../../domain/membership';
import { STORE_ITEMS } from '../../domain/storeCatalog';
import { sha256Hex, randomId } from '../../lib/sha256';
import { testTools } from '../../testTools';
import { gymConfig } from '../../config/gymConfig';
import {
  applyTestPinDefaults,
  buildFixtures,
  ensureDate,
  enrollmentActiveOn,
  hash,
  isMembershipEnrollment,
  MOCK_STATE_VERSION,
  PIN_DEFAULTS_VERSION,
  PIN_SALT,
  relabelForStudio,
  type MockAttendance,
  type MockState,
  type MockStudent,
} from './fixtures';

const BLOB_SCHEME = 'mockblob:';
const COACH_NOTE_AUTOMATION_MS = 2500;
const ADMIN_TO_REVIEW = 'Admin To Review';
const PATCHABLE: (keyof AttendancePatch)[] = ['present', 'absent', 'attendanceDetail', 'recordCoachNote', 'inClassCoachNotes', 'notesAboutEnrollment'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** v1.9.0 demo build only (never in the production bundle). */
/** v1.14.25: the same trivial-PIN rule as server/coachSignIn.mjs trivialPin (tested together). */
export function isTrivialPin(pin: string): boolean {
  const p = String(pin || '').toLowerCase();
  if (!/^[a-z0-9]{4}$/.test(p)) return false;
  if (/^(.)\1+$/.test(p)) return true;
  for (const run of ['01234567890', 'abcdefghijklmnopqrstuvwxyz']) if (run.includes(p) || [...run].reverse().join('').includes(p)) return true;
  if ((p[0] === p[2] && p[1] === p[3]) || (p[0] === p[3] && p[1] === p[2])) return true;
  return ['pass', 'test', 'mima', 'abcd', 'qwer', 'asdf', 'zxcv', 'love', 'pins', 'code', 'none', 'temp', 'xxxx', '1004', '2580', '1379', '1397', '0852', '2468', '1357', '6969', '4200'].includes(p);
}
const DEMO_REVIEWERS = [
  { key: 'gabe', label: 'Head Coach Gabe', title: 'Head Coach', first: 'Gabe', head: true, pin: '1111' },
  { key: 'milo', label: 'Coach Milo', title: 'Coach', first: 'Milo', head: false, pin: '2222' },
  { key: 'thea', label: 'Assistant Coach Thea', title: 'Assistant Coach', first: 'Thea', head: false, pin: '3333' },
  { key: 'sam', label: 'Coach Sam', title: 'Coach', first: 'Sam', head: false, pin: '4444' }, // made-up, for payroll screenshots
];

export class MockProxyAdapter implements ProxyApi {
  readonly mode = 'mock' as const;
  private state: MockState | null = null;
  private loading: Promise<MockState> | null = null;
  private blobUrls = new Map<string, string>();
  private sessions = new Map<string, AuthSession>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly gymId: string = gymConfig.gymId) {}

  private get stateKey() {
    return `mockdb:${this.gymId}:state`;
  }
  private get photoPrefix() {
    return `mockdb:${this.gymId}:photo:`;
  }
  private get timeKey() {
    return `mockdb:${this.gymId}:timeEntries:v3`;
  }
  private timeEntries: Record<string, TimeEntry> | null = null;

  // ---------- plumbing ----------

  private async db(date?: string): Promise<MockState> {
    if (!this.state) {
      this.loading ??= this.load();
      this.state = await this.loading;
      this.loading = null;
    }
    const today = todayInStudioTz();
    if (this.state.seededFor !== today) {
      // New day (Hawaii time): fresh TEST data for the new "today".
      this.state = buildFixtures(today, this.gymId);
      this.persist();
    }
    if (date && !this.state.generatedDates.includes(date)) {
      ensureDate(this.state, date);
      this.persist();
    }
    return this.state;
  }

  private async load(): Promise<MockState> {
    let st: MockState | undefined;
    try {
      st = await get<MockState>(this.stateKey);
    } catch {
      st = undefined;
    }
    if (!st || st.version !== MOCK_STATE_VERSION || st.gymId !== this.gymId) {
      st = buildFixtures(todayInStudioTz(), this.gymId);
      await set(this.stateKey, st).catch(() => undefined);
    } else if (st.settings.pinDefaultsVersion !== PIN_DEFAULTS_VERSION) {
      // New TEST PIN defaults (e.g. every code set to 1234): reseed hashes only, keep the rest of today's data.
      applyTestPinDefaults(st.settings);
      await set(this.stateKey, st).catch(() => undefined);
    }
    for (const s of Object.values(st.students)) {
      for (const p of s.photos) {
        if (p.url.startsWith(BLOB_SCHEME) && !this.blobUrls.has(p.id)) {
          const blob = await get<Blob>(this.photoPrefix + p.id).catch(() => undefined);
          if (blob) this.blobUrls.set(p.id, URL.createObjectURL(blob));
        }
      }
    }
    return st;
  }

  private persist() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      if (this.state) set(this.stateKey, this.state).catch(() => undefined);
    }, 120);
  }

  private async net() {
    const t = testTools.value;
    await sleep(Math.max(0, t.latencyMs + Math.round((Math.random() - 0.5) * t.latencyMs * 0.4)));
    if (t.offline || (typeof navigator !== 'undefined' && navigator.onLine === false)) throw new NetworkError();
  }

  private failIfSimulated() {
    if (testTools.value.failWrites) throw new ApiError(503, 'simulated_error', 'Simulated server error (Test tools)');
  }

  private nextId(st: MockState, kind: string): string {
    st.seq += 1;
    return `recTEST${kind}${st.seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  }

  private photoUrl(a: Attachment): Attachment {
    if (!a.url.startsWith(BLOB_SCHEME)) return a;
    return { ...a, url: this.blobUrls.get(a.id) ?? '' };
  }

  private enrollmentFor(st: MockState, r: MockAttendance) {
    if (r.enrollmentId) return st.enrollments[r.enrollmentId] ?? null;
    return null;
  }

  private toRow(st: MockState, r: MockAttendance): RosterRow {
    const s = r.studentId ? st.students[r.studentId] : undefined;
    const en = this.enrollmentFor(st, r);
    return {
      id: r.id,
      gymId: st.gymId,
      isTest: r.isTest,
      date: r.date,
      classId: r.classId,
      studentId: r.studentId,
      studentName: s?.fullName || r.studentNameText || 'Unnamed student',
      firstName: s?.firstName ?? null,
      soundsLike: s?.soundsLike ?? null,
      prefers: s?.prefers ?? null,
      photos: (s?.photos ?? []).map((p) => this.photoUrl(p)).filter((p) => !!p.url),
      rank: s?.rank ?? null,
      role: resolveRole(
        {
          studentId: r.studentId,
          attendanceDetail: r.attendanceDetail,
          enrollmentStatus: en?.status ?? null,
          enrollmentDefaultDetail: en?.defaultAttendanceDetail ?? null,
        },
        st.settings,
      ),
      enrollmentId: r.enrollmentId,
      presents60ThisEnrollment: en ? en.presents60 : null,
      presents60AnyClass: s ? s.presents60AnyClass : null,
      startedOn: s?.startedOn ?? null,
      attendanceDetail: r.attendanceDetail,
      present: r.present,
      absent: !!r.absent && !r.present,
    };
  }

  private row(st: MockState, id: string): MockAttendance {
    const r = st.attendance[id];
    if (!r) throw new ApiError(404, 'not_found', 'That attendance row no longer exists.');
    return r;
  }

  private assertTest(isTest: boolean, what: string) {
    if (!isTest) throw new ApiError(403, 'not_test_record', `Phase 1 is TEST-only. ${what} is a live record, so it was not changed.`);
  }

  private session(token: string, needs: 'coach' | 'admin'): AuthSession {
    const s = this.sessions.get(token);
    if (!s || s.expiresAt < Date.now()) throw new ApiError(401, `${needs}_pin_required`, `${needs === 'admin' ? 'Admin' : 'Coach'} PIN required.`);
    if (needs === 'admin' && s.role !== 'admin') throw new ApiError(403, 'admin_pin_required', 'Admin PIN required.');
    if (needs === 'coach' && s.role !== 'coach' && s.role !== 'admin') throw new ApiError(403, 'coach_pin_required', 'Coach PIN required.');
    return s;
  }

  private noticeEnrollments(st: MockState): NoticeEnrollment[] {
    return Object.values(st.enrollments).map((e) => ({
      id: e.id,
      studentId: e.studentId,
      studentName: (st.students[e.studentId]?.fullName ?? 'Unknown student').replace(/^coach\s+/i, ''),
      classId: e.classId,
      status: e.status,
      lastDayOfClass: e.lastDayOfClass,
      notesAboutEnrollment: e.notesAboutEnrollment,
    }));
  }

  private noticeClasses(st: MockState) {
    return new Map(Object.values(st.classes).map((c) => [c.id, { id: c.id, dayOfWeek: c.dayOfWeek, label: c.label }]));
  }

  // ---------- auth & settings ----------

  /** v1.14.13 demo: trusted-device tokens kept in memory (the real ones are server-signed and revocable). */
  private trusts = new Map<string, { kind: 'device' | 'coach'; sub?: string }>();
  async authTrusted(trust: string): Promise<AuthSession> {
    await this.net();
    if (this.trusts.get(trust)?.kind !== 'device') throw new ApiError(401, 'trust_invalid', 'This device needs the studio passcode again.');
    const session: AuthSession = { token: randomId('device_'), role: 'device', gymId: (await this.db()).gymId, expiresAt: Date.now() + 12 * 3600_000 };
    this.sessions.set(session.token, session);
    return session;
  }
  /** v1.14.25 demo coach login (made-up coaches and PINs; the PIN change lives in memory). */
  suggestPinChange = false;
  async loginCoaches(): Promise<LoginCoaches> {
    await this.net();
    return { coaches: DEMO_REVIEWERS.map((r) => ({ key: r.key, first: r.first, title: r.title })), pinLength: 4, suggestChange: this.suggestPinChange };
  }
  /** v1.14.133: the mock has no coach photos (initials tiles), like an untrusted device. */
  async coachPhotos(_deviceTrust: string): Promise<{ photos: Record<string, string> }> {
    await this.net();
    return { photos: {} };
  }
  async coachLogin(coach: string, pin: string, opts?: { remember?: boolean }): Promise<CoachLogin> {
    await this.net();
    const r = DEMO_REVIEWERS.find((x) => x.key === coach);
    if (!r || r.pin !== String(pin).toLowerCase()) throw new ApiError(401, 'bad_pin', "That PIN isn't right for this coach.");
    const gymId = (await this.db()).gymId;
    const device: AuthSession = { token: randomId('device_'), role: 'device', gymId, expiresAt: Date.now() + 12 * 3600_000 };
    this.sessions.set(device.token, device);
    const { pin: _p, ...who } = r;
    const defaultPin = String(pin).toLowerCase() === r.first.toLowerCase().replace(/[^a-z]/g, '').slice(0, 4);
    let trust: string | undefined;
    let coachTrust: string | undefined;
    if (opts?.remember) {
      trust = randomId('dtrust_');
      this.trusts.set(trust, { kind: 'device' });
      coachTrust = randomId('ctrust_');
      this.trusts.set(coachTrust, { kind: 'coach', sub: r.key });
    }
    return {
      ...device, ...(trust ? { trust } : {}), ...(coachTrust ? { coachTrust } : {}),
      coach: { token: `demo-coach-${r.key}`, role: 'coach', gymId, expiresAt: Date.now() + 10 * 60_000 },
      personal: { token: `demo-reviewer-${r.key}`, expiresAt: Date.now() + 30 * 60_000, reviewer: who, defaultPin },
      defaultPin, suggestChange: this.suggestPinChange && defaultPin,
    };
  }
  async changeMyPin(body: { coach: string; currentPin: string; newPin: string; confirmPin: string }): Promise<{ ok: true; coach: string }> {
    await this.net();
    const r = DEMO_REVIEWERS.find((x) => x.key === body.coach);
    const next = String(body.newPin ?? '').toLowerCase();
    if (!/^[0-9]{4}$/.test(next)) throw new ApiError(400, 'bad_format', 'A PIN is exactly 4 numbers.');
    if (String(body.confirmPin ?? '').toLowerCase() !== next) throw new ApiError(400, 'mismatch', "The two new PINs don't match.");
    if (!r || r.pin !== String(body.currentPin).toLowerCase()) throw new ApiError(422, 'wrong_current', "Your current PIN wasn't right.");
    if (next === r.pin) throw new ApiError(400, 'same_as_now', 'The new PIN is the same as your current one.');
    if (isTrivialPin(next)) throw new ApiError(400, 'too_simple', 'That PIN is too easy to guess (like 1234 or 1111). Pick another.');
    if (DEMO_REVIEWERS.some((x) => x.key !== r.key && x.pin === next)) throw new ApiError(400, 'coach_clash', 'Another coach already uses that PIN. Pick a different one.');
    r.pin = next;
    return { ok: true, coach: r.key };
  }
  async coachTrusted(trust: string): Promise<ReviewerSession> {
    await this.net();
    const t = this.trusts.get(trust);
    const r = t?.kind === 'coach' ? DEMO_REVIEWERS.find((x) => x.key === t.sub) : undefined;
    if (!r) throw new ApiError(401, 'trust_invalid', 'Sign in on this phone again.');
    const { pin: _p, ...who } = r;
    const coach = { token: `demo-coach-${r.key}`, role: 'coach', gymId: 'demo', expiresAt: Date.now() + 10 * 60_000 } as AuthSession;
    return { token: `demo-reviewer-${r.key}`, expiresAt: Date.now() + 30 * 60_000, reviewer: who, coach };
  }
  async signOutDevice(tokens: { device?: string | null; coach?: string | null }): Promise<{ ok: true }> {
    if (tokens.device) this.trusts.delete(tokens.device);
    if (tokens.coach) this.trusts.delete(tokens.coach);
    return { ok: true };
  }
  /** v1.14.43 (CALAHR C), as the server: a signed-in Gabe / Renee opens Office with no second PIN. */
  async officeFromSession(personal: string): Promise<AuthSession> {
    await this.net();
    const st = await this.db();
    const key = /^demo-reviewer-([a-z_]+)/.exec(personal)?.[1];
    if (!key || !(key === 'gabe' || /^ren/.test(key))) throw new ApiError(401, 'session_needed', 'Enter your PIN to open Admin.');
    const session: AuthSession = { token: randomId('admin_'), role: 'admin', gymId: st.gymId, expiresAt: Date.now() + gymConfig.pinPolicy.unlockMinutes * 60_000 };
    this.sessions.set(session.token, session);
    return session;
  }

  async auth(pin: string, role: PinRole, opts?: { remember?: boolean; personal?: string | null }): Promise<AuthSession & { trust?: string }> {
    await this.net();
    const st = await this.db();
    const h = sha256Hex(PIN_SALT + pin);
    let granted: AuthSession['role'] | null = null;
    if (role === 'studio' && h === st.settings.studioPinHash) granted = 'device';
    if (role === 'coach' && h === st.settings.coachPinHash) granted = 'coach';
    if (role === 'admin' && h === st.settings.adminPinHash) granted = 'admin';
    // v1.14.35 (Gabe item 9), as the server: Admin only for Gabe and Renee (their own PIN, or the Admin PIN while signed in)
    const adminOk = (key: string) => key === 'gabe' || /^ren/.test(key);
    const mine = role === 'admin' && !granted ? DEMO_REVIEWERS.find((x) => x.pin === String(pin).toLowerCase()) : undefined;
    if (mine) {
      if (!adminOk(mine.key)) throw new ApiError(403, 'admin_limited', 'Admin is limited to Gabe and Renee.');
      granted = 'admin';
    }
    const signedIn = opts?.personal ? /^demo-reviewer-([a-z_]+)/.exec(opts.personal)?.[1] : undefined;
    if (role === 'admin' && granted === 'admin' && !mine && signedIn && !adminOk(signedIn)) throw new ApiError(403, 'admin_limited', 'Admin is limited to Gabe and Renee.');
    // Admin PIN also works wherever a Coach PIN is asked for (gym pinPolicy).
    if (role === 'coach' && !granted && gymConfig.pinPolicy.adminPinAlsoUnlocksCoach && h === st.settings.adminPinHash) granted = 'admin';
    // v1.14.27 (Gabe item 2): the Coach PIN dialog also takes a coach's own passcode (letters, case-insensitive), as the server.
    const own = role === 'coach' && !granted ? DEMO_REVIEWERS.find((x) => x.pin === String(pin).toLowerCase()) : undefined;
    if (own) granted = 'coach';
    if (!granted) throw new ApiError(401, 'bad_pin', 'That PIN is not right.');
    const minutes = granted === 'device' ? 12 * 60 : gymConfig.pinPolicy.unlockMinutes;
    const session: AuthSession = { token: randomId(`${granted}_`), role: granted, gymId: st.gymId, expiresAt: Date.now() + minutes * 60_000, ...(own ? { who: { key: own.key, first: own.first, title: own.title } } : {}) };
    this.sessions.set(session.token, session);
    if (granted === 'device' && opts?.remember) {
      const trust = randomId('trust_');
      this.trusts.set(trust, { kind: 'device' });
      return { ...session, trust };
    }
    return session;
  }

  private pinSettings(st: MockState): PinSettings {
    const staff = this.timeClockStaffIds(st).map(({ def, staffId }) => ({
      staffId,
      key: def.key,
      label: def.label,
      set: !!st.settings.staffPinHashes[staffId],
      updatedAt: st.settings.staffPinUpdatedAt?.[staffId] ?? null,
    }));
    return {
      length: gymConfig.pinPolicy.length,
      studio: { set: !!st.settings.studioPinHash, updatedAt: st.settings.studioPinUpdatedAt ?? null },
      coach: { set: !!st.settings.coachPinHash, updatedAt: st.settings.coachPinUpdatedAt },
      admin: { set: !!st.settings.adminPinHash, updatedAt: st.settings.adminPinUpdatedAt },
      staff,
    };
  }

  /** The config's timeClockStaff matched to Students records by name (Phase 2: by record id from config). */
  private timeClockStaffIds(st: MockState) {
    const norm = (n: string) => n.replace(/^\s*coach\s+/i, '').trim().toLowerCase();
    return gymConfig.timeTracking.timeClockStaff.map((def) => {
      const s = Object.values(st.students).find((x) => norm(x.fullName) === norm(def.name)) ?? null;
      return { def, student: s, staffId: s?.id ?? `staff-${def.key}` };
    });
  }

  /**
   * Admin sets / changes a personal clock-in PIN. Uniqueness (must differ from the studio,
   * Coach, Admin, and other staff PINs) is gated by pinPolicy.requireUniquePins so every
   * TEST code can be 1234 for now; turn that flag back on later.
   */
  async updateStaffPin(staffId: string, newPin: string, adminToken: string): Promise<PinSettings> {
    await this.net();
    this.session(adminToken, 'admin');
    const st = await this.db();
    const len = gymConfig.pinPolicy.length;
    if (!this.timeClockStaffIds(st).some((x) => x.staffId === staffId)) throw new ApiError(404, 'not_staff', 'That person is not on the time clock.');
    if (!new RegExp(`^\\d{${len}}$`).test(newPin)) throw new ApiError(422, 'bad_pin_format', `PINs are ${len} digits.`);
    const h = sha256Hex(PIN_SALT + newPin);
    if (gymConfig.pinPolicy.requireUniquePins) {
      const shared = [st.settings.studioPinHash, st.settings.coachPinHash, st.settings.adminPinHash];
      if (shared.includes(h)) throw new ApiError(422, 'pin_in_use', 'Use a PIN that isn’t the studio, Coach or Admin PIN.');
      const others = Object.entries(st.settings.staffPinHashes).filter(([id]) => id !== staffId).map(([, v]) => v);
      if (others.includes(h)) throw new ApiError(422, 'pin_in_use', 'Someone else already uses that PIN. Pick another.');
    }
    st.settings.staffPinHashes[staffId] = h;
    st.settings.staffPinUpdatedAt = { ...(st.settings.staffPinUpdatedAt ?? {}), [staffId]: new Date().toISOString() };
    this.persist();
    return this.pinSettings(st);
  }

  async getPinSettings(adminToken: string): Promise<PinSettings> {
    await this.net();
    this.session(adminToken, 'admin');
    return this.pinSettings(await this.db());
  }

  async updatePin(role: 'studio' | 'coach' | 'admin', newPin: string, adminToken: string): Promise<PinSettings> {
    await this.net();
    this.session(adminToken, 'admin');
    const st = await this.db();
    const len = gymConfig.pinPolicy.length;
    if (!new RegExp(`^\\d{${len}}$`).test(newPin)) throw new ApiError(422, 'bad_pin_format', `PINs are ${len} digits.`);
    const h = sha256Hex(PIN_SALT + newPin);
    if (gymConfig.pinPolicy.requireUniquePins) {
      const others: string[] = [];
      if (role !== 'studio') others.push(st.settings.studioPinHash);
      if (role !== 'coach') others.push(st.settings.coachPinHash);
      if (role !== 'admin') others.push(st.settings.adminPinHash);
      if (others.includes(h)) throw new ApiError(422, 'pin_in_use', 'Use a PIN that isn’t the studio, Coach or Admin PIN.');
      if (Object.values(st.settings.staffPinHashes).includes(h)) throw new ApiError(422, 'pin_in_use', 'That PIN is someone’s personal clock-in PIN. Pick another.');
    }
    const now = new Date().toISOString();
    if (role === 'studio') {
      st.settings.studioPinHash = h;
      st.settings.studioPinUpdatedAt = now;
    } else if (role === 'coach') {
      st.settings.coachPinHash = h;
      st.settings.coachPinUpdatedAt = now;
    } else {
      st.settings.adminPinHash = h;
      st.settings.adminPinUpdatedAt = now;
    }
    this.persist();
    return this.pinSettings(st);
  }

  // ---------- roster ----------

  async getRoster(date: string): Promise<RosterResponse> {
    await this.net();
    const st = await this.db(date);
    const rows = Object.values(st.attendance).filter((r) => r.date === date);
    const classIds = Array.from(new Set(rows.map((r) => r.classId)));
    const enrollments = this.noticeEnrollments(st);
    const classMap = this.noticeClasses(st);
    const classes = classIds
      .map((id) => {
        const c = st.classes[id];
        return {
          id,
          label: c?.label ?? 'Class',
          dayOfWeek: c?.dayOfWeek ?? null,
          ageGroup: c?.ageGroup ?? null,
          rosterChangeCount: computeRosterChanges(id, enrollments, classMap, date).length,
        };
      })
      .sort((a, b) => classTimeMinutes(a.label) - classTimeMinutes(b.label) || a.label.localeCompare(b.label));
    return { gymId: st.gymId, date, classes, rows: rows.map((r) => this.toRow(st, r)) };
  }

  async patchAttendance(id: string, patch: AttendancePatch, coachToken?: string): Promise<RosterRow> {
    await this.net();
    const st = await this.db();
    const r = this.row(st, id);
    this.assertTest(r.isTest, 'This roster row');
    this.failIfSimulated();
    // Same rule as PATCH /api/attendance/:id (Gemini H1, v1.14.43): a planned-date mark needs the coach session and is
    // allowed up to 31 days ahead. Only present/absent are plain marks; other fields keep their own rules.
    const today = todayInStudioTz();
    if ((patch.present !== undefined || patch.absent !== undefined) && r.date > today) {
      if (r.date > addDays(today, 31)) throw new ApiError(400, 'future_date', 'Attendance can be planned up to 31 days ahead. Nothing changed.');
      if (!coachToken) throw new ApiError(403, 'no_coach_session', 'A planned-date change needs the coach PIN.');
    }
    for (const k of Object.keys(patch)) {
      if ((NEVER_WRITE_FIELDS as readonly string[]).includes(k)) throw new ApiError(400, 'forbidden_field', `${k} is never written by the app.`);
      if (!PATCHABLE.includes(k as keyof AttendancePatch)) throw new ApiError(400, 'unknown_field', `${k} is not writable from the iPad.`);
    }
    if (patch.attendanceDetail !== undefined && !lookupDetail(patch.attendanceDetail)) throw new ApiError(422, 'unknown_option', 'Unknown attendance_detail option.');
    if (patch.recordCoachNote !== undefined && !isCannedCoachNote(patch.recordCoachNote)) {
      throw new ApiError(422, 'unknown_option', 'The iPad only writes existing canned coach-note options.');
    }
    if (patch.present !== undefined) r.present = patch.present; // present_yes_no
    if (patch.absent !== undefined) r.absent = patch.absent; // v1.5.1-dev proposed absent_yes_no (mock only)
    if (r.present) r.absent = false; // never both
    if (patch.attendanceDetail !== undefined) r.attendanceDetail = patch.attendanceDetail;
    if (patch.inClassCoachNotes !== undefined) r.inClassCoachNotes = patch.inClassCoachNotes;
    if (patch.notesAboutEnrollment !== undefined) r.notesAboutEnrollment = patch.notesAboutEnrollment;
    if (patch.recordCoachNote !== undefined) {
      r.recordCoachNote = patch.recordCoachNote;
      this.simulateCoachNoteAutomation(r.id, patch.recordCoachNote);
    }
    this.persist();
    return this.toRow(st, r);
  }

  /** v1.6.0: coach "Hide from roster" (mock): sets the hidden attendance_detail value only. */
  async hideAttendance(id: string, coachToken: string): Promise<RosterRow> {
    if (!coachToken) throw new ApiError(403, 'coach_required', 'Hiding a row needs the coach PIN.');
    return this.patchAttendance(id, { attendanceDetail: COACH_HIDE_DETAIL });
  }

  /** v1.14.19 (mock): the demo has no schedule; the app uses what it learns from the rosters it loads. */
  async getSchedule(): Promise<ScheduleResponse> {
    await this.net();
    return { weekdays: [], closures: [], complete: false };
  }
  /** v1.14 (mock): no studio calendar in the demo (the iPad's holiday list still applies). */
  async getClosures(_from: string, _to: string, _coachToken: string): Promise<ClosuresResponse> {
    await this.net();
    return { status: 'not_configured', closures: [] };
  }
  /** v1.14 (mock): made-up recent messages for the demo. */
  async getRecentMessages(_rowId: string, _coachToken: string): Promise<{ status: 'ok' | 'no_key' | 'failed'; messages: RecentMessage[] }> {
    await this.net();
    return { status: 'no_key', messages: [] };
  }
  /** v1.14 (mock): Ask AI answers from the demo row only (no model call). */
  async aiAsk(rowId: string, question: string, coachToken: string): Promise<{ answer: string }> {
    await this.net();
    if (!coachToken) throw new ApiError(403, 'no_coach_session', 'Needs the coach PIN.');
    const st = await this.db();
    const r = st.attendance[rowId];
    const s = r?.studentId ? st.students[r.studentId] : undefined;
    return { answer: `(Demo) ${s?.fullName ?? 'This student'}: no real records are read in the demo. You asked: "${question.slice(0, 80)}".` };
  }

  /** t292 (mock): the type-pill write is on in the demo (production: server flag MIMA_DETAIL_EDIT, off by default). */
  async getDetailEdit(): Promise<DetailEditStatus> {
    await this.net();
    return { enabled: true, options: [...DETAIL_EDIT_OPTIONS] };
  }

  /** t292 (mock): the same rules as POST /api/attendance/:id/detail. Only attendance_detail changes. */
  async setAttendanceDetail(id: string, detail: string, coachToken: string, personalToken: string): Promise<RosterRow> {
    if (!coachToken) throw new ApiError(403, 'no_coach_session', 'Needs the coach PIN.');
    if (!personalToken || !this.personalLabel(personalToken)) throw new ApiError(403, 'personal_pin_required', 'Changing the attendance type needs your personal coach PIN. Nothing changed.');
    if (!DETAIL_EDIT_OPTIONS.includes(detail)) throw new ApiError(400, 'field_not_allowed', 'That attendance type is not allowed here. Nothing changed.');
    const st = await this.db();
    const r = this.row(st, id);
    if (r.date > todayInStudioTz()) throw new ApiError(400, 'future_date', 'Planned rosters are view-only. Nothing changed.');
    if (r.studentId === PLACEHOLDER_STUDENT_ID) throw new ApiError(409, 'placeholder', 'This card is still a placeholder booking. Nothing changed.');
    if (r.attendanceDetail === COACH_HIDE_DETAIL) throw new ApiError(409, 'hidden', 'This row is hidden from the roster. Nothing changed.');
    return this.patchAttendance(id, { attendanceDetail: detail });
  }

  /** v1.7.0 (mock): coach picker search. */
  async coachSearchStudents(q: string, all: boolean, coachToken: string): Promise<CoachStudentPick[]> {
    if (!coachToken) throw new ApiError(403, 'coach_required', 'Needs the coach PIN.');
    const st = await this.db();
    const t = q.toLowerCase().trim();
    if (!t) return [];
    const today = todayInStudioTz();
    const parentIds = new Set(
      Object.values(st.enrollments)
        .filter((e) => /^parent enrollment$/i.test(e.status.trim()) && (!e.firstDayOfClass || e.firstDayOfClass <= today) && (!e.lastDayOfClass || e.lastDayOfClass >= today))
        .map((e) => e.studentId),
    );
    return Object.values(st.students)
      .filter((s) => s.fullName.toLowerCase().includes(t) && (all || s.enrolledYes || parentIds.has(s.id)))
      .sort((a, b) => a.fullName.localeCompare(b.fullName))
      .slice(0, 25)
      .map((s) => ({
        id: s.id,
        name: s.fullName,
        photo: s.photos.length ? this.photoUrl(s.photos[s.photos.length - 1]).url || null : null,
        active: s.enrolledYes || parentIds.has(s.id),
        ...(parentIds.has(s.id) ? { parentEnrollment: true } : {}),
      }));
  }

  /** v1.7.0 (mock): change student_linked only. */
  async changeStudent(id: string, studentId: string, coachToken: string): Promise<RosterRow> {
    if (!coachToken) throw new ApiError(403, 'coach_required', 'Needs the coach PIN.');
    const st = await this.db();
    const r = st.attendance[id];
    if (!r) throw new ApiError(404, 'not_found', 'Row not found.');
    if (!st.students[studentId]) throw new ApiError(400, 'not_a_student', 'Not a student record.');
    const dup = Object.values(st.attendance).find((x) => x.id !== id && x.studentId === studentId && x.classId === r.classId && x.date === r.date);
    if (dup) {
      const e = new ApiError(409, 'duplicate', 'That student already has a row for this class on this date.');
      e.row = this.toRow(st, dup);
      throw e;
    }
    r.studentId = studentId;
    this.persist();
    return this.toRow(st, r);
  }

  /** v1.7.0 (mock): walk-in = Make Up + Present, no enrollment. */
  async addWalkIn(req: WalkInRequest, coachToken: string): Promise<RosterRow> {
    if (!coachToken) throw new ApiError(403, 'coach_required', 'Needs the coach PIN.');
    const today = todayInStudioTz();
    if (req.date > today) throw new ApiError(400, 'future_date', 'Walk-ins can be added on today or a past date, not a future date.');
    const st = await this.db(req.date);
    const dup = Object.values(st.attendance).find((x) => x.studentId === req.studentId && x.classId === req.classId && x.date === req.date);
    if (dup) {
      const e = new ApiError(409, 'duplicate', 'That student already has a row for this class on this date.');
      e.row = this.toRow(st, dup);
      throw e;
    }
    const row = await this.addToRoster({ classId: req.classId, date: req.date, studentId: req.studentId, attendanceDetail: req.detail || 'Make Up', flagForAdminReview: false, clientRequestId: `walkin-${req.studentId}-${req.classId}-${req.date}` });
    const a = st.attendance[row.id];
    if (a) {
      a.enrollmentId = null;
      this.persist();
      return this.toRow(st, a);
    }
    return row;
  }

  /** v1.7.8: demo of POST /api/students/new (same checks as the proxy, in memory). */
  /** v1.11.3 (mock): the demo build has no placeholder student; the action stays off. */
  async getPlaceholderConvert(_rowId: string, coachToken: string): Promise<PlaceholderConvertInfo> {
    if (!coachToken) throw new ApiError(403, 'coach_required', 'Needs the coach PIN.');
    return { enabled: false };
  }

  /** t282u (mock): the demo build has no placeholder rows; nothing to suggest, and the relink stays off. */
  async getPlaceholderResolve(_rowId: string, coachToken: string): Promise<PlaceholderResolveInfo> {
    if (!coachToken) throw new ApiError(403, 'coach_required', 'Needs the coach PIN.');
    return { enabled: false, booked: '', bookedNames: [], guardianPhoneEnds: [], hasEmail: false, candidates: [] };
  }

  async resolvePlaceholder(_req: PlaceholderResolveRequest, coachToken: string): Promise<{ row: RosterRow; duplicateRowId: string | null }> {
    if (!coachToken) throw new ApiError(403, 'coach_required', 'Needs the coach PIN.');
    throw new ApiError(403, 'placeholder_resolve_off', 'Linking a booking to a student from the iPad is not turned on yet.');
  }

  async convertPlaceholder(_req: PlaceholderConvertRequest, coachToken: string): Promise<{ row: RosterRow; studentId: string }> {
    if (!coachToken) throw new ApiError(403, 'coach_required', 'Needs the coach PIN.');
    throw new ApiError(403, 'placeholder_convert_off', 'New student from a booking is not turned on yet.');
  }

  async addNewStudent(req: NewStudentAddRequest, coachToken: string): Promise<NewStudentResult> {
    if (!coachToken) throw new ApiError(403, 'coach_required', 'Needs the coach PIN.');
    if (req.date > todayInStudioTz()) throw new ApiError(400, 'future_date', 'Students can be added on today or a past date, not a future date.');
    const digits = req.guardianPhone.replace(/\D/g, '');
    if (!(digits.length === 10 || (digits.length === 11 && digits[0] === '1'))) throw new ApiError(400, 'bad_phone', 'A 10-digit guardian phone is required.');
    const g = req.guardianName.trim().split(/\s+/);
    const first = req.firstName.trim() || 'Child of';
    const last = req.firstName.trim() ? req.lastName.trim() || (g.length > 1 ? g.slice(1).join(' ') : '') : req.guardianName.trim();
    const fullName = `${first} ${last}`.trim();
    const st = await this.db(req.date);
    const same = Object.values(st.students).filter((s) => `${s.firstName ?? ''} ${s.lastName ?? ''}`.trim().toLowerCase() === fullName.toLowerCase());
    if (same.length && !req.confirmNew) {
      const e = new ApiError(409, 'possible_match', 'A student with that name is already in the database. Is this a different person?');
      e.matches = same.map((s) => ({ id: s.id, name: fullName, photo: null, active: false }));
      throw e;
    }
    const created = await this.createStudent({ firstName: first, lastName: last, fullName, provisionalLastName: !req.lastName.trim(), guardianName: req.guardianName, guardianPhone: req.guardianPhone, classId: req.classId, date: req.date, clientRequestId: `new-${fullName}-${req.classId}-${req.date}` });
    const row = await this.addToRoster({ classId: req.classId, date: req.date, studentId: created.studentId, attendanceDetail: req.detail || 'Make Up', flagForAdminReview: true, clientRequestId: `newrow-${created.studentId}-${req.classId}-${req.date}` });
    return { row, studentId: created.studentId, warnings: [] };
  }

  /** Mirrors when_record_coach_note_updated (wflDemoZceliMRCoQ). */
  private simulateCoachNoteAutomation(rowId: string, option: string) {
    setTimeout(() => {
      const st = this.state;
      const r = st?.attendance[rowId];
      if (!st || !r || r.recordCoachNote !== option) return;
      r.inClassCoachNotes = r.inClassCoachNotes ? `${option}\n---\n${r.inClassCoachNotes}` : `${option}\n---\n`;
      r.recordCoachNote = null;
      r.adminReviewStatus = ADMIN_TO_REVIEW;
      const s = r.studentId ? st.students[r.studentId] : undefined;
      if (s) {
        s.notesAboutStudent = `${s.notesAboutStudent}${s.notesAboutStudent ? '\n' : ''}${r.date}: ${option}`;
        if (option === 'Clear Admin Notes To Coach') s.adminNotesToCoach = null;
      }
      this.persist();
    }, COACH_NOTE_AUTOMATION_MS);
  }

  async unhideToMakeup(rowId: string, _coachToken: string): Promise<RosterRow> {
    await this.net();
    const st = await this.db();
    const r = this.row(st, rowId);
    if (isVisible(r)) throw new ApiError(409, 'not_hidden', 'That row is not hidden. Nothing changed.');
    r.attendanceDetail = 'Make Up';
    r.present = true;
    this.persist();
    return this.toRow(st, r);
  }

  async addToRoster(req: AddToRosterRequest): Promise<RosterRow> {
    await this.net();
    const st = await this.db(req.date);
    this.failIfSimulated();
    const prior = st.requests[req.clientRequestId];
    if (prior && st.attendance[prior]) return this.toRow(st, st.attendance[prior]);
    const student = st.students[req.studentId];
    if (!student) throw new ApiError(404, 'not_found', 'Student not found.');
    if (!st.classes[req.classId]) throw new ApiError(404, 'not_found', 'Class not found.');
    if (!lookupDetail(req.attendanceDetail)) throw new ApiError(422, 'unknown_option', 'Unknown attendance type.');
    this.assertTest(student.isTest, student.fullName);
    const dup = Object.values(st.attendance).find(
      (r) => r.studentId === req.studentId && r.classId === req.classId && r.date === req.date && isVisible(r),
    );
    if (dup) throw new ApiError(409, 'duplicate', `${student.fullName.replace(/^coach\s+/i, '')} is already on this roster.`);
    // Best judgment (1.1 open question): if they already have a HIDDEN row for this class and date
    // (e.g. Recently Withdrawn), reuse it: change its type, mark Present, flag for review. One row
    // per student, class and date, so counts and reports don't double up.
    const hidden = Object.values(st.attendance).find(
      (r) => r.studentId === req.studentId && r.classId === req.classId && r.date === req.date && !isVisible(r),
    );
    if (hidden) {
      hidden.attendanceDetail = req.attendanceDetail;
      hidden.present = true;
      if (req.flagForAdminReview) hidden.adminReviewStatus = ADMIN_TO_REVIEW;
      hidden.clientRequestId = req.clientRequestId;
      st.requests[req.clientRequestId] = hidden.id;
      this.persist();
      return this.toRow(st, hidden);
    }
    // enrollment_linked only if exactly one active enrollment matches student + class.
    const matches = Object.values(st.enrollments).filter(
      (e) => e.studentId === req.studentId && e.classId === req.classId && isStayingEnrollment({ ...e, studentName: '' }, req.date),
    );
    const enrollment = matches.length === 1 ? matches[0] : null;
    const id = this.nextId(st, 'att');
    st.attendance[id] = {
      id,
      isTest: true,
      date: req.date,
      classId: req.classId,
      studentId: req.studentId,
      studentNameText: student.fullName,
      attendanceDetail: req.attendanceDetail,
      present: true, // added AND marked Present (present_yes_no only)
      recordCoachNote: null,
      inClassCoachNotes: '',
      notesAboutEnrollment: '',
      adminReviewStatus: req.flagForAdminReview ? ADMIN_TO_REVIEW : null,
      enrollmentId: enrollment?.id ?? null,
      recordCreatedBy: 'iPad attendance (TEST)',
      pauseEndDate: null,
      clientRequestId: req.clientRequestId,
    };
    st.requests[req.clientRequestId] = id;
    this.persist();
    return this.toRow(st, st.attendance[id]);
  }

  async createStudent(req: NewStudentRequest): Promise<NewStudentResponse> {
    await this.net();
    const st = await this.db();
    this.failIfSimulated();
    if (!req.guardianPhone.trim()) throw new ApiError(422, 'guardian_phone_required', 'Guardian phone is required.');
    const prior = st.requests[req.clientRequestId];
    if (prior && st.students[prior]) return { studentId: prior, guardianId: st.students[prior].guardians[0]?.guardianId ?? null };
    const id = this.nextId(st, 'stu');
    const cls = st.classes[req.classId];
    const line =
      `${req.date}: Added from iPad attendance, ${cls?.label ?? 'class'}, ${req.date}, needs admin review.` +
      (req.provisionalLastName ? ' Last name is provisional (from guardian).' : '');
    const student: MockStudent = {
      id,
      firstName: req.firstName,
      lastName: req.lastName,
      fullName: req.fullName,
      soundsLike: null,
      prefers: null,
      photos: [],
      rank: null,
      enrolledYes: false,
      age: null,
      studentDetails: null,
      adminNotesToCoach: null,
      notesAboutStudent: line,
      guardians: [],
      historicalPresent: 0,
      lastClassYear: null,
      presents60AnyClass: 0,
      knownRole: null,
      isTest: true,
    };
    st.students[id] = student;
    const guardianId = this.nextId(st, 'gdn');
    const words = req.guardianName.trim().split(/\s+/);
    st.guardians[guardianId] = { id: guardianId, firstName: words[0] ?? '', lastName: words.slice(1).join(' '), phone: req.guardianPhone.trim() };
    student.guardians.push({ guardianId, relationship: 'Guardian' }); // linked as guardian_1
    st.requests[req.clientRequestId] = id;
    this.persist();
    return { studentId: id, guardianId };
  }

  private startedAttending(st: MockState, studentId: string): string | null {
    const firsts = Object.values(st.enrollments)
      .filter((e) => e.studentId === studentId && e.firstDayOfClass)
      .map((e) => e.firstDayOfClass as string)
      .sort();
    if (firsts.length) return firsts[0];
    const dates = Object.values(st.attendance).filter((r) => r.studentId === studentId).map((r) => r.date).sort();
    return dates[0] ?? null;
  }

  private totalApprox(st: MockState, s: MockStudent): number {
    return s.historicalPresent + Object.values(st.attendance).filter((r) => r.studentId === s.id && r.present).length;
  }

  async getStudentFacing(attendanceId: string): Promise<StudentFacing> {
    await this.net();
    const st = await this.db();
    const r = this.row(st, attendanceId);
    const s = r.studentId ? st.students[r.studentId] : undefined;
    const { enrollments, overall } = s
      ? this.studentAttendance(st, s.id)
      : { enrollments: [] as StudentEnrollment[], overall: { percent: 0, attended: 0, possible: 0, makeups: 0, since: null } };
    return {
      row: this.toRow(st, r),
      startedAttending: s ? this.startedAttending(st, s.id) : null,
      totalClassesApprox: s ? this.totalApprox(st, s) : null,
      presents60AnyClass: s?.presents60AnyClass ?? 0,
      enrollments,
      overallAttendance: overall,
      attendanceHistory: s ? this.demoHistory(st, s.id, enrollments, overall) : null,
      // v1.12.0: parents' names + relationship only (no phones) in the Students' View.
      guardians: (s?.guardians ?? []).map((g, i) => {
        const gd = st.guardians[g.guardianId];
        return { id: gd?.id ?? `guardian-${i + 1}`, name: gd ? `${gd.firstName} ${gd.lastName}`.trim() : 'Guardian', relationship: g.relationship || null, phone: null };
      }),
    };
  }

  /** v1.14.4 demo: the full history (the demo already has every row, so it is the same as in getStudentFacing). */
  async getAttendanceHistory(attendanceId: string) {
    return (await this.getStudentFacing(attendanceId)).attendanceHistory ?? null;
  }

  /** v1.8.0 demo: renew the coach session. */
  async refreshCoachSession(coachToken: string): Promise<AuthSession> {
    if (!coachToken) throw new ApiError(403, 'no_coach_session', 'Needs the coach PIN.');
    const r = coachToken.startsWith('demo-coach-') ? DEMO_REVIEWERS.find((x) => x.key === coachToken.slice('demo-coach-'.length)) : null;
    const reviewer = r ? (({ pin: _p, ...who }) => ({ token: `demo-reviewer-${r.key}`, expiresAt: Date.now() + 30 * 60_000, reviewer: who }))(r) : undefined;
    return { token: coachToken, role: 'coach', gymId: 'demo', expiresAt: Date.now() + 10 * 60_000, ...(reviewer ? { reviewer } : {}) } as AuthSession;
  }

  /** v1.8.0 demo: guardians from the mock student record. */
  async getGuardians(attendanceId: string, coachToken: string): Promise<GuardiansInfo> {
    if (!coachToken) throw new ApiError(403, 'no_coach_session', 'Needs the coach PIN.');
    const st = await this.db(todayInStudioTz());
    const row = Object.values(st.attendance).find((r) => r.id === attendanceId);
    const stu = row?.studentId ? st.students[row.studentId] : null;
    const gs = (stu as unknown as { guardians?: { name?: string; phone?: string }[] } | null)?.guardians ?? [];
    return { guardians: gs.map((g) => ({ name: g.name || 'Guardian', phone: g.phone ?? null })), pronoun: null };
  }

  /** v1.8.5 demo: guardians from the mock data; no Quo in the demo build. */
  async checkAbsences(rowIds: string[], coachToken: string): Promise<AbsenceCheckResult[]> {
    const out: AbsenceCheckResult[] = [];
    const st = await this.db();
    for (const id of rowIds) {
      const g = await this.getGuardians(id, coachToken).catch(() => ({ guardians: [], pronoun: null }));
      // v1.14 (A1/A4/A5): the first guardian is the primary; a make-up booked later for the same student means no text.
      const r = st.attendance[id];
      const later = r
        ? Object.values(st.attendance)
            .filter((a) => a.studentId === r.studentId && a.date > r.date && isMakeupDetail(a.attendanceDetail))
            .sort((a, b) => a.date.localeCompare(b.date))[0]
        : undefined;
      out.push({
        rowId: id,
        guardians: g.guardians.map((x, i) => ({ ...x, primary: i === 0 })),
        primaryOnFile: g.guardians.length > 0,
        pronoun: g.pronoun,
        quo: 'no_key',
        known: null,
        textedToday: false,
        weekdays: r ? [new Date(`${r.date}T00:00:00Z`).getUTCDay()] : [],
        makeup: later ? { date: later.date, classLabel: st.classes[later.classId]?.label ?? 'class' } : null,
        family: null,
        enrollmentStatus: null,
        recent: [],
      });
    }
    return out;
  }
  /** v1.8.4 demo: no live Square prices in the demo build. */
  async getStorePrices(): Promise<{ live: boolean; prices: Record<string, number> }> {
    return { live: false, prices: {} };
  }
  /** v1.8.3 demo: no Quo sending in the demo build (drafts only). */
  async getSmsStatus(): Promise<SmsStatus> {
    return { enabled: false, testOnly: true };
  }
  async sendSms(): Promise<SmsSendResult> {
    throw new ApiError(503, 'sms_off', "Sending isn't set up in the demo build. Nothing was sent.");
  }

  /** v1.9.0 demo: review sign-in works with demo PINs (Gabe 1111, Milo 2222, Thea 3333); sending stays off. */
  async getReviewers(): Promise<ReviewersInfo> {
    return { reviewers: DEMO_REVIEWERS.map(({ pin: _p, ...r }) => r), smsEnabled: false, testOnly: true };
  }
  async reviewerAuth(reviewer: string, pin: string, opts?: { phone?: boolean; remember?: boolean; clockAction?: 'in' | 'out' | 'identify' }): Promise<ReviewerSession> {
    const r = DEMO_REVIEWERS.find((x) => x.key === reviewer);
    if (!r || r.pin !== pin) throw new ApiError(401, 'bad_pin', 'That PIN is not right.');
    const { pin: _p, ...who } = r;
    // v1.14.2 (Gabe t314u): a phone sign-in also opens Coach mode as that coach.
    const coach = opts?.phone ? ({ token: `demo-coach-${r.key}`, role: 'coach', gymId: 'demo', expiresAt: Date.now() + 10 * 60_000 } as AuthSession) : undefined;
    let coachTrust: string | undefined;
    if (coach && opts?.remember) {
      coachTrust = randomId('ctrust_');
      this.trusts.set(coachTrust, { kind: 'coach', sub: r.key });
    }
    return { token: `demo-reviewer-${r.key}`, expiresAt: Date.now() + 30 * 60_000, reviewer: who, ...(coach ? { coach } : {}), ...(coachTrust ? { coachTrust } : {}) };
  }
  async reviewSend(): Promise<ReviewSendResult> {
    throw new ApiError(503, 'sms_off', "Sending isn't set up in the demo build. Nothing was sent.");
  }
  async getReviewLog(): Promise<ReviewAuditEntry[]> {
    return [];
  }

  /** v1.9.0 demo: Office mode with made-up prospects; needs the demo Admin PIN session. */
  async getOfficeStatus(coachToken?: string): Promise<OfficeStatus> {
    const s = coachToken ? this.sessions.get(coachToken) : undefined;
    return { enabled: true, purchases: this.purchases, adminApp: this.adminApp, adminHub: this.adminHub, actionItems: true, actionItemsWrites: this.actionItemsWrites, actionItemsQuo: this.actionItemsQuo, admin: !!s && s.role === 'admin' && s.expiresAt > Date.now(), adminPinSet: true, writes: this.officeWrites, retention: true, lostFound: true, memberships: true, home: true, walkIns: true, print: true, signin: true, belts: true, promotions: true, promotionWrites: true, sotm: true, sotmWrites: false };
  }
  /** v1.14.40: purchasing is on in the demo (as on TEST); tests switch it off. */
  purchases = true;
  /** v1.15 hook demo: the Admin / View enrollments flag, OFF like the sites (tests switch it on). */
  async readAdminDemo(path: string, personalToken?: string): Promise<{ status: number; data?: unknown }> {
    const coaches = DEMO_REVIEWERS.filter(({ key }) => key === 'gabe').map(({ key, first }) => ({ key, first }));
    const authorized = coaches.some(({ key }) => personalToken === `demo-reviewer-${key}`);
    if (path === 'access') return { status: 200, data: { authorized, coaches } };
    if (!authorized) return { status: 403 };
    const data = readAdminFixtures(path, await this.db());
    return data === undefined ? { status: 404 } : { status: 200, data };
  }

  adminApp = false;
  /** v1.9.1 demo (P2): Office writes are OFF in the demo too (tests switch them on). The "Airtable" is this log. */
  officeWrites = false;
  readonly officeLog: OfficeLogEntry[] = [];
  readonly officeStudentFields = new Map<string, Record<string, unknown>>();
  async officeAction(studentId: string, input: OfficeActionInput, adminToken: string): Promise<OfficeActionResult> {
    await this.net();
    const s = this.sessions.get(adminToken);
    if (!s || s.role !== 'admin' || s.expiresAt < Date.now()) throw new ApiError(403, 'no_admin_session', 'Admin settings need the Admin PIN.');
    if (!this.officeWrites) throw new ApiError(403, 'office_writes_off', 'Admin writes are off.');
    const dup = this.officeLog.find((e) => e.requestId === input.requestId && e.result === 'applied');
    if (dup) return { ok: true, duplicate: true, entry: dup };
    const before = { ...(this.officeStudentFields.get(studentId) ?? {}) };
    const after: Record<string, unknown> = { last_action_taken_on: new Date().toISOString() };
    if (input.recordAction) after.record_action = input.recordAction;
    if (input.note) after.note = `${typeof before.note === 'string' ? `${before.note}\n` : ''}${input.note}`;
    if (input.actionNeeded !== undefined) after.action_needed = input.actionNeeded || null;
    if (input.actionNeededBy !== undefined) after.action_needed_by = input.actionNeededBy || null;
    this.officeStudentFields.set(studentId, { ...before, ...after });
    const entry: OfficeLogEntry = { id: `ol_demo${this.officeLog.length + 1}`, at: new Date().toISOString(), requestId: input.requestId, studentId, by: input.by ?? null, before, after, result: 'applied' };
    this.officeLog.push(entry);
    return { ok: true, entry };
  }
  async officeUndo(logId: string, adminToken: string): Promise<OfficeActionResult> {
    const s = this.sessions.get(adminToken);
    if (!s || s.role !== 'admin') throw new ApiError(403, 'no_admin_session', 'Admin settings need the Admin PIN.');
    const e = this.officeLog.find((x) => x.id === logId);
    if (!e) throw new ApiError(404, 'not_found', 'No such write.');
    if (!e.undoneAt) {
      this.officeStudentFields.set(e.studentId, { ...e.before });
      e.undoneAt = new Date().toISOString();
    }
    return { ok: true, entry: e };
  }
  /** v1.9.4 demo: made-up memberships (READ only); needs the demo Admin PIN session. */
  async getOfficeMemberships(adminToken: string): Promise<OfficeMemberships> {
    await this.net();
    const s = this.sessions.get(adminToken);
    if (!s || s.role !== 'admin' || s.expiresAt < Date.now()) throw new ApiError(403, 'no_admin_session', 'Admin settings need the Admin PIN.');
    return structuredClone(demoMemberships());
  }
  /** v1.10.10 demo (Gabe t259u): Office > Passwords & PINs on this iPad's mock settings (made-up PINs only). */
  private adminPinAudit: AdminPinsStatus['audit'] = [];
  private adminPinStatus(st: MockState): AdminPinsStatus {
    const at = (v: string | null | undefined) => (v ? Date.parse(v) || null : null);
    const info = (target: AdminPinTarget, label: string, hash: string | null | undefined, changed: string | null | undefined, min: number) => ({
      target,
      label,
      set: !!hash,
      source: (changed ? 'app' : hash ? 'setup' : 'none') as 'app' | 'setup' | 'none',
      changedAt: at(changed),
      rules: { min, max: 8 },
    });
    return {
      enabled: true,
      pins: [
        info('studio', 'Studio passcode (iPad unlock)', st.settings.studioPinHash, st.settings.studioPinUpdatedAt, 4),
        info('coach', 'Coach PIN', st.settings.coachPinHash, st.settings.coachPinUpdatedAt, 4),
        info('admin', 'Admin PIN (head coach)', st.settings.adminPinHash, st.settings.adminPinUpdatedAt, 6),
      ],
      audit: [...this.adminPinAudit].reverse().slice(0, 20),
    };
  }
  // ---------- v1.12.x demo: coach notes, coach PINs, feedback, purchases (in memory; nothing leaves the browser) ----------
  private readonly demoNotes = new Map<string, { row: string; student: string }>();
  private readonly demoCoachPins: CoachPinsStatus = { enabled: true, pinLength: 4, titles: ['Head Coach', 'Coach', 'Assistant Coach', 'Assistant', 'Office'], coaches: [], disabled: [] };
  readonly demoFeedback: (FeedbackInput & { id: string; at: string; by: string })[] = [];
  readonly demoSales: SaleRecord[] = [];
  private personalLabel(token?: string | null): string | null {
    const key = token && token.startsWith('demo-reviewer-') ? token.slice('demo-reviewer-'.length) : null;
    const r = key ? DEMO_REVIEWERS.find((x) => x.key === key) : null;
    return r ? r.label : null;
  }
  async getCoachNotes(rowId: string): Promise<CoachNotes> {
    await this.net();
    const n = this.demoNotes.get(rowId) ?? { row: '', student: '' };
    return { rowNotes: n.row, studentNotes: n.student, studentId: 'recDemopPkZcOSjMI', adminNotes: null, writable: true };
  }
  async addCoachNote(rowId: string, input: { scope: NoteScope; text: string; requestId: string }, _coachToken: string, personalToken?: string | null): Promise<CoachNoteResult> {
    await this.net();
    const who = this.personalLabel(personalToken) ?? 'Coach';
    const n = this.demoNotes.get(rowId) ?? { row: '', student: '' };
    const d = new Date();
    const entry = `[${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear()).slice(-2)} · ${who}] ${input.text.trim()}`;
    const old = n[input.scope === 'student' ? 'student' : 'row'];
    const notes = old ? `${entry}\n---\n${old}` : entry;
    this.demoNotes.set(rowId, { ...n, [input.scope === 'student' ? 'student' : 'row']: notes });
    return { ok: true, scope: input.scope, entry, notes, by: who, personal: who !== 'Coach' };
  }
  // ---------- v1.13.0 demo: coach clock-in / My hours (in memory, made-up names and rates; nothing leaves the browser) ----------
  private demoPay: { rates: Record<string, { standardCents: number; eventsCents: number | null }>; map: Record<string, string>; shifts: Record<string, PayrollShift[]> } | null = null;
  private payDemo() {
    if (this.demoPay) return this.demoPay;
    const mk = (id: string, day: string, from: string, to: string | null, payType: PayType, rateCents: number): PayrollShift => {
      const inAt = new Date(`${day}T${from}:00-10:00`).toISOString();
      const outAt = to ? new Date(`${day}T${to}:00-10:00`).toISOString() : null;
      return { id, inAt, outAt, payType, status: outAt ? 'done' : 'needs_fix', source: 'clock', minutes: 0, roundedMinutes: 0, hours: 0, rateCents, payCents: 0, counted: false, edited: false };
    };
    this.demoPay = {
      rates: { 'Sam Sample': { standardCents: 2000, eventsCents: 1500 }, 'Riley Rivera': { standardCents: 2200, eventsCents: null }, Other: { standardCents: 2000, eventsCents: null } },
      map: { sam: 'Sam Sample' },
      shifts: {
        sam: [
          mk('s1', '2026-11-02', '15:02', '17:58', 'Standard', 2000),
          mk('s2', '2026-11-04', '15:00', '18:07', 'Standard', 2000),
          mk('s3', '2026-11-13', '18:00', '20:31', 'Standard', 2000),
          mk('s4', '2026-11-14', '09:00', '12:00', 'Event', 1500),
          mk('s5', '2026-11-16', '15:05', null, 'Standard', 2000),
          mk('s6', '2026-10-15', '15:00', '18:00', 'Standard', 2000),
          mk('s7', '2026-10-01', '15:00', '17:30', 'Standard', 2000),
          mk('s8', '2026-09-29', '15:00', '17:00', 'Standard', 2000),
        ],
      },
    };
    return this.demoPay;
  }
  private payView(s: PayrollShift, nowMs: number): PayrollShift {
    const a = Date.parse(s.inAt);
    const b = s.outAt ? Date.parse(s.outAt) : null;
    const open = b === null;
    const needsFix = open && nowMs - a > 14 * 3600_000;
    const minutes = Math.round(((b ?? Math.min(nowMs, a + 16 * 3600_000)) - a) / 60_000);
    const status = open ? (needsFix ? 'needs_fix' : 'open') : 'done';
    const counted = status === 'done';
    // v1.14.2 (Gabe t312u): nearest 5 minutes; a counted shift under 15 minutes is paid as 15 (same as the server).
    const near = Math.round(minutes / 5) * 5;
    const rounded = counted ? Math.max(15, near) : near;
    return { ...s, status, minutes, roundedMinutes: rounded, hours: Math.round((rounded / 60) * 100) / 100, counted, payCents: counted && s.rateCents != null ? Math.round((rounded * s.rateCents) / 60) : 0, minimumApplied: counted && near < 15 };
  }
  private payCoach(token: string) {
    const key = token.startsWith('demo-reviewer-') ? token.slice('demo-reviewer-'.length) : '';
    const r = DEMO_REVIEWERS.find((x) => x.key === key);
    if (!r) throw new ApiError(403, 'personal_pin_required', 'Clock-in and My hours need your personal coach PIN.');
    return r;
  }
  private payMe(key: string, first: string, month: string | null): PayrollMe {
    const d = this.payDemo();
    const nowMs = Date.now();
    const mon = month ?? '2026-11';
    const name = d.map[key];
    const views = (d.shifts[key] ?? []).filter((s) => s.inAt.slice(0, 7) === mon).map((s) => this.payView(s, nowMs)).sort((a, b) => (a.inAt < b.inAt ? 1 : -1));
    const counted = views.filter((v) => v.counted);
    const mins = counted.reduce((a, v) => a + v.roundedMinutes, 0);
    const open = views.find((v) => v.status === 'open') ?? null;
    return {
      enabled: true, month: mon, months: ['2026-11', '2026-10'], roundMinutes: 5, minShiftMinutes: 15, tz: 'Pacific/Honolulu', me: { key, label: first, mapped: !!name },
      rate: name ? d.rates[name] : null, open, shifts: views,
      totals: { roundedMinutes: mins, hours: Math.round((mins / 60) * 100) / 100, payCents: counted.reduce((a, v) => a + v.payCents, 0), shifts: counted.length },
    };
  }
  async getNotifications(_mine: boolean, _coachToken: string, _personalToken?: string): Promise<{ items: CoachNotification[] }> { return { items: [] }; }
  async getPayrollMe(month: string | null, personalToken: string): Promise<PayrollMe> {
    await this.net();
    const r = this.payCoach(personalToken);
    // v1.14.120: the mock build shows the contractor Statement tab (MIMA_CONTRACTOR_APP is TEST-on).
    return { ...this.payMe(r.key, r.first, month), contractorApp: true };
  }
  // v1.14.121 (MIMA_CONTRACTOR_APP): paperwork checklist, kept in memory (made-up; mirrors server/contractorPaperwork.mjs).
  private paperwork = new Map<string, PaperworkDone>();
  private static readonly PAPERWORK_ITEMS = [
    { key: 'w9', label: 'W-9 signed and given to Gabe', help: "IRS form W-9. Hand it to Gabe or email it to him. Don't upload or type it here.", link: 'https://www.irs.gov/pub/irs-pdf/fw9.pdf' },
    { key: 'ge_license', label: 'Hawaii GE tax license', help: 'As an independent contractor you file your own GE and income taxes.', link: 'https://tax.hawaii.gov/geninfo/get/' },
    { key: 'payment', label: 'Told Gabe how you want to be paid', help: 'Tell Gabe in person. Never type bank details here.', link: null },
    { key: 'conduct', label: 'Release form / code of conduct signed', help: 'Gabe is updating this form; he will give it to you.', link: null },
  ];
  async getContractorPaperwork(personalToken: string): Promise<ContractorPaperwork> {
    await this.net();
    const r = this.payCoach(personalToken);
    return { items: MockProxyAdapter.PAPERWORK_ITEMS, mine: { ...(this.paperwork.get(r.key) ?? {}) } };
  }
  async markContractorPaperwork(input: { item: string; done: boolean }, personalToken: string): Promise<ContractorPaperwork> {
    await this.net();
    const r = this.payCoach(personalToken);
    if (!MockProxyAdapter.PAPERWORK_ITEMS.some((i) => i.key === input.item)) throw new ApiError(400, 'bad_request', 'Pick one item and done true or false.');
    const cur = { ...(this.paperwork.get(r.key) ?? {}) };
    if (input.done) cur[input.item] = { done: true, at: todayInStudioTz(), by: r.first };
    else delete cur[input.item];
    this.paperwork.set(r.key, cur);
    return { items: MockProxyAdapter.PAPERWORK_ITEMS, mine: cur };
  }
  async getContractorPaperworkAll(adminToken: string): Promise<ContractorPaperworkAll> {
    await this.net();
    void adminToken;
    return { items: MockProxyAdapter.PAPERWORK_ITEMS, people: DEMO_REVIEWERS.map((r) => { const done = this.paperwork.get(r.key) ?? {}; return { key: r.key, label: r.first, done, missing: MockProxyAdapter.PAPERWORK_ITEMS.filter((i) => !done[i.key]).map((i) => i.key) }; }) };
  }
  // v1.14.126 (MIMA_CONTRACTOR_APP): time-off notes, in memory (made-up; mirrors server/contractorTimeOff.mjs).
  private timeOff = new Map<string, TimeOffNote[]>();
  async getTimeOff(personalToken: string): Promise<{ items: TimeOffNote[] }> {
    await this.net();
    const r = this.payCoach(personalToken);
    return { items: [...(this.timeOff.get(r.key) ?? [])].sort((a, b) => b.from.localeCompare(a.from)) };
  }
  async writeTimeOff(input: { from: string; to: string; note?: string } | { id: string; withdraw: true }, personalToken: string): Promise<{ items: TimeOffNote[] }> {
    await this.net();
    const r = this.payCoach(personalToken);
    const list = [...(this.timeOff.get(r.key) ?? [])];
    if ('withdraw' in input) {
      const it = list.find((x) => x.id === input.id);
      if (!it) throw new ApiError(404, 'not_found', 'That note is gone.');
      it.withdrawnAt ??= new Date().toISOString();
    } else {
      if (!input.from || !input.to || input.to < input.from || input.from < todayInStudioTz()) throw new ApiError(400, 'bad_dates', 'Pick a first and last day, today or later (up to 120 days long).');
      list.push({ id: `to_${Math.random().toString(36).slice(2, 12)}`, from: input.from, to: input.to, note: (input.note ?? '').slice(0, 200), at: new Date().toISOString(), withdrawnAt: null });
    }
    this.timeOff.set(r.key, list);
    return this.getTimeOff(personalToken);
  }
  async getTimeOffAll(adminToken: string): Promise<TimeOffAll> {
    await this.net();
    void adminToken;
    const t = todayInStudioTz();
    return { items: DEMO_REVIEWERS.flatMap((r) => (this.timeOff.get(r.key) ?? []).filter((x) => !x.withdrawnAt && x.to >= t).map((x) => ({ ...x, coachKey: r.key, label: r.first }))).sort((a, b) => a.from.localeCompare(b.from)) };
  }
  async getContractorPayHistory(year: number | null, personalToken: string): Promise<ContractorPayHistory> {
    await this.net();
    const r = this.payCoach(personalToken);
    const d = this.payDemo();
    const tz = 'Pacific/Honolulu';
    const currentYear = 2026;
    const currentMonth = 11;
    const availableYears = [currentYear, currentYear - 1];
    if (year != null && !availableYears.includes(year)) throw new ApiError(400, 'bad_query', 'Choose a recent year.');
    const monthKeys: string[] = [];
    if (year == null) {
      for (let i = 0; i < 12; i++) {
        const dt = new Date(Date.UTC(currentYear, currentMonth - 1 - i, 1));
        monthKeys.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
      }
    } else {
      const last = year === currentYear ? currentMonth : 12;
      for (let m = last; m >= 1; m--) monthKeys.push(`${year}-${String(m).padStart(2, '0')}`);
    }
    const nowMs = Date.now();
    const allCoachViews = (d.shifts[r.key] ?? []).map((s) => this.payView(s, nowMs));
    const summarize = (views: PayrollShift[]): ContractorPayHistorySummary => {
      let roundedMinutes = 0, payCents = 0, shifts = 0, standardMinutes = 0, standardPayCents = 0, eventMinutes = 0, eventPayCents = 0, notCounted = 0;
      for (const v of views) {
        if (v.status === 'voided') continue;
        if (v.counted) {
          shifts++;
          roundedMinutes += v.roundedMinutes;
          payCents += v.payCents;
          if (v.payType === 'Event') { eventMinutes += v.roundedMinutes; eventPayCents += v.payCents; }
          else { standardMinutes += v.roundedMinutes; standardPayCents += v.payCents; }
        } else notCounted++;
      }
      return { roundedMinutes, hours: Math.round((roundedMinutes / 60) * 100) / 100, payCents, shifts, standardMinutes, standardPayCents, eventMinutes, eventPayCents, notCounted };
    };
    const byMonth = monthKeys.map((month) => ({
      month,
      views: allCoachViews.filter((v) => dateInTz(Date.parse(v.inAt), tz).slice(0, 7) === month),
    }));
    const months = byMonth.map((m) => ({ month: m.month, ...summarize(m.views) }));
    const newestMonth = monthKeys[0] ?? '';
    const oldestMonth = monthKeys[monthKeys.length - 1] ?? '';
    const weekMap = new Map<string, { start: string; end: string; views: PayrollShift[] }>();
    const loadedViews: PayrollShift[] = [];
    for (const m of byMonth) {
      for (const v of m.views) {
        if (v.status === 'voided') continue;
        loadedViews.push(v);
        const day = dateInTz(Date.parse(v.inAt), tz);
        const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
        const start = addDays(day, -dow);
        const end = addDays(start, 6);
        const w = weekMap.get(start) ?? { start, end, views: [] };
        w.views.push(v);
        weekMap.set(start, w);
      }
    }
    const weeks = [...weekMap.values()]
      .sort((a, b) => b.start.localeCompare(a.start))
      .map((w) => ({
        start: w.start,
        end: w.end,
        partial: (oldestMonth !== '' && w.start.slice(0, 7) < oldestMonth) || (newestMonth !== '' && w.end.slice(0, 7) > newestMonth),
        ...summarize(w.views),
      }));
    const totals = summarize(loadedViews);
    const ytd = year === null || year === currentYear
      ? { year: currentYear, ...summarize(byMonth.filter((m) => m.month.startsWith(`${currentYear}-`)).flatMap((m) => m.views)) }
      : null;
    const name = d.map[r.key];
    return {
      tz, roundMinutes: 5, minShiftMinutes: 15, currentYear, availableYears, year, months, weeks, totals, ytd,
      me: { key: r.key, label: r.first, mapped: !!name },
      rate: name ? d.rates[name] : null,
    };
  }
  async getContractorClasses(personalToken: string): Promise<ContractorClasses> {
    await this.net();
    const r = this.payCoach(personalToken);
    const tz = 'Pacific/Honolulu';
    const today = todayInStudioTz();
    const days = 28;
    const svgAvatar = (bg: string, label: string) =>
      `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" rx="20" fill="${bg}"/><circle cx="64" cy="48" r="24" fill="#ffffff" fill-opacity="0.28"/><path d="M24 114c6-24 22-36 40-36s34 12 40 36" fill="#ffffff" fill-opacity="0.28"/><text x="64" y="72" text-anchor="middle" font-family="system-ui,sans-serif" font-size="36" font-weight="700" fill="#ffffff">${label}</text></svg>`)}`;
    const profiles: Record<string, { name: string; rank: string; startedOn: string; bg: string; initials: string; weekly: ContractorWeeklyClass[] }> = {
      sam: {
        name: 'Sam Rivera',
        rank: 'Purple Belt - 2 Stripes',
        startedOn: '2024-03-10',
        bg: '#1f4e79',
        initials: 'SR',
        weekly: [
          { classId: 'cls-mon-400', label: 'Mon 4:00pm Samurai Squad', day: 'Monday', weekday: 1, timeMinutes: 960, timeText: '4:00 PM', durationMinutes: 55, role: 'Coach', status: 'Coach', firstDay: '2024-03-10', lastDay: null, pauseStarts: null, pauseEnds: null },
          { classId: 'cls-wed-310', label: 'Wed 3:10pm Mini Ninjas', day: 'Wednesday', weekday: 3, timeMinutes: 910, timeText: '3:10 PM', durationMinutes: 45, role: 'Coach', status: 'Coach', firstDay: '2024-03-10', lastDay: null, pauseStarts: null, pauseEnds: null },
          { classId: 'cls-wed-400', label: 'Wed 4:00pm Samurai Squad', day: 'Wednesday', weekday: 3, timeMinutes: 960, timeText: '4:00 PM', durationMinutes: 55, role: 'Coach', status: 'Coach', firstDay: '2024-03-10', lastDay: null, pauseStarts: null, pauseEnds: null },
          { classId: 'cls-fri-400', label: 'Fri 4:00pm Samurai Squad', day: 'Friday', weekday: 5, timeMinutes: 960, timeText: '4:00 PM', durationMinutes: 55, role: 'Assistant', status: 'Assistant', firstDay: '2024-09-01', lastDay: null, pauseStarts: null, pauseEnds: null },
        ],
      },
      milo: {
        name: 'Milo Hartwell',
        rank: 'Brown Belt - 1 Stripe',
        startedOn: '2023-06-01',
        bg: '#2c5e4a',
        initials: 'ES',
        weekly: [
          { classId: 'cls-tue-310', label: 'Tue 3:10pm Mini Ninjas', day: 'Tuesday', weekday: 2, timeMinutes: 910, timeText: '3:10 PM', durationMinutes: 45, role: 'Coach', status: 'Coach', firstDay: '2023-06-01', lastDay: null, pauseStarts: null, pauseEnds: null },
          { classId: 'cls-tue-400', label: 'Tue 4:00pm Samurai Squad', day: 'Tuesday', weekday: 2, timeMinutes: 960, timeText: '4:00 PM', durationMinutes: 55, role: 'Coach', status: 'Coach', firstDay: '2023-06-01', lastDay: null, pauseStarts: null, pauseEnds: null },
          { classId: 'cls-thu-400', label: 'Thu 4:00pm Samurai Squad', day: 'Thursday', weekday: 4, timeMinutes: 960, timeText: '4:00 PM', durationMinutes: 55, role: 'Coach', status: 'Coach', firstDay: '2023-06-01', lastDay: null, pauseStarts: null, pauseEnds: null },
        ],
      },
      thea: {
        name: 'Thea Brook',
        rank: 'Blue Belt - 3 Stripes',
        startedOn: '2024-08-15',
        bg: '#4b3f72',
        initials: 'KA',
        weekly: [
          { classId: 'cls-mon-310', label: 'Mon 3:10pm Mini Ninjas', day: 'Monday', weekday: 1, timeMinutes: 910, timeText: '3:10 PM', durationMinutes: 45, role: 'Assistant', status: 'Assistant', firstDay: '2024-08-15', lastDay: null, pauseStarts: null, pauseEnds: null },
          { classId: 'cls-thu-310', label: 'Thu 3:10pm Mini Ninjas', day: 'Thursday', weekday: 4, timeMinutes: 910, timeText: '3:10 PM', durationMinutes: 45, role: 'Assistant', status: 'Assistant', firstDay: '2024-08-15', lastDay: null, pauseStarts: null, pauseEnds: null },
        ],
      },
      gabe: {
        name: 'Gabe',
        rank: 'Black Belt',
        startedOn: '2020-01-15',
        bg: '#1c2b3a',
        initials: 'GA',
        weekly: [
          { classId: 'cls-mon-400', label: 'Mon 4:00pm Samurai Squad', day: 'Monday', weekday: 1, timeMinutes: 960, timeText: '4:00 PM', durationMinutes: 55, role: 'Head Coach', status: 'Head Coach', firstDay: '2020-01-15', lastDay: null, pauseStarts: null, pauseEnds: null },
          { classId: 'cls-tue-400', label: 'Tue 4:00pm Samurai Squad', day: 'Tuesday', weekday: 2, timeMinutes: 960, timeText: '4:00 PM', durationMinutes: 55, role: 'Head Coach', status: 'Head Coach', firstDay: '2020-01-15', lastDay: null, pauseStarts: null, pauseEnds: null },
          { classId: 'cls-thu-400', label: 'Thu 4:00pm Samurai Squad', day: 'Thursday', weekday: 4, timeMinutes: 960, timeText: '4:00 PM', durationMinutes: 55, role: 'Head Coach', status: 'Head Coach', firstDay: '2020-01-15', lastDay: null, pauseStarts: null, pauseEnds: null },
        ],
      },
    };
    const info = profiles[r.key] ?? profiles.sam;
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const tomorrow = addDays(today, 1);
    const activeTimeOff = (this.timeOff.get(r.key) ?? []).filter((n) => !n.withdrawnAt && n.to >= today);
    // Demo holiday inside the 4-week window (first Wednesday at least 10 days out, if any)
    let demoClosureDate = '';
    for (let i = 10; i < days; i++) {
      const cand = addDays(today, i);
      if (new Date(`${cand}T12:00:00Z`).getUTCDay() === 3) {
        demoClosureDate = cand;
        break;
      }
    }
    const closuresInWindow = demoClosureDate ? [{ date: demoClosureDate, title: 'Studio Holiday Break' }] : [];
    const upcoming: ContractorUpcomingDay[] = [];
    for (let i = 0; i < days; i++) {
      const date = addDays(today, i);
      const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
      const closure = date === demoClosureDate ? 'Studio Holiday Break' : null;
      const toNote = activeTimeOff.find((n) => n.from <= date && date <= n.to) ?? null;
      const items: ContractorUpcomingItem[] = [];
      for (const w of info.weekly) {
        if (w.weekday !== wd) continue;
        const state = closure ? 'closed' : toNote ? 'time_off' : 'scheduled';
        items.push({
          classId: w.classId,
          label: w.label,
          timeMinutes: w.timeMinutes,
          timeText: w.timeText,
          durationMinutes: w.durationMinutes,
          role: w.role,
          state,
          source: 'regular',
          closureTitle: state === 'closed' ? closure : null,
          timeOffNote: state === 'time_off' ? toNote?.note || null : null,
        });
      }
      if (items.length === 0) continue;
      upcoming.push({
        date,
        weekday: wd,
        dayName: dayNames[wd],
        isToday: date === today,
        isTomorrow: date === tomorrow,
        closure,
        timeOff: toNote ? { from: toNote.from, to: toNote.to, note: toNote.note } : null,
        items,
      });
    }
    const todayWd = new Date(`${today}T12:00:00Z`).getUTCDay();
    const weekEnd = addDays(today, 6 - todayWd);
    let thisWeekClasses = 0, thisWeekMinutes = 0, next4WeeksClasses = 0, next4WeeksMinutes = 0, timeOffAffectedClasses = 0, closedClasses = 0;
    let nextClass: ContractorClasses['nextClass'] = null;
    for (const d of upcoming) {
      for (const it of d.items) {
        if (it.state === 'scheduled') {
          if (!nextClass) nextClass = { date: d.date, dayName: d.dayName, isToday: d.isToday, isTomorrow: d.isTomorrow, ...it };
          next4WeeksClasses++;
          next4WeeksMinutes += it.durationMinutes;
          if (d.date <= weekEnd) { thisWeekClasses++; thisWeekMinutes += it.durationMinutes; }
        } else if (it.state === 'time_off') timeOffAffectedClasses++;
        else if (it.state === 'closed') closedClasses++;
      }
    }
    return {
      tz,
      today,
      days,
      matched: true,
      profile: {
        key: r.key,
        label: r.first,
        name: info.name,
        title: r.title,
        photos: [{ id: `mock-coach-${r.key}`, url: svgAvatar(info.bg, info.initials), filename: `${r.key}.svg` }],
        rank: info.rank,
        startedOn: info.startedOn,
      },
      nextClass,
      summary: {
        weeklyClasses: info.weekly.length,
        weeklyMinutes: info.weekly.reduce((a, w) => a + w.durationMinutes, 0),
        thisWeekClasses,
        thisWeekMinutes,
        next4WeeksClasses,
        next4WeeksMinutes,
        timeOffAffectedClasses,
        closedClasses,
      },
      weekly: info.weekly,
      upcoming,
      closuresInWindow,
      calendarStatus: 'ok',
    };
  }
  async payrollClock(input: PayrollClockInput, personalToken: string) {
    await this.net();
    const r = this.payCoach(personalToken);
    const d = this.payDemo();
    const list = (d.shifts[r.key] ??= []);
    const name = d.map[r.key];
    if (!name) throw new ApiError(409, 'not_mapped', 'Your name is not set up for pay yet. Ask Gabe to map you in Admin › Pay & hours.');
    const open = list.find((s) => !s.outAt);
    if (input.action === 'edit') {
      const shift = list.find((s) => s.id === input.shiftId);
      if (!shift || !input.time || !input.field) throw new ApiError(400, 'bad_request', 'Choose a shift and time.');
      const date = shift.inAt.slice(0, 10);
      shift[input.field === 'in' ? 'inAt' : 'outAt'] = new Date(`${date}T${input.time}:00-10:00`).toISOString();
      shift.edited = true;
    } else if (input.action === 'in') {
      if (open) throw new ApiError(409, 'already_in', 'You are already clocked in.');
      const t = input.payType ?? 'Standard';
      const rt = d.rates[name];
      list.push({ id: input.requestId, inAt: input.inAt ?? new Date().toISOString(), outAt: null, payType: t, status: 'open', source: 'clock', minutes: 0, roundedMinutes: 0, hours: 0, rateCents: t === 'Event' && rt.eventsCents ? rt.eventsCents : rt.standardCents, payCents: 0, counted: false, edited: false });
    } else {
      if (!open) throw new ApiError(409, 'not_in', 'You are not clocked in.');
      open.outAt = new Date().toISOString();
    }
    return { ok: true as const, ...this.payMe(r.key, r.first, null) };
  }
  /** v1.14.5 demo: the rolling-attendance dry run over the demo enrollments (the demo never creates rows). */
  async getRollingPlan(): Promise<RollingReport> {
    const st = await this.db();
    const today = todayInStudioTz();
    const wd = new Date(`${today}T00:00:00Z`).getUTCDay();
    const from = addDays(today, ((8 - wd) % 7) || 7);
    const to = addDays(from, 20);
    const creates: RollingReport['creates'] = [];
    for (const e of Object.values(st.enrollments)) {
      if (!enrollmentActiveOn(e, today)) continue;
      const cls = st.classes[e.classId];
      if (!cls) continue;
      for (let i = 0; i < 21; i++) {
        const date = addDays(from, i);
        if (shortWeekday(date) !== String(cls.dayOfWeek).slice(0, 3)) continue;
        creates.push({ studentId: e.studentId, classId: cls.id, date, detail: 'Regular', week: `WEEK ${Math.floor(i / 7) + 1}` });
      }
    }
    return {
      ok: true, mode: 'dry', runId: `rl_demo_${creates.length}`, enabled: false, window: { from, to, weeks: 3 },
      counts: { enrollments: Object.keys(st.enrollments).length, existingInWindow: 0, create: creates.length, exists: 0, closed: 0, beforeFirstDay: 0, afterLastDay: 0, problems: 0, deleteCandidates: 0 },
      closed: [], problems: [], warnings: ['Demo data: nothing is created in the demo.'], creates,
      deleteDryRun: { note: 'DRY RUN ONLY. The dry run only reports cleanup candidates.', candidates: 0, kept: {} },
    };
  }
  async runRolling(): Promise<RollingReport> {
    throw new ApiError(403, 'generate_off', 'Creating rows is off in the demo.');
  }
  async getPayrollAdmin(month: string | null): Promise<PayrollAdminView> {
    await this.net();
    const d = this.payDemo();
    const mon = month ?? '2026-11';
    const coaches = DEMO_REVIEWERS.filter((x) => x.key === 'sam' || x.key === 'gabe').map((x) => {
      const me = this.payMe(x.key, x.first, mon);
      return { key: x.key, label: x.first, title: x.title, payName: d.map[x.key] ?? null, mapped: !!d.map[x.key], open: me.open, needsFix: me.shifts.some((s) => s.status === 'needs_fix'), shifts: me.shifts, totals: me.totals };
    });
    return {
      enabled: true, month: mon, months: ['2026-11', '2026-10'], roundMinutes: 5, minShiftMinutes: 15, tz: 'Pacific/Honolulu',
      rates: Object.entries(d.rates).map(([name, r]) => ({ name, standardCents: r.standardCents, eventsCents: r.eventsCents, custom: false })),
      coaches, totals: { roundedMinutes: coaches.reduce((a, c) => a + c.totals.roundedMinutes, 0), hours: 0, payCents: coaches.reduce((a, c) => a + c.totals.payCents, 0) }, audit: [],
    };
  }
  async payrollAdmin(input: PayrollAdminInput): Promise<{ ok: true } & PayrollAdminView> {
    const d = this.payDemo();
    if (input.action === 'saveRate') d.rates[input.name] = { standardCents: Math.round(Number(input.standard) * 100), eventsCents: input.events ? Math.round(Number(input.events) * 100) : null };
    else if (input.action === 'setMap') {
      if (input.payName) d.map[input.coachKey] = input.payName;
      else delete d.map[input.coachKey];
    }
    return { ok: true as const, ...(await this.getPayrollAdmin(input.month ?? null)) };
  }
  async getCoachPins(): Promise<CoachPinsStatus> {
    return structuredClone(this.demoCoachPins);
  }
  async changeCoachPin(input: CoachPinChange): Promise<CoachPinsStatus> {
    const list = this.demoCoachPins.coaches;
    const i = list.findIndex((c) => c.key === input.key);
    if (input.action === 'disable') {
      if (i >= 0) this.demoCoachPins.disabled.push({ ...list.splice(i, 1)[0], source: 'disabled' });
    } else if (input.action === 'reset') {
      // v1.14.34 (Gabe item 7): back to the starting PIN (first 4 letters of the name); must change at next sign-in
      if (i < 0) throw new ApiError(404, 'not_found', 'No coach with that id.');
      list[i] = { ...list[i], source: 'app', mustChange: true, changedAt: Date.now() };
    } else {
      if (i < 0 && !input.newPin) throw new ApiError(400, 'pin_needed', 'A new coach needs a PIN.');
      const e = { key: input.key, first: input.first ?? input.key, title: input.title ?? 'Coach', staffId: input.staffId ?? null, source: 'app' as const, head: /head/i.test(input.title ?? ''), changedAt: Date.now() };
      if (i >= 0) list[i] = e;
      else list.push(e);
    }
    return structuredClone(this.demoCoachPins);
  }
  async sendFeedback(input: FeedbackInput, personalToken: string): Promise<{ ok: true; id: string; queue?: 'build' | 'review' }> {
    const by = this.personalLabel(personalToken);
    if (!by) throw new ApiError(403, 'personal_pin_required', 'Feedback needs your personal coach PIN.');
    const id = `fb_demo_${this.demoFeedback.length + 1}`;
    this.demoFeedback.push({ ...input, id, at: new Date().toISOString(), by });
    // v1.14: the head coach's own feedback goes straight to the build queue.
    return { ok: true, id, queue: personalToken === 'demo-reviewer-gabe' ? 'build' : 'review' };
  }
  async myFeedback(): Promise<FeedbackItem[]> {
    return this.demoFeedback.slice(-10).reverse().map((f) => ({ id: f.id, at: f.at, kind: f.kind ?? 'other', text: f.text, screen: f.screen ?? null }));
  }
  async getStoreConfig(): Promise<StoreConfig> {
    return { enabled: true, mode: 'on', methods: { paid: true, venmo: true, charge: true }, maxCents: 30000, items: [{ key: 'rental-1day', name: 'One-day uniform rental', priceCents: 1000 }] };
  }
  async getConsentTemplate(req: { itemKey: string; discountCents: number; studentFirst: string; parentFirst: string }): Promise<{ text: string }> {
    const list = req.itemKey === 'rental-1day' ? 1000 : 4500;
    const total = list - req.discountCents;
    const d = (c: number) => `$${c % 100 ? (c / 100).toFixed(2) : c / 100}`;
    const what = req.itemKey === 'rental-1day' ? 'did an in-class rental today for a uniform' : 'got an item today';
    const price = req.discountCents ? ` that's normally ${d(list)}, and we're offering it to you for the discounted price of ${d(total)}` : `, which is ${d(list)}`;
    return { text: `Hi ${req.parentFirst || 'there'}, ${req.studentFirst} ${what}${price}. Is that fine with you? Reply yes and we'll go ahead and charge your card.` };
  }
  async recordSale(req: SaleRequest, _c: string, personalToken: string): Promise<{ ok: true; sale: SaleRecord }> {
    const by = this.personalLabel(personalToken);
    if (!by) throw new ApiError(403, 'personal_pin_required', 'Recording a sale needs your personal coach PIN. Nothing was recorded.');
    const prior = this.demoSales.find((s) => s.id === req.requestId);
    if (prior) return { ok: true, sale: prior };
    const list = req.itemKey === 'rental-1day' ? 1000 : null;
    if (list == null) throw new ApiError(400, 'no_price', "There's no price for that item yet. Nothing was recorded.");
    const total = list - req.discountCents;
    if (total !== req.expectCents) throw new ApiError(409, 'price_changed', 'The price changed. Nothing was recorded.');
    const charge = req.method === 'charge';
    const sale: SaleRecord = { id: req.requestId, at: new Date().toISOString(), byLabel: by, studentName: req.studentName, item: 'One-day uniform rental', listCents: list, discountCents: req.discountCents, totalCents: total, method: req.method, paidKind: req.paidKind ?? null, payerName: req.payerName ?? null, payerPhoneLast4: req.payerPhone ? req.payerPhone.replace(/\D/g, '').slice(-4) : null, billing: charge ? 'awaiting-consent' : req.method === 'venmo' ? 'venmo' : 'paid', consent: charge ? { status: 'pending', text: req.consentText, dryRun: true, sentAt: new Date().toISOString() } : { status: 'none' }, test: true };
    this.demoSales.push(sale);
    return { ok: true, sale };
  }
  async getSales(): Promise<SaleRecord[]> {
    return [...this.demoSales];
  }
  async getOpenSales(): Promise<SaleRecord[]> {
    return this.demoSales.filter((s) => s.consent.status === 'pending' || s.consent.status === 'needs-review');
  }
  async checkConsents(): Promise<{ checked: number; changed: string[]; quo: string; sales: SaleRecord[] }> {
    return { checked: (await this.getOpenSales()).length, changed: [], quo: 'no_key', sales: [] };
  }
  private decide(id: string, status: 'yes' | 'no' | 'expired' | 'needs-review', replyText: string | null): SaleRecord {
    const i = this.demoSales.findIndex((s) => s.id === id);
    if (i < 0) throw new ApiError(404, 'not_found', 'That sale was not found.');
    // v1.14.16 (Gabe t372u): a YES waits for Gabe's OK by text (the demo never texts; its code is always DEMO).
    const billing = status === 'yes' ? 'awaiting-owner-approval' : status === 'no' ? 'declined' : status;
    const next: SaleRecord = { ...this.demoSales[i], billing, consent: { ...this.demoSales[i].consent, status, replyText }, ...(status === 'yes' ? { ownerApproval: { status: 'waiting' as const, code: 'DEMO', dryRun: true } } : {}) };
    this.demoSales[i] = next;
    return next;
  }
  async resolveConsent(saleId: string, decision: 'yes' | 'no' | 'expired', _c: string, personalToken: string): Promise<{ ok: true; sale: SaleRecord }> {
    if (!this.personalLabel(personalToken)) throw new ApiError(403, 'personal_pin_required', 'Deciding a reply needs your personal coach PIN.');
    return { ok: true, sale: this.decide(saleId, decision, null) };
  }
  async simulateOwnerReply(reply: string): Promise<{ ok: true; approved: string[]; held: string[]; sales: SaleRecord[] }> {
    const yes = /^\s*yes\s+demo\s*$/i.test(reply);
    const approved: string[] = [];
    const held: string[] = [];
    const sales: SaleRecord[] = [];
    this.demoSales.forEach((s, i) => {
      if (s.ownerApproval?.status !== 'waiting') return;
      const next: SaleRecord = yes ? { ...s, billing: 'awaiting-spark-charge', ownerApproval: { ...s.ownerApproval, status: 'approved' } } : { ...s, billing: 'held-needs-person', ownerApproval: { ...s.ownerApproval, status: 'held', reason: 'owner_reply_not_yes' } };
      (yes ? approved : held).push(s.id);
      sales.push(next);
      this.demoSales[i] = next;
    });
    return { ok: true, approved, held, sales };
  }
  async simulateConsent(saleId: string, reply: string): Promise<{ ok: true; sale: SaleRecord }> {
    const t = reply.trim().toLowerCase();
    return { ok: true, sale: this.decide(saleId, /^(yes|y|ok|sure)\b/.test(t) ? 'yes' : /^(no|nope)\b/.test(t) ? 'no' : 'needs-review', reply) };
  }
  async getAdminPins(adminToken: string): Promise<AdminPinsStatus> {
    await this.net();
    const s = this.sessions.get(adminToken);
    if (!s || s.role !== 'admin' || s.expiresAt < Date.now()) throw new ApiError(403, 'no_admin_session', 'Admin settings need the Admin PIN.');
    return this.adminPinStatus(await this.db());
  }
  async changeAdminPin(input: AdminPinChange, adminToken: string): Promise<AdminPinChangeResult> {
    await this.net();
    const s = this.sessions.get(adminToken);
    if (!s || s.role !== 'admin' || s.expiresAt < Date.now()) throw new ApiError(403, 'no_admin_session', 'Admin settings need the Admin PIN.');
    const st = await this.db();
    const h = (p: string) => sha256Hex(PIN_SALT + p);
    if (h(input.currentAdminPin) !== st.settings.adminPinHash) throw new ApiError(422, 'wrong_admin', "Your current Admin PIN wasn't right.");
    const key = { studio: 'studioPinHash', coach: 'coachPinHash', admin: 'adminPinHash' } as const;
    const when = { studio: 'studioPinUpdatedAt', coach: 'coachPinUpdatedAt', admin: 'adminPinUpdatedAt' } as const;
    const min = input.target === 'admin' ? 6 : 4;
    const pin = input.newPin ?? '';
    if (input.action === 'set') {
      if (!new RegExp(`^\\d{${min},8}$`).test(pin)) throw new ApiError(400, 'bad_format', 'Use digits only: 4–8 for the studio passcode and coach PIN, 6–8 for the Admin PIN.');
      if (pin !== input.confirmPin) throw new ApiError(400, 'mismatch', "The two new PINs don't match.");
      (st.settings as unknown as Record<string, string>)[key[input.target]] = h(pin);
      (st.settings as unknown as Record<string, string>)[when[input.target]] = new Date().toISOString();
    }
    this.adminPinAudit.push({ at: Date.now(), action: input.action, target: input.target, by: 'admin', ip: 'demo', warnings: [] });
    this.persist();
    return { ok: true, action: input.action, target: input.target, warnings: [], ...this.adminPinStatus(st) };
  }
  /** v1.9.6 demo: made-up rows added by hand (READ only); needs the demo Admin PIN session. */
  async getOfficeWalkIns(adminToken: string): Promise<OfficeWalkIns> {
    await this.net();
    const s = this.sessions.get(adminToken);
    if (!s || s.role !== 'admin' || s.expiresAt < Date.now()) throw new ApiError(403, 'no_admin_session', 'Admin settings need the Admin PIN.');
    return structuredClone(demoWalkIns(todayInStudioTz()));
  }
  /** v1.9.1 demo: retention lists from made-up students; coach or admin session. */
  private retentionGuard(token: string) {
    const s = this.sessions.get(token);
    if (!s || (s.role !== 'coach' && s.role !== 'admin') || s.expiresAt < Date.now()) throw new ApiError(403, 'no_coach_session', 'Coach mode needs the coach PIN.');
  }
  async getRetentionStudents(coachToken: string): Promise<RetentionStudents> {
    await this.net();
    this.retentionGuard(coachToken);
    return relabelForStudio(demoRetentionStudents(todayInStudioTz()), this.gymId);
  }
  async getRetentionWindow(w: number, coachToken: string): Promise<RetentionWindow> {
    await this.net();
    this.retentionGuard(coachToken);
    return relabelForStudio(demoRetentionWindow(todayInStudioTz(), w), this.gymId);
  }
  async getRetentionGuardiansBatch(studentIds: string[], coachToken: string): Promise<Record<string, GuardiansInfo>> {
    this.retentionGuard(coachToken);
    const out: Record<string, GuardiansInfo> = {};
    for (const id of studentIds) {
      const g = DEMO_RETENTION_GUARDIANS[id];
      out[id] = relabelForStudio({ guardians: g ? [g] : [], pronoun: null }, this.gymId);
    }
    return out;
  }
  async getRetentionGuardians(studentId: string, coachToken: string): Promise<GuardiansInfo> {
    this.retentionGuard(coachToken);
    const g = DEMO_RETENTION_GUARDIANS[studentId];
    return relabelForStudio({ guardians: g ? [g] : [], pronoun: null }, this.gymId);
  }
  /** v1.10.0 demo: Promotions over made-up students. A tick "runs the automations" after 2 s (event + rank). */
  promoBoard: PromotionBoard | null = null;
  readonly promoTicks = new Map<string, { at: string; before: string | null; requestId: string }>();
  readonly sotmCreated: { studentId: string; date: string; requestId: string }[] = [];
  async getPromotionBoard(coachToken: string): Promise<PromotionBoard> {
    await this.net();
    this.retentionGuard(coachToken);
    if (!this.promoBoard || this.promoBoard.today !== todayInStudioTz()) this.promoBoard = demoPromotionBoard(todayInStudioTz());
    return relabelForStudio(withDemoEligibility(structuredClone(this.promoBoard)), this.gymId);
  }
  async awardPromotion(rowId: string, requestId: string, coachToken: string): Promise<PromotionAwardResult> {
    await this.net();
    this.retentionGuard(coachToken);
    const b = this.promoBoard ?? (this.promoBoard = demoPromotionBoard(todayInStudioTz()));
    const row = b.rows.find((r) => r.rowId === rowId);
    if (!row) throw new ApiError(404, 'not_found', 'Not found.');
    const prev = this.promoTicks.get(rowId);
    if (prev) return { ok: true, duplicate: true, entry: { id: `pl_${requestId}`, at: prev.at, rowId, studentId: row.studentId, result: 'applied' } };
    if (row.blocked) throw new ApiError(409, row.blocked, 'Refused.');
    const at = new Date().toISOString();
    this.undoAsks.delete(rowId);
    this.promoTicks.set(rowId, { at, before: row.rank, requestId });
    row.promoted = true;
    row.blocked = 'already_ticked';
    const to = row.promotionTo;
    setTimeout(() => {
      if (this.promoTicks.get(rowId)?.requestId !== requestId) return;
      const p = b.people[row.studentId];
      if (p && to) p.rank = to;
      row.rank = to;
    }, 2000);
    return { ok: true, entry: { id: `pl_${requestId}`, at, rowId, studentId: row.studentId, promotionTo: to, result: 'applied' } };
  }
  async checkPromotion(rowId: string, coachToken: string): Promise<PromotionCheck> {
    this.retentionGuard(coachToken);
    const t = this.promoTicks.get(rowId);
    const row = this.promoBoard?.rows.find((r) => r.rowId === rowId);
    if (!t || !row) throw new ApiError(404, 'not_found', 'Not found.');
    const done = Date.now() - Date.parse(t.at) >= 2000;
    return { rowId, promoted: true, eventFound: done, events: done ? 1 : 0, rankChanged: done, rankMatches: done, rankText: done ? row.promotionTo : t.before, beforeRankText: t.before, expectedRank: row.promotionTo, at: t.at };
  }
  /** v1.10.6 demo: undo asks resolve after 2 s as Undone; a row whose id ends in 9 is Blocked (no stored prior rank). Nothing leaves the browser. */
  private undoAsks = new Map<string, number>();
  async requestPromotionUndo(rowId: string, _requestId: string, coachToken: string): Promise<PromotionUndoResult> {
    await this.net();
    this.retentionGuard(coachToken);
    if (this.undoAsks.has(rowId)) return { ok: true, duplicate: true };
    if (!this.promoTicks.has(rowId)) throw new ApiError(404, 'not_found', 'Not found.');
    this.undoAsks.set(rowId, Date.now());
    return { ok: true, status: 'Undo Requested' };
  }
  async checkPromotionUndo(rowId: string, coachToken: string): Promise<PromotionUndoCheck> {
    this.retentionGuard(coachToken);
    const t = this.undoAsks.get(rowId);
    if (t === undefined) throw new ApiError(404, 'not_found', 'Not found.');
    const done = Date.now() - t >= 2000;
    const blocked = rowId.endsWith('9');
    if (done && !blocked) {
      const tick = this.promoTicks.get(rowId);
      const board = this.promoBoard;
      const row = board?.rows.find((r) => r.rowId === rowId);
      if (tick && row && board) {
        row.promoted = false;
        row.blocked = null;
        row.rank = tick.before;
        if (board.people[row.studentId]) board.people[row.studentId].rank = tick.before;
        this.promoTicks.delete(rowId);
      }
    }
    return { rowId, status: !done ? 'Undo Requested' : blocked ? 'Undo Blocked' : 'Undone', reason: done && blocked ? 'no stored prior rank' : null, dueRestored: done && !blocked ? true : undefined, at: new Date().toISOString() };
  }
  async awardSotm(_studentId: string, _requestId: string, coachToken: string): Promise<SotmAwardResult> {
    await this.net();
    this.retentionGuard(coachToken);
    throw new ApiError(403, 'sotm_writes_off', 'Student of the Month is kept on this iPad in the demo.');
  }
  /** v1.12.0 demo: Move of the Day kept in memory. */
  private motd = new Map<string, Set<string>>();
  private motdClaims = new Map<string, Set<string>>();
  private motdState(date: string) {
    return { date, rowIds: [...(this.motd.get(date) ?? [])], claimed: [...(this.motdClaims.get(date) ?? [])], pending: true };
  }
  async getMoveOfDay(date: string) {
    await this.net();
    return this.motdState(date);
  }
  async setMoveOfDay(rowId: string, date: string, on: boolean, coachToken: string) {
    await this.net();
    this.retentionGuard(coachToken);
    const set = this.motd.get(date) ?? new Set<string>();
    if (on) set.add(rowId);
    else set.delete(rowId);
    this.motd.set(date, set);
    this.motdClaims.get(date)?.delete(rowId); // a coach mark confirms (or removes) a claim
    return this.motdState(date);
  }
  /** v1.14.7 demo: a student's own claim (no PIN). */
  async claimMoveOfDay(rowId: string, date: string, on: boolean) {
    await this.net();
    const set = this.motd.get(date) ?? new Set<string>();
    const claims = this.motdClaims.get(date) ?? new Set<string>();
    if (on && !set.has(rowId)) (set.add(rowId), claims.add(rowId));
    else if (!on && claims.has(rowId)) (set.delete(rowId), claims.delete(rowId));
    this.motd.set(date, set);
    this.motdClaims.set(date, claims);
    return this.motdState(date);
  }
  /** v1.14.7 demo: class evaluations in memory; the demo has no AI (the iPad's keyword parser picks). */
  private evals = new Map<string, Map<string, ClassEvaluation>>();
  async getEvaluations(date: string, coachToken: string) {
    await this.net();
    this.retentionGuard(coachToken);
    return { date, evaluations: [...(this.evals.get(date)?.values() ?? [])] };
  }
  async saveEvaluation(input: { date: string; classId: string; transcript: string; curriculum: { planned?: string | null; status: CurriculumStatus | null; note?: string } }, coachToken: string) {
    await this.net();
    this.retentionGuard(coachToken);
    const m = this.evals.get(input.date) ?? new Map<string, ClassEvaluation>();
    m.set(input.classId, { classId: input.classId, transcript: input.transcript, curriculum: { planned: input.curriculum.planned ?? null, status: input.curriculum.status, note: input.curriculum.note ?? null }, by: 'coach', at: new Date().toISOString() });
    this.evals.set(input.date, m);
    return { ok: true as const, date: input.date, evaluations: [...m.values()] };
  }
  async aiEvaluation(): Promise<EvaluationPicks> {
    throw new ApiError(503, 'ai_not_configured', "AI isn't set up in the demo.");
  }
  /** v1.13.0 demo: coach ratings kept in memory, keyed by class + student like the server. */
  private ratingsByDate = new Map<string, Map<string, CoachRatingEntry>>();
  async getRatings(date: string, coachToken: string) {
    await this.net();
    this.retentionGuard(coachToken); // v1.14.7: coach-only data
    return { date, ratings: [...(this.ratingsByDate.get(date)?.values() ?? [])], pending: true };
  }
  async setRating(rowId: string, date: string, rating: CoachRating | null, coachToken: string) {
    await this.net();
    this.retentionGuard(coachToken);
    const st = await this.db(date);
    const r = st.attendance[rowId];
    if (!r || !r.studentId || r.date !== date) throw new ApiError(404, 'not_found', 'No such card.');
    const m = this.ratingsByDate.get(date) ?? new Map<string, CoachRatingEntry>();
    const k = `${r.classId}|${r.studentId}`;
    if (rating) m.set(k, { classId: r.classId, studentId: r.studentId, rowId, rating });
    else m.delete(k);
    this.ratingsByDate.set(date, m);
    return { date, ratings: [...m.values()], pending: true };
  }
  /** v1.9.3 demo: Lost & Found kept in memory (photos as object URLs); one made-up claim on the first item. */
  readonly lostItems: LostFoundItem[] = [];
  private lostPhotos = new Map<string, string[]>();
  async createLostItem(input: { note?: string; foundOn?: string; requestId: string }, coachToken: string) {
    await this.net();
    this.retentionGuard(coachToken);
    const dup = this.lostItems.find((x) => (x as LostFoundItem & { requestId?: string }).requestId === input.requestId);
    if (dup) return { item: dup, duplicate: true };
    const item: LostFoundItem & { requestId?: string } = { id: `lf_demo${String(this.lostItems.length + 1).padStart(6, '0')}`, requestId: input.requestId, foundOn: input.foundOn ?? todayInStudioTz(), createdAt: new Date().toISOString(), note: (input.note ?? '').slice(0, 200), photos: 0, photoUrls: [], status: 'unclaimed', claimedBy: null, statusAt: null, claims: [], claimCount: 0 };
    this.lostItems.unshift(item);
    return { item };
  }
  async uploadLostPhoto(itemId: string, photo: Blob, coachToken: string) {
    await this.net();
    this.retentionGuard(coachToken);
    const it = this.lostItems.find((x) => x.id === itemId);
    if (!it) throw new ApiError(404, 'not_found', 'No such item.');
    const urls = this.lostPhotos.get(itemId) ?? [];
    urls.push(typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(photo) : `blob:demo-${urls.length}`);
    this.lostPhotos.set(itemId, urls);
    it.photos = urls.length;
    it.photoUrls = [...urls];
    return { item: it };
  }
  /** v1.14.64 / v1.14.67 demo: made-up Action Items (Admin > Messages). Writes work only when the demo turns writes on (TEST rules). */
  actionItemsWrites = false;
  /** v1.14.64: the one Admin tile (MIMA_ADMIN_HUB); the demo keeps the old tiles unless a test turns it on. */
  adminHub = false;
  private demoActionDetails: ActionItemDetail[] = [
    { id: 'recDemoqEdGmswEce', title: 'Call back about the Tuesday class time', detail: '', studentIds: ['s-1'], students: ['Sample Kid'], category: 'Concern', priority: 'High', neededBy: '2026-11-20', whenDue: 'Due today/overdue', source: 'Mon 3:10pm Mini Ninjas · 11/23', assignedTo: null, draftedBy: 'Demo automation', status: 'Open', created: '2026-11-23T20:00:00.000Z',
      closedAt: null, section: 'today', overdue: true, redraftRequested: false, sendRequested: false, actRequested: false, recipient: null,
      studentType: 'active student', guardian1: 'Pat Guardian', guardian2: null, guardian1Log: 'Nov 25: Pat asked if Tuesdays work.', guardian2Log: '', aiLog: 'Bot: Pat asked about moving to Tuesdays. Is there room in Tue 3:10?',
      proposedSms: 'Aloha Pat! Tuesday 3:10 has room. Want us to move Sample there?', proposedActions: 'Move Sample to Tue 3:10 Mini Ninjas', actionReport: '', sentAt: null, quoSent: false, addResponse: '', sendValue: null, actValue: null },
    { id: 'recDemogrtyGtxJbV', title: 'Missed two classes: check in with the family', detail: '', studentIds: ['s-2'], students: ['Demo Student'], category: 'Absence', priority: 'Normal', neededBy: null, whenDue: null, source: null, assignedTo: null, draftedBy: 'Demo automation', status: 'Waiting on parent', created: '2026-11-22T20:00:00.000Z',
      closedAt: null, section: 'waiting', overdue: false, redraftRequested: false, sendRequested: false, actRequested: false, recipient: null,
      studentType: null, guardian1: null, guardian2: null, guardian1Log: '', guardian2Log: '', aiLog: '', proposedSms: '', proposedActions: '', actionReport: '', sentAt: null, quoSent: false, addResponse: '', sendValue: null, actValue: null },
  ];
  private summaryOf(d: ActionItemDetail): ActionItem {
    const { studentType: _a, guardian1: _b, guardian2: _c, guardian1Log: _d, guardian2Log: _e, aiLog: _f, proposedSms: _g, proposedActions: _h, actionReport: _i, sentAt: _j, quoSent: _k, addResponse: _l, sendValue: _m, actValue: _n, ...rest } = d;
    return { ...rest };
  }
  async getActionItems(coachToken: string): Promise<ActionItemsList> {
    await this.net();
    this.retentionGuard(coachToken);
    return relabelForStudio({ items: this.demoActionDetails.filter((x) => x.section).map((x) => this.summaryOf(x)), complete: true, writes: this.actionItemsWrites }, this.gymId);
  }
  async getActionItem(id: string, coachToken: string): Promise<{ item: ActionItemDetail; writes: boolean }> {
    await this.net();
    this.retentionGuard(coachToken);
    const d = this.demoActionDetails.find((x) => x.id === id);
    if (!d) throw new ApiError(404, 'not_found', 'No such action item.');
    return relabelForStudio({ item: { ...d }, writes: this.actionItemsWrites }, this.gymId);
  }
  /** v1.14.69 demo: made-up Quo history (no real numbers: the demo phone is a 555 test number). */
  actionItemsQuo = false;
  async getActionItemRecent(id: string, coachToken: string): Promise<ActionItemRecent> {
    await this.net();
    this.retentionGuard(coachToken);
    if (!this.actionItemsQuo) throw new ApiError(404, 'quo_history_off', 'Quo history is off on this site.');
    const d = this.demoActionDetails.find((x) => x.id === id);
    if (!d) throw new ApiError(404, 'not_found', 'No such action item.');
    return { complete: true, days: 30, quoTo: d.guardian1 ? [{ name: d.guardian1, phone: '+18085550100' }] : [], messages: d.guardian1 ? [
      { guardian: d.guardian1, direction: 'incoming', text: 'Could Sample switch to Tuesdays?', at: '2026-11-25T19:10:00.000Z' },
      { guardian: d.guardian1, direction: 'outgoing', text: 'Let me check the Tuesday class for you!', at: '2026-11-25T19:30:00.000Z' },
    ].reverse() as ActionItemRecent['messages'] : [] };
  }
  async writeActionItem(id: string, write: ActionItemWrite, coachToken: string, personalToken: string): Promise<ActionItemWriteResult> {
    this.retentionGuard(coachToken);
    if (!this.actionItemsWrites) throw new ApiError(403, 'action_items_writes_off', 'Changing action items from the app is off on this site.');
    if (!personalToken) throw new ApiError(403, 'no_reviewer_session', 'Confirm it is you with your own PIN first.');
    const d = this.demoActionDetails.find((x) => x.id === id);
    if (!d) throw new ApiError(404, 'not_found', 'No such action item.');
    const previousStatus = d.status;
    if (write.op === 'response') {
      if (write.redraft && !write.text.trim()) throw new ApiError(400, 'empty_response', 'Add what you want changed first.');
      d.addResponse = write.text;
      if (write.redraft) d.redraftRequested = true;
    } else if (write.op === 'send') {
      if (!d.proposedSms || d.sentAt || d.quoSent || d.sendValue || d.status === 'Closed') throw new ApiError(409, 'not_allowed', 'This reply cannot be sent now.');
      d.recipient = write.recipient; d.sendValue = 'Yes, send now'; d.sendRequested = true;
    } else if (write.op === 'act') {
      if (!d.proposedActions || d.actValue) throw new ApiError(409, 'not_allowed', 'The action cannot be requested now.');
      d.actValue = 'Yes, complete the actions at left'; d.actRequested = true;
    } else if (write.op === 'close') {
      if (d.status === 'Closed') throw new ApiError(409, 'not_allowed', 'This item is already closed.');
      d.status = 'Closed'; d.closedAt = new Date().toISOString(); d.section = 'closed';
    } else {
      if (d.status !== 'Closed') throw new ApiError(409, 'not_allowed', 'This item is not closed.');
      d.status = write.status; d.closedAt = null; d.section = write.status === 'Waiting on parent' ? 'waiting' : 'today';
    }
    return { ok: true, id, item: { ...d }, previousStatus };
  }
  async listLostItems(coachToken: string) {
    await this.net();
    this.retentionGuard(coachToken);
    const admin = this.sessions.get(coachToken)?.role === 'admin';
    return { items: this.lostItems.map((it) => ({ ...it, claims: admin ? it.claims : undefined, claimCount: it.claims?.length ?? 0 })), publicPath: '/lost', keepDays: 60 };
  }
  async setLostStatus(itemId: string, status: LostFoundItem['status'], claimedBy: string | null, adminToken: string) {
    const s = this.sessions.get(adminToken);
    if (!s || s.role !== 'admin') throw new ApiError(403, 'no_admin_session', 'Admin settings need the Admin PIN.');
    const it = this.lostItems.find((x) => x.id === itemId);
    if (!it) throw new ApiError(404, 'not_found', 'No such item.');
    Object.assign(it, { status, claimedBy: status === 'claimed' ? claimedBy : null, statusAt: new Date().toISOString() });
    return { item: it };
  }
  async getOfficeToday(adminToken: string): Promise<OfficeToday> {
    await this.net();
    const s = this.sessions.get(adminToken);
    if (!s || s.role !== 'admin' || s.expiresAt < Date.now()) throw new ApiError(403, 'no_admin_session', 'Admin settings need the Admin PIN.');
    return relabelForStudio(demoOffice(todayInStudioTz()), this.gymId);
  }
  async getOfficeGuardiansBatch(studentIds: string[], adminToken: string): Promise<Record<string, GuardiansInfo>> {
    const out: Record<string, GuardiansInfo> = {};
    for (const id of studentIds) out[id] = await this.getOfficeGuardians(id, adminToken);
    return out;
  }
  async getOfficeGuardians(studentId: string, adminToken: string): Promise<GuardiansInfo> {
    const s = this.sessions.get(adminToken);
    if (!s || s.role !== 'admin') throw new ApiError(403, 'no_admin_session', 'Admin settings need the Admin PIN.');
    const g = DEMO_OFFICE_GUARDIANS[studentId];
    return relabelForStudio({ guardians: g ? [g] : [], pronoun: null }, this.gymId);
  }

  /** v1.8.0 demo: no AI in the demo build. */
  async aiRewrite(): Promise<string> {
    throw new ApiError(503, 'ai_not_configured', "AI rewrite isn't set up in the demo build.");
  }

  /** v1.7.6: both 60-day rates for every card of one class (demo data; same rules as the proxy). */
  async getClassRates(date: string, classId: string, coachToken: string): Promise<ClassRatesResponse> {
    await this.net();
    if (!coachToken) throw new ApiError(403, 'no_coach_session', 'Card percentages need the coach PIN.');
    const st = await this.db(date);
    const slim = (r: { percent: number; attended: number; possible: number }) => ({ percent: r.percent, attended: r.attended, possible: r.possible });
    const rates: ClassRatesResponse['rates'] = {};
    for (const r of Object.values(st.attendance)) {
      if (r.date !== date || r.classId !== classId) continue;
      if (!r.studentId || !st.students[r.studentId]) {
        rates[r.id] = null;
        continue;
      }
      const pairFor = (state: MockState) => {
        const { enrollments, overall } = this.studentAttendance(state, r.studentId!);
        const mine = enrollments.find((e) => e.classId === classId)?.attendanceRate ?? { percent: 0, attended: 0, possible: 0 };
        return { thisClass: slim(mine), allClasses: slim(overall) };
      };
      // v1.10.9 (Gabe t261u): the same pair for each of this card's own marks, like the proxy sends.
      const withMark = (mark: 'present' | 'absent' | 'blank'): MockState => ({
        ...st,
        attendance: { ...st.attendance, [r.id]: { ...r, present: mark === 'present', absent: mark === 'absent' } },
      });
      rates[r.id] = { ...pairFor(st), byMark: { present: pairFor(withMark('present')), absent: pairFor(withMark('absent')), blank: pairFor(withMark('blank')) } };
    }
    return { date, classId, rates };
  }

  private studentAttendance(st: MockState, studentId: string): { enrollments: StudentEnrollment[]; overall: StudentEnrollment['attendanceRate'] } {
    const today = todayInStudioTz();
    const breakWeeks = gymConfig.dates.breakWeeks ?? [];
    const inputs: EnrollmentRateInput[] = [];
    const meta: { classId: string; className: string; label: string; dayOfWeek: string; time: string; enrollmentType: string; firstDayOfClass: string | null }[] = [];
    for (const e of Object.values(st.enrollments)) {
      if (e.studentId !== studentId || !enrollmentActiveOn(e, today)) continue;
      const cls = st.classes[e.classId];
      if (!cls) continue;
      inputs.push({
        classId: cls.id,
        className: cls.program,
        dayOfWeek: cls.dayOfWeek,
        time: cls.time,
        firstDayOfClass: e.firstDayOfClass,
        lastDayOfClass: e.lastDayOfClass,
        pauses: e.pauses ?? [],
      });
      meta.push({
        classId: cls.id,
        className: cls.program,
        label: cls.label,
        dayOfWeek: cls.dayOfWeek,
        time: cls.time,
        enrollmentType: enrollmentTypeLabel(e.defaultAttendanceDetail, e.status),
        firstDayOfClass: e.firstDayOfClass,
      });
    }
    const events = this.attendanceEventsFor(st, studentId, inputs, today);
    const { perEnrollment, overall } = ratesForEnrollments(inputs, today, breakWeeks, events);
    const list: StudentEnrollment[] = meta.map((m, i) => ({
      ...m,
      attendanceRate: perEnrollment[i] ?? { percent: 0, attended: 0, possible: 0, makeups: 0, since: m.firstDayOfClass },
    }));
    return { enrollments: sortEnrollments(list), overall };
  }

  /** v1.14.3 (Gabe t319u): the demo attendance history (same rules as the server: domain/attendanceHistory.ts). */
  private demoHistory(st: MockState, studentId: string, enrollments: StudentEnrollment[], overall: StudentEnrollment['attendanceRate']) {
    const today = todayInStudioTz();
    const current = Object.values(st.enrollments).filter((e) => e.studentId === studentId && enrollmentActiveOn(e, today));
    const classes = enrollments.map((m) => ({ classId: m.classId, label: m.label, enrollmentIds: current.filter((e) => e.classId === m.classId).map((e) => e.id), rate: m.attendanceRate }));
    const events: HistoryEvent[] = Object.values(st.attendance)
      .filter((r) => r.studentId === studentId)
      .map((r) => {
        const d = r.attendanceDetail ?? '';
        const excluded = d === COACH_HIDE_DETAIL || /paused|deprecated|placeholder/i.test(d) || /coach|assist/i.test(d);
        const kind: HistoryEvent['kind'] = excluded ? 'excluded' : isMakeupDetail(d) || !r.enrollmentId ? 'makeup' : 'regular';
        return { id: r.id, date: r.date, classId: r.classId, present: r.present, absent: !r.present && !!r.absent, detail: r.attendanceDetail, enrollmentId: r.enrollmentId, kind };
      });
    return buildAttendanceHistory({ events, classes, overall, today, labelOf: (id) => (id ? st.classes[id]?.label ?? 'Class' : 'Class') });
  }

  private attendanceEventsFor(st: MockState, studentId: string, enrollments: EnrollmentRateInput[], today: string): AttendanceEvent[] {
    const events: AttendanceEvent[] = [];
    const seen = new Set<string>();
    const add = (ev: AttendanceEvent) => {
      const k = `${ev.classId}:${ev.date}`;
      if (seen.has(k)) return;
      seen.add(k);
      events.push(ev);
    };
    for (const r of Object.values(st.attendance)) {
      if (r.studentId !== studentId) continue;
      add({ date: r.date, classId: r.classId, present: r.present, detail: r.attendanceDetail });
    }
    for (const en of enrollments) {
      for (const d of possibleClassDates(en, today, gymConfig.dates.breakWeeks ?? [])) {
        if (seen.has(`${en.classId}:${d}`)) continue;
        const chance = st.students[studentId]?.presentChance ?? 72;
        const present = d < today ? hash(d + studentId) % 100 < chance : false;
        add({ date: d, classId: en.classId, present, detail: 'Regular' });
      }
    }
    return events;
  }

  async getCoachDetail(attendanceId: string): Promise<CoachDetail> {
    const base = await this.getStudentFacing(attendanceId);
    const st = await this.db();
    const r = this.row(st, attendanceId);
    const s = r.studentId ? st.students[r.studentId] : undefined;
    const linked = this.enrollmentFor(st, r);
    const en = linked ?? Object.values(st.enrollments).find((e) => e.studentId === r.studentId && e.classId === r.classId) ?? null;
    const cls = st.classes[r.classId];
    const guardians = (s?.guardians ?? []).map((g) => {
      const gd = st.guardians[g.guardianId];
      return {
        id: gd?.id ?? null,
        name: gd ? `${gd.firstName} ${gd.lastName}`.trim() : 'Guardian',
        relationship: g.relationship || null,
        phone: gd?.phone || null,
      };
    });
    return {
      ...base,
      thisClass: linked && cls ? { label: cls.label, presents60: linked.presents60, startedOn: linked.firstDayOfClass } : null,
      enrollment: en
        ? {
            id: en.id,
            status: en.status,
            lastDayOfClass: en.lastDayOfClass,
            className: st.classes[en.classId] ? `${st.classes[en.classId].label} (${st.classes[en.classId].dayOfWeek})` : null,
          }
        : null,
      adminNotesToCoach: s?.adminNotesToCoach ?? null,
      inClassCoachNotes: r.inClassCoachNotes,
      recordCoachNote: r.recordCoachNote,
      notesAboutEnrollment: r.notesAboutEnrollment,
      pauseEndDate: r.pauseEndDate,
      pauses: en?.pauses ?? [],
      guardians,
      age: s?.age ?? null,
      studentDetails: s?.studentDetails ?? null,
      recordCreatedBy: r.recordCreatedBy,
      attendanceDateFriendly: formatFull(r.date),
      className: cls?.label ?? '',
      adminReviewStatus: r.adminReviewStatus,
    };
  }

  // ---------- v1.5.0-dev: Week 1–4 memberships ----------

  async getMembership(attendanceId: string): Promise<MembershipDetail> {
    await this.net();
    const st = await this.db();
    const r = this.row(st, attendanceId);
    const sid = r.studentId;
    const current =
      this.enrollmentFor(st, r) ??
      Object.values(st.enrollments).find((e) => e.studentId === sid && e.classId === r.classId && !isWaitlisted(e.status)) ??
      null;
    const m = sid ? Object.values(st.memberships ?? {}).find((x) => x.status === 'active' && x.memberStudentIds.includes(sid)) : undefined;
    if (!m) return { membership: null, enrollments: [], currentEnrollmentId: current?.id ?? null, studentId: sid };
    const today = todayInStudioTz();
    const names = (id: string) => (st.students[id]?.fullName ?? 'Student').replace(/^coach\s+/i, '');
    const membership: Membership = {
      id: m.id,
      gymId: st.gymId,
      weekType: m.weekType,
      startDate: m.startDate,
      status: m.status,
      planName: m.planName,
      priceCents: m.priceCents,
      billingNote: m.billingNote,
      externalBillingId: m.externalBillingId,
      memberStudentIds: [...m.memberStudentIds],
      memberNames: m.memberStudentIds.map(names),
    };
    const rates = new Map<string, MembershipEnrollment['attendanceRate']>();
    for (const member of m.memberStudentIds) {
      for (const e of this.studentAttendance(st, member).enrollments) rates.set(`${member}:${e.classId}`, e.attendanceRate);
    }
    const order = [sid, ...m.memberStudentIds.filter((x) => x !== sid)];
    const list: (MembershipEnrollment & { className: string })[] = Object.values(st.enrollments)
      .filter((e) => e.membershipId === m.id && isMembershipEnrollment(e))
      .filter((e) => isWaitlisted(e.status) || !e.lastDayOfClass || e.lastDayOfClass >= today)
      .map((e) => {
        const cls = st.classes[e.classId];
        return {
          id: e.id,
          membershipId: m.id,
          studentId: e.studentId,
          studentName: names(e.studentId),
          classId: e.classId,
          classLabel: cls ? `${shortWeekday(cls.dayOfWeek)} ${cls.label}` : 'Unknown class',
          dayOfWeek: cls?.dayOfWeek ?? '',
          time: cls?.time ?? '',
          className: cls?.program ?? '',
          status: e.status,
          kind: (isWaitlisted(e.status) ? 'waitlist' : e.switchedFromEnrollmentId ? 'switch' : 'regular') as MembershipEnrollment['kind'],
          enrollmentType: isWaitlisted(e.status) ? 'Waitlisted' : enrollmentTypeLabel(e.defaultAttendanceDetail, e.status),
          startDate: e.firstDayOfClass,
          endDate: e.lastDayOfClass,
          notes: e.notesAboutEnrollment,
          pauses: e.pauses ?? [],
          switchedFromEnrollmentId: e.switchedFromEnrollmentId ?? null,
          attendanceRate: isWaitlisted(e.status) || (e.firstDayOfClass && e.firstDayOfClass > today) ? null : (rates.get(`${e.studentId}:${e.classId}`) ?? null),
        };
      });
    const grouped = order.flatMap((who) => sortEnrollments(list.filter((e) => e.studentId === who)));
    return {
      membership,
      enrollments: grouped.map(({ className: _c, ...e }) => e),
      currentEnrollmentId: current?.id ?? null,
      studentId: sid,
    };
  }

  async getRosterChanges(classId: string, date: string, coachToken: string): Promise<RosterChangeItem[]> {
    await this.net();
    this.session(coachToken, 'coach');
    const st = await this.db(date);
    return computeRosterChanges(classId, this.noticeEnrollments(st), this.noticeClasses(st), date).map((c) => ({
      enrollmentId: c.enrollmentId,
      studentName: c.studentName,
      kind: c.kind,
      change: c.change,
      dateLabel: c.dateLabel,
    }));
  }

  async searchStudents(q: string, classId: string, date: string): Promise<StudentSearchResult[]> {
    await this.net();
    const st = await this.db(date);
    const tokens = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    const onRoster = new Set(
      Object.values(st.attendance)
        .filter((r) => r.classId === classId && r.date === date && r.studentId && isVisible(r))
        .map((r) => r.studentId as string),
    );
    const matches = Object.values(st.students).filter((s) => {
      const words = [s.firstName, s.lastName, s.prefers ?? '', ...s.fullName.split(/\s+/)]
        .join(' ')
        .toLowerCase()
        .split(/[\s-]+/)
        .filter(Boolean);
      return tokens.every((t) => words.some((w) => w.startsWith(t)));
    });
    const results = matches.map<StudentSearchResult>((s) => {
      const all = Object.values(st.enrollments).filter((e) => e.studentId === s.id);
      const activeEnrollments = all.filter((e) => isStayingEnrollment({ ...e, studentName: '' }, date));
      const enrolledHere = s.enrolledYes && activeEnrollments.some((e) => e.classId === classId);
      const staffRole =
        s.knownRole ??
        all.map((e) => roleFromStatus(e.status) ?? roleFromLabel(e.defaultAttendanceDetail)).find((r) => r && r !== 'student') ??
        null;
      // Junior Assistants and Assistants both default to "Assisting" when added on the fly.
      const knownRole = staffRole === 'assistant' || staffRole === 'junior_assistant' ? 'assistant' : staffRole === 'coach' || staffRole === 'head_coach' ? 'coach' : null;
      const name = s.fullName.replace(/^coach\s+/i, '');
      return {
        studentId: s.id,
        fullName: name,
        displayName: shortName(name.split(' ')[0] || s.firstName, s.lastName),
        active: s.enrolledYes,
        sub: this.subLine(st, s, activeEnrollments.map((e) => e.classId), knownRole),
        photo: s.photos.length ? this.photoUrl(s.photos[s.photos.length - 1]) : null,
        alreadyOnRoster: onRoster.has(s.id),
        enrolledInThisClass: enrolledHere,
        knownRole,
        defaultDetail: defaultAddDetail({ active: s.enrolledYes, enrolledInThisClass: enrolledHere, knownRole }),
      };
    });
    results.sort((a, b) => Number(b.active) - Number(a.active) || a.fullName.localeCompare(b.fullName));
    return results.slice(0, 30);
  }

  private subLine(st: MockState, s: MockStudent, classIds: string[], knownRole: 'assistant' | 'coach' | null): string {
    if (!classIds.length) {
      if (knownRole === 'assistant') return 'No current enrollment · class for assisting is unknown, so add them on the fly today';
      return s.lastClassYear ? `Former student · last class ${s.lastClassYear}` : 'Not currently enrolled';
    }
    const groups = new Map<string, { program: string; time: string; days: string[] }>();
    for (const id of classIds) {
      const c = st.classes[id];
      if (!c) continue;
      const key = `${c.program}|${c.time}`;
      const g = groups.get(key) ?? { program: c.program, time: c.time, days: [] };
      g.days.push(c.dayOfWeek);
      groups.set(key, g);
    }
    return Array.from(groups.values())
      .map((g) => {
        const days = Array.from(new Set(g.days))
          .sort((x, y) => weekdayIndex(x) - weekdayIndex(y))
          .map(shortWeekday)
          .join(' / ');
        return `${g.program} · ${days} ${g.time}`;
      })
      .join(' · ');
  }

  /** t269u demo: the newest photo kept on this iPad (mock students only). */
  async getCurrentPhoto(studentId: string): Promise<Blob> {
    await this.net();
    const st = await this.db();
    const s = st.students[studentId];
    const att = s?.photos[s.photos.length - 1];
    if (!att) throw new ApiError(404, 'no_photo', 'No photo yet.');
    const blob = await get<Blob>(this.photoPrefix + att.id);
    if (blob) return blob;
    const res = await fetch(att.url);
    if (!res.ok) throw new ApiError(404, 'no_photo', 'No photo yet.');
    return res.blob();
  }

  async uploadPhoto(studentId: string, file: Blob, filename: string, clientRequestId: string): Promise<Attachment> {
    await this.net();
    const st = await this.db();
    const s = st.students[studentId];
    if (!s) throw new ApiError(404, 'not_found', 'Student not found.');
    this.assertTest(s.isTest, s.fullName);
    this.failIfSimulated();
    const prior = st.requests[clientRequestId];
    if (prior) {
      const existing = s.photos.find((p) => p.id === prior);
      if (existing) return this.photoUrl(existing);
    }
    const attId = `attTEST${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    await set(this.photoPrefix + attId, file);
    this.blobUrls.set(attId, URL.createObjectURL(file));
    const att: Attachment = { id: attId, url: BLOB_SCHEME + attId, filename };
    s.photos.push(att); // uploadAttachment APPENDS; the newest photo is shown
    st.requests[clientRequestId] = attId;
    this.persist();
    return this.photoUrl(att);
  }

  // ---------- Suggest as enrollment (stub queue) ----------

  async suggestEnrollment(req: EnrollmentSuggestionRequest, _coachToken?: string): Promise<{ id: string; status: 'queued'; duplicate?: boolean }> {
    await this.net();
    const st = await this.db();
    this.failIfSimulated();
    const prior = st.requests[req.clientRequestId];
    if (prior) return { id: prior, status: 'queued' };
    if (!req.studentId && !req.newStudent) throw new ApiError(422, 'student_required', 'Pick a student first.');
    if (!lookupDetail(req.proposedDetail) && !(SUGGEST_STATUSES as readonly string[]).includes(req.proposedDetail)) throw new ApiError(422, 'unknown_option', 'Unknown attendance type.');
    // t292: one suggestion per student + class + type per 7 days (like the server).
    const key = suggestionKey(req.studentId ?? req.newStudent?.fullName?.toLowerCase(), req.classId, req.proposedDetail);
    const dup = st.suggestions.find((x) => suggestionKey(x.studentId ?? x.newStudent?.fullName?.toLowerCase(), x.classId, x.proposedDetail) === key && Date.now() - Date.parse(x.requestedAt) < SUGGEST_DEDUPE_MS);
    if (dup) return { id: dup.id, status: 'queued', duplicate: true };
    const s = req.studentId ? st.students[req.studentId] : undefined;
    const cls = st.classes[req.classId];
    const id = this.nextId(st, 'sug');
    const sug: EnrollmentSuggestion = {
      ...req,
      id,
      gymId: st.gymId,
      studentName: (s?.fullName ?? req.studentName ?? req.newStudent?.fullName ?? 'Unknown').replace(/^coach\s+/i, ''),
      classLabel: cls ? `${cls.label} (${cls.dayOfWeek})` : (req.classLabel ?? 'Unknown class'),
      requestedAt: new Date().toISOString(),
      status: 'queued',
    };
    st.suggestions.push(sug);
    st.requests[req.clientRequestId] = id;
    this.persist();
    return { id, status: 'queued' };
  }

  async listSuggestions(adminToken: string): Promise<EnrollmentSuggestion[]> {
    await this.net();
    this.session(adminToken, 'admin');
    const st = await this.db();
    return [...st.suggestions].reverse();
  }

  // ---------- Staff time tracking ----------

  /** The config's timeClockStaff, matched to Students records by name, with that date's classes. */
  private scheduleFor(st: MockState, date: string): CoachSchedule {
    const tt = gymConfig.timeTracking;
    const rows = Object.values(st.attendance).filter((r) => r.date === date);
    const classes: ScheduledClass[] = Array.from(new Set(rows.map((r) => r.classId)))
      .map((id) => {
        const c = st.classes[id];
        const label = c?.label ?? 'Class';
        const mins = classTimeMinutes(label);
        const start = zonedTimeToMs(date, `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`);
        const len = Number(/(\d+)\s*minute/i.exec(c?.ageGroup ?? '')?.[1] ?? tt.defaultClassMinutes);
        return { classId: id, label, startAt: toZonedIso(start), endAt: toZonedIso(start + len * 60_000) };
      })
      .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
    const staff: StaffMember[] = this.timeClockStaffIds(st).map(({ def, student: s, staffId }) => {
      const mine = rows.filter((r) => r.studentId === staffId && isVisible({ attendanceDetail: r.attendanceDetail }));
      const classIds = Array.from(new Set(mine.map((r) => r.classId))).sort(
        (a, b) => classes.findIndex((c) => c.classId === a) - classes.findIndex((c) => c.classId === b),
      );
      const photos = s?.photos ?? [];
      return {
        staffId,
        key: def.key,
        name: def.name,
        firstName: s?.firstName ?? def.name.split(' ')[0],
        label: def.label,
        role: def.role,
        photoUrl: photos[photos.length - 1]?.url ?? null,
        scheduled: classIds.length > 0,
        classIds,
      };
    });
    return { gymId: st.gymId, date, staff, classes };
  }

  async getCoachSchedule(date: string): Promise<CoachSchedule> {
    await this.net();
    const st = await this.db(date);
    return this.scheduleFor(st, date);
  }

  async verifyStaffPin(staffId: string, pin: string): Promise<{ staffId: string; ok: true }> {
    await this.net();
    const st = await this.db();
    const want = st.settings.staffPinHashes[staffId];
    if (!want) throw new ApiError(404, 'no_staff_pin', 'No personal PIN is set up for this person yet.');
    if (sha256Hex(PIN_SALT + pin) !== want) throw new ApiError(401, 'bad_pin', 'That PIN is not right.');
    return { staffId, ok: true };
  }

  /** A few past nights (TEST) so the admin Time entries screen has something to review. */
  private seedTimeEntries(st: MockState): Record<string, TimeEntry> {
    const tt = gymConfig.timeTracking;
    const out: Record<string, TimeEntry> = {};
    const today = todayInStudioTz();
    const at = (date: string, hhmm: string) => zonedTimeToMs(date, hhmm);
    const o = { minOverlapMinutes: tt.minClassOverlapMinutes };
    // Thea works Monday–Friday: her forgot-to-clock-out example is her most recent
    // scheduled night (v1.5.0-dev fix: on a Sunday "yesterday" is her day off).
    let theaAutoDone = false;
    for (let k = 1; k <= 6; k++) {
      const date = addDays(today, -k);
      ensureDate(st, date);
      const sched = this.scheduleFor(st, date);
      const lastEnd = lastClassEndMs(sched)!;
      const autoAt = lastEnd + tt.autoClockOutAtLastClassEndPlusMinutes * 60_000;
      const autoRan = lastEnd + tt.autoClockOutAfterLastClassMinutes * 60_000;
      for (const staff of sched.staff.filter((x) => x.scheduled)) {
        const inHm = staff.key === 'gabe' ? `15:${46 - k}` : staff.key === 'milo' ? `14:${50 + k}` : `15:${40 + k}`;
        const inMs = at(date, inHm);
        // v1.4 examples: Milo tapped 21 min late one day and set his real arrival time.
        const lateTap = staff.key === 'milo' && k === 1;
        let e = clockIn({
          entryId: `te_TEST_${date.replace(/-/g, '')}_${staff.key}`,
          gymId: st.gymId,
          staff,
          deviceId: 'ipad-TEST-fixture',
          nowMs: lateTap ? inMs + 21 * 60_000 : inMs,
          atMs: lateTap ? inMs : undefined,
          by: staff.label,
        });
        const theaAuto = staff.key === 'thea' && !theaAutoDone;
        if (theaAuto) theaAutoDone = true;
        if ((staff.key === 'gabe' && k === 2) || theaAuto) {
          // Forgot to clock out: the iPad was last seen a little after class; auto clock-out ran 2 h after the last class.
          e = touchLastSeen(e, at(date, '18:12'));
          e = closeEntry(e, autoAt, 'auto_end_of_night', autoRan, sched.classes, o);
        } else if (staff.key === 'gabe' && k === 4) {
          e = touchLastSeen(e, at(date, '18:09'));
          e = closeEntry(e, autoAt, 'auto_end_of_night', autoRan, sched.classes, o);
          e = adminEditEntry(e, { clockInMs: inMs, clockOutMs: at(date, '18:10'), reason: 'Forgot to clock out; left at 6:10 pm (TEST)', editor: 'Admin (TEST)' }, at(addDays(date, 1), '10:05'), sched.classes, tt);
        } else {
          const outMs = at(date, staff.key === 'gabe' ? `18:${10 + k * 2}` : `17:0${k}`);
          // …and Gabe tapped out 25 min after he finished one night, and set the earlier time.
          const lateOut = staff.key === 'gabe' && k === 3;
          const tapMs = lateOut ? outMs + 25 * 60_000 : outMs;
          e = touchLastSeen(e, tapMs);
          e = clockOutSelf(e, { nowMs: tapMs, atMs: lateOut ? outMs : undefined, by: staff.label }, sched.classes, o);
        }
        out[e.entry_id] = e;
      }
    }
    this.persist();
    return out;
  }

  private async timeDb(): Promise<Record<string, TimeEntry>> {
    if (!this.timeEntries) {
      const saved = await get<Record<string, TimeEntry>>(this.timeKey).catch(() => undefined);
      if (saved) this.timeEntries = saved;
      else {
        this.timeEntries = this.seedTimeEntries(await this.db());
        await set(this.timeKey, this.timeEntries).catch(() => undefined);
      }
    }
    return this.timeEntries;
  }

  async upsertTimeEntry(entry: TimeEntry): Promise<TimeEntry> {
    await this.net();
    this.failIfSimulated();
    if (entry.gym_id !== this.gymId) throw new ApiError(403, 'wrong_gym', 'That time entry belongs to another gym.');
    if (!entry.entry_id || !entry.staff_id || !entry.clock_in_at) throw new ApiError(422, 'bad_time_entry', 'Time entry is missing required fields.');
    const all = await this.timeDb();
    const cur = all[entry.entry_id];
    // Idempotent and last-write-wins by updated_at, so a retried or out-of-order send can't undo a newer edit.
    if (cur && Date.parse(cur.updated_at) > Date.parse(entry.updated_at)) return cur;
    all[entry.entry_id] = { ...entry };
    await set(this.timeKey, all).catch(() => undefined);
    return all[entry.entry_id];
  }

  async listTimeEntries(adminToken: string): Promise<TimeEntry[]> {
    await this.net();
    this.session(adminToken, 'admin');
    const all = await this.timeDb();
    return Object.values(all).sort((a, b) => Date.parse(b.clock_in_at) - Date.parse(a.clock_in_at));
  }


  async listStoreItems(): Promise<StoreItem[]> {
    await this.net();
    return STORE_ITEMS.map((i) => ({ ...i }));
  }

  async recordStoreSale(req: {
    studentId: string;
    itemId: string;
    itemName: string;
    category: StoreCategory;
    priceCents: number;
    paymentStatus: StorePaymentStatus;
    clientRequestId: string;
  }): Promise<StoreSale> {
    await this.net();
    this.failIfSimulated();
    const st = await this.db();
    if (st.requests[req.clientRequestId]) {
      const existing = st.storeSales.find((s) => s.id === st.requests[req.clientRequestId]);
      if (existing) return existing;
    }
    const student = st.students[req.studentId];
    if (!student) throw new ApiError(404, 'not_found', 'That student was not found.');
    const sale: StoreSale = {
      id: `recTESTsale${String(st.seq + 1).padStart(3, '0')}`,
      studentId: student.id,
      studentName: student.fullName,
      itemId: req.itemId,
      itemName: req.itemName,
      category: req.category,
      priceCents: req.priceCents,
      currency: 'USD',
      paymentStatus: req.paymentStatus,
      recordedAt: new Date().toISOString(),
      mock: true,
    };
    st.seq += 1;
    st.storeSales.push(sale);
    st.requests[req.clientRequestId] = sale.id;
    this.persist();
    return sale;
  }

  async listStoreSales(studentId: string): Promise<StoreSale[]> {
    await this.net();
    const st = await this.db();
    return st.storeSales.filter((s) => s.studentId === studentId).reverse();
  }

  // ---------- Test tools ----------

  async reset(): Promise<void> {
    const ks = await keys().catch(() => [] as IDBValidKey[]);
    await Promise.all(ks.filter((k) => typeof k === 'string' && k.startsWith(this.photoPrefix)).map((k) => del(k)));
    for (const url of this.blobUrls.values()) URL.revokeObjectURL(url);
    this.blobUrls.clear();
    this.sessions.clear();
    this.state = buildFixtures(todayInStudioTz(), this.gymId);
    await set(this.stateKey, this.state);
    this.timeEntries = null;
    await del(this.timeKey).catch(() => undefined);
  }
}
