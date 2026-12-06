import type { BookingKind, ContactSelection, ExclusionCode, MessageWarning, Weekday } from '../shared/contactList';

export interface GroupTextsStatusResponse {
  enabled: boolean;
  approveEnabled?: boolean;
}

export interface GroupTextsStaffMissingPhone {
  id: string;
  name: string;
  role: 'gabe' | 'coach' | 'staff';
  note: string;
}

export interface GroupTextsClassOption {
  id: string;
  label: string;
  weekday: Weekday;
  dayLabel: string;
  time: string;
  code: string | null;
}

export interface GroupTextsOptionsResponse {
  asOf: string;
  classes: GroupTextsClassOption[];
  staffCopyAvailable: boolean;
  staffCopyNote: string | null;
  staffMissingPhone?: GroupTextsStaffMissingPhone[];
  optOutFieldConfigured?: boolean;
}

export interface GroupTextsReasonView {
  source: 'enrollment' | 'dated' | 'staff';
  classId: string | null;
  classLabel: string | null;
  date: string | null;
  studentFirstName: string | null;
  label: string;
}

export interface GroupTextsRecipientView {
  id: string;
  guardianName: string;
  guardianFirstName: string;
  studentFirstNames: string[];
  maskedPhone: string;
  staffCopy: boolean;
  alsoFamily?: boolean;
  reasons: GroupTextsReasonView[];
}

export interface GroupTextsExclusionView {
  code: ExclusionCode;
  reasonLabel: string;
  name: string;
  studentId: string | null;
  contactId: string | null;
}

export interface GroupTextsCorrectionView {
  contactId: string;
  name: string;
  suggestedEmail: string;
  emailMoved: boolean;
}

export interface GroupTextsCountsView {
  families: number;
  staff: number;
  staffCopyTotal: number;
  totalTexts: number;
  excluded: number;
  candidates: number;
  byReason: Record<ExclusionCode, number>;
  summary: string;
}

export interface GroupTextsPreviewResponse {
  previewOnly: true;
  asOf: string;
  selections: ContactSelection[];
  counts: GroupTextsCountsView;
  recipients: GroupTextsRecipientView[];
  staffCopy: {
    available: boolean;
    included: boolean;
    note: string | null;
    recipients: GroupTextsRecipientView[];
    missingPhone?: GroupTextsStaffMissingPhone[];
  };
  exclusions: GroupTextsExclusionView[];
  corrections: GroupTextsCorrectionView[];
}

export type GroupTextsListState = 'draft' | 'previewed' | 'approved' | 'dry-run-done';

export const LIST_STATE_LABELS: Readonly<Record<GroupTextsListState, string>> = {
  draft: 'Draft',
  previewed: 'Previewed',
  approved: 'Approved',
  'dry-run-done': 'Dry-run done',
};

export interface GroupTextsApprovalView {
  role: 'gabe' | 'renee';
  byKey: string;
  byFirst: string;
  approvedAt: string;
  confirmedCount: number;
}

export interface GroupTextsDryRunEntry {
  id: string;
  guardianName: string;
  guardianFirstName: string;
  studentFirstNames: string[];
  maskedPhone: string;
  staffCopy: boolean;
  alsoFamily: boolean;
  status: 'dry-run';
  statusLabel: 'dry run: would send';
  steps: ['queued', 'dry run: would send'];
  renderedText: string;
  reasons: GroupTextsReasonView[];
}

export interface GroupTextsDryRunView {
  ranAt: string;
  byKey: string;
  byFirst: string;
  totalTexts: number;
  entries: GroupTextsDryRunEntry[];
}

export interface GroupTextsListSummary {
  id: string;
  planId: string;
  state: GroupTextsListState;
  title: string;
  asOf: string;
  createdAt: string;
  updatedAt: string;
  createdBy: { key: string; first: string };
  messagePreview: string;
  counts: GroupTextsCountsView;
  approval: GroupTextsApprovalView | null;
  dryRunAt: string | null;
}

export interface GroupTextsListDetail {
  id: string;
  planId: string;
  state: GroupTextsListState;
  title: string;
  asOf: string;
  createdAt: string;
  updatedAt: string;
  createdBy: { key: string; first: string };
  selections: ContactSelection[];
  includeStaff: boolean;
  message: {
    template: string;
    referencedDates: string[];
  };
  warnings: MessageWarning[];
  counts: GroupTextsCountsView;
  recipients: GroupTextsRecipientView[];
  staffCopy: {
    available: boolean;
    included: boolean;
    note: string | null;
    recipients: GroupTextsRecipientView[];
    missingPhone: GroupTextsStaffMissingPhone[];
  };
  exclusions: GroupTextsExclusionView[];
  corrections: GroupTextsCorrectionView[];
  approval: GroupTextsApprovalView | null;
  dryRun: GroupTextsDryRunView | null;
}

export interface GroupTextsChangeItem {
  guardianName: string;
  maskedPhone: string;
  studentFirstNames: string[];
  staffCopy: boolean;
  reasons: GroupTextsReasonView[];
}

export interface GroupTextsListChangedPayload {
  error: 'list_changed';
  changed: true;
  addedCount: number;
  removedCount: number;
  message: string;
  added: GroupTextsChangeItem[];
  removed: GroupTextsChangeItem[];
  list: GroupTextsListDetail;
}

export const EXCLUSION_LABELS: Readonly<Record<ExclusionCode, string>> = {
  placeholder: 'Placeholder student',
  'no-phone': 'No phone number',
  'bad-phone': 'Invalid phone number',
  duplicate: 'Duplicate phone (combined)',
  'no-guardian': 'No guardian linked',
  'not-enrolled': 'Not currently enrolled',
  'opted-out': 'Opted out (STOP)',
};

