// v1.5.3 production build (attendance-only launch on Netlify). Swapped in for ./impl.ts by the
// vite.config.ts alias when VITE_API_MODE=production. Only the ALLOWED_CALLS reach the server
// (v1.7.4 adds the read-only Students' View / Coach view reads), all on this site's own origin. No mock data,
// no PIN values or hashes, no tokens, no Airtable URLs or IDs live in this file or the bundle.
import { ACTIVE_GYM_ID } from '../config/gymConfig';
import { ApiError, NetworkError, type CoachRating, type OfficeActionInput, type PinRole, type PlaceholderResolveRequest, type ProxyApi } from './contract';
import { HttpProxyAdapter } from './http/httpAdapter';

export const TEST_MODE: boolean = false;
export const API_MODE: 'mock' | 'test-proxy' | 'production' = 'production';

/** Fired when the server no longer accepts this iPad's session (expired, or unlocked offline). */
export const SESSION_LOST_EVENT = 'mima:session-lost';

export const ALLOWED_CALLS = ['auth', 'officeFromSession', 'loginCoaches', 'offlineCoaches', 'setDeviceToken', 'coachPhotos', 'coachLogin', 'changeMyPin', 'authTrusted', 'coachTrusted', 'signOutDevice', 'getRoster', 'getSchedule', 'claimMoveOfDay', 'getEvaluations', 'saveEvaluation', 'aiEvaluation', 'getAttendanceHistory', 'getRollingPlan', 'runRolling', 'patchAttendance', 'hideAttendance', 'coachSearchStudents', 'changeStudent', 'addWalkIn', 'addNewStudent', 'getPlaceholderConvert', 'convertPlaceholder', 'getPlaceholderResolve', 'resolvePlaceholder', 'getStudentFacing', 'getCoachDetail', 'getClassRates', 'refreshCoachSession', 'getGuardians', 'aiRewrite', 'uploadPhoto', 'getSmsStatus', 'sendSms', 'getStorePrices', 'checkAbsences', 'getReviewers', 'reviewerAuth', 'reviewSend', 'getReviewLog', 'getOfficeStatus', 'getOfficeToday', 'getOfficeGuardians', 'getOfficeGuardiansBatch', 'officeAction', 'officeUndo', 'getOfficeMemberships', 'getOfficeWalkIns', 'getAdminPins', 'changeAdminPin', 'getRetentionStudents', 'getRetentionWindow', 'getRetentionGuardians', 'getRetentionGuardiansBatch', 'getActionItems', 'getActionItem', 'writeActionItem', 'getActionItemRecent', 'createLostItem', 'uploadLostPhoto', 'listLostItems', 'setLostStatus', 'getPromotionBoard', 'awardPromotion', 'checkPromotion', 'requestPromotionUndo', 'checkPromotionUndo', 'awardSotm', 'getCoachNotes', 'addCoachNote', 'getCoachPins', 'changeCoachPin', 'sendFeedback', 'myFeedback', 'getStoreConfig', 'getConsentTemplate', 'getOpenSales', 'checkConsents', 'resolveConsent', 'simulateConsent', 'simulateOwnerReply', 'recordSale', 'getSales', 'getMoveOfDay', 'setMoveOfDay', 'getRatings', 'setRating', 'getCurrentPhoto', 'getNotifications', 'getPayrollMe', 'getContractorPaperwork', 'markContractorPaperwork', 'getContractorPaperworkAll', 'getContractorPayHistory', 'getTimeOff', 'writeTimeOff', 'getTimeOffAll', 'payrollClock', 'getPayrollAdmin', 'payrollAdmin', 'suggestEnrollment', 'listSuggestions', 'getDetailEdit', 'setAttendanceDetail', 'getClosures', 'getRecentMessages', 'aiAsk', 'unhideToMakeup'] as const;

import { lockoutMessage } from './lockout';

const off = () => Promise.reject(new ApiError(501, 'off', 'Not part of this version (attendance only).'));

