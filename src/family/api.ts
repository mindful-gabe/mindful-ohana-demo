// Family API client. The session lives in an HttpOnly cookie (Path=/family-api); JS never holds the token.
export interface PublicConfig {
  studio: { name: string; shortName: string; appName?: string; kidsAppName?: string; signOff: string; adminName: string; officeDay: string; replyPromise: string; giLinks: { child: string; adult: string } };
  auth: { google: boolean; googleClientId: string | null; phone: boolean; fakeOtp: boolean; email?: boolean; emailLink?: boolean; mockEmail?: boolean; password?: boolean; passwordReset?: boolean };
  flags: { requests?: boolean; passwordAuth?: boolean; profileChanges?: boolean; applyChanges?: boolean; selfServeMakeups: boolean; selfServeContactPrefs: boolean; showBilling: boolean; community?: boolean; kids?: boolean; studioEvents?: boolean; opportunities?: boolean; invites?: boolean; emailReplies?: boolean; familyHome?: boolean; kidTraining?: boolean; attendanceHistory?: boolean; calendarExport?: boolean; calendarFeed?: boolean; beltJourney?: boolean; childSchedule?: boolean; studioCalendar?: boolean; welcome?: boolean; messages?: boolean; photos?: boolean; kidPhotos?: boolean; photoProfiles?: boolean };
}
export interface Enrollment {
  id: string;
  classId: string;
  className: string | null;
  day: string | null;
  time: string | null;
  status: string | null;
  pause: { start: string | null; end: string | null } | null;
}
export interface Child {
  id: string;
  firstName: string;
  lastName: string;
  photoUrl: string | null;
  rank: string | null;
  firstDay: string | null;
  classes60: number;
  enrollments: Enrollment[];
  history: { date: string; classId: string; present: boolean; unmarked?: boolean; kind?: 'makeup' | 'dropin' | 'trial' }[];
  /** Phase 9: server streak (Make Up covers a missed slot; Trial doesn't count). null/absent = unknown. */
  streak?: number | null;
  /** Phase 9: true when the history came from the live attendance read (an empty list then means "no classes"). */
  historyLive?: boolean;
}
export interface ChildAttendanceRate {
  percent: number;
  attended: number;
  possible: number;
  makeups: number;
  since: string | null;
}
export interface ChildAttendanceRecord {
  id: string;
  date: string;
  classId: string | null;
  className: string;
  scope: string;
  status: 'present' | 'absent' | 'unmarked';
  tag: string | null;
}
export interface ChildAttendanceHistory {
  scopes: { key: string; label: string; kind: 'class' | 'other' | 'all'; rate: ChildAttendanceRate | null }[];
  records: ChildAttendanceRecord[];
  truncated: boolean;
  fullFrom: string | null;
}
export interface ChildDetailResponse {
  today: string;
  memberSince: string | null;
  child: Child;
  attendanceHistory: ChildAttendanceHistory;
}
export interface ChildPromotionItem {
  date: string;
  rank: string;
  fromRank: string | null;
}
export interface ChildAwardItem {
  date: string | null;
  title: string;
}
export interface UpcomingBeltTest {
  date: string;
  time: string | null;
  endTime: string | null;
  title: string;
  place: string;
  ages: string | null;
  details: string | null;
  source: 'studio' | 'calendar';
}
export interface ChildPromotionReadiness {
  thresholdPercent: number;
  windowDays: number;
  classes60: number;
  percent60: number | null;
  attended60: number;
  possible60: number;
  meetsAttendanceRule: boolean | null;
  lastPromotionDate: string | null;
  note: string;
}
export interface ChildPromotionsResponse {
  today: string;
  childId: string;
  rank: string | null;
  readiness: ChildPromotionReadiness;
  promotions: ChildPromotionItem[];
  awards: ChildAwardItem[];
  upcomingBeltTests: UpcomingBeltTest[];
  historySource: 'fixture' | 'airtable' | 'unavailable';
  beltGuideReady: boolean;
}
export type StudioCalendarKind = 'closure' | 'open_mat' | 'belt_test' | 'potluck' | 'tournament' | 'seminar' | 'other';
export interface StudioCalendarItem {
  id: string;
  category: 'closure' | 'event';
  kind: StudioCalendarKind;
  date: string;
  time: string | null;
  endTime: string | null;
  title: string;
  place: string;
  ages: string | null;
  details: string | null;
  affectedChildren: string[];
  forChildren: string[];
  source: 'holiday' | 'calendar' | 'studio';
}
export interface StudioCalendarResponse {
  today: string;
  windowDays: number;
  from: string;
  to: string;
  calendarConfigured: boolean;
  summary: { total: number; closures: number; events: number };
  items: StudioCalendarItem[];
}
export interface Me {
  familyId: string;
  via: 'google' | 'phone' | 'email' | 'password';
  today: string;
  guardians: { firstName: string }[];
  contactPrefs: { smsPromos: boolean; smsSurveys: boolean };
  possibleDuplicate: boolean;
  children: Child[];
}
export interface ClassSlot {
  id: string;
  name: string;
  title: string | null;
  day: string | null;
  time: string | null;
  ageGroup: string | null;
  spotsOpen: number | null;
}
export type RequestType = 'makeup' | 'trial' | 'absence' | 'pause' | 'class_switch' | 'class_add' | 'class_drop' | 'cancel' | 'card_update' | 'gi_order' | 'contact_prefs' | 'question' | 'profile_change';
export interface FamilyRequest {
  id: string;
  type: RequestType | 'account_link';
  risk: 'info' | 'low' | 'billing';
  status: 'new' | 'in_review' | 'approved' | 'declined' | 'done' | 'withdrawn';
  studentId: string | null;
  studentName: string;
  summary: string;
  familyNote: string;
  createdAt: string;
  reply: string | null;
  payload?: Record<string, unknown>;
  applied?: boolean;
}
export interface ProfileView {
  guardians: { slot: string; firstName: string; lastName: string; email: string; phone: string; hasEmail: boolean; hasPhone: boolean; smsPromos: boolean; smsSurveys: boolean }[];
  students: { id: string; firstName: string; lastName: string }[];
}

