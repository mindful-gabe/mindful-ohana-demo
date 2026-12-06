// Pure domain logic and single exported config for Admin Billing / Spark Bot jobs
// Zero server/DOM/network imports so client UI, server handler, and tests share one source of truth.

export type BillingJobType =
  | 'create_membership'
  | 'change_rate'
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'send_card_link';

export type BillingJobStatus =
  | 'draft'
  | 'approved'
  | 'queued'
  | 'in_progress'
  | 'done'
  | 'needs_person'
  | 'failed'
  | 'cancelled';

export interface BillingJobPayload {
  type: BillingJobType;
  membershipId: string | null;
  studentIds: string[];
  studentNames: string[];
  enrollmentIds: string[];
  enrollmentLabels: string[];
  planName: string;
  payerName: string;
  monthlyRateCents: number | null;
  listRateCents: number | null;
  siblingDiscount: boolean;
  scholarshipPercent: number;
  startDate: string | null;
  billDay: number | null;
  sparkLabel: string;
  sparkNotes: string;
  sendCardLink: boolean;
  autocharge: boolean;
  isPastDue: boolean;
  pastDueCents: number | null;
  downPaymentCents: number;
}

export interface BillingJobAuditEntry {
  at: string;
  actor: string;
  action: string;
  note: string;
}

export interface BillingJobResult {
  sparkMembershipId: string | null;
  sparkContactId: string | null;
  cardLinkSentAt: string | null;
  notes: string | null;
  screenshotUrl: string | null;
  dryRunSummary: string | null;
  updatedAt: string;
}

export interface BillingJob {
  id: string;
  clientRequestId: string;
  type: BillingJobType;
  membershipId: string | null;
  payload: BillingJobPayload;
  reviewSummary: string;
  money: boolean;
  test: boolean;
  dryRun: boolean;
  status: BillingJobStatus;
  attempts: number;
  requestedBy: { key: string; first: string };
  requestedAt: string;
  approvedBy: { key: string; first: string } | null;
  approvedAt: string | null;
  confirmedPhrase: string | null;
  updatedAt: string;
  botLog: BillingJobAuditEntry[];
  result: BillingJobResult | null;
}

/** Single exported configuration for P6 Billing / Spark Bot jobs. */
export const BILLING_JOBS_CONFIG = {
  flag: 'MIMA_BILLING_JOBS',
  storeName: 'mima-billing-jobs',
  indexKey: 'billing-jobs-v1',
  jobKeyPrefix: 'billing-job:',
  maxLabelLength: 20,
  maxNotesLength: 1000,
  maxPlanNameLength: 120,
  maxPayerNameLength: 120,
  maxAttempts: 3,
  siblingDiscountPercent: 20,
  minBillDay: 1,
  maxBillDay: 28,
  maxOptionsPerGroup: 7,
  jobTypes: [
    'create_membership',
    'change_rate',
    'pause',
    'resume',
    'cancel',
    'send_card_link',
  ] as readonly BillingJobType[],
  jobTypeLabels: {
    create_membership: 'Create membership',
    change_rate: 'Change rate',
    pause: 'Pause membership',
    resume: 'Resume membership',
    cancel: 'Cancel membership',
    send_card_link: 'Send card link',
  } as Readonly<Record<BillingJobType, string>>,
  statuses: [
    'draft',
    'approved',
    'queued',
    'in_progress',
    'done',
    'needs_person',
    'failed',
    'cancelled',
  ] as readonly BillingJobStatus[],
  statusLabels: {
    draft: 'Draft',
    approved: 'Approved',
    queued: 'Queued',
    in_progress: 'Spark Bot working',
    done: 'Done',
    needs_person: 'Needs a person',
    failed: 'Failed',
    cancelled: 'Cancelled',
  } as Readonly<Record<BillingJobStatus, string>>,
} as const;

