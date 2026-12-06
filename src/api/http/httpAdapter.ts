import type { ContractorPaperwork, ContractorPaperworkAll, TimeOffAll, TimeOffNote, PayrollClockInput, CoachNotification, ActionItemsList, ActionItemDetail, ActionItemRecent, ActionItemWrite, ActionItemWriteResult, ContractorPayHistory, ContractorClasses } from '../contract';
// Phase 2 ONLY — not used by this build. src/api/index.ts always returns the
// mock adapter in Phase 1.
//
// When Gabe approves Phase 2, this adapter talks to the studio proxy (Cloudflare
// Worker or Vercel function; hosting is an open question). The proxy, not the
// iPad, holds the Airtable token. This file contains no credentials, no Airtable
// URLs, and no Airtable field IDs: only the proxy routes from contract.ts.
import {
  type AttendanceHistory,
  type ClassEvaluation,
  type CurriculumStatus,
  type EvaluationPicks,
  type MotdState,
  type RollingReport,
  type CoachRating,
  type CoachRatingEntry,
  type CoachNoteResult,
  type CoachNotes,
  type CoachPinChange,
  type CoachPinsStatus,
  type FeedbackInput,
  type PayrollAdminInput,
  type PayrollAdminView,
  type PayrollMe,
  type FeedbackItem,
  type NoteScope,
  type SaleRecord,
  type SaleRequest,
  type StoreConfig,
  type PromotionAwardResult,
  type PromotionBoard,
  type PromotionCheck,
  type PromotionUndoCheck,
  type PromotionUndoResult,
  type SotmAwardResult,
  type OfficeMemberships,
  type AdminPinsStatus,
  type AdminPinChange,
  type AdminPinChangeResult,
  type OfficeWalkIns,
  ApiError,
  NetworkError,
  BadResponseError,
  NEVER_WRITE_FIELDS,
  type AddToRosterRequest,
  type Attachment,
  type AttendancePatch,
  type AuthSession,
  type ClassRatesResponse,
  type GuardianContact,
  type Pronoun,
  type AbsenceCheckResult,
  type SmsSendResult,
  type SmsStatus,
  type OfficeStatus,
  type OfficeActionInput,
  type OfficeActionResult,
  type RetentionStudents,
  type RetentionWindow,
  type LostFoundItem,
  type OfficeToday,
  type GuardiansInfo,
  type ReviewersInfo,
  type ReviewerSession,
  type ReviewSendRequest,
  type ReviewSendResult,
  type ReviewAuditEntry,
  type NewStudentAddRequest,
  type NewStudentResult,
  type PlaceholderConvertInfo,
  type PlaceholderConvertRequest,
  type PlaceholderResolveInfo,
  type PlaceholderResolveRequest,
  type CoachDetail,
  type CoachStudentPick,
  type WalkInRequest,
  type MembershipDetail,
  type EnrollmentSuggestion,
  type EnrollmentSuggestionRequest,
  type DetailEditStatus,
  type ClosuresResponse,
  type ScheduleResponse,
  type RecentMessage,
  type PinRole,
  type PinSettings,
  type NewStudentRequest,
  type NewStudentResponse,
  type ProxyApi,
  type RosterChangeItem,
  type RosterResponse,
  type RosterRow,
  type StudentFacing,
  type StudentSearchResult,
  type CoachSchedule,
  type TimeEntry,
  type StoreItem,
  type StoreSale,
  type StoreCategory,
  type StorePaymentStatus,
  type CoachLogin,
  type LoginCoaches,
} from '../contract';
import { COACH_HIDE_DETAIL } from '../../domain/hideRow';
import { busyWait, dedupe, gated, isPreferred } from './requestGate';

/** v1.10.2: parse a 2xx body; a non-JSON body becomes a clear BadResponseError instead of a bare SyntaxError. */
export async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    const t = text.trim();
    throw new BadResponseError(res.status, !t ? 'empty' : t.charAt(0) === '<' ? 'html' : 'other');
  }
}

/**
 * v1.14.34 (Gabe item 7): a random id for this browser (kept in localStorage), sent with every request so the server counts wrong
 * PINs per DEVICE: one iPad's wrong tries never lock out the other iPads on the studio wifi. It identifies nothing else.
 */