// ---------- Phase 7: family home (FAMILY_FLAG_FAMILY_HOME) ----------
export type WeekState = 'scheduled' | 'present' | 'missed' | 'absence' | 'requested' | 'confirmed' | 'paused';
export interface WeekItem {
  childId: string | null;
  firstName: string;
  classId: string;
  title: string;
  time: string | null;
  kind: 'regular' | 'makeup' | 'trial';
  state: WeekState;
}
export interface WeekDay {
  date: string;
  day: string;
  today: boolean;
  closure?: string;
  items: WeekItem[];
}
/** v1.14.117 (FAMILY_FLAG_MESSAGES): a message with the studio, in the app only. */
export interface FamilyMessage { id: string; at: string; text: string; topic: string; status: string; reply: { text: string; at: string; reviewedBy?: string | null } | null }
/** v1.14.116 (FAMILY_FLAG_SHOW_BILLING): the memberships the signed-in guardian pays for (read only). */
export interface FamilyMembership { kids: string[]; classes: string[]; plan: string | null; status: string; monthlyCents: number | null; discounts: string[]; scholarshipPercent: number | null; startDate: string | null; endDate: string | null; nextCharge: { date: string; cents: number | null } | null; lastPaid: string | null; paidVia: string | null }
export interface FamilyBilling { available: boolean; memberships: FamilyMembership[]; sample?: boolean }
/** v1.14.114 (FAMILY_FLAG_CHILD_SCHEDULE): one child's schedule. */
export interface ChildScheduleWeekly { classId: string; title: string; day: string | null; time: string | null; startsOn?: string; endsOn?: string; pause?: { start: string | null; end: string | null } }
export interface ChildScheduleItem { classId: string; title: string; time: string | null; state: WeekState }
export interface ChildScheduleDay { date: string; day: string; today: boolean; closure?: string; items: ChildScheduleItem[] }
export interface ChildSchedule { today: string; days: number; weekly: ChildScheduleWeekly[]; upcoming: ChildScheduleDay[]; next: (ChildScheduleItem & { date: string }) | null }
export interface CalendarLinkResponse {
  active: boolean;
  url: string | null;
  path: string | null;
  createdAt: string | null;
  rotatedAt: string | null;
}
export interface Reach {
  channel: 'text' | 'email' | 'none';
  phone: string | null;
  email: string | null;
}
export interface FamilyHome {
  week: { start: string; days: WeekDay[] };
  reach: Reach;
}
export type WelcomeStepId = 'keiki' | 'tour' | 'privacy';
export type WelcomeAction = 'step' | 'complete' | 'dismiss' | 'replay';
export interface WelcomeState {
  version: number;
  status: 'pending' | 'completed' | 'dismissed';
  completedAt: string | null;
  dismissedAt: string | null;
  stepsSeen: WelcomeStepId[];
  /** Server revision, bumped on every saved update; a reply with a lower rev is older than one already applied. */
  rev?: number;
  replayCount: number;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const BASE = '/family-api';

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'offline', "We can't reach the studio right now. Check your connection and try again.");
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* ignore */
  }
  const d = (data ?? {}) as { error?: string; message?: string };
  if (!res.ok) throw new ApiError(res.status, d.error || 'error', d.message || 'Something went wrong. Please try again.');
  return data as T;
}