export const BILLING_JOB_ID_RE = /^bj-[a-z0-9-]{8,64}$/;
export const CLIENT_REQUEST_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REC_ID_RE = /^rec[A-Za-z0-9]{14}$/;

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const ms = Date.parse(`${value}T12:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export function formatDollars(cents: number): string {
  const safe = Math.max(0, Math.round(cents));
  const whole = safe % 100 === 0;
  return whole ? `$${safe / 100}` : `$${(safe / 100).toFixed(2)}`;
}

export function ordinalDay(day: number): string {
  const n = Math.trunc(day);
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  if (mod10 === 1) return `${n}st`;
  if (mod10 === 2) return `${n}nd`;
  if (mod10 === 3) return `${n}rd`;
  return `${n}th`;
}

export interface SparkLabelCheck {
  valid: boolean;
  length: number;
  maxLength: number;
  remaining: number;
  trimmedLabel: string;
  overflow: string;
  mergedNotes: string;
}

/**
 * Spark's Membership Label holds at most 20 characters; overflow moves into Membership Notes.
 */
export function checkSparkLabel(label: string, existingNotes = ''): SparkLabelCheck {
  const cleanLabel = String(label ?? '').replace(/\s+/g, ' ').trim();
  const cleanNotes = String(existingNotes ?? '').trim();
  const max = BILLING_JOBS_CONFIG.maxLabelLength;
  const length = cleanLabel.length;
  if (length <= max) {
    return {
      valid: true,
      length,
      maxLength: max,
      remaining: max - length,
      trimmedLabel: cleanLabel,
      overflow: '',
      mergedNotes: cleanNotes,
    };
  }
  const trimmedLabel = cleanLabel.slice(0, max).trimEnd();
  const overflow = cleanLabel.slice(trimmedLabel.length).trim();
  const overflowPrefix = `Full label: ${cleanLabel}`;
  const mergedNotes = cleanNotes
    ? cleanNotes.includes(overflowPrefix)
      ? cleanNotes
      : `${overflowPrefix}\n${cleanNotes}`
    : overflowPrefix;
  return {
    valid: false,
    length,
    maxLength: max,
    remaining: max - length,
    trimmedLabel,
    overflow,
    mergedNotes: mergedNotes.slice(0, BILLING_JOBS_CONFIG.maxNotesLength),
  };
}

/**
 * Computes the suggested monthly rate in cents from Rate Card list price,
 * optional 20% sibling discount, and optional scholarship percentage (0-100).
 */
export function computeSuggestedMonthlyCents(opts: {
  listRateCents: number | null;
  siblingDiscount?: boolean;
  scholarshipPercent?: number;
}): number | null {
  if (opts.listRateCents === null || !Number.isFinite(opts.listRateCents) || opts.listRateCents < 0) {
    return null;
  }
  let rate = Math.round(opts.listRateCents);
  if (opts.siblingDiscount) {
    rate = Math.round(rate * (1 - BILLING_JOBS_CONFIG.siblingDiscountPercent / 100));
  }
  const scholarship = Math.min(100, Math.max(0, Number(opts.scholarshipPercent ?? 0) || 0));
  if (scholarship > 0) {
    rate = Math.round(rate * (1 - scholarship / 100));
  }
  return Math.max(0, rate);
}

/**
 * Money-moving job types:
 * - create_membership with a down payment
 * - change_rate
 * - send_card_link on a past-due membership (or create_membership with sendCardLink on past-due)
 */
export function isMoneyJob(payload: Pick<BillingJobPayload, 'type' | 'downPaymentCents' | 'isPastDue' | 'sendCardLink'>): boolean {
  if (payload.type === 'change_rate') return true;
  if (payload.type === 'create_membership' && payload.downPaymentCents > 0) return true;
  if (payload.isPastDue && (payload.type === 'send_card_link' || payload.sendCardLink)) return true;
  return false;
}

/**
 * Exact typed confirmation phrase required before approving a billing job (e.g. "OK $142").
 */
export function requiredConfirmPhrase(
  payload: Pick<BillingJobPayload, 'type' | 'monthlyRateCents' | 'isPastDue' | 'pastDueCents' | 'sendCardLink'>,
): string {
  if (payload.isPastDue && (payload.type === 'send_card_link' || payload.sendCardLink) && payload.pastDueCents && payload.pastDueCents > 0) {
    return `OK ${formatDollars(payload.pastDueCents)}`;
  }
  if (payload.monthlyRateCents !== null && payload.monthlyRateCents > 0 && (payload.type === 'create_membership' || payload.type === 'change_rate')) {
    return `OK ${formatDollars(payload.monthlyRateCents)}`;
  }
  return 'OK';
}

export function matchesConfirmPhrase(typed: string, expected: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase();
  return norm(typed) === norm(expected);
}

/**
 * Past-due card link warning:
 * "Adding a card now will charge $X immediately"
 */
export function pastDueCardWarning(
  payload: Pick<BillingJobPayload, 'type' | 'isPastDue' | 'pastDueCents' | 'sendCardLink'>,
): string | null {
  if (!payload.isPastDue) return null;
  if (payload.type !== 'send_card_link' && !payload.sendCardLink) return null;
  const amount = payload.pastDueCents && payload.pastDueCents > 0
    ? formatDollars(payload.pastDueCents)
    : 'the past-due balance';
  return `Adding a card now will charge ${amount} immediately`;
}

/**
 * Plain-English review sentence showing exactly what Spark Bot will type/do.
 * Example: "Create Spark membership: Big Kids 2x · $142/mo · bills the 28th · payer Example Guardian · card link by email"
 */
export function buildJobReviewSummary(payload: BillingJobPayload): string {
  const verb: Record<BillingJobType, string> = {
    create_membership: 'Create Spark membership',
    change_rate: 'Change Spark membership rate',
    pause: 'Pause Spark membership',
    resume: 'Resume Spark membership',
    cancel: 'Cancel Spark membership',
    send_card_link: 'Send Spark card update link',
  };
  const parts: string[] = [];
  const labelPart = payload.sparkLabel || payload.planName || payload.studentNames.join(', ');
  if (labelPart) parts.push(labelPart);
  if (payload.monthlyRateCents !== null && (payload.type === 'create_membership' || payload.type === 'change_rate')) {
    parts.push(`${formatDollars(payload.monthlyRateCents)}/mo`);
  }
  if (payload.billDay !== null) {
    parts.push(`bills the ${ordinalDay(payload.billDay)}`);
  }
  if (payload.payerName) {
    parts.push(`payer ${payload.payerName}`);
  }
  if (payload.type === 'send_card_link' || payload.sendCardLink) {
    parts.push('card link by email');
  }
  if (payload.startDate && payload.type !== 'send_card_link') {
    parts.push(`effective ${payload.startDate}`);
  }
  return parts.length ? `${verb[payload.type]}: ${parts.join(' · ')}` : verb[payload.type];
}

export type ValidationOutcome =
  | { ok: true; clientRequestId: string; payload: BillingJobPayload }
  | {
      ok: false;
      error: string;
      message: string;
      details?: Record<string, unknown>;
    };

function cleanStringList(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, maxLen);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function validateBillingJobDraftInput(raw: Record<string, unknown>): ValidationOutcome {
  const clientRequestId = typeof raw.clientRequestId === 'string' ? raw.clientRequestId.trim() : '';
  if (!CLIENT_REQUEST_ID_RE.test(clientRequestId)) {
    return { ok: false, error: 'invalid_client_request_id', message: 'A valid clientRequestId is required.' };
  }

  const type = raw.type;
  if (typeof type !== 'string' || !BILLING_JOBS_CONFIG.jobTypes.includes(type as BillingJobType)) {
    return { ok: false, error: 'invalid_job_type', message: 'Choose a valid billing job type.' };
  }
  const jobType = type as BillingJobType;

  const studentIds = cleanStringList(raw.studentIds, 10, 40);
  const studentNames = cleanStringList(raw.studentNames, 10, 80);
  if (studentIds.length === 0 && studentNames.length === 0) {
    return { ok: false, error: 'student_required', message: 'Pick at least one student.' };
  }

  const enrollmentIds = cleanStringList(raw.enrollmentIds, 20, 40);
  const enrollmentLabels = cleanStringList(raw.enrollmentLabels, 20, 120);

  const membershipIdRaw = typeof raw.membershipId === 'string' ? raw.membershipId.trim() : '';
  const membershipId = membershipIdRaw ? membershipIdRaw : null;
  if (membershipId && !REC_ID_RE.test(membershipId) && !/^[A-Za-z0-9_-]{4,64}$/.test(membershipId)) {
    return { ok: false, error: 'invalid_membership_id', message: 'Membership ID format is invalid.' };
  }

  const payerName = typeof raw.payerName === 'string' ? raw.payerName.trim().slice(0, BILLING_JOBS_CONFIG.maxPayerNameLength) : '';
  if (!payerName) {
    return { ok: false, error: 'payer_required', message: 'Enter the payer (guardian) name.' };
  }

  const planName = typeof raw.planName === 'string' ? raw.planName.trim().slice(0, BILLING_JOBS_CONFIG.maxPlanNameLength) : '';
  const sparkNotesRaw = typeof raw.sparkNotes === 'string' ? raw.sparkNotes.trim() : '';
  if (sparkNotesRaw.length > BILLING_JOBS_CONFIG.maxNotesLength) {
    return {
      ok: false,
      error: 'notes_too_long',
      message: `Spark notes must be at most ${BILLING_JOBS_CONFIG.maxNotesLength} characters.`,
    };
  }

  const sparkLabelRaw = typeof raw.sparkLabel === 'string' ? raw.sparkLabel.replace(/\s+/g, ' ').trim() : '';
  const labelCheck = checkSparkLabel(sparkLabelRaw, sparkNotesRaw);
  if (!labelCheck.valid) {
    return {
      ok: false,
      error: 'label_too_long',
      message: `Spark Membership Label must be ${BILLING_JOBS_CONFIG.maxLabelLength} characters or fewer (${labelCheck.length} given). Move overflow to notes.`,
      details: {
        length: labelCheck.length,
        maxLength: labelCheck.maxLength,
        trimmedLabel: labelCheck.trimmedLabel,
        overflow: labelCheck.overflow,
        mergedNotes: labelCheck.mergedNotes,
      },
    };
  }
  if (jobType === 'create_membership' && !labelCheck.trimmedLabel) {
    return { ok: false, error: 'label_required', message: 'Enter a Spark Membership Label (up to 20 characters).' };
  }

  const parseOptionalCents = (v: unknown): { ok: true; value: number | null } | { ok: false } => {
    if (v === null || v === undefined || v === '') return { ok: true, value: null };
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 500_000 || !Number.isInteger(v)) {
      return { ok: false };
    }
    return { ok: true, value: v };
  };

  const monthlyParsed = parseOptionalCents(raw.monthlyRateCents);
  if (!monthlyParsed.ok) {
    return { ok: false, error: 'invalid_rate', message: 'Monthly rate must be a non-negative whole number of cents.' };
  }
  const listParsed = parseOptionalCents(raw.listRateCents);
  if (!listParsed.ok) {
    return { ok: false, error: 'invalid_list_rate', message: 'List rate must be a non-negative whole number of cents.' };
  }
  const pastDueParsed = parseOptionalCents(raw.pastDueCents);
  if (!pastDueParsed.ok) {
    return { ok: false, error: 'invalid_past_due', message: 'Past-due amount must be a non-negative whole number of cents.' };
  }
  const downPaymentParsed = parseOptionalCents(raw.downPaymentCents ?? 0);
  if (!downPaymentParsed.ok) {
    return { ok: false, error: 'invalid_down_payment', message: 'Down payment must be a non-negative whole number of cents.' };
  }
  const downPaymentCents = downPaymentParsed.value ?? 0;

  if ((jobType === 'create_membership' || jobType === 'change_rate') && monthlyParsed.value === null) {
    return { ok: false, error: 'rate_required', message: 'Enter a monthly rate.' };
  }

  let startDate: string | null = null;
  if (raw.startDate !== null && raw.startDate !== undefined && raw.startDate !== '') {
    if (!isValidIsoDate(raw.startDate)) {
      return { ok: false, error: 'invalid_start_date', message: 'Start date must be YYYY-MM-DD.' };
    }
    startDate = raw.startDate;
  }

  let billDay: number | null = null;
  if (raw.billDay !== null && raw.billDay !== undefined && raw.billDay !== '') {
    if (
      typeof raw.billDay !== 'number' ||
      !Number.isInteger(raw.billDay) ||
      raw.billDay < BILLING_JOBS_CONFIG.minBillDay ||
      raw.billDay > BILLING_JOBS_CONFIG.maxBillDay
    ) {
      return {
        ok: false,
        error: 'invalid_bill_day',
        message: `Bill day must be between ${BILLING_JOBS_CONFIG.minBillDay} and ${BILLING_JOBS_CONFIG.maxBillDay}.`,
      };
    }
    billDay = raw.billDay;
  }

  const scholarshipRaw = raw.scholarshipPercent ?? 0;
  if (typeof scholarshipRaw !== 'number' || !Number.isFinite(scholarshipRaw) || scholarshipRaw < 0 || scholarshipRaw > 100) {
    return { ok: false, error: 'invalid_scholarship', message: 'Scholarship percent must be between 0 and 100.' };
  }

  const payload: BillingJobPayload = {
    type: jobType,
    membershipId,
    studentIds,
    studentNames,
    enrollmentIds,
    enrollmentLabels,
    planName,
    payerName,
    monthlyRateCents: monthlyParsed.value,
    listRateCents: listParsed.value,
    siblingDiscount: raw.siblingDiscount === true,
    scholarshipPercent: Math.round(scholarshipRaw),
    startDate,
    billDay,
    sparkLabel: labelCheck.trimmedLabel,
    sparkNotes: sparkNotesRaw,
    sendCardLink: raw.sendCardLink === true || jobType === 'send_card_link',
    autocharge: raw.autocharge === true,
    isPastDue: raw.isPastDue === true,
    pastDueCents: pastDueParsed.value,
    downPaymentCents,
  };

  return { ok: true, clientRequestId, payload };
}