function authMessage(e: unknown, word = 'PIN'): unknown {
  if (!(e instanceof ApiError)) return e;
  if (e.code === 'must_change' || e.code === 'admin_limited') return e; // v1.14.35: "Admin is limited to Gabe and Renee." // v1.14.34 (item 7): "your PIN was reset: choose a new one" is shown as the server says
  if (e.status === 401) return new ApiError(401, 'bad_pin', `That ${word} is not right.`);
  if (e.status === 429) return new ApiError(429, 'locked', lockoutMessage(e));
  return new ApiError(e.status >= 500 ? 503 : e.status, 'auth_failed', `Could not check the ${word}. Try again.`);
}

/** A 401 on a read or write means the session ended: lock the iPad and keep the write queued. */
function sessionGuard(e: unknown): unknown {
  if (e instanceof ApiError && e.status === 401) {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(SESSION_LOST_EVENT));
    return new ApiError(503, 'session_lost', 'Signed out. Enter the studio passcode to keep saving.');
  }
  return e;
}

export function createProductionApi(http: HttpProxyAdapter): ProxyApi {
  const overrides: Record<string, unknown> = {
    mode: 'http',
    gymId: http.gymId,
    // v1.14.13 (Gabe: a code once per device, ever): trusted-device sign-in and sign-out. Plain passthrough: a refused trust is
    // a 401 the app handles itself (it forgets the token and shows the passcode / asks the PIN once).
    authTrusted: (trust: string) => http.authTrusted(trust),
    officeFromSession: (personal: string) => http.officeFromSession(personal), // v1.14.43: a refusal just shows the PIN pad

    coachTrusted: (trust: string) => http.coachTrusted(trust),
    // v1.14.25 coach login: names (no session), sign-in and "Change my PIN" (their own 4xx messages are shown as they are)
    loginCoaches: () => http.loginCoaches(),
    offlineCoaches: (trust: string) => http.offlineCoaches(trust),
    setDeviceToken: (token: string | null) => http.setDeviceToken(token),
    coachPhotos: (trust: string) => http.coachPhotos(trust),
    coachLogin: (coach: string, pin: string, opts?: { remember?: boolean; activate?: boolean }) => http.coachLogin(coach, pin, opts).catch((e) => Promise.reject(e instanceof NetworkError ? e : e instanceof ApiError && e.status === 429 ? authMessage(e) : e)),
    changeMyPin: (body: Parameters<ProxyApi['changeMyPin']>[0]) => http.changeMyPin(body),
    signOutDevice: (tokens: { device?: string | null; coach?: string | null }) => http.signOutDevice(tokens),
    auth: (pin: string, role: PinRole, opts?: { remember?: boolean; personal?: string | null }) => http.auth(pin, role, opts).catch((e) => Promise.reject(e instanceof NetworkError ? e : authMessage(e, 'passcode'))),
    getRoster: (date: string) => http.getRoster(date).catch((e) => Promise.reject(sessionGuard(e))),
    getSchedule: () => http.getSchedule().catch((e) => Promise.reject(sessionGuard(e))),
    patchAttendance: (id: string, patch: Parameters<ProxyApi['patchAttendance']>[1], coachToken?: string) => {
      const keys = Object.keys(patch);
      if (!keys.length || keys.some((k) => k !== 'present' && k !== 'absent')) return Promise.reject(new ApiError(403, 'field_refused', 'Only Present / Absent can be saved.'));
      return http.patchAttendance(id, patch, coachToken).catch((e) => Promise.reject(sessionGuard(e)));
    },
    // t292 (Gabe t292u): Suggest as… (server Blobs only; never an Enrollment) and the Coach-mode type pills (flag MIMA_DETAIL_EDIT).
    suggestEnrollment: (req: Parameters<ProxyApi['suggestEnrollment']>[0], coachToken?: string) => {
      if (!coachToken) return Promise.reject(new ApiError(403, 'no_coach_session', 'Suggesting needs the coach PIN.'));
      return http.suggestEnrollment(req, coachToken).catch((e) => Promise.reject(sessionGuard(e)));
    },
    listSuggestions: (adminToken: string) => http.listSuggestions(adminToken).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.14: read-only closures and recent messages; Ask AI (server builds the context; nothing is sent).
    getClosures: (from: string, to: string, coachToken: string) => http.getClosures(from, to, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    getRecentMessages: (rowId: string, coachToken: string) => http.getRecentMessages(rowId, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    aiAsk: (rowId: string, question: string, coachToken: string) => http.aiAsk(rowId, question, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    getDetailEdit: () => http.getDetailEdit().catch((e) => Promise.reject(sessionGuard(e))),
    setAttendanceDetail: (id: string, detail: string, coachToken: string, personalToken: string) => http.setAttendanceDetail(id, detail, coachToken, personalToken).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.6.0: coach "Hide from roster" (server: coach session + attendance_detail = hidden value only).
    hideAttendance: (id: string, coachToken: string) => http.hideAttendance(id, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.7.0: coach-only picker, change student (student_linked only) and walk-in create.
    unhideToMakeup: (rowId: string, coachToken: string) => http.unhideToMakeup(rowId, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    coachSearchStudents: (q: string, all: boolean, coachToken: string) => http.coachSearchStudents(q, all, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    changeStudent: (id: string, studentId: string, coachToken: string) => http.changeStudent(id, studentId, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    addWalkIn: (req: Parameters<ProxyApi['addWalkIn']>[0], coachToken: string) => http.addWalkIn(req, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.7.8: Add student -> new student (coach session; server checks for a likely duplicate first).
    addNewStudent: (req: Parameters<ProxyApi['addNewStudent']>[0], coachToken: string) => http.addNewStudent(req, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.11.3: New student from this booking (coach session; the server flag MIMA_PLACEHOLDER_CONVERT gates the write).
    getPlaceholderConvert: (rowId: string, coachToken: string) => http.getPlaceholderConvert(rowId, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    // t282u: "Find the booked student" (read) + the relink of student_linked only (server flag MIMA_PLACEHOLDER_RESOLVE).
    getPlaceholderResolve: (rowId: string, coachToken: string) => http.getPlaceholderResolve(rowId, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    resolvePlaceholder: (req: PlaceholderResolveRequest, coachToken: string) => http.resolvePlaceholder(req, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    convertPlaceholder: (req: Parameters<ProxyApi['convertPlaceholder']>[0], coachToken: string) => http.convertPlaceholder(req, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.7.4: read-only Students' View (iPad session) and Coach view (iPad session + coach session) data.
    getStudentFacing: (id: string) => http.getStudentFacing(id).catch((e) => Promise.reject(sessionGuard(e))),
    getAttendanceHistory: (id: string) => http.getAttendanceHistory(id).catch((e) => Promise.reject(sessionGuard(e))),
    getCoachDetail: (id: string, coachToken?: string) => {
      if (!coachToken) return Promise.reject(new ApiError(403, 'no_coach_session', 'Coach view needs the coach PIN.'));
      return http.getCoachDetail(id, coachToken).catch((e) => Promise.reject(sessionGuard(e)));
    },
    // v1.8.0: keep the coach session alive while the coach is active; guardians for proposed texts; AI rewrite.
    refreshCoachSession: (coachToken: string) => http.refreshCoachSession(coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    getGuardians: (id: string, coachToken: string) => http.getGuardians(id, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    aiRewrite: (text: string, instruction: string, coachToken: string) => http.aiRewrite(text, instruction, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.8.3: in-app Quo sending (server: key + TEST allowlist + one text per requestId).
    checkAbsences: (rowIds: string[], coachToken: string) => http.checkAbsences(rowIds, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    getStorePrices: () => http.getStorePrices().catch((e) => Promise.reject(sessionGuard(e))),
    getSmsStatus: () => http.getSmsStatus().catch((e) => Promise.reject(sessionGuard(e))),
    sendSms: (req: Parameters<ProxyApi['sendSms']>[0], coachToken: string) => http.sendSms(req, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.9.0: end-of-day review. A wrong personal PIN is a PIN error, never "signed out".
    getReviewers: () => http.getReviewers().catch((e) => Promise.reject(sessionGuard(e))),
    reviewerAuth: (reviewer: string, pin: string, opts?: { phone?: boolean; remember?: boolean; clockAction?: 'in' | 'out' | 'identify' }) => http.reviewerAuth(reviewer, pin, opts).catch((e) => Promise.reject(e instanceof NetworkError ? e : authMessage(e, 'passcode'))),
    reviewSend: (req: Parameters<ProxyApi['reviewSend']>[0], token: string) => http.reviewSend(req, token).catch((e) => Promise.reject(sessionGuard(e))),
    getReviewLog: (date: string, token: string) => http.getReviewLog(date, token).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.9.0: Office mode, read only (server: TEST on; production only with MIMA_OFFICE=1).
    getOfficeStatus: (token?: string) => http.getOfficeStatus(token).catch((e) => Promise.reject(sessionGuard(e))),
    getOfficeToday: (token: string) => http.getOfficeToday(token).catch((e) => Promise.reject(sessionGuard(e))),
    getOfficeGuardians: (id: string, token: string) => http.getOfficeGuardians(id, token).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.9.1: Office writes (P2; server flag off by default) and retention reads.
    officeAction: (id: string, input: OfficeActionInput, token: string) => http.officeAction(id, input, token).catch((e) => Promise.reject(sessionGuard(e))),
    officeUndo: (logId: string, token: string) => http.officeUndo(logId, token).catch((e) => Promise.reject(sessionGuard(e))),
    getOfficeMemberships: (token: string) => http.getOfficeMemberships(token).catch((e) => Promise.reject(sessionGuard(e))),
    getOfficeWalkIns: (token: string) => http.getOfficeWalkIns(token).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.10.10 (Gabe t259u): Office > Passwords & PINs (server flag MIMA_ADMIN_PINS; production off).
    getAdminPins: (token: string) => http.getAdminPins(token).catch((e) => Promise.reject(sessionGuard(e))),
    changeAdminPin: (input: Parameters<ProxyApi['changeAdminPin']>[0], token: string) => http.changeAdminPin(input, token).catch((e) => Promise.reject(sessionGuard(e))),
    getRetentionStudents: (token: string) => http.getRetentionStudents(token).catch((e) => Promise.reject(sessionGuard(e))),
    getRetentionWindow: (w: number, token: string) => http.getRetentionWindow(w, token).catch((e) => Promise.reject(sessionGuard(e))),
    getOfficeGuardiansBatch: (ids: string[], token: string) => http.getOfficeGuardiansBatch(ids, token).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.14.64: Admin > Messages: Airtable Action Items (read; close is flag-gated on the server)
    getActionItems: (token: string) => http.getActionItems(token).catch((e) => Promise.reject(sessionGuard(e))),
    getActionItemRecent: (id: string, token: string) => http.getActionItemRecent(id, token).catch((e) => Promise.reject(sessionGuard(e))),
    getActionItem: (id: string, token: string) => http.getActionItem(id, token).catch((e) => Promise.reject(sessionGuard(e))),
    writeActionItem: (id: string, write: Parameters<ProxyApi['writeActionItem']>[1], token: string, personal: string) => http.writeActionItem(id, write, token, personal).catch((e) => Promise.reject(sessionGuard(e))),
    getRetentionGuardiansBatch: (ids: string[], token: string) => http.getRetentionGuardiansBatch(ids, token).catch((e) => Promise.reject(sessionGuard(e))),
    getRetentionGuardians: (id: string, token: string) => http.getRetentionGuardians(id, token).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.10.0: Promotions (server flags MIMA_COACH_PROMOTIONS / MIMA_PROMOTION_WRITES / MIMA_SOTM_WRITES; all off in production).
    getPromotionBoard: (token: string, date?: string) => http.getPromotionBoard(token, date).catch((e) => Promise.reject(sessionGuard(e))),
    awardPromotion: (rowId: string, requestId: string, token: string) => http.awardPromotion(rowId, requestId, token).catch((e) => Promise.reject(sessionGuard(e))),
    requestPromotionUndo: (rowId: string, requestId: string, token: string) => http.requestPromotionUndo(rowId, requestId, token).catch((e) => Promise.reject(sessionGuard(e))),
    checkPromotionUndo: (rowId: string, token: string) => http.checkPromotionUndo(rowId, token).catch((e) => Promise.reject(sessionGuard(e))),
    checkPromotion: (rowId: string, token: string) => http.checkPromotion(rowId, token).catch((e) => Promise.reject(sessionGuard(e))),
    awardSotm: (studentId: string, requestId: string, token: string) => http.awardSotm(studentId, requestId, token).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.12.0 (Gabe t268u): Move of the Day (pending server store; no Airtable write).
    getMoveOfDay: (date: string) => http.getMoveOfDay(date).catch((e) => Promise.reject(sessionGuard(e))),
    setMoveOfDay: (rowId: string, date: string, on: boolean, token: string) => http.setMoveOfDay(rowId, date, on, token).catch((e) => Promise.reject(sessionGuard(e))),
    getRatings: (date: string, token: string) => http.getRatings(date, token).catch((e) => Promise.reject(sessionGuard(e))),
    claimMoveOfDay: (rowId: string, date: string, on: boolean) => http.claimMoveOfDay(rowId, date, on).catch((e) => Promise.reject(sessionGuard(e))),
    getEvaluations: (date: string, token: string) => http.getEvaluations(date, token).catch((e) => Promise.reject(sessionGuard(e))),
    saveEvaluation: (input: Parameters<typeof http.saveEvaluation>[0], token: string) => http.saveEvaluation(input, token).catch((e) => Promise.reject(sessionGuard(e))),
    aiEvaluation: (input: Parameters<typeof http.aiEvaluation>[0], token: string) => http.aiEvaluation(input, token).catch((e) => Promise.reject(sessionGuard(e))),
    setRating: (rowId: string, date: string, rating: CoachRating | null, token: string) => http.setRating(rowId, date, rating, token).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.9.3: Lost & Found (server flag MIMA_LOST_FOUND: TEST on, production off).
    createLostItem: (input: Parameters<ProxyApi['createLostItem']>[0], token: string) => http.createLostItem(input, token).catch((e) => Promise.reject(sessionGuard(e))),
    uploadLostPhoto: (id: string, photo: Blob, token: string) => http.uploadLostPhoto(id, photo, token).catch((e) => Promise.reject(sessionGuard(e))),
    listLostItems: (token: string) => http.listLostItems(token).catch((e) => Promise.reject(sessionGuard(e))),
    setLostStatus: (id: string, status: Parameters<ProxyApi['setLostStatus']>[1], by: string | null, token: string) => http.setLostStatus(id, status, by, token).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.12.x (Gabe t266u / t267u): coach notes (only the two notes fields), personal coach PINs (Office), app feedback,
    // and checkout (server flag MIMA_PURCHASES: production off). Square and Quo keys stay on the server.
    getCoachNotes: (rowId: string, coachToken: string) => http.getCoachNotes(rowId, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    addCoachNote: (rowId: string, input: Parameters<ProxyApi['addCoachNote']>[1], coachToken: string, personalToken?: string | null) => http.addCoachNote(rowId, input, coachToken, personalToken).catch((e) => Promise.reject(sessionGuard(e))),
    getNotifications: (mine: boolean, coachToken: string, personalToken?: string) => http.getNotifications(mine, coachToken, personalToken).catch((e) => Promise.reject(sessionGuard(e))),
    getPayrollMe: (month: string | null, token: string) => http.getPayrollMe(month, token).catch((e) => Promise.reject(sessionGuard(e))),
    getContractorPaperwork: (token: string) => http.getContractorPaperwork(token).catch((e) => Promise.reject(sessionGuard(e))),
    markContractorPaperwork: (input: { item: string; done: boolean }, token: string) => http.markContractorPaperwork(input, token).catch((e) => Promise.reject(sessionGuard(e))),
    getContractorPaperworkAll: (token: string) => http.getContractorPaperworkAll(token).catch((e) => Promise.reject(sessionGuard(e))),
    getTimeOff: (token: string) => http.getTimeOff(token).catch((e) => Promise.reject(sessionGuard(e))),
    writeTimeOff: (input: Parameters<ProxyApi['writeTimeOff']>[0], token: string) => http.writeTimeOff(input, token).catch((e) => Promise.reject(sessionGuard(e))),
    getTimeOffAll: (token: string) => http.getTimeOffAll(token).catch((e) => Promise.reject(sessionGuard(e))),
    getContractorPayHistory: (year: number | null, token: string) => http.getContractorPayHistory(year, token).catch((e) => Promise.reject(sessionGuard(e))),
    payrollClock: (input: Parameters<ProxyApi['payrollClock']>[0], token: string) => http.payrollClock(input, token).catch((e) => Promise.reject(sessionGuard(e))),
    getRollingPlan: (token: string) => http.getRollingPlan(token).catch((e) => Promise.reject(sessionGuard(e))),
    runRolling: (input: { confirm: string; acceptBuiltInClosures: boolean }, token: string) => http.runRolling(input, token).catch((e) => Promise.reject(sessionGuard(e))),
    getPayrollAdmin: (month: string | null, token: string) => http.getPayrollAdmin(month, token).catch((e) => Promise.reject(sessionGuard(e))),
    payrollAdmin: (input: Parameters<ProxyApi['payrollAdmin']>[0], token: string) => http.payrollAdmin(input, token).catch((e) => Promise.reject(sessionGuard(e))),
    getCoachPins: (token: string) => http.getCoachPins(token).catch((e) => Promise.reject(sessionGuard(e))),
    changeCoachPin: (input: Parameters<ProxyApi['changeCoachPin']>[0], token: string) => http.changeCoachPin(input, token).catch((e) => Promise.reject(sessionGuard(e))),
    sendFeedback: (input: Parameters<ProxyApi['sendFeedback']>[0], personalToken: string) => http.sendFeedback(input, personalToken).catch((e) => Promise.reject(sessionGuard(e))),
    myFeedback: (personalToken: string) => http.myFeedback(personalToken).catch((e) => Promise.reject(sessionGuard(e))),
    getStoreConfig: (coachToken: string) => http.getStoreConfig(coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    getConsentTemplate: (req: Parameters<ProxyApi['getConsentTemplate']>[0], coachToken: string) => http.getConsentTemplate(req, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    getOpenSales: (coachToken: string) => http.getOpenSales(coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    checkConsents: (coachToken: string) => http.checkConsents(coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    resolveConsent: (saleId: string, decision: 'yes' | 'no' | 'expired', coachToken: string, personalToken: string) => http.resolveConsent(saleId, decision, coachToken, personalToken).catch((e) => Promise.reject(sessionGuard(e))),
    simulateConsent: (saleId: string, reply: string, coachToken: string) => http.simulateConsent(saleId, reply, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    simulateOwnerReply: (reply: string, coachToken: string) => http.simulateOwnerReply(reply, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    recordSale: (req: Parameters<ProxyApi['recordSale']>[0], coachToken: string, personalToken: string) => http.recordSale(req, coachToken, personalToken).catch((e) => Promise.reject(sessionGuard(e))),
    getSales: (date: string, coachToken: string) => http.getSales(date, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    // t269u: the current photo for "Crop this photo" (coach session, read only).
    getCurrentPhoto: (studentId: string, coachToken: string) => http.getCurrentPhoto(studentId, coachToken).catch((e) => Promise.reject(sessionGuard(e))),
    // v1.8.2: profile photo -> Students.main_photo (append only). Needs the coach session.
    uploadPhoto: (studentId: string, file: Blob, filename: string, clientRequestId: string, coachToken?: string) => {
      if (!coachToken) return Promise.reject(new ApiError(403, 'no_coach_session', 'Saving a photo needs the coach PIN.'));
      return http.uploadPhoto(studentId, file, filename, clientRequestId, coachToken).catch((e) => Promise.reject(sessionGuard(e)));
    },
    // v1.7.6: read-only rates for the Coach-mode roster cards (iPad session + coach session).
    getClassRates: (date: string, classId: string, coachToken: string) => {
      if (!coachToken) return Promise.reject(new ApiError(403, 'no_coach_session', 'Card percentages need the coach PIN.'));
      return http.getClassRates(date, classId, coachToken).catch((e) => Promise.reject(sessionGuard(e)));
    },
  };
  return new Proxy({} as object, {
    get(_t, key) {
      if (typeof key === 'string' && key in overrides) return overrides[key];
      if (key === 'then') return undefined;
      return off;
    },
  }) as ProxyApi;
}

export const api: ProxyApi = createProductionApi(new HttpProxyAdapter('', ACTIVE_GYM_ID));
/** Test tools are not in this build; kept so shared code type-checks. */
export const mockApi: { reset(): Promise<unknown> } & ProxyApi = Object.assign(Object.create(api), { reset: () => Promise.resolve() });

export const adminDemo = null;