export const api = {
  config: () => call<PublicConfig>('GET', '/config'),
  me: () => call<Me>('GET', '/me'),
  child: (id: string) => call<ChildDetailResponse>('GET', `/children/${encodeURIComponent(id)}`),
  childSchedule: (id: string) => call<ChildSchedule>('GET', `/children/${encodeURIComponent(id)}/schedule`),
  billing: () => call<FamilyBilling>('GET', '/billing'),
  messages: () => call<{ messages: FamilyMessage[] }>('GET', '/messages'),
  sendMessage: (text: string) => call<{ message: FamilyMessage }>('POST', '/messages', { text }),
  childPromotions: (id: string) => call<ChildPromotionsResponse>('GET', `/children/${encodeURIComponent(id)}/promotions`),
  studioCalendar: (days?: number) => call<StudioCalendarResponse>('GET', days ? `/studio-calendar?days=${encodeURIComponent(String(days))}` : '/studio-calendar'),
  classes: () => call<{ classes: ClassSlot[] }>('GET', '/classes'),
  requests: () => call<{ requests: FamilyRequest[] }>('GET', '/requests'),
  home: () => call<FamilyHome>('GET', '/home'),
  calendarLink: () => call<CalendarLinkResponse>('GET', '/calendar/link'),
  calendarLinkCreate: () => call<CalendarLinkResponse>('POST', '/calendar/link', {}),
  calendarLinkRotate: () => call<CalendarLinkResponse>('POST', '/calendar/link/rotate', {}),
  calendarLinkRevoke: () => call<CalendarLinkResponse>('POST', '/calendar/link/revoke', {}),
  google: (credential: string) => call<{ ok: boolean; reason?: string; display?: string }>('POST', '/auth/google', { credential }),
  phoneStart: (phone: string) => call<{ ok: boolean; sentTo: string }>('POST', '/auth/phone/start', { phone }),
  phoneVerify: (phone: string, code: string) => call<{ ok: boolean; display?: string }>('POST', '/auth/phone/verify', { phone, code }),
  emailStart: (email: string) => call<{ ok: boolean; sentTo: string; link: boolean }>('POST', '/auth/email/start', { email }),
  emailVerify: (email: string, code: string) => call<{ ok: boolean; display?: string }>('POST', '/auth/email/verify', { email, code }),
  emailLink: (token: string) => call<{ ok: boolean }>('POST', '/auth/email/link', { token }),
  passwordLogin: (email: string, password: string) => call<{ ok: boolean; display?: string }>('POST', '/auth/password/login', { email, password }),
  passwordResetStart: (email: string) => call<{ ok: boolean; sentTo: string }>('POST', '/auth/password/reset/start', { email }),
  passwordResetCheck: (token: string) => call<{ ok: boolean }>('POST', '/auth/password/reset/check', { token }),
  passwordSet: (token: string, password: string) => call<{ ok: boolean; display?: string }>('POST', '/auth/password/set', { token, password }),
  inviteOpen: (invite: string) => call<{ ok: boolean; firstName: string; via: 'phone' | 'email'; sentTo: string; ready: boolean }>('POST', '/auth/invite', { invite }),
  inviteStart: (invite: string) => call<{ ok: boolean; sentTo: string; link: boolean }>('POST', '/auth/invite/start', { invite }),
  inviteVerify: (invite: string, code: string) => call<{ ok: boolean }>('POST', '/auth/invite/verify', { invite, code }),
  onboarding: () => call<{ done: boolean; steps: Record<string, string | boolean> }>('GET', '/onboarding'),
  onboardingStep: (b: { step?: string; missing?: string; done?: boolean }) => call<{ done: boolean; steps: Record<string, string | boolean> }>('POST', '/onboarding', b),
  welcome: () => call<WelcomeState>('GET', '/welcome'),
  welcomeUpdate: (b: { action: WelcomeAction; step?: WelcomeStepId }) => call<WelcomeState>('POST', '/welcome', b),
  signOut: () => call<{ ok: boolean }>('POST', '/auth/signout', {}),
  submit: (type: RequestType, studentId: string | null, payload: Record<string, unknown>, note = '') =>
    call<{ request: FamilyRequest }>('POST', '/requests', { type, studentId, payload, note }),
  profile: () => call<ProfileView>('GET', '/profile'),
  submitChange: (payload: { target: string; field: string; value: string | boolean }, note = '') => call<{ request: FamilyRequest }>('POST', '/requests', { type: 'profile_change', payload, note }),
  withdraw: (id: string) => call<{ request: FamilyRequest }>('POST', `/requests/${id}/withdraw`, {}),
  linkRequest: (name: string, childNames: string) => call<{ ok: boolean }>('POST', '/link-request', { payload: { name, childNames } }),
};

// ---------- community layer ----------
export interface Sharing {
  name: 'none' | 'initial' | 'full';
  photo: boolean;
  classAndRank: boolean;
  recommend: boolean;
  reviewUrl: string | null;
}
export interface RosterEntry {
  handle: string;
  name: string;
  photoUrl: string | null;
  className: string | null;
  rank: string | null;
  recommend: boolean;
  reviewUrl: string | null;
}
export interface VerifyLink {
  id: string;
  studentId: string;
  recipient: string;
  ttlLabel: string;
  createdAt: string;
  firstUsedAt: string | null;
  expiresAt: string | null;
  revoked: boolean;
  views: number;
}
export interface VerifiedRecord {
  verifiedBy: string;
  verificationId: string;
  issuedAt: string;
  expiresAt: string;
  recipient: string;
  student: { name: string; photoUrl: string | null };
  memberSince: string | null;
  tenure: string | null;
  currentRank: string | null;
  classesAttended: number | null;
  promotions: { date: string; rank: string }[];
  awards: string[];
  assistantHours: number | null;
  achievements: string[];
  /** Phase 11: true only once the belt explainer text is published; the button is hidden otherwise. */
  beltGuide?: boolean;
  /** Phase 11: label for the assisting total when it comes from the live read (the table starts about Apr 2026). */
  assistantHoursSince?: string;
}
export interface BeltGuide { title: string; intro: string; sections: { id: string; title: string; body: string }[]; draft: boolean; marker: string }