export const WEEKDAY_SHORT: Readonly<Record<Weekday, string>> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

export const WEEKDAY_FULL: Readonly<Record<Weekday, string>> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

export const BOOKING_KIND_LABELS: Readonly<Record<BookingKind, string>> = {
  regular: 'Regulars',
  trial: 'Trials',
  makeup: 'Make-ups',
  'drop-in': 'Drop-ins',
};

export interface SmsSegmentInfo {
  chars: number;
  segments: number;
  encoding: 'GSM-7' | 'Unicode';
  limitPerSegment: number;
}

// Standard GSM-7 basic + extended character set check for SMS length estimation.
const GSM7_RE = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;
const GSM7_EXT_RE = /[\^{}\\[~\]|€]/g;

export function smsSegmentInfo(text: string): SmsSegmentInfo {
  const isGsm = GSM7_RE.test(text);
  const chars = isGsm ? text.length + (text.match(GSM7_EXT_RE)?.length ?? 0) : text.length;
  if (chars === 0) {
    return { chars: 0, segments: 0, encoding: isGsm ? 'GSM-7' : 'Unicode', limitPerSegment: isGsm ? 160 : 70 };
  }
  const single = isGsm ? 160 : 70;
  const multi = isGsm ? 153 : 67;
  const segments = chars <= single ? 1 : Math.ceil(chars / multi);
  return { chars, segments, encoding: isGsm ? 'GSM-7' : 'Unicode', limitPerSegment: segments <= 1 ? single : multi };
}

export interface WeekdayDateCheck {
  matchedText: string;
  claimedDay: string;
  actualDay: string;
  isoDate: string;
  matches: boolean;
}

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;

function resolveDayIndex(token: string): number {
  const short = token.trim().slice(0, 3).toLowerCase();
  return DAY_NAMES.findIndex((name) => name.slice(0, 3) === short);
}

function isRealIsoDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const stamp = Date.parse(`${iso}T12:00:00Z`);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === iso;
}

/**
 * Checks weekday+date phrases in message prose (e.g. "Wednesday, Nov 25" or "Thursday 2026-11-26")
 * so Renee sees immediate confirmation or a mismatch warning before copying/sending.
 */
export function checkWeekdayDateMatches(
  text: string,
  today: string,
  referencedDates: readonly string[] = [],
): WeekdayDateCheck[] {
  const results: WeekdayDateCheck[] = [];
  const seen = new Set<string>();
  const dayPat = '(?:Sun(?:day)?|Mon(?:day)?|Tue(?:sday|s)?|Wed(?:nesday)?|Thu(?:rsday|rs|r)?|Fri(?:day)?|Sat(?:urday)?)';

  // Form 1: "Wednesday, Nov 25" or "Thu, November 26, 2026"
  const proseRe = new RegExp(
    `\\b(${dayPat})\\.?,?\\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`,
    'gi',
  );
  for (const match of text.matchAll(proseRe)) {
    const claimedIdx = resolveDayIndex(match[1]);
    if (claimedIdx < 0) continue;
    const monthNum = MONTHS.indexOf(match[2].slice(0, 3).toLowerCase() as typeof MONTHS[number]) + 1;
    const monthDay = `${String(monthNum).padStart(2, '0')}-${match[3].padStart(2, '0')}`;
    const year = match[4] ?? referencedDates.find((d) => isRealIsoDate(d) && d.slice(5) === monthDay)?.slice(0, 4) ?? today.slice(0, 4);
    const isoDate = `${year}-${monthDay}`;
    if (!isRealIsoDate(isoDate)) continue;
    const actualIdx = new Date(`${isoDate}T12:00:00Z`).getUTCDay();
    const key = `${match[0].toLowerCase()}|${isoDate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({
      matchedText: match[0],
      claimedDay: DAY_LABELS[claimedIdx],
      actualDay: DAY_LABELS[actualIdx],
      isoDate,
      matches: claimedIdx === actualIdx,
    });
  }

  // Form 2: "Wednesday 2026-11-25" or "Thu, 2026-11-26"
  const isoRe = new RegExp(`\\b(${dayPat})\\.?,?\\s+(\\d{4}-\\d{2}-\\d{2})\\b`, 'gi');
  for (const match of text.matchAll(isoRe)) {
    const claimedIdx = resolveDayIndex(match[1]);
    const isoDate = match[2];
    if (claimedIdx < 0 || !isRealIsoDate(isoDate)) continue;
    const actualIdx = new Date(`${isoDate}T12:00:00Z`).getUTCDay();
    const key = `${match[0].toLowerCase()}|${isoDate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({
      matchedText: match[0],
      claimedDay: DAY_LABELS[claimedIdx],
      actualDay: DAY_LABELS[actualIdx],
      isoDate,
      matches: claimedIdx === actualIdx,
    });
  }

  return results;
}

export function serializePreviewQuery(selections: readonly ContactSelection[], includeStaff: boolean): string {
  const params = new URLSearchParams();
  if (selections.length === 1) {
    const [s] = selections;
    params.set('mode', s.mode);
    params.set('weekdays', s.weekdays.join(','));
    params.set('classIds', s.classIds.join(','));
    if (s.mode === 'dated') {
      params.set('dates', s.dates.join(','));
      if (s.bookingKinds?.length) params.set('bookingKinds', s.bookingKinds.join(','));
    }
  } else {
    params.set('selections', JSON.stringify(selections));
  }
  params.set('includeStaff', includeStaff ? '1' : '0');
  return params.toString();
}