const DEVICE_KEY = 'mima:device-id';
let memDevice: string | null = null;
export function deviceId(): string {
  try {
    const have = localStorage.getItem(DEVICE_KEY);
    if (have && /^[A-Za-z0-9_-]{16,64}$/.test(have)) return have;
  } catch {
    /* private mode: memory only */
  }
  if (!memDevice) {
    const b = new Uint8Array(18);
    (globalThis.crypto ?? ({} as Crypto)).getRandomValues?.(b);
    memDevice = Array.from(b, (x) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[x & 63]).join('');
    if (memDevice.length < 16 || /^A+$/.test(memDevice)) memDevice = `d${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^A-Za-z0-9]/g, '').padEnd(16, 'x').slice(0, 40);
  }
  try {
    localStorage.setItem(DEVICE_KEY, memDevice);
  } catch {
    /* ignore */
  }
  return memDevice;
}

/** Busy answers that a quick retry would not fix (Gemini review of v1.14.44, 2.1). */
const NO_RETRY_CODES = new Set(['locked_out', 'auth_rate', 'device_rate', 'ip_rate']);

export class HttpProxyAdapter implements ProxyApi {
  readonly mode = 'http' as const;
  private session: string | null = null;

  /** v1.8.5: give up on a hung request after this long (photo uploads get longer). */
  static TIMEOUT_MS = 25_000;
  static UPLOAD_TIMEOUT_MS = 60_000;
  /** v1.14.81 (CALAHR item 3): the roster read gives up sooner (the app then retries once, then shows a saved copy or Try again). */
  static ROSTER_TIMEOUT_MS = 12_000;
  /** v1.14.90 (CALAHR item 12: "Checking…" ~40 s then "No wifi"): a PIN check gives up sooner and is tried once more. */
  static PIN_TIMEOUT_MS = 12_000;
  /** v1.14.100 (CALAHR on TEST 1.14.95, item 13, LIVE blocker: "Loading coaches…" for over 60 s): the coach lists (the login's
   * "Who's coaching?" and the "Who are you?" picker) give up sooner, go ahead of background reads, and a timeout is tried once more. */
  static COACH_LIST_TIMEOUT_MS = 12_000;
  /** Sync resilience: an attendance write stuck on a dropped Wi-Fi socket times out sooner so the queue retries instead of sitting for 25 s+. */
  static WRITE_TIMEOUT_MS = 12_000;
  static isCoachList(path: string): boolean {
    return path === '/api/auth/coaches' || path === '/api/review/reviewers';
  }
  static isPinCheck(path: string): boolean {
    return path === '/api/auth' || path === '/api/auth/coach' || path === '/api/review/auth';
  }
  static isAttendanceWrite(method: string, path: string): boolean {
    return method === 'PATCH' && path.startsWith('/api/attendance/');
  }

  constructor(
    private baseUrl: string,
    readonly gymId: string,
  ) {}

  /** v1.14.43 (CALAHR 23 Nov A/B): a GET answered 429 / 503 (server or Airtable busy) is tried again after these pauses. */
  static BUSY_RETRY_MS = [1_200, 3_000];

  private async call<T>(method: string, path: string, body?: unknown, raw?: Blob, extraHeaders?: Record<string, string>, asBlob = false): Promise<T> {
    // v1.14.43 (CALAHR 23 Nov A): Office tabs opened together could get one busy answer and show "Couldn't save" / "Could not
    // load". Reads (GET only, never a write) wait a moment and try again before the error reaches the screen.
    // v1.14.52 (CALAHR round 4, item 1): every request goes through the device's request gate (a few at a time, paced
    // under the server's per-device brake); identical reads in flight share one request; a retry wait shows "Busy, retrying".
    if (method === 'GET' && !raw) {
      const key = `${path}|${this.session ?? ''}|${extraHeaders ? JSON.stringify(extraHeaders) : ''}|${asBlob ? 'b' : 'j'}`;
      return dedupe(key, async () => {
        const coachList = HttpProxyAdapter.isCoachList(path);
        let timeoutRetried = false;
        for (let i = 0; ; i++) {
          try {
            // The roster read goes ahead of other queued reads (item 2: a past date must not wait behind prefetches); v1.14.100: so do
            // the coach lists (a coach waiting to sign in must not queue behind photo / detail prefetches).
            return await gated(() => this.callOnce<T>(method, path, body, raw, extraHeaders, asBlob), path.startsWith('/api/roster') || isPreferred(path) || coachList ? 'high' : 'normal');
          } catch (e) {
            // v1.14.100: a coach list that got no answer in time (a cold server) is asked once more right away, like a PIN check (1.14.90).
            if (coachList && !timeoutRetried && e instanceof NetworkError && e.timedOut) {
              timeoutRetried = true;
              i--;
              continue;
            }
            const pause = HttpProxyAdapter.BUSY_RETRY_MS[i];
            // Gemini review of v1.14.44 (2.1): never retry the PIN brake (auth_rate) or a per-device/per-wifi brake (a few seconds
            // won't clear a per-minute limit, and retrying only spends more of it). A little jitter keeps iPads from retrying together.
            if (pause === undefined || !(e instanceof ApiError) || (e.status !== 429 && e.status !== 503) || NO_RETRY_CODES.has(e.code)) throw e;
            await busyWait(pause + Math.floor(Math.random() * 300));
          }
        }
      });
    }
    if (HttpProxyAdapter.isPinCheck(path)) {
      // v1.14.90: a PIN check that got no answer in time (a cold server) is sent once more right away. Only a timeout is retried:
      // a wrong PIN, a lockout or any other answer comes back at once, so no extra failed try is ever counted.
      try {
        return await gated(() => this.callOnce<T>(method, path, body, raw, extraHeaders, asBlob), 'write');
      } catch (e) {
        if (!(e instanceof NetworkError && e.timedOut)) throw e;
        return gated(() => this.callOnce<T>(method, path, body, raw, extraHeaders, asBlob), 'write');
      }
    }
    return gated(() => this.callOnce<T>(method, path, body, raw, extraHeaders, asBlob), 'write');
  }

  private async callOnce<T>(method: string, path: string, body?: unknown, raw?: Blob, extraHeaders?: Record<string, string>, asBlob = false): Promise<T> {
    const headers: Record<string, string> = { 'X-Gym-Id': this.gymId, 'X-Mima-Device': deviceId(), ...extraHeaders };
    if (this.session) headers['Authorization'] = `Bearer ${this.session}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    // v1.8.5 robustness + sync resilience: a request that hangs (wifi switch, dead socket, Airtable stuck, or a stalled body stream)
    // ALWAYS gives up at `limit` and throws a timed-out NetworkError — even on Safari 12 without AbortController — so the queue retries.
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const limit = raw ? HttpProxyAdapter.UPLOAD_TIMEOUT_MS : path.startsWith('/api/roster?') ? HttpProxyAdapter.ROSTER_TIMEOUT_MS
      : HttpProxyAdapter.isPinCheck(path) ? HttpProxyAdapter.PIN_TIMEOUT_MS : HttpProxyAdapter.isCoachList(path) ? HttpProxyAdapter.COACH_LIST_TIMEOUT_MS
      : HttpProxyAdapter.isAttendanceWrite(method, path) ? Math.min(HttpProxyAdapter.WRITE_TIMEOUT_MS, HttpProxyAdapter.TIMEOUT_MS) : HttpProxyAdapter.TIMEOUT_MS;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        if (ctrl) {
          try {
            ctrl.abort();
          } catch {
            /* ignore */
          }
        }
        reject(new NetworkError('Request timed out', true));
      }, limit);
    });
    const runFetch = async (): Promise<T> => {
      let res: Response;
      try {
        res = await fetch(this.baseUrl + path, {
          method,
          headers,
          body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
          ...(ctrl ? { signal: ctrl.signal } : {}),
        });
      } catch {
        // v1.9.2: our own timeout fired = the server is slow, not "no wifi" (the message says so; retries are unchanged).
        if (timedOut || ctrl?.signal.aborted) throw new NetworkError('Request timed out', true);
        throw new NetworkError();
      }
      if (!res.ok) {
        let code = 'error';
        let message = res.statusText;
        let row: RosterRow | undefined;
        let matches: CoachStudentPick[] | undefined;
        let created: { id: string; name: string } | undefined;
        try {
          const j = await res.json();
          code = j.code ?? j.error ?? code;
          message = j.message ?? message;
          if (j.row && typeof j.row === 'object') row = j.row as RosterRow;
          if (Array.isArray(j.matches)) matches = j.matches as CoachStudentPick[];
          if (typeof j.studentId === 'string') created = { id: j.studentId, name: typeof j.name === 'string' ? j.name : '' };
        } catch {
          /* non-JSON error */
        }
        // v1.14.43 (CALAHR 23 Nov A): HTTP/2 has no status text, so a bare 429 / 5xx used to reach the screen with no words.
        if (!message) message = res.status === 429 ? 'The studio app is busy right now. Wait a moment, then try again.' : res.status >= 500 ? 'The server or Airtable is busy. Try again in a minute.' : '';
        const err = new ApiError(res.status, code, message);
        if (row) err.row = row;
        if (matches) err.matches = matches;
        if (created) {
          err.studentId = created.id;
          err.studentName = created.name;
        }
        throw err;
      }
      if (asBlob) return (await res.blob()) as unknown as T;
      return readJson<T>(res);
    };
    const task = runFetch();
    task.catch(() => undefined);
    try {
      return await Promise.race([task, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async auth(pin: string, role: PinRole, opts?: { remember?: boolean; personal?: string | null }) {
    const out = await this.call<AuthSession & { trust?: string; offlineCoachPasscodes?: boolean }>('POST', '/api/auth', { pin, role, ...(opts?.remember && role === 'studio' ? { remember: true } : {}) }, undefined, opts?.personal ? { 'X-Reviewer-Token': opts.personal } : undefined);
    if (role === 'studio') this.session = out.token;
    return out;
  }
  officeFromSession(personal: string) {
    return this.call<AuthSession>('POST', '/api/auth', { role: 'admin', fromSession: true }, undefined, { 'X-Reviewer-Token': personal });
  }
  async authTrusted(trust: string) {
    const out = await this.call<AuthSession>('POST', '/api/auth/trusted', { trust });
    this.session = out.token;
    return out;
  }
  loginCoaches() {
    return this.call<LoginCoaches>('GET', '/api/auth/coaches');
  }
  offlineCoaches(deviceTrust: string) {
    return this.call<{ coaches: import('../contract').OfflineCoachVerifier[] }>('POST', '/api/auth/offline-coaches', { trust: deviceTrust });
  }
  setDeviceToken(token: string | null) {
    this.session = token;
  }
  coachPhotos(deviceTrust: string) {
    return this.call<{ photos: Record<string, string> }>('POST', '/api/auth/coach-photos', { trust: deviceTrust });
  }
  async coachLogin(coach: string, pin: string, opts?: { remember?: boolean; activate?: boolean }) {
    const out = await this.call<CoachLogin>('POST', '/api/auth/coach', { coach, pin, ...(opts?.remember ? { remember: true } : {}) });
    if (opts?.activate !== false) this.session = out.token;
    return out;
  }
  changeMyPin(body: { coach: string; currentPin: string; newPin: string; confirmPin: string }) {
    return this.call<{ ok: true; coach: string }>('POST', '/api/auth/coach-pin', body);
  }
  coachTrusted(trust: string) {
    return this.call<ReviewerSession>('POST', '/api/auth/coach-trusted', { trust });
  }
  signOutDevice(tokens: { device?: string | null; coach?: string | null }) {
    // Gemini review of v1.14.44 (1.1): after "Sign out this device" this tab no longer holds the iPad session either.
    return this.call<{ ok: true }>('POST', '/api/auth/signout', { ...(tokens.device ? { device: tokens.device } : {}), ...(tokens.coach ? { coach: tokens.coach } : {}) }).finally(() => {
      this.session = null;
    });
  }

  getRoster(date: string) {
    return this.call<RosterResponse>('GET', `/api/roster?date=${encodeURIComponent(date)}`);
  }

  /** v1.14.19 (Gabe item 2): class weekdays + closed dates. */
  getSchedule() {
    return this.call<ScheduleResponse>('GET', '/api/schedule');
  }

  patchAttendance(id: string, patch: AttendancePatch, coachToken?: string) {
    for (const k of Object.keys(patch)) {
      if ((NEVER_WRITE_FIELDS as readonly string[]).includes(k)) throw new Error(`Refusing to write ${k}`);
    }
    return this.call<RosterRow>('PATCH', `/api/attendance/${encodeURIComponent(id)}`, patch, undefined, coachToken ? { 'X-Coach-Token': coachToken } : undefined);
  }

  /** v1.6.0: PATCH /api/attendance/:id/hide with the coach session. The server writes only the hidden value. */
  hideAttendance(id: string, coachToken: string) {
    return this.call<RosterRow>('PATCH', `/api/attendance/${encodeURIComponent(id)}/hide`, { attendanceDetail: COACH_HIDE_DETAIL }, undefined, { 'X-Coach-Token': coachToken });
  }

  /** v1.7.0: coach-only Students search (id, name, photo, active). */
  async coachSearchStudents(q: string, all: boolean, coachToken: string) {
    const qs = new URLSearchParams({ q });
    if (all) qs.set('all', '1');
    const out = await this.call<{ students: CoachStudentPick[] }>('GET', `/api/students?${qs}`, undefined, undefined, { 'X-Coach-Token': coachToken });
    return out.students;
  }

  /** v1.7.0: coach-only, writes student_linked only. */
  changeStudent(id: string, studentId: string, coachToken: string) {
    return this.call<RosterRow>('PATCH', `/api/attendance/${encodeURIComponent(id)}/student`, { studentId }, undefined, { 'X-Coach-Token': coachToken });
  }

  /** v1.11.3: pre-fill + duplicates for a placeholder-linked row (read only). */
  getPlaceholderConvert(rowId: string, coachToken: string) {
    return this.call<PlaceholderConvertInfo>('GET', `/api/placeholder-convert?rowId=${encodeURIComponent(rowId)}`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }

  /** t282u: ranked suggestions for a placeholder booking (read only). */
  getPlaceholderResolve(rowId: string, coachToken: string) {
    return this.call<PlaceholderResolveInfo>('GET', `/api/placeholder-resolve?rowId=${encodeURIComponent(rowId)}`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }

  /** t282u: relink this row's student_linked only. */
  resolvePlaceholder(req: PlaceholderResolveRequest, coachToken: string) {
    const body: Record<string, string | boolean> = { rowId: req.rowId, studentId: req.studentId };
    return this.call<{ row: RosterRow; duplicateRowId: string | null }>('POST', '/api/placeholder-resolve', body, undefined, { 'X-Coach-Token': coachToken });
  }

  /** v1.11.3: one Students create + one relink. */
  convertPlaceholder(req: PlaceholderConvertRequest, coachToken: string) {
    return this.call<{ row: RosterRow; studentId: string }>('POST', '/api/placeholder-convert', { ...req }, undefined, { 'X-Coach-Token': coachToken });
  }

  /** v1.7.0: coach-only walk-in create. */
  addWalkIn(req: WalkInRequest, coachToken: string) {
    const body: Record<string, string | boolean> = { studentId: req.studentId, classId: req.classId, date: req.date };
    if (req.detail && req.detail !== 'Make Up') body.detail = req.detail;
    if (req.newStudent) body.newStudent = true;
    return this.call<RosterRow>('POST', '/api/attendance', body, undefined, { 'X-Coach-Token': coachToken });
  }

  /** v1.7.8: coach-only brand-new student (Students + Guardians + the walk-in row). */
  addNewStudent(req: NewStudentAddRequest, coachToken: string) {
    return this.call<NewStudentResult>('POST', '/api/students/new', { ...req }, undefined, { 'X-Coach-Token': coachToken });
  }

  unhideToMakeup(rowId: string, coachToken: string) {
    return this.call<RosterRow>('POST', `/api/attendance/${encodeURIComponent(rowId)}/unhide`, {}, undefined, { 'X-Coach-Token': coachToken });
  }

  addToRoster(req: AddToRosterRequest) {
    return this.call<RosterRow>('POST', '/api/attendance', req);
  }

  getStudentFacing(id: string) {
    return this.call<StudentFacing>('GET', `/api/attendance/${encodeURIComponent(id)}/student`);
  }
  /** v1.14.4: GET /api/attendance/:id/history (every row; read only). */
  async getAttendanceHistory(id: string) {
    return (await this.call<{ attendanceHistory: AttendanceHistory | null }>('GET', `/api/attendance/${encodeURIComponent(id)}/history`)).attendanceHistory ?? null;
  }

  /** v1.7.4: GET /api/attendance/:id/coach needs the coach session too (X-Coach-Token). */
  getCoachDetail(id: string, coachToken?: string) {
    return this.call<CoachDetail>('GET', `/api/attendance/${encodeURIComponent(id)}/coach`, undefined, undefined, coachToken ? { 'X-Coach-Token': coachToken } : undefined);
  }

  /** v1.8.0: POST /api/session/refresh (renews the coach session while active). */
  refreshCoachSession(coachToken: string) {
    return this.call<AuthSession>('POST', '/api/session/refresh', {}, undefined, { 'X-Coach-Token': coachToken });
  }

  /** v1.12.0 (Gabe t268u): Move of the Day (pending server store). */
  getMoveOfDay(date: string) {
    return this.call<MotdState>('GET', `/api/move-of-day?date=${encodeURIComponent(date)}`);
  }
  setMoveOfDay(rowId: string, date: string, on: boolean, coachToken: string) {
    return this.call<MotdState>('POST', '/api/move-of-day', { rowId, date, on }, undefined, { 'X-Coach-Token': coachToken });
  }
  /** v1.14.7: a student's own Move of the Day claim (iPad session only). */
  claimMoveOfDay(rowId: string, date: string, on: boolean) {
    return this.call<MotdState>('POST', '/api/move-of-day', { rowId, date, on, claim: true });
  }
  /** v1.14.7: class evaluations + the AI picks (coach session). */
  getEvaluations(date: string, coachToken: string) {
    return this.call<{ date: string; evaluations: ClassEvaluation[] }>('GET', `/api/evaluations?date=${encodeURIComponent(date)}`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  saveEvaluation(input: { date: string; classId: string; transcript: string; curriculum: { planned?: string | null; status: CurriculumStatus | null; note?: string } }, coachToken: string) {
    return this.call<{ ok: true; date: string; evaluations: ClassEvaluation[] }>('POST', '/api/evaluations', input, undefined, { 'X-Coach-Token': coachToken });
  }
  aiEvaluation(input: { transcript: string; instruction?: string; planned?: string | null; students: { rowId: string; name: string }[] }, coachToken: string) {
    return this.call<EvaluationPicks>('POST', '/api/ai/evaluation', input, undefined, { 'X-Coach-Token': coachToken });
  }

  /** v1.13.0 (Gabe t291u): coach ratings (server Blobs store, no Airtable). */
  getRatings(date: string, coachToken: string) {
    return this.call<{ date: string; ratings: CoachRatingEntry[]; pending: boolean }>('GET', `/api/ratings?date=${encodeURIComponent(date)}`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  setRating(rowId: string, date: string, rating: CoachRating | null, coachToken: string) {
    return this.call<{ date: string; ratings: CoachRatingEntry[]; pending: boolean }>('POST', '/api/ratings', { rowId, date, rating }, undefined, { 'X-Coach-Token': coachToken });
  }

  /** v1.8.0: GET /api/attendance/:id/guardians (coach session, read only). */
  async getGuardians(attendanceId: string, coachToken: string) {
    const out = await this.call<{ guardians: GuardianContact[]; pronoun?: Pronoun | null }>('GET', `/api/attendance/${encodeURIComponent(attendanceId)}/guardians`, undefined, undefined, { 'X-Coach-Token': coachToken });
    const p = out.pronoun;
    return { guardians: out.guardians ?? [], pronoun: p === 'he' || p === 'she' || p === 'they' ? p : null };
  }

  /** v1.8.5: POST /api/absence/check (coach session, read only). */
  async checkAbsences(rowIds: string[], coachToken: string) {
    const out = await this.call<{ results: AbsenceCheckResult[] }>('POST', '/api/absence/check', { rowIds }, undefined, { 'X-Coach-Token': coachToken });
    return out.results ?? [];
  }

  /** v1.8.4: GET /api/store/prices (iPad session, read only). */
  getStorePrices() {
    return this.call<{ live: boolean; prices: Record<string, number>; priceList?: boolean }>('GET', '/api/store/prices');
  }

  /** v1.8.3: GET /api/sms/status (iPad session). */
  getSmsStatus() {
    return this.call<SmsStatus>('GET', '/api/sms/status');
  }

  /** v1.8.3: POST /api/sms/send (coach session). */
  sendSms(req: { to: string; text: string; requestId: string; confirmDuplicate?: boolean }, coachToken: string) {
    return this.call<SmsSendResult>('POST', '/api/sms/send', req, undefined, { 'X-Coach-Token': coachToken });
  }

  /** v1.9.0: end-of-day review with personal reviewer PINs. */
  getReviewers() {
    return this.call<ReviewersInfo>('GET', '/api/review/reviewers');
  }
  reviewerAuth(reviewer: string, pin: string, opts?: { phone?: boolean; remember?: boolean; clockAction?: 'in' | 'out' | 'identify' }) {
    return this.call<ReviewerSession>('POST', '/api/review/auth', { reviewer, pin, ...(opts?.clockAction ? { clockAction: opts.clockAction } : {}), ...(opts?.phone ? { phone: true } : {}), ...(opts?.phone && opts.remember ? { remember: true } : {}) });
  }
  reviewSend(req: ReviewSendRequest, reviewerToken: string) {
    return this.call<ReviewSendResult>('POST', '/api/review/send', req, undefined, { 'X-Reviewer-Token': reviewerToken });
  }
  async getReviewLog(date: string, reviewerToken: string) {
    const out = await this.call<{ entries: ReviewAuditEntry[] }>('GET', `/api/review/log?date=${encodeURIComponent(date)}`, undefined, undefined, { 'X-Reviewer-Token': reviewerToken });
    return out.entries;
  }

  /** v1.9.0: Office mode (read only). */
  getOfficeStatus(coachToken?: string) {
    return this.call<OfficeStatus>('GET', '/api/office/status', undefined, undefined, coachToken ? { 'X-Coach-Token': coachToken } : undefined);
  }
  getOfficeToday(adminToken: string) {
    return this.call<OfficeToday>('GET', '/api/office/today', undefined, undefined, { 'X-Coach-Token': adminToken });
  }
  getOfficeGuardians(studentId: string, adminToken: string) {
    return this.call<GuardiansInfo>('GET', `/api/office/students/${encodeURIComponent(studentId)}/guardians`, undefined, undefined, { 'X-Coach-Token': adminToken });
  }
  /** v1.9.1 (P2): Office writes (server flag MIMA_OFFICE_WRITES, off by default). */
  officeAction(studentId: string, input: OfficeActionInput, adminToken: string) {
    return this.call<OfficeActionResult>('POST', `/api/office/students/${encodeURIComponent(studentId)}/action`, input, undefined, { 'X-Coach-Token': adminToken });
  }
  officeUndo(logId: string, adminToken: string) {
    return this.call<OfficeActionResult>('POST', '/api/office/undo', { logId }, undefined, { 'X-Coach-Token': adminToken });
  }
  /** v1.9.4: Office > Memberships, READ only. */
  getOfficeMemberships(adminToken: string) {
    return this.call<OfficeMemberships>('GET', '/api/office/memberships', undefined, undefined, { 'X-Coach-Token': adminToken });
  }
  /** v1.9.6: Office > Added by hand, READ only. */
  /** v1.10.10 (Gabe t259u): Office > Passwords & PINs. */
  /** v1.12.x (Gabe t266u / t267u). */
  getCoachNotes(rowId: string, coachToken: string) {
    return this.call<CoachNotes>('GET', `/api/attendance/${encodeURIComponent(rowId)}/notes`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  addCoachNote(rowId: string, input: { scope: NoteScope; text: string; requestId: string }, coachToken: string, personalToken?: string | null) {
    return this.call<CoachNoteResult>('POST', `/api/attendance/${encodeURIComponent(rowId)}/notes`, input, undefined, { 'X-Coach-Token': coachToken, ...(personalToken ? { 'X-Reviewer-Token': personalToken } : {}) });
  }
  getNotifications(mine: boolean, coachToken: string, personalToken?: string) {
    return this.call<{ items: CoachNotification[] }>('GET', `/api/notifications${mine ? '?mine=1' : ''}`, undefined, undefined, { 'X-Coach-Token': coachToken, ...(personalToken ? { 'X-Reviewer-Token': personalToken } : {}) });
  }
  getPayrollMe(month: string | null, personalToken: string) {
    return this.call<PayrollMe>('GET', `/api/payroll/me${month ? `?month=${encodeURIComponent(month)}` : ''}`, undefined, undefined, { 'X-Reviewer-Token': personalToken });
  }
  payrollClock(input: PayrollClockInput, personalToken: string) {
    return this.call<{ ok: true; repeat?: boolean } & PayrollMe>('POST', '/api/payroll/clock', input, undefined, { 'X-Reviewer-Token': personalToken });
  }
  /** v1.14.5: GET / POST /api/admin/rolling-attendance (Admin). A refused create still returns the report. */
  getRollingPlan(adminToken: string) {
    return this.call<RollingReport>('GET', '/api/admin/rolling-attendance', undefined, undefined, { 'X-Coach-Token': adminToken });
  }
  runRolling(input: { confirm: string; acceptBuiltInClosures: boolean }, adminToken: string) {
    return this.call<RollingReport>('POST', '/api/admin/rolling-attendance', input, undefined, { 'X-Coach-Token': adminToken });
  }
  getContractorPaperwork(personalToken: string) {
    return this.call<ContractorPaperwork>('GET', '/api/contractor/paperwork', undefined, undefined, { 'X-Reviewer-Token': personalToken });
  }
  markContractorPaperwork(input: { item: string; done: boolean }, personalToken: string) {
    return this.call<ContractorPaperwork>('POST', '/api/contractor/paperwork', input, undefined, { 'X-Reviewer-Token': personalToken });
  }
  getContractorPaperworkAll(adminToken: string) {
    return this.call<ContractorPaperworkAll>('GET', '/api/contractor/paperwork/all', undefined, undefined, { 'X-Coach-Token': adminToken });
  }
  getTimeOff(personalToken: string) {
    return this.call<{ items: TimeOffNote[] }>('GET', '/api/contractor/timeoff', undefined, undefined, { 'X-Reviewer-Token': personalToken });
  }
  writeTimeOff(input: { from: string; to: string; note?: string } | { id: string; withdraw: true }, personalToken: string) {
    return this.call<{ items: TimeOffNote[] }>('POST', '/api/contractor/timeoff', input, undefined, { 'X-Reviewer-Token': personalToken });
  }
  getTimeOffAll(adminToken: string) {
    return this.call<TimeOffAll>('GET', '/api/contractor/timeoff/all', undefined, undefined, { 'X-Coach-Token': adminToken });
  }
  getContractorPayHistory(year: number | null, personalToken: string) {
    const q = year != null ? `?year=${encodeURIComponent(String(year))}` : '';
    return this.call<ContractorPayHistory>('GET', `/api/contractor/pay-history${q}`, undefined, undefined, { 'X-Reviewer-Token': personalToken });
  }
  getContractorClasses(personalToken: string) {
    return this.call<ContractorClasses>('GET', '/api/contractor/classes', undefined, undefined, { 'X-Reviewer-Token': personalToken });
  }
  getPayrollAdmin(month: string | null, adminToken: string) {
    return this.call<PayrollAdminView>('GET', `/api/payroll/admin${month ? `?month=${encodeURIComponent(month)}` : ''}`, undefined, undefined, { 'X-Coach-Token': adminToken });
  }
  payrollAdmin(input: PayrollAdminInput, adminToken: string) {
    return this.call<{ ok: true } & PayrollAdminView>('POST', '/api/payroll/admin', input, undefined, { 'X-Coach-Token': adminToken });
  }
  getCoachPins(adminToken: string) {
    return this.call<CoachPinsStatus>('GET', '/api/admin/coaches', undefined, undefined, { 'X-Coach-Token': adminToken });
  }
  changeCoachPin(input: CoachPinChange, adminToken: string) {
    return this.call<CoachPinsStatus>('POST', '/api/admin/coaches', input, undefined, { 'X-Coach-Token': adminToken });
  }
  sendFeedback(input: FeedbackInput, personalToken: string) {
    return this.call<{ ok: true; id: string }>('POST', '/api/feedback', input, undefined, { 'X-Reviewer-Token': personalToken });
  }
  async myFeedback(personalToken: string) {
    return (await this.call<{ items: FeedbackItem[] }>('GET', '/api/feedback', undefined, undefined, { 'X-Reviewer-Token': personalToken })).items;
  }
  getStoreConfig(coachToken: string) {
    return this.call<StoreConfig>('GET', '/api/store/config', undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  getConsentTemplate(req: { itemKey: string; discountCents: number; studentFirst: string; parentFirst: string; soldOn?: string }, coachToken: string) {
    return this.call<{ text: string }>('POST', '/api/store/consent/template', req, undefined, { 'X-Coach-Token': coachToken });
  }
  async getOpenSales(coachToken: string) {
    return (await this.call<{ sales: SaleRecord[] }>('GET', '/api/store/sales?scope=open', undefined, undefined, { 'X-Coach-Token': coachToken })).sales;
  }
  checkConsents(coachToken: string) {
    return this.call<{ checked: number; changed: string[]; quo: string; sales: SaleRecord[] }>('POST', '/api/store/consent/check', {}, undefined, { 'X-Coach-Token': coachToken });
  }
  resolveConsent(saleId: string, decision: 'yes' | 'no' | 'expired', coachToken: string, personalToken: string) {
    return this.call<{ ok: true; sale: SaleRecord }>('POST', '/api/store/consent/resolve', { saleId, decision }, undefined, { 'X-Coach-Token': coachToken, 'X-Reviewer-Token': personalToken });
  }
  simulateConsent(saleId: string, reply: string, coachToken: string) {
    return this.call<{ ok: true; sale: SaleRecord }>('POST', '/api/store/consent/simulate', { saleId, reply }, undefined, { 'X-Coach-Token': coachToken });
  }
  simulateOwnerReply(reply: string, coachToken: string) {
    return this.call<{ ok: true; approved: string[]; held: string[]; sales: SaleRecord[] }>('POST', '/api/store/consent/simulate-owner', { reply }, undefined, { 'X-Coach-Token': coachToken });
  }
  recordSale(req: SaleRequest, coachToken: string, personalToken: string) {
    return this.call<{ ok: true; sale: SaleRecord; repeat?: boolean }>('POST', '/api/store/sale', req, undefined, { 'X-Coach-Token': coachToken, 'X-Reviewer-Token': personalToken });
  }
  async getSales(date: string, coachToken: string) {
    return (await this.call<{ sales: SaleRecord[] }>('GET', `/api/store/sales?date=${encodeURIComponent(date)}`, undefined, undefined, { 'X-Coach-Token': coachToken })).sales;
  }
  getAdminPins(adminToken: string) {
    return this.call<AdminPinsStatus>('GET', '/api/admin/pins', undefined, undefined, { 'X-Coach-Token': adminToken });
  }
  changeAdminPin(input: AdminPinChange, adminToken: string) {
    return this.call<AdminPinChangeResult>('POST', '/api/admin/pins', input, undefined, { 'X-Coach-Token': adminToken });
  }
  getOfficeWalkIns(adminToken: string) {
    return this.call<OfficeWalkIns>('GET', '/api/office/walkins', undefined, undefined, { 'X-Coach-Token': adminToken });
  }
  /** v1.9.1: retention reads. */
  getRetentionStudents(coachToken: string) {
    return this.call<RetentionStudents>('GET', '/api/retention/students', undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  getRetentionWindow(w: number, coachToken: string) {
    return this.call<RetentionWindow>('GET', `/api/retention/attendance?w=${Math.trunc(w)}`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  /** v1.10.0: Promotions (coach session). */
  getPromotionBoard(coachToken: string, date?: string) {
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    return this.call<PromotionBoard>('GET', `/api/promotions/board${query}`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  awardPromotion(rowId: string, requestId: string, coachToken: string) {
    return this.call<PromotionAwardResult>('POST', '/api/promotions/award', { rowId, requestId }, undefined, { 'X-Coach-Token': coachToken });
  }
  requestPromotionUndo(rowId: string, requestId: string, coachToken: string) {
    return this.call<PromotionUndoResult>('POST', '/api/promotions/undo', { rowId, requestId }, undefined, { 'X-Coach-Token': coachToken });
  }
  checkPromotionUndo(rowId: string, coachToken: string) {
    return this.call<PromotionUndoCheck>('GET', `/api/promotions/undo-status?row=${encodeURIComponent(rowId)}`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  checkPromotion(rowId: string, coachToken: string) {
    return this.call<PromotionCheck>('GET', `/api/promotions/check?row=${encodeURIComponent(rowId)}`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  awardSotm(studentId: string, requestId: string, coachToken: string) {
    return this.call<SotmAwardResult>('POST', '/api/promotions/sotm', { studentId, requestId }, undefined, { 'X-Coach-Token': coachToken });
  }
  /** v1.9.3: Lost & Found. */
  createLostItem(input: { note?: string; foundOn?: string; requestId: string }, coachToken: string) {
    return this.call<{ item: LostFoundItem; duplicate?: boolean }>('POST', '/api/lostfound/items', input, undefined, { 'X-Coach-Token': coachToken });
  }
  uploadLostPhoto(itemId: string, photo: Blob, coachToken: string) {
    return this.call<{ item: LostFoundItem }>('POST', `/api/lostfound/items/${encodeURIComponent(itemId)}/photo`, undefined, photo, { 'Content-Type': photo.type || 'image/jpeg', 'X-Coach-Token': coachToken });
  }
  /** v1.14.64: Admin > Messages reads Airtable Action Items (coach session). */
  getActionItems(coachToken: string) {
    return this.call<ActionItemsList>('GET', '/api/action-items', undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  getActionItem(id: string, coachToken: string) {
    return this.call<{ item: ActionItemDetail; writes: boolean }>('GET', `/api/action-items/${encodeURIComponent(id)}`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  /** v1.14.69: Quo text history for one item (read only on the server; never a send). */
  getActionItemRecent(id: string, coachToken: string) {
    return this.call<ActionItemRecent>('GET', `/api/action-items/${encodeURIComponent(id)}/recent`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  /** v1.14.67: the only Action Items writes (the server allows them on TEST only). Never a text, never a webhook. */
  writeActionItem(id: string, write: ActionItemWrite, coachToken: string, personalToken: string) {
    const { op, ...body } = write;
    return this.call<ActionItemWriteResult>(op === 'response' ? 'PATCH' : 'POST', `/api/action-items/${encodeURIComponent(id)}/${op}`, body, undefined, { 'X-Coach-Token': coachToken, 'X-Reviewer-Token': personalToken });
  }
  listLostItems(coachToken: string) {
    return this.call<{ items: LostFoundItem[]; publicPath: string; keepDays: number }>('GET', '/api/lostfound/items', undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  setLostStatus(itemId: string, status: LostFoundItem['status'], claimedBy: string | null, adminToken: string) {
    return this.call<{ item: LostFoundItem }>('POST', `/api/lostfound/items/${encodeURIComponent(itemId)}/status`, { status, ...(status === 'claimed' ? { claimedBy: claimedBy ?? '' } : {}) }, undefined, { 'X-Coach-Token': adminToken });
  }
  async getRetentionGuardiansBatch(studentIds: string[], coachToken: string): Promise<Record<string, GuardiansInfo>> {
    const out = await this.call<{ students: Record<string, GuardiansInfo> }>('GET', `/api/retention/guardians?ids=${studentIds.map(encodeURIComponent).join(',')}`, undefined, undefined, { 'X-Coach-Token': coachToken });
    return out.students ?? {};
  }
  async getOfficeGuardiansBatch(studentIds: string[], adminToken: string): Promise<Record<string, GuardiansInfo>> {
    const out = await this.call<{ students: Record<string, GuardiansInfo> }>('GET', `/api/office/guardians?ids=${studentIds.map(encodeURIComponent).join(',')}`, undefined, undefined, { 'X-Coach-Token': adminToken });
    return out.students ?? {};
  }
  getRetentionGuardians(studentId: string, coachToken: string) {
    return this.call<GuardiansInfo>('GET', `/api/retention/students/${encodeURIComponent(studentId)}/guardians`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }

  /** v1.8.0: POST /api/ai/rewrite (coach session). */
  async aiRewrite(text: string, instruction: string, coachToken: string) {
    const out = await this.call<{ text: string }>('POST', '/api/ai/rewrite', { text, instruction }, undefined, { 'X-Coach-Token': coachToken });
    return out.text;
  }

  /** v1.7.6: GET /api/rates?date=&classId= (coach session). Read only. */
  getClassRates(date: string, classId: string, coachToken: string) {
    // An unlinked roster class can have a synthetic ID; rates require a linked class record.
    if (!/^rec[A-Za-z0-9]{14}$/.test(classId)) return Promise.resolve<ClassRatesResponse>({ date, classId, rates: {} });
    const qs = new URLSearchParams({ date, classId });
    return this.call<ClassRatesResponse>('GET', `/api/rates?${qs}`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }

  /** v1.5.0-dev (proposal): GET /api/attendance/:id/membership. Not used in Phase 1. */
  getMembership(id: string) {
    return this.call<MembershipDetail>('GET', `/api/attendance/${encodeURIComponent(id)}/membership`);
  }

  getRosterChanges(classId: string, date: string, coachToken: string) {
    return this.call<RosterChangeItem[]>(
      'GET',
      `/api/classes/${encodeURIComponent(classId)}/roster-changes?date=${encodeURIComponent(date)}`,
      undefined,
      undefined,
      { 'X-Coach-Token': coachToken },
    );
  }

  searchStudents(q: string, classId: string, date: string) {
    const qs = new URLSearchParams({ q, classId, date });
    return this.call<StudentSearchResult[]>('GET', `/api/students?${qs}`);
  }

  createStudent(req: NewStudentRequest) {
    return this.call<NewStudentResponse>('POST', '/api/students', req);
  }

  uploadPhoto(studentId: string, file: Blob, filename: string, clientRequestId: string, coachToken?: string) {
    return this.call<Attachment>('POST', `/api/students/${encodeURIComponent(studentId)}/photo`, undefined, file, {
      'Content-Type': file.type || 'image/jpeg',
      'X-Filename': filename,
      'X-Client-Request-Id': clientRequestId,
      ...(coachToken ? { 'X-Coach-Token': coachToken } : {}),
    });
  }

  /** t269u: GET /api/students/:id/photo/current (coach session): the current profile photo, to re-crop it. */
  getCurrentPhoto(studentId: string, coachToken: string) {
    return this.call<Blob>('GET', `/api/students/${encodeURIComponent(studentId)}/photo/current`, undefined, undefined, { 'X-Coach-Token': coachToken }, true);
  }

  /** t292: POST /api/enrollment-suggestions (coach session). Blobs only on the server; never an Enrollment. */
  suggestEnrollment(req: EnrollmentSuggestionRequest, coachToken?: string) {
    return this.call<{ id: string; status: 'queued'; duplicate?: boolean }>('POST', '/api/enrollment-suggestions', req, undefined, coachToken ? { 'X-Coach-Token': coachToken } : undefined);
  }

  /** t292: the admin session goes in X-Coach-Token, like every Office read. */
  listSuggestions(adminToken: string) {
    return this.call<EnrollmentSuggestion[]>('GET', '/api/enrollment-suggestions', undefined, undefined, { 'X-Coach-Token': adminToken });
  }

  /** v1.14 (A4/A6/A8): closures, recent family messages, Ask AI about the person. */
  getClosures(from: string, to: string, coachToken: string) {
    return this.call<ClosuresResponse>('GET', `/api/closures?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  getRecentMessages(rowId: string, coachToken: string) {
    return this.call<{ status: 'ok' | 'no_key' | 'failed'; messages: RecentMessage[] }>('GET', `/api/attendance/${encodeURIComponent(rowId)}/recent`, undefined, undefined, { 'X-Coach-Token': coachToken });
  }
  aiAsk(rowId: string, question: string, coachToken: string) {
    return this.call<{ answer: string }>('POST', '/api/ai/ask', { rowId, question }, undefined, { 'X-Coach-Token': coachToken });
  }

  /** t292: GET /api/detail-edit (flag MIMA_DETAIL_EDIT). */
  getDetailEdit() {
    return this.call<DetailEditStatus>('GET', '/api/detail-edit');
  }

  /** t292: POST /api/attendance/:id/detail { detail } (coach session + personal coach PIN). The server writes attendance_detail only. */
  setAttendanceDetail(id: string, detail: string, coachToken: string, personalToken: string) {
    return this.call<RosterRow>('POST', `/api/attendance/${encodeURIComponent(id)}/detail`, { detail }, undefined, { 'X-Coach-Token': coachToken, 'X-Reviewer-Token': personalToken });
  }

  getPinSettings(adminToken: string) {
    return this.call<PinSettings>('GET', '/api/settings/pins', undefined, undefined, { 'X-Admin-Token': adminToken });
  }

  updatePin(role: 'studio' | 'coach' | 'admin', newPin: string, adminToken: string) {
    return this.call<PinSettings>('PUT', `/api/settings/pins/${role}`, { pin: newPin }, undefined, { 'X-Admin-Token': adminToken });
  }

  getCoachSchedule(date: string) {
    return this.call<CoachSchedule>('GET', `/api/coach-schedule?date=${encodeURIComponent(date)}`);
  }

  verifyStaffPin(staffId: string, pin: string) {
    return this.call<{ staffId: string; ok: true }>('POST', `/api/staff/${encodeURIComponent(staffId)}/verify-pin`, { pin });
  }

  updateStaffPin(staffId: string, newPin: string, adminToken: string) {
    return this.call<PinSettings>('PUT', `/api/staff/${encodeURIComponent(staffId)}/pin`, { pin: newPin }, undefined, { 'X-Admin-Token': adminToken });
  }

  upsertTimeEntry(entry: TimeEntry) {
    return this.call<TimeEntry>('PUT', `/api/time-entries/${encodeURIComponent(entry.entry_id)}`, entry);
  }

  listTimeEntries(adminToken: string) {
    return this.call<TimeEntry[]>('GET', '/api/time-entries', undefined, undefined, { 'X-Admin-Token': adminToken });
  }

  listStoreItems() {
    return this.call<StoreItem[]>('GET', '/api/store/items');
  }

  recordStoreSale(req: {
    studentId: string;
    itemId: string;
    itemName: string;
    category: StoreCategory;
    priceCents: number;
    paymentStatus: StorePaymentStatus;
    clientRequestId: string;
  }) {
    return this.call<StoreSale>('POST', '/api/store/sales', req);
  }

  listStoreSales(studentId: string) {
    return this.call<StoreSale[]>('GET', `/api/store/sales?studentId=${encodeURIComponent(studentId)}`);
  }
}