async function prospectCall<T>(method: string, path: string, token: string | null, body?: unknown, extra: Record<string, string> = {}): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    credentials: 'omit',
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Prospect ${token}` } : {}), ...extra },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw new ApiError(0, 'offline', "We can't reach the studio right now.");
  });
  const d = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw new ApiError(res.status, d.error || 'error', d.message || 'Something went wrong.');
  return d as T;
}

export const community = {
  sharing: () => call<{ sharing: { studentId: string; settings: Sharing }[] }>('GET', '/community/sharing'),
  setSharing: (studentId: string, settings: Sharing) => call<{ settings: Sharing }>('PUT', '/community/sharing', { studentId, settings }),
  referral: (minutes = 60, label = '') => call<{ grant: { id: string; url: string; minutes: number; linkExpiresAt: string } }>('POST', '/community/referral', { minutes, label }),
  recommendations: () => call<{ requests: { id: string; studentName: string; prospectName: string; note: string; status: string; createdAt: string }[] }>('GET', '/community/recommendations'),
  answer: (id: string, accept: boolean) => call<{ status: string }>('POST', `/community/recommendations/${id}/${accept ? 'accept' : 'decline'}`, {}),
  links: () => call<{ links: VerifyLink[] }>('GET', '/community/verify-links'),
  createLink: (studentId: string, recipient: string, ttl: string, customHours?: number) => call<{ id: string; url: string; recipient: string; ttlLabel: string }>('POST', '/community/verify-links', { studentId, recipient, ttl, customHours }),
  revokeLink: (id: string) => call<{ revoked: boolean }>('POST', `/community/verify-links/${id}/revoke`, {}),
};

export const prospect = {
  redeem: (grant: string) => prospectCall<{ token: string; expiresAt: string }>('POST', '/prospect/grant', null, { grant }),
  otpStart: (phone: string) => prospectCall<{ sentTo: string }>('POST', '/prospect/otp/start', null, { phone }),
  otpVerify: (phone: string, code: string) => prospectCall<{ token: string; expiresAt: string }>('POST', '/prospect/otp/verify', null, { phone, code }),
  roster: (token: string) => prospectCall<{ expiresAt: string; viewer: string; students: RosterEntry[] }>('GET', '/prospect/roster', token),
  recommend: (token: string, handle: string, name: string, note: string, contact: string) => prospectCall<{ ok: boolean }>('POST', '/prospect/recommend', token, { handle, name, note, contact }),
  beltGuide: () => prospectCall<BeltGuide>('GET', '/verify/belt-guide', null),
  verify: (token: string, viewer: string) => prospectCall<VerifiedRecord>('GET', `/verify/${token}`, null, undefined, { 'x-viewer': viewer }),
};

// ---------- Phase 2: Mindful Families (kids) ----------
export interface KidAccountSummary { id: string; username: string; displayName: string; avatar: string; status: 'active' | 'paused' | 'suspended'; friendCode: string; retentionDays: number; createdAt: string; rank?: string | null; favoriteMoves?: string[]; techniques?: { move: string; status: 'learning' | 'got_it' }[]; email?: { masked: string; on: boolean } | null; emailPending?: string | null }
export interface KidChildRow { studentId: string; firstName: string; consent: { id: string; status: 'pending' | 'verified'; ref: string | null; verifiedAt: string | null } | null; account: KidAccountSummary | null; stats: { friends: number; flagged: number } | null }
export interface KidApproval { kind: 'friend' | 'group'; id: string; kidId: string; kidName: string; otherName?: string; otherRank?: string | null; startedBy?: string; groupName?: string; members?: string[] }
export interface GuardianConversation { id: string; kind: 'dm' | 'group'; title: string; status: string; members: { id: string; name: string }[]; messages: { id: string; from: string; fromName: string; text: string; state: 'delivered' | 'held' | 'removed'; flags: string[]; at: string; moves?: string[] }[] }
export interface FamilyEvent { id: string; title: string; kind: string; date: string; time: string; area: string; ages: string; details: string; hostName: string; status: 'pending' | 'approved'; mine: boolean; going: number; myRsvp: number }
export interface KidProfile { id: string; name: string; avatar: string | null; rank: string | null; favoriteMoves: string[]; techniques: { move: string; status: 'learning' | 'got_it' }[] }
export interface KidMe {
  me: KidProfile & { friendCode: string; username: string; retentionDays: number };
  friends: (KidProfile & { linkId: string })[];
  pending: { linkId: string; name: string; avatar: string | null; incoming: boolean; needsMyYes: boolean; waitingFor: string[] }[];
  groups: { id: string; name: string; status: string; myStatus: string; needsMyYes: boolean; members: { id: string; name: string }[] }[];
  chats: { id: string; kind: 'dm' | 'group'; title: string; avatar: string | null; members?: number; last: { text: string | null; at: string; mine: boolean } | null }[];
  moveCatalog: string[];
  curriculum?: CurriculumLevel[];
  avatars: string[];
  notice: string;
}
export interface KidConversation { id: string; kind: 'dm' | 'group'; title: string; canSend: boolean; linkId: string | null; notice: string; messages: { id: string; mine: boolean; fromName: string; text: string | null; state: 'delivered' | 'held' | 'removed'; at: string; moves?: string[] }[] }
export interface CurriculumLevel { level: string; label: string; moves: string[]; state: 'done' | 'mine' | 'next' | 'later' }
export interface KidEvent { id: string; kind: string; title: string; date: string; time: string; endTime: string | null; place: string; myStatus: 'going' | 'maybe' | 'waitlist' }

export const kidsGuardian = {
  overview: () => call<{ children: KidChildRow[]; approvals: KidApproval[]; consentVersion: string; retentionChoices: number[]; avatars: string[] }>('GET', '/kids/guardian'),
  consent: (studentId: string, version: string) => call<{ id: string; status: string; ref: string | null }>('POST', '/kids/guardian/consent', { studentId, agree: true, version }),
  withdraw: (id: string) => call<{ status: string }>('POST', `/kids/guardian/consent/${id}/withdraw`, {}),
  create: (studentId: string, username: string, pin: string, avatar: string) => call<{ id: string; friendCode: string; displayName: string }>('POST', '/kids/guardian/kids', { studentId, username, pin, avatar }),
  update: (id: string, patch: Record<string, unknown>) => call<{ status: string; retentionDays: number; friendCode: string }>('PUT', `/kids/guardian/kids/${id}`, patch),
  deviceCode: (id: string) => call<{ code: string; expiresAt: string }>('POST', `/kids/guardian/kids/${id}/device-code`, {}),
  conversations: (id: string) => call<{ kid: { id: string; displayName: string }; conversations: GuardianConversation[] }>('GET', `/kids/guardian/kids/${id}/conversations`),
  link: (id: string, action: 'approve' | 'decline' | 'remove' | 'unblock') => call<{ status: string }>('POST', `/kids/guardian/links/${id}/${action}`, {}),
  group: (gid: string, kidId: string, action: 'approve' | 'decline' | 'remove') => call<{ status: string }>('POST', `/kids/guardian/groups/${gid}/members/${kidId}/${action}`, {}),
  remove: (id: string) => call<{ deleted: boolean }>('POST', `/kids/guardian/kids/${id}/delete`, {}),
  addEmail: (id: string, email: string) => call<{ ok: boolean; sentTo: string }>('POST', `/kids/guardian/kids/${id}/email`, { email }),
  confirmEmail: (id: string, code: string) => call<{ ok: boolean; email: { masked: string; on: boolean } }>('POST', `/kids/guardian/kids/${id}/email/confirm`, { code }),
  emailSetting: (id: string, action: 'on' | 'off' | 'remove') => call<{ ok: boolean; email: { masked: string; on: boolean } | null }>('POST', `/kids/guardian/kids/${id}/email/${action}`, {}),
  events: () => call<{ events: FamilyEvent[] }>('GET', '/kids/events'),
  postEvent: (e: Record<string, string>) => call<{ id: string; status: string }>('POST', '/kids/events', e),
  rsvp: (id: string, count: number) => call<{ myRsvp: number }>('POST', `/kids/events/${id}/rsvp`, { count }),
};
// Phase 8 (FAMILY_FLAG_KID_TRAINING): the kid's own belt, streak and next classes.
export interface KidTraining {
  rank: string | null;
  since: string | null;
  historyKnown: boolean;
  /** Phase 11: assisting hours (credits); null = show nothing. */
  assistingCredits?: number | null;
  streak: number | null;
  thisMonth: number | null;
  last60: number;
  recent: { date: string; present: boolean }[];
  next: { date: string; day: string; time: string | null; title: string; today: boolean }[];
  onBreak: boolean;
  cheer: string;
}

export const kidsApi = {
  training: () => call<KidTraining>('GET', '/kids/me/training'),
  device: (code: string) => call<{ ok: boolean; name: string }>('POST', '/kids/auth/device', { code }),
  pin: (username: string, pin: string) => call<{ ok: boolean; name: string }>('POST', '/kids/auth/pin', { username, pin }),
  emailStart: (email: string) => call<{ ok: boolean; sentTo: string; link: boolean }>('POST', '/kids/auth/email/start', { email }),
  emailVerify: (email: string, code: string) => call<{ ok: boolean; name: string }>('POST', '/kids/auth/email/verify', { email, code }),
  emailLink: (token: string) => call<{ ok: boolean; name: string }>('POST', '/kids/auth/email/link', { token }),
  signout: () => call<{ ok: boolean }>('POST', '/kids/auth/signout', {}),
  me: () => call<KidMe>('GET', '/kids/me'),
  moves: (favoriteMoves: string[], techniques: { move: string; status: string }[], avatar?: string) => call<{ favoriteMoves: string[] }>('PUT', '/kids/me/moves', { favoriteMoves, techniques, avatar }),
  addFriend: (code: string) => call<{ linkId: string; status: string; name?: string }>('POST', '/kids/friends', { code }),
  friend: (linkId: string) => call<{ friend: KidProfile }>('GET', `/kids/friends/${linkId}`),
  answerFriend: (linkId: string, action: 'accept' | 'decline' | 'block') => call<{ status: string }>('POST', `/kids/friends/${linkId}/${action}`, {}),
  newGroup: (name: string, memberIds: string[]) => call<{ id: string }>('POST', '/kids/groups', { name, memberIds }),
  group: (id: string, action: 'accept' | 'decline' | 'leave') => call<{ status: string }>('POST', `/kids/groups/${id}/${action}`, {}),
  conversation: (id: string) => call<KidConversation>('GET', `/kids/conversations/${id}/messages`),
  send: (id: string, text: string) => call<{ id: string; state: string; text: string; note: string | null }>('POST', `/kids/conversations/${id}/messages`, { text }),
  report: (id: string, reason: string) => call<{ note: string }>('POST', `/kids/messages/${id}/report`, { reason }),
  movesCard: (id: string) => call<{ id: string; moves: string[] }>('POST', `/kids/conversations/${id}/moves-card`, {}),
  myEvents: () => call<{ events: KidEvent[] }>('GET', '/kids/my-events'),
};
export const AVATAR_EMOJI: Record<string, string> = { turtle: '🐢', shark: '🦈', gecko: '🦎', dolphin: '🐬', octopus: '🐙', owl: '🦉', tiger: '🐯', monkey: '🐒', whale: '🐳', crab: '🦀' };

// ---------- Staff "Families" area (Office mode) ----------
export interface StaffRequest extends FamilyRequest { payload: Record<string, unknown>; guardianIds: string[]; familyTag: string; adminNote?: string; replyDraft?: string | null; replyReview?: { reviewedBy: string; sentAt: string; channel?: 'quo' | 'email' | 'app'; recipients?: number } | null; replyChannel?: 'sms' | 'email' | 'app'; replyDraftedAt?: string; replyDraftedBy?: string; replyReturned?: { at: string; by: string; note: string } | null; submittedBy: { via: string; display: string }; history: { at: string; by: string; status: string; note?: string }[] }
export interface StaffSummary { requests: number; billing: number; replies: number; consents?: number; moderation?: number; urgent?: number; events?: number; introductions?: number; grants?: number; links?: number; studioEvents?: number; opportunities?: number; invites?: number; emailQueue?: number }
export interface ModItem { id: string; kind: 'filter' | 'report'; flags: string[]; excerpt: string; priority: number; reason?: string; fromName: string; reporterName: string | null; createdAt: string; msgId?: string }
export const staffApi = {
  session: (handoff: string) => call<{ name: string }>('POST', '/staff/session', { handoff }),
  async manual(token: string, name: string) {
    const res = await fetch(BASE + '/staff/session', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ name }) });
    const d = (await res.json().catch(() => ({}))) as { name?: string; message?: string; error?: string };
    if (!res.ok) throw new ApiError(res.status, d.error || 'error', d.message || 'That did not work.');
    return d as { name: string };
  },
  signout: () => call<{ ok: boolean }>('POST', '/staff/session/signout', {}),
  me: () => call<{ name: string; flags: PublicConfig['flags'] }>('GET', '/staff/me'),
  summary: () => call<StaffSummary>('GET', '/staff/summary'),
  requests: () => call<{ requests: StaffRequest[] }>('GET', '/staff/requests'),
  updateRequest: (id: string, patch: { status?: string; adminNote?: string; replyDraft?: string; replyChannel?: 'sms' | 'email' }) => call<{ request: StaffRequest }>('POST', `/staff/requests/${id}`, patch),
  decide: (id: string, decision: 'approve' | 'decline', note = '') => call<{ request: StaffRequest; applied?: boolean; message?: string }>('POST', `/staff/requests/${id}/decide`, { decision, note }),
  applyApproved: (id: string) => call<{ request: StaffRequest; applied: boolean }>('POST', `/staff/requests/${id}/apply`, {}),
  postMessageInApp: (id: string, reviewedBy: string) => call<{ request: StaffRequest }>('POST', `/staff/messages/${id}/post`, { reviewedBy }),
  consents: () => call<{ consents: { id: string; ref: string; studentName: string; guardianFirstName: string; requestedAt: string }[] }>('GET', '/kids/staff/consents'),
  verifyConsent: (id: string) => call<{ status: string }>('POST', `/kids/staff/consents/${id}/verify`, { minorConfirmed: true, guardianIdChecked: true }),
  moderation: () => call<{ items: ModItem[] }>('GET', '/kids/staff/moderation'),
  moderate: (id: string, action: 'dismiss' | 'release' | 'remove_message' | 'suspend_sender') => call<{ action: string }>('POST', `/kids/staff/moderation/${id}`, { action }),
  introductions: () => call<{ introductions: { id: string; studentName: string; prospectName: string; prospectContact: string | null; note: string; answeredAt: string }[] }>('GET', '/staff/introductions'),
  introduced: (id: string) => call<{ introducedAt: string }>('POST', `/staff/introductions/${id}/done`, {}),
  grants: () => call<{ grants: { id: string; by: string; label: string; minutes: number; createdAt: string; linkExpiresAt: string; uses: number; revoked: boolean; state: string }[]; phoneSessionsToday: number }>('GET', '/staff/grants'),
  issueGrant: (minutes: number, label: string) => call<{ grant: { id: string; url: string; minutes: number } }>('POST', '/staff/grants', { minutes, label }),
  revokeGrant: (id: string) => call<{ revoked: boolean }>('POST', `/staff/grants/${id}/revoke`, {}),
  links: () => call<{ links: { id: string; studentName: string | null; recipient: string; ttlLabel: string; createdAt: string; firstUsedAt: string | null; expiresAt: string | null; revoked: boolean; views: number; refused: number; state: string }[] }>('GET', '/staff/verify-links'),
  revokeLink: (id: string) => call<{ revoked: boolean }>('POST', `/staff/verify-links/${id}/revoke`, {}),
  events: () => call<{ events: { id: string; title: string; kind: string; date: string; time: string; area: string; ages: string; details: string; hostName: string }[] }>('GET', '/kids/staff/events'),
  decideEvent: (id: string, action: 'approve' | 'reject') => call<{ status: string }>('POST', `/kids/staff/events/${id}`, { action }),
};

// ---------- Family photos P1 (FAMILY_FLAG_PHOTOS; spec) ----------
export type PhotoBlock = 'tagged' | 'uploads' | 'academy';
export interface PhotoTile {
  id: string;
  takenOn: string;
  uploader: string;
  /** Mindful Ohana D2.8: only the uploading family sees a count; everyone else gets null (just their own liked state). */
  likes: number | null;
  liked: boolean;
  /** Presigned GET, expires in 10 minutes: never stored. */
  thumb: string;
}
export interface PhotoView extends PhotoTile {
  display: string;
  tags: string[];
  canDownload: boolean;
}
export interface PhotoSettings {
  profileVisible: boolean;
  academyPhotoOptOut: boolean;
  allowParentUploadsOfMyChild: boolean;
}
export interface BellItem {
  id: string;
  type: string;
  childId: string;
  text: string;
  createdAt: string;
  read: boolean;
}
export const photos = {
  me: () => call<{ children: { id: string; firstName: string }[]; landing: string | null }>('GET', '/photos/me'),
  profile: (childId: string, block: PhotoBlock, page = 0) =>
    call<{ child: { id: string; firstName: string }; block: PhotoBlock; items: PhotoTile[]; page: number; older: boolean; newer: boolean }>('GET', `/photos/profile/${encodeURIComponent(childId)}?block=${block}&page=${page}`),
  photo: (id: string) => call<PhotoView>('GET', `/photos/${encodeURIComponent(id)}`),
  like: (id: string, on: boolean) => call<{ likes: number | null; liked: boolean }>(on ? 'POST' : 'DELETE', `/photos/${encodeURIComponent(id)}/like`, on ? {} : undefined),
  settings: (childId: string) => call<{ childId: string; settings: PhotoSettings }>('GET', `/photos/settings/${encodeURIComponent(childId)}`),
  classmates: () => call<{ classmates: { id: string; label: string }[] }>('GET', '/photos/classmates'),
  classmate: (id: string, page = 0) => call<{ child: { id: string; label: string }; items: PhotoTile[]; page: number; older: boolean; newer: boolean }>('GET', `/photos/classmates/${encodeURIComponent(id)}?page=${page}`),
  saveSettings: (childId: string, s: Partial<PhotoSettings>) => call<{ childId: string; settings: PhotoSettings }>('PUT', `/photos/settings/${encodeURIComponent(childId)}`, s),
  bell: () => call<{ unread: boolean; items: BellItem[] }>('GET', '/notifications'),
  read: (b: { all?: boolean; ids?: string[] }) => call<{ ok: boolean; marked: number }>('POST', '/notifications/read', b),
};

// ---------- Phase 4: studio events + Opportunities board ----------
export type RsvpStatus = 'going' | 'maybe' | 'no' | 'waitlist';
export interface StudioEvent { id: string; kind: string; title: string; date: string; time: string; endTime: string | null; place: string; details: string; ages: string; capacity: number | null; rsvpBy: string | null; going: number; full: boolean; closed: boolean; children: { studentId: string; firstName: string; rsvp: RsvpStatus | null }[] }
export interface Opportunity { id: string; category: 'schools' | 'business'; type: string; title: string; org: string; summary: string; details: string; area: string; when: string; cost: string; website: string | null; ageMin: number; ageMax: number; status: string; source: 'staff' | 'member'; submitterName: string; createdAt: string; reviewedAt: string | null; reviewedBy: string | null; expiresAt: string | null; reviewNote?: string; checks?: Record<string, boolean> }
export interface StaffStudioEvent extends Omit<StudioEvent, 'children' | 'full' | 'closed'> { status: 'draft' | 'published' | 'cancelled'; createdBy: string; forClassIds: string[]; rsvpList: { studentId: string; name: string; status: RsvpStatus; at: string }[] }
export const board = {
  events: () => call<{ events: StudioEvent[] }>('GET', '/board/events'),
  rsvp: (id: string, studentId: string, status: RsvpStatus | null) => call<{ event: StudioEvent }>('POST', `/board/events/${id}/rsvp`, { studentId, status }),
  opportunities: () => call<{ opportunities: Opportunity[]; submitted: { id: string; title: string; status: string; createdAt: string }[] }>('GET', '/board/opportunities'),
  suggest: (o: Record<string, unknown>) => call<{ id: string; status: string }>('POST', '/board/opportunities', o),
  interest: (id: string, studentId: string | null, note: string) => call<{ requestId: string }>('POST', `/board/opportunities/${id}/interest`, { studentId, note }),
};
export const staffBoard = {
  events: () => call<{ events: StaffStudioEvent[]; classes: { id: string; name: string }[] }>('GET', '/staff/board/events'),
  createEvent: (e: Record<string, unknown>) => call<{ event: StaffStudioEvent }>('POST', '/staff/board/events', e),
  eventAction: (id: string, action: 'publish' | 'cancel' | 'unpublish') => call<{ event: StaffStudioEvent }>('POST', `/staff/board/events/${id}`, { action }),
  opportunities: () => call<{ opportunities: Opportunity[]; checks: string[] }>('GET', '/staff/board/opportunities'),
  createOpportunity: (o: Record<string, unknown>) => call<{ opportunity: Opportunity }>('POST', '/staff/board/opportunities', o),
  decide: (id: string, action: 'approve' | 'reject' | 'archive', checks: Record<string, boolean>, note: string) => call<{ opportunity: Opportunity }>('POST', `/staff/board/opportunities/${id}`, { action, checks, note }),
};
export const EVENT_KIND_LABEL: Record<string, string> = { open_mat: 'Open mat', belt_test: 'Belt test', potluck: 'Potluck', tournament: 'Tournament', seminar: 'Seminar', other: 'Studio event' };
export const EVENT_KIND_EMOJI: Record<string, string> = { open_mat: '🤼', belt_test: '🥋', potluck: '🍲', tournament: '🏆', seminar: '🎓', other: '📣' };
export const OPP_TYPE_LABEL: Record<string, string> = { alternative_school: 'Alternative school', enrichment: 'Enrichment program', homeschool_class: 'Homeschool class', camp: 'Camp', apprenticeship: 'Apprenticeship', kid_market: 'Kid-run market', workshop: 'Workshop', job_shadow: 'Job shadow', volunteer: 'Volunteering', other: 'Opportunity' };

export interface StaffInvite { id: string; via: 'phone' | 'email'; contactMasked: string; guardianName: string; childNames: string[]; createdBy: string; createdAt: string; expiresAt: string; openedAt: string | null; usedAt: string | null; revokedAt: string | null; queued: boolean; status: 'waiting' | 'opened' | 'used' | 'expired' | 'revoked' }
export const staffInvites = {
  lookup: (contact: string) => call<{ via: 'phone' | 'email'; contactMasked: string; match: { guardianNames: string[]; children: { firstName: string; lastName: string; rank: string | null }[] } | null }>('POST', '/staff/invites/lookup', { contact }),
  create: (contact: string, queue: boolean) => call<{ invite: StaffInvite; url: string; message: string }>('POST', '/staff/invites', { contact, queue }),
  list: () => call<{ invites: StaffInvite[] }>('GET', '/staff/invites'),
  revoke: (id: string) => call<{ invite: StaffInvite }>('POST', `/staff/invites/${id}/revoke`, {}),
};

/** Phase 6: coach review of email replies and invites. Every item is a draft until a coach approves it. */
export interface EmailQueueItem { requestId: string; type: string; studentName: string; summary: string; draft: string; draftedAt: string; draftedBy: string | null; subject: string; to: string[]; problem: string | null; signOff: string }
export const staffEmail = {
  queue: () => call<{ emailReady: boolean; coach: string; items: EmailQueueItem[] }>('GET', '/staff/email-queue'),
  approve: (id: string, text: string) => call<{ requestId: string; sentAt: string; recipients: number }>('POST', `/staff/email-queue/${id}/approve`, { confirm: true, text }),
  sendBack: (id: string, note: string) => call<{ ok: true }>('POST', `/staff/email-queue/${id}/return`, { note }),
  contact: (id: string) => call<{ sms: boolean; email: boolean; emailMasked: string[]; channel: 'sms' | 'email'; emailReady: boolean }>('GET', `/staff/requests/${id}/contact`),
};

// ---------- Family photos P1: staff uploader (personal coach PIN handoff; FAMILY_FLAG_PHOTOS) ----------
export interface StaffUploadSlot { id: string; put: { thumb: { url: string; headers: Record<string, string> }; display: { url: string; headers: Record<string, string> } } }
export const staffPhotos = {
  classes: () => call<{ classes: { id: string; name: string }[] }>('GET', '/staff/photos/roster'),
  roster: (classId: string) => call<{ classId: string; students: { id: string; name: string }[] }>('GET', `/staff/photos/roster?classId=${encodeURIComponent(classId)}`),
  uploads: (b: { count: number; takenOn: string; childIds: string[]; classId?: string }) => call<{ batch: string; photos: StaffUploadSlot[] }>('POST', '/staff/photos/uploads', b),
  finalize: (id: string) => call<{ ok: boolean; id: string; status: string }>('POST', `/staff/photos/${encodeURIComponent(id)}/finalize`, {}),
  tag: (id: string, childIds: string[]) => call<{ ok: boolean; tags: number }>('POST', `/staff/photos/${encodeURIComponent(id)}/tags`, { childIds }),
  needsTags: () => call<{ items: { id: string; takenOn: string; thumb: string }[] }>('GET', '/staff/photos/needs-tags'),
  remove: (id: string) => call<{ ok: boolean }>('DELETE', `/staff/photos/${encodeURIComponent(id)}`),
};
