// Pure domain logic for "Prospects do today" and "Members do today".
// Lives under src/ (zero server imports, zero DOM/network side effects) so UI and tests share one source of truth.
import type { OfficeItem, OfficeNote, OfficeToday } from '../api/contract';
import { teamSignOff, voice } from '../config/studio';
import { addDays, daysBetween, formatMonthDay } from './dates';
import { bucketOf, cadenceOf, draftFor, relDay, type Cadence, type DueBucket, type LocalMarks, type Stage } from './pipeline';

export type DoTodayAudience = 'prospects' | 'members';
export type DoTodaySort = 'relevance' | 'due-asc' | 'due-desc';
export type DoTodayTab = 'due' | 'coming-up' | 'stale';
export type DoTodayAgeBand = 'fresh' | 'aging' | 'old' | 'stale';

export type DoTodayEventKind =
  | 'reply'
  | 'purchase'
  | 'academy-form'
  | 'release-signed'
  | 'booked'
  | 'attended'
  | 'no-show'
  | 'card-updated'
  | 'call'
  | 'note'
  | 'action';

export interface DoTodayEvent {
  id: string;
  kind: DoTodayEventKind;
  /** YYYY-MM-DD in studio time. */
  date: string;
  summary: string;
  source: 'airtable' | 'quo' | 'booking' | 'square' | 'notes-to-renee';
  direction?: 'incoming' | 'outgoing';
  /** True when the family replied and staff have not answered yet. */
  unanswered?: boolean;
}

export interface DoTodayMemberSignals {
  missedTwoPlus?: boolean;
  attendancePercent?: number | null;
  cardIssue?: boolean;
  pauseOrLastDayWithin14Days?: boolean;
  pauseLabel?: string | null;
  billingLabel?: string | null;
}

export interface DoTodayExtras {
  eventsByStudent?: Readonly<Record<string, readonly DoTodayEvent[]>>;
  memberSignalsByStudent?: Readonly<Record<string, DoTodayMemberSignals>>;
  guardianNameByStudent?: Readonly<Record<string, string | null>>;
  notes?: readonly OfficeNote[];
  marksByStudent?: Readonly<Record<string, LocalMarks>>;
  storeLink?: string;
}

export interface DoTodayRankReason {
  label: string;
  points: number;
  kind: 'event' | 'task';
}

export interface DoTodayNextStep {
  actionText: string;
  suggestedDate: string;
  dateChipLabel: string;
}

export interface DoTodayRankedCard {
  item: OfficeItem;
  audience: DoTodayAudience;
  stage: Stage;
  cadence: Cadence;
  dueDate: string | null;
  bucket: DueBucket;
  daysOverdue: number;
  ageBand: DoTodayAgeBand;
  decayMultiplier: number;
  faded: boolean;
  isStale: boolean;
  stalePrompt: string | null;
  eventPoints: number;
  taskPointsRaw: number;
  taskPointsDecayed: number;
  score: number;
  topReasons: DoTodayRankReason[];
  allReasons: DoTodayRankReason[];
  whyLine: string;
  suggestedReply: string;
  suggestedNextStep: DoTodayNextStep;
  history: DoTodayEvent[];
  hasBlankAction: boolean;
  isCardLinkTask: boolean;
  memberSignals: DoTodayMemberSignals;
  /** v1.14.49: the first guardian's name when Office has it (shown next to "Lead (no name)"). */
  guardianName?: string | null;
}

export interface DoTodaySortOption {
  id: DoTodaySort;
  label: string;
}

export interface DoTodayDateChip {
  id: string;
  label: string;
  daysFromToday: number | null;
}

/** Max options per list (Gabe's design rule, Nov 22, 2026). */
export const MAX_DO_TODAY_OPTIONS = 7;

/** Sort control options (3 <= 7): Relevance default, then Due date ascending / descending. */
export const DO_TODAY_SORT_OPTIONS: readonly DoTodaySortOption[] = [
  { id: 'relevance', label: 'Relevance' },
  { id: 'due-asc', label: 'Due date ↑' },
  { id: 'due-desc', label: 'Due date ↓' },
];

/** Next-step date chips from Addendum A6.2 (6 <= 7). */
export const DO_TODAY_DATE_CHIPS: readonly DoTodayDateChip[] = [
  { id: 'tomorrow', label: 'Tomorrow', daysFromToday: 1 },
  { id: 'plus-3d', label: '+3 days', daysFromToday: 3 },
  { id: 'plus-1w', label: '+1 week', daysFromToday: 7 },
  { id: 'plus-2w', label: '+2 weeks', daysFromToday: 14 },
  { id: 'plus-1m', label: '+1 month', daysFromToday: 30 },
  { id: 'pick-date', label: 'Pick a date', daysFromToday: null },
];

/** Inline event badges for the conversation history panel (Addendum A6.2). */
export const DO_TODAY_EVENT_BADGE: Readonly<Record<DoTodayEventKind, { icon: string; label: string }>> = {
  purchase: { icon: '🛒', label: 'Online purchase' },
  'academy-form': { icon: '📝', label: 'Academy form' },
  'release-signed': { icon: '✍️', label: 'Release signed' },
  booked: { icon: '📅', label: 'Booked' },
  attended: { icon: '✅', label: 'Attended' },
  'no-show': { icon: '❌', label: 'No-show' },
  'card-updated': { icon: '💳', label: 'Card updated' },
  reply: { icon: '💬', label: 'Family reply' },
  call: { icon: '📞', label: 'Call / voicemail' },
  note: { icon: '🗒️', label: 'Note' },
  action: { icon: '📌', label: 'Logged action' },
};

/**
 * Single configurable weight table for Do today relevance ranking (Addendum A6.2).
 * Event points do NOT decay inside their 7-day window; task points shrink by age decay.
 */
export const DO_TODAY_WEIGHTS = {
  eventWindowDays: 7,
  events: {
    unansweredReply: 40,
    newLeadUnanswered: 40,
    trialTomorrowNoReminder: 35,
    onlinePurchase: 25,
    academyRegistration: 25,
    recentBookingOrNoShow: 20,
    releaseSigned: 10,
    // Gabe 23 Nov 2026 (7:56 AM): "a recent trial who hasn't responded ... relevance scoring should put her at the top".
    // A trial in the last 14 days that is still a prospect: base points, more when the trial was this week, more when the
    // family replied and we owe them an answer, or when our last text has had no reply / we have not followed up since.
    recentTrial: 40,
    recentTrialThisWeek: 15,
    recentTrialLastWeek: 5,
    recentTrialFamilyReplied: 25,
    recentTrialNoReply: 15,
    recentTrialNotesSayAwaiting: 5,
    recentTrialNoFollowUpSinceTrial: 10,
  },
  /** Days after a trial that it still counts as "recent" (Gabe 23 Nov 2026). */
  recentTrialWindowDays: 14,
  tasks: {
    cadenceStep: { 1: 20, 2: 15, 3: 10, 4: 5 } as Readonly<Record<number, number>>,
    warmth: {
      '01': 15,
      '02': 12,
      '03': 6,
      '04': 2,
      '05': 2,
      '06': 0,
    } as Readonly<Record<string, number>>,
    memberMissedOrLowRate: 15,
    memberCardIssue: 20,
    memberPauseOrLastDaySoon: 10,
    dueTodayOrOverdue: 15,
  },
  /** CALAHR E (23 Nov 2026): "Due now" holds tasks due today or up to this many days overdue (or with a live event
   *  such as a recent trial or reply). Anything older moves to "Old & stale" and is not counted in Due now. */
  dueNowMaxDaysOverdue: 14,
  decay: {
    freshMaxDays: 14,
    freshMultiplier: 1,
    agingMaxDays: 60,
    agingMultiplier: 0.5,
    oldMaxDays: 180,
    oldMultiplier: 0.25,
    staleMultiplier: 0.1,
  },
} as const;

export interface AgeDecayResult {
  band: DoTodayAgeBand;
  multiplier: number;
  faded: boolean;
  isStale: boolean;
  prompt: string | null;
}

/**
 * Age decay bands from Addendum A6.2:
 * - <= 14 days overdue: x1
 * - 15-60 days overdue: x0.5
 * - 61-180 days overdue: x0.25 (faded, "Old task: close or reschedule?")
 * - > 180 days overdue: x0.1 (faded, "Stale: close or reschedule?")
 */
export function ageDecayFor(daysOverdue: number): AgeDecayResult {
  const days = Math.max(0, Math.floor(daysOverdue));
  const d = DO_TODAY_WEIGHTS.decay;
  if (days <= d.freshMaxDays) {
    return { band: 'fresh', multiplier: d.freshMultiplier, faded: false, isStale: false, prompt: null };
  }
  if (days <= d.agingMaxDays) {
    return { band: 'aging', multiplier: d.agingMultiplier, faded: false, isStale: false, prompt: null };
  }
  if (days <= d.oldMaxDays) {
    return {
      band: 'old',
      multiplier: d.oldMultiplier,
      faded: true,
      isStale: false,
      prompt: 'Old task: close or reschedule?',
    };
  }
  return {
    band: 'stale',
    multiplier: d.staleMultiplier,
    faded: true,
    isStale: true,
    prompt: 'Stale: close or reschedule?',
  };
}

/**
 * Former / inactive / never-contact prospects are hidden from "Prospects do today" (Addendum A6.1).
 */
export function isFormerProspect(item: OfficeItem, marks: LocalMarks = {}): boolean {
  if (marks.stage === 'not-now') return true;
  const typesLower = item.types.map((t) => t.toLowerCase());
  if (typesLower.some((t) => t.includes('never contact'))) return true;
  if (typesLower.some((t) => t.includes('inactive prospect'))) return true;
  const warmth = (item.warmth ?? '').toLowerCase();
  if (
    warmth.includes('former prospect') ||
    warmth.includes('no need to follow up') ||
    warmth.includes('no need to contact') ||
    warmth.includes('active or former student') ||
    warmth.includes('test record')
  ) {
    return true;
  }
  return false;
}

/**
 * Splits Office records cleanly into "members" vs "prospects" (never mixed, former prospects hidden).
 */
export function classifyDoTodayAudience(item: OfficeItem, marks: LocalMarks = {}): DoTodayAudience | null {
  const typesLower = item.types.map((t) => t.toLowerCase());
  if (typesLower.some((t) => t.includes('never contact'))) return null;

  if (marks.stage === 'enrolled') return 'members';

  // Gabe 30 Nov 2026: a member is enrolled? = yes ONLY (the "active student" tag no longer counts; a tagged but
  // unenrolled student falls through to the prospect checks below, or is left out).
  if (item.enrolled && !item.prospect) return 'members';

  if (isFormerProspect(item, marks)) return null;

  if (item.prospect || item.trialing || (!item.enrolled && Boolean(item.trialDate))) {
    return 'prospects';
  }
  if (item.enrolled) return 'members';
  return null;
}

function warmthCodeOf(warmth: string | null, temp: string | null): string | null {
  const w = (warmth ?? '').trim().toLowerCase();
  const match = /^(0[1-6])\b/.exec(w);
  if (match) return match[1];
  if (w.includes('as soon as possible') || w.includes('right away')) return '01';
  if (w.includes('in the next few weeks')) return '04';
  const t = (temp ?? '').trim().toLowerCase();
  if (t === 'hot' || t === 'very hot') return '01';
  if (t === 'warm' || t === 'very warm') return '03';
  if (t === 'cool' || t === 'cold') return '05';
  return null;
}

function withinWindow(eventDate: string, today: string, windowDays: number): boolean {
  const diff = daysBetween(eventDate, today);
  return diff >= 0 && diff <= windowDays;
}

function detectCardLinkTask(item: OfficeItem, signals: DoTodayMemberSignals): boolean {
  if (signals.cardIssue) return true;
  return /\b(card|autopay|declined|billing link|payment method|spark)\b/i.test(item.actionNeeded ?? '');
}

function detectPauseOrLastDaySoon(item: OfficeItem, signals: DoTodayMemberSignals): boolean {
  if (signals.pauseOrLastDayWithin14Days) return true;
  return /\b(pause|paused|last day|switching|cancelling|reducing|leaving|break|trip)\b/i.test(item.actionNeeded ?? '');
}

function firstWord(text: string | null | undefined): string {
  return (text ?? '').trim().split(/\s+/)[0] || '';
}

/** CALAHR E: TEST / sample / duplicate / placeholder leads never show in Do today (or its counts). */
export function isHiddenDoTodayName(name: string): boolean {
  return (
    /placeholder/i.test(name) ||
    /\b(?:test|testing|sample|livecheck|dummy|fake)\b/i.test(name) ||
    /\bdelete me\b/i.test(name) ||
    /\bduplicate\b/i.test(name)
  );
}
function isPlaceholderStudentName(name: string): boolean {
  return isHiddenDoTodayName(name);
}

/** "Overdue 12d" for recent tasks; months / years for very old ones (no "Overdue 2458d"). */
export function overdueLabel(days: number): string {
  if (days <= 60) return `Overdue ${days}d`;
  if (days < 365) return `Overdue ${Math.round(days / 30)} mo`;
  const y = Math.floor(days / 365);
  return `Overdue ${y}+ ${y === 1 ? 'yr' : 'yrs'}`;
}

/**
 * Builds the suggested reply for a card.
 * - Prospects reuse the existing warm MiMA `draftFor` templates from `src/domain/pipeline.ts`.
 * - Members use clear static templates in MiMA's voice tailored to card-link, pause, aid, attendance, or check-in tasks.
 */
export function suggestedReplyFor(
  item: OfficeItem,
  audience: DoTodayAudience,
  cadence: Cadence,
  guardianName: string | null,
  opts: { today: string; storeLink?: string; memberSignals?: DoTodayMemberSignals },
): string {
  if (audience === 'prospects') {
    return draftFor(item, cadence, guardianName, { storeLink: opts.storeLink, today: opts.today });
  }
  const hi = voice().greeting;
  const thanks = voice().thanks;
  const sign = teamSignOff();
  const g = firstWord(guardianName) || 'there';
  const s = item.firstName || firstWord(item.name) || 'your student';
  const need = item.actionNeeded ?? '';
  const signals = opts.memberSignals ?? {};

  if (detectCardLinkTask(item, signals)) {
    return `${hi} ${g}! Quick note about ${s}'s membership — we're sending over a fresh card update link so everything stays set up smoothly. Let us know if you have any questions! ${sign}`;
  }
  if (/\b(pause|trip|vacation|break)\b/i.test(need) || signals.pauseOrLastDayWithin14Days) {
    return `${hi} ${g}! Checking in on ${s}'s schedule pause so we get the dates right. What will be ${s}'s last class before the break and first class back? ${thanks}! ${sign}`;
  }
  if (/\b(aid|scholarship|financial)\b/i.test(need)) {
    return `${hi} ${g}! ${thanks} for sending in ${s}'s form — we'd love to confirm which class days work best for ${s} going forward. ${sign}`;
  }
  if (/\b(continue|summer|back to school|returning)\b/i.test(need)) {
    return `${hi} ${g}! Checking in to see how ${s} is feeling about classes and whether you'd like to keep ${s}'s spot going. Happy to help with any schedule tweaks! ${sign}`;
  }
  if (signals.missedTwoPlus || (typeof signals.attendancePercent === 'number' && signals.attendancePercent < 50)) {
    return `${hi} ${g}! We've missed seeing ${s} on the mat lately and wanted to check in. Everything going okay? Let us know if we can help with make-ups or class times. ${sign}`;
  }
  return `${hi} ${g}! Quick check-in about ${s} — please let us know if you have any questions or if we can help with anything on the schedule. ${thanks}! ${sign}`;
}

/**
 * Builds the one-line suggested next step and recommended follow-up date for a card.
 */
export function suggestedNextStepFor(
  item: OfficeItem,
  audience: DoTodayAudience,
  cadence: Cadence,
  age: AgeDecayResult,
  today: string,
  memberSignals: DoTodayMemberSignals,
): DoTodayNextStep {
  if (age.isStale) {
    return {
      actionText: audience === 'members'
        ? 'Close if still attending, or reschedule with a clear next step'
        : 'Close as Not now if no longer interested, or reschedule a fresh check-in',
      suggestedDate: addDays(today, 14),
      dateChipLabel: '+2 weeks',
    };
  }
  if (audience === 'prospects') {
    if (cadence.stage === 'new') {
      return {
        actionText: 'Reply today and offer a free trial class',
        suggestedDate: addDays(today, 1),
        dateChipLabel: 'Tomorrow',
      };
    }
    if (cadence.stage === 'trial-booked') {
      const remindDate = item.trialDate && addDays(item.trialDate, -1) >= today ? addDays(item.trialDate, -1) : addDays(today, 1);
      return {
        actionText: item.trialDate
          ? `Confirm ${formatMonthDay(item.trialDate)} trial and send reminder`
          : 'Confirm trial date and class time',
        suggestedDate: remindDate,
        dateChipLabel: remindDate === addDays(today, 1) ? 'Tomorrow' : formatMonthDay(remindDate),
      };
    }
    if (cadence.stage === 'trial-attended' && cadence.step <= 1) {
      return {
        actionText: 'Ask how the trial went and invite them to enroll',
        suggestedDate: addDays(today, 1),
        dateChipLabel: 'Tomorrow',
      };
    }
    if (cadence.suggestNotNow || cadence.step >= 4) {
      return {
        actionText: 'Send week-4 closing note; move to Not now if no answer',
        suggestedDate: addDays(today, 7),
        dateChipLabel: '+1 week',
      };
    }
    const nextStepNum = Math.min(4, Math.max(1, cadence.step + 1));
    return {
      actionText: `Follow up (week ${nextStepNum} of 4)`,
      suggestedDate: addDays(today, 7),
      dateChipLabel: '+1 week',
    };
  }

  // Members
  if (!(item.actionNeeded ?? '').trim()) {
    return {
      actionText: "What's the next step? Add a clear note or close if current",
      suggestedDate: addDays(today, 7),
      dateChipLabel: '+1 week',
    };
  }
  if (detectCardLinkTask(item, memberSignals)) {
    return {
      actionText: 'Send Spark card update link and follow up in 3 days',
      suggestedDate: addDays(today, 3),
      dateChipLabel: '+3 days',
    };
  }
  if (detectPauseOrLastDaySoon(item, memberSignals)) {
    return {
      actionText: 'Confirm pause or schedule change dates on enrollment',
      suggestedDate: addDays(today, 3),
      dateChipLabel: '+3 days',
    };
  }
  return {
    actionText: 'Log contact and set the next follow-up date',
    suggestedDate: addDays(today, 7),
    dateChipLabel: '+1 week',
  };
}

/**
 * Builds the student's conversation history timeline (newest first) from existing Office data + optional external events.
 */
export function buildDoTodayHistory(
  item: OfficeItem,
  today: string,
  opts: { events?: readonly DoTodayEvent[]; notes?: readonly OfficeNote[] } = {},
): DoTodayEvent[] {
  const list: DoTodayEvent[] = [];
  const external = opts.events ?? [];
  for (const ev of external) list.push(ev);

  const hasExplicitBooking = external.some((ev) => ev.kind === 'booked' || ev.kind === 'attended' || ev.kind === 'no-show');
  if (item.trialDate && !hasExplicitBooking) {
    const isFuture = item.trialDate >= today;
    list.push({
      id: `${item.id}-trial-${item.trialDate}`,
      kind: isFuture ? 'booked' : 'attended',
      date: item.trialDate,
      summary: isFuture
        ? `Trial class booked for ${formatMonthDay(item.trialDate)}`
        : `Trial class on ${formatMonthDay(item.trialDate)}`,
      source: 'booking',
    });
  }

  if (item.lastActionOn) {
    list.push({
      id: `${item.id}-last-action-${item.lastActionOn}`,
      kind: 'action',
      date: item.lastActionOn,
      summary: item.lastActionType ? `${item.lastActionType}` : 'Action logged in Airtable',
      source: 'airtable',
    });
  }

  if (item.inquiryDate) {
    list.push({
      id: `${item.id}-inquiry-${item.inquiryDate}`,
      kind: 'note',
      date: item.inquiryDate,
      summary: item.leadSource ? `Initial inquiry via ${item.leadSource}` : 'Initial inquiry recorded',
      source: 'airtable',
    });
  }

  if (item.commNote && item.commNote.trim()) {
    const lines = item.commNote
      .split(/\r?\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(-6);
    const fallbackDate = item.lastActionOn ?? item.inquiryDate ?? item.createdOn ?? today;
    lines.forEach((line, idx) => {
      const dateMatch = /(\d{4}-\d{2}-\d{2})/.exec(line);
      list.push({
        id: `${item.id}-comm-${idx}`,
        kind: 'note',
        date: dateMatch ? dateMatch[1] : fallbackDate,
        summary: line,
        source: 'airtable',
      });
    });
  }

  const nameLower = item.name.trim().toLowerCase();
  if (nameLower && opts.notes?.length) {
    for (const note of opts.notes) {
      const target = `${note.regarding ?? ''} ${note.title ?? ''}`.toLowerCase();
      if (!target.includes(nameLower)) continue;
      const body = [note.byGabe ? `Gabe: ${note.byGabe}` : '', note.byRenee ? `Renee: ${note.byRenee}` : '']
        .filter(Boolean)
        .join(' · ');
      list.push({
        id: `ntk-${note.id}`,
        kind: 'note',
        date: note.modifiedOn ?? today,
        summary: body ? `Notes to Renee — ${body}` : `Notes to Renee: ${note.title}`,
        source: 'notes-to-renee',
      });
    }
  }

  // Sort newest first, keeping deterministic tie-order by id.
  return [...list].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}


// ---------- Gabe 23 Nov 2026: what the Communication Notes say (trial date, our last message, the family's reply) ----------

export interface CommNoteFacts {
  /** The most recent trial date named in the notes / action needed ("trial Mon 11/16 3:10 PM"), YYYY-MM-DD. */
  trialDate: string | null;
  /** Date of our last logged outgoing message (texted / sent / called / emailed / left a voicemail). */
  lastOutgoingOn: string | null;
  /** Date of the family's last logged reply. */
  lastIncomingOn: string | null;
  /** The notes say we are waiting on the family ("Awaiting her reply", "no response yet"). */
  awaitingReply: boolean;
}

const STAMP = /^\W*(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/;
const ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/;
const OUTGOING = /^(?:texted|text(?:ed)? back|sent|called|emailed|e-?mailed|left (?:a )?(?:voicemail|vm|message)|messaged|followed up|booked|confirmed with|replied to|reminded)\b/i;
const INCOMING = /\b(?:replied|responded|wrote back|texted back|called back|answered|said (?:yes|no|she|he|they))\b/i;
const AWAITING = /\b(?:awaiting (?:(?:her|his|their|a|the|mom'?s|dad'?s|parent'?s) )?(?:reply|response|answer)|no (?:reply|response) (?:yet|so far)|(?:has ?n[o']t|have ?n[o']t|did ?n[o']t) (?:replied|responded|answered|gotten back))\b/i;

const pad2 = (n: number) => String(n).padStart(2, '0');
function fullYear(y: string | undefined, fallback: number): number {
  if (!y) return fallback;
  const n = Number(y);
  return y.length === 2 ? 2000 + n : n;
}
function isoOf(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}
function stampOf(line: string, todayYear: number): string | null {
  const m = STAMP.exec(line);
  if (m) return isoOf(fullYear(m[3], todayYear), Number(m[1]), Number(m[2]));
  const iso = ISO.exec(line);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

/** Reads the free-text Communication Notes + Action needed (pure; no guessing beyond dated lines). */
export function commNoteFacts(item: Pick<OfficeItem, 'commNote' | 'actionNeeded'>, today: string): CommNoteFacts {
  const todayYear = Number(today.slice(0, 4));
  const out: CommNoteFacts = { trialDate: null, lastOutgoingOn: null, lastIncomingOn: null, awaitingReply: false };
  const lines = `${item.commNote ?? ''}\n${item.actionNeeded ?? ''}`.split(/\r?\n+/).map((l) => l.trim()).filter(Boolean);
  const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);
  for (const line of lines) {
    const stamp = stampOf(line, todayYear);
    const body = line.replace(STAMP, '').replace(/^[\s,]*(?:\d{1,2}:\d{2}\s*)?(?:AM|PM)?\s*(?:HST|HAST)?\s*[:\-–]?\s*/i, '').trim();
    const outgoing = OUTGOING.test(body);
    if (stamp && stamp <= today) {
      if (outgoing) out.lastOutgoingOn = later(out.lastOutgoingOn, stamp);
      else if (INCOMING.test(body)) out.lastIncomingOn = later(out.lastIncomingOn, stamp);
    }
    if (AWAITING.test(line)) out.awaitingReply = true;
    else if (stamp && !outgoing && INCOMING.test(body)) out.awaitingReply = false;
    const year = stamp ? Number(stamp.slice(0, 4)) : todayYear;
    for (const m of line.matchAll(/\btrial\b[^.\n]{0,60}?\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?\b/gi)) {
      let d = isoOf(fullYear(m[3], year), Number(m[1]), Number(m[2]));
      if (d && !m[3] && daysBetween(today, d) > 180) d = isoOf(fullYear(undefined, year) - 1, Number(m[1]), Number(m[2]));
      if (d && daysBetween(today, d) <= 60) out.trialDate = later(out.trialDate, d);
    }
  }
  if (out.lastIncomingOn && out.lastOutgoingOn && out.lastIncomingOn > out.lastOutgoingOn) out.awaitingReply = false;
  return out;
}

/**
 * Pure relevance scorer for one OfficeItem (Addendum A6.2).
 */
export function scoreDoTodayItem(
  item: OfficeItem,
  audience: DoTodayAudience,
  today: string,
  extras: DoTodayExtras = {},
): DoTodayRankedCard {
  const marks = extras.marksByStudent?.[item.id] ?? {};
  const cadence = cadenceOf(item, today, marks);
  const dueDate = cadence.due;
  const bucket = bucketOf(dueDate, today, marks);
  const daysOverdue = dueDate && dueDate < today ? daysBetween(dueDate, today) : 0;
  const age = ageDecayFor(daysOverdue);
  const memberSignals = extras.memberSignalsByStudent?.[item.id] ?? {};
  const externalEvents = extras.eventsByStudent?.[item.id] ?? [];
  const lastActionOn = marks.lastActionOn && (!item.lastActionOn || marks.lastActionOn > item.lastActionOn)
    ? marks.lastActionOn
    : item.lastActionOn;

  const eventReasons: DoTodayRankReason[] = [];
  const taskReasons: DoTodayRankReason[] = [];

  const W = DO_TODAY_WEIGHTS;
  const win = W.eventWindowDays;

  // --- Event signals (no decay inside their 7-day window) ---
  const recentReply = externalEvents.find(
    (ev) => (ev.kind === 'reply' || ev.kind === 'call') && ev.unanswered !== false && ev.direction !== 'outgoing' && withinWindow(ev.date, today, win),
  );
  if (recentReply) {
    const when = relDay(recentReply.date, today);
    eventReasons.push({
      label: recentReply.kind === 'call' ? `Unanswered call (${when})` : `Replied ${when}`,
      points: W.events.unansweredReply,
      kind: 'event',
    });
  }

  // Gabe 23 Nov 2026: the notes often log a text ("11/11/26 1:42 PM HST: Texted Nora …") that never reached
  // last_action_on, so "New lead, not answered yet" was wrong for families we had already texted.
  const facts = audience === 'prospects' ? commNoteFacts(item, today) : null;
  const lastContactOn = facts?.lastOutgoingOn && (!lastActionOn || facts.lastOutgoingOn > lastActionOn) ? facts.lastOutgoingOn : lastActionOn;

  const trialKnown = Boolean(item.trialDate || item.trialing || facts?.trialDate);
  // CALAHR E: a "new lead" from years ago is not new; only leads from the last 14 days get the event boost.
  const leadIsRecent = daysOverdue <= W.dueNowMaxDaysOverdue;
  if (audience === 'prospects' && cadence.stage === 'new' && !lastContactOn && !trialKnown && leadIsRecent) {
    eventReasons.push({
      label: 'New lead, not answered yet',
      points: W.events.newLeadUnanswered,
      kind: 'event',
    });
  }

  if (
    audience === 'prospects' &&
    item.trialDate &&
    item.trialDate === addDays(today, 1) &&
    (!lastActionOn || lastActionOn < today)
  ) {
    eventReasons.push({
      label: 'Trial tomorrow (no reminder yet)',
      points: W.events.trialTomorrowNoReminder,
      kind: 'event',
    });
  }

  const recentPurchase = externalEvents.find((ev) => ev.kind === 'purchase' && withinWindow(ev.date, today, win));
  if (recentPurchase) {
    eventReasons.push({
      label: `Online purchase (${relDay(recentPurchase.date, today)})`,
      points: W.events.onlinePurchase,
      kind: 'event',
    });
  }

  const recentAcademyForm = externalEvents.find((ev) => ev.kind === 'academy-form' && withinWindow(ev.date, today, win));
  if (recentAcademyForm) {
    eventReasons.push({
      label: `Academy registration (${relDay(recentAcademyForm.date, today)})`,
      points: W.events.academyRegistration,
      kind: 'event',
    });
  }

  // Gabe 23 Nov 2026: a recent trial that is still a prospect goes to the top, weighted by how recent the trial was, how
  // recent our last message was, and whether the family replied (waiting on us) or not (waiting on them).
  const trialOn = item.trialDate ?? facts?.trialDate ?? null;
  const daysSinceTrial = trialOn ? daysBetween(trialOn, today) : null;
  let recentTrialScored = false;
  if (
    audience === 'prospects' &&
    !item.enrolled &&
    trialOn &&
    daysSinceTrial !== null &&
    daysSinceTrial >= 1 &&
    daysSinceTrial <= W.recentTrialWindowDays
  ) {
    recentTrialScored = true;
    const replyEvent = externalEvents.find(
      (ev) => ev.kind === 'reply' && ev.direction !== 'outgoing' && ev.date >= trialOn && withinWindow(ev.date, today, W.recentTrialWindowDays),
    );
    const outgoingEvents = externalEvents.filter((ev) => ev.direction === 'outgoing').map((ev) => ev.date).sort();
    const lastOut = [lastContactOn, outgoingEvents[outgoingEvents.length - 1] ?? null].filter(Boolean).sort().pop() ?? null;
    const lastIn = [facts?.lastIncomingOn ?? null, replyEvent?.date ?? null].filter(Boolean).sort().pop() ?? null;
    const familyReplied = !!lastIn && (!lastOut || lastIn > lastOut) && !facts?.awaitingReply;
    eventReasons.push({
      label: `Recent trial (${relDay(trialOn, today)})`,
      points: W.events.recentTrial + (daysSinceTrial <= 7 ? W.events.recentTrialThisWeek : W.events.recentTrialLastWeek),
      kind: 'event',
    });
    if (familyReplied) {
      eventReasons.push({ label: `Family replied ${relDay(lastIn!, today)}: waiting on us`, points: W.events.recentTrialFamilyReplied, kind: 'event' });
    } else if (lastOut || facts?.awaitingReply) {
      eventReasons.push({
        label: lastOut ? `No reply since our text ${relDay(lastOut, today)}` : 'No reply yet',
        points: W.events.recentTrialNoReply + (facts?.awaitingReply ? W.events.recentTrialNotesSayAwaiting : 0),
        kind: 'event',
      });
    }
    if (!lastOut || lastOut < trialOn) {
      eventReasons.push({ label: 'No follow-up since the trial', points: W.events.recentTrialNoFollowUpSinceTrial, kind: 'event' });
    }
  }

  const recentBookingEv = externalEvents.find(
    (ev) => (ev.kind === 'booked' || ev.kind === 'no-show') && withinWindow(ev.date, today, win),
  );
  if (recentBookingEv) {
    eventReasons.push({
      label: recentBookingEv.kind === 'no-show'
        ? `Trial no-show (${relDay(recentBookingEv.date, today)})`
        : `Booked class (${relDay(recentBookingEv.date, today)})`,
      points: W.events.recentBookingOrNoShow,
      kind: 'event',
    });
  } else if (
    !recentTrialScored &&
    item.trialDate &&
    Math.abs(daysBetween(today, item.trialDate)) <= win &&
    (item.trialing || cadence.stage === 'trial-booked' || cadence.stage === 'trial-attended')
  ) {
    eventReasons.push({
      label: item.trialDate >= today
        ? `Trial booked (${relDay(item.trialDate, today)})`
        : `Recent trial (${relDay(item.trialDate, today)})`,
      points: W.events.recentBookingOrNoShow,
      kind: 'event',
    });
  }

  const recentRelease = externalEvents.find((ev) => ev.kind === 'release-signed' && withinWindow(ev.date, today, win));
  if (recentRelease) {
    eventReasons.push({
      label: `Release signed (${relDay(recentRelease.date, today)})`,
      points: W.events.releaseSigned,
      kind: 'event',
    });
  }

  // --- Task signals (decay by overdue age band) ---
  if (audience === 'prospects' && cadence.step >= 1 && cadence.step <= 4) {
    const pts = W.tasks.cadenceStep[cadence.step] ?? 0;
    if (pts > 0) {
      taskReasons.push({
        label: `Week ${cadence.step} of 4`,
        points: pts,
        kind: 'task',
      });
    }
  }

  if (audience === 'prospects') {
    const code = warmthCodeOf(item.warmth, item.temp);
    if (code) {
      const pts = W.tasks.warmth[code] ?? 0;
      if (pts > 0) {
        const warmthTag = code === '01' ? 'Warmth 01 (very hot)' : code === '02' ? 'Warmth 02 (trial)' : `Warmth ${code}`;
        taskReasons.push({ label: warmthTag, points: pts, kind: 'task' });
      }
    }
  }

  const isCardLinkTask = audience === 'members' && detectCardLinkTask(item, memberSignals);
  if (audience === 'members') {
    if (isCardLinkTask) {
      taskReasons.push({
        label: 'Card / billing link needed',
        points: W.tasks.memberCardIssue,
        kind: 'task',
      });
    }
    if (
      memberSignals.missedTwoPlus ||
      (typeof memberSignals.attendancePercent === 'number' && memberSignals.attendancePercent < 50)
    ) {
      taskReasons.push({
        label: memberSignals.missedTwoPlus ? 'Missed 2+ classes in a row' : `Attendance ${memberSignals.attendancePercent}%`,
        points: W.tasks.memberMissedOrLowRate,
        kind: 'task',
      });
    }
    if (detectPauseOrLastDaySoon(item, memberSignals)) {
      taskReasons.push({
        label: memberSignals.pauseLabel ? `Pause: ${memberSignals.pauseLabel}` : 'Pause / schedule change soon',
        points: W.tasks.memberPauseOrLastDaySoon,
        kind: 'task',
      });
    }
  }

  if (dueDate && dueDate <= today) {
    taskReasons.push({
      label: daysOverdue === 0 ? 'Due today' : overdueLabel(daysOverdue),
      points: W.tasks.dueTodayOrOverdue,
      kind: 'task',
    });
  }

  const eventPoints = eventReasons.reduce((sum, r) => sum + r.points, 0);
  const taskPointsRaw = taskReasons.reduce((sum, r) => sum + r.points, 0);
  const taskPointsDecayed = Math.round(taskPointsRaw * age.multiplier * 10) / 10;
  const score = Math.round((eventPoints + taskPointsDecayed) * 10) / 10;

  const effectiveReasons: DoTodayRankReason[] = [
    ...eventReasons,
    ...taskReasons.map((r) => ({
      ...r,
      points: Math.round(r.points * age.multiplier * 10) / 10,
    })),
  ].sort((a, b) => b.points - a.points || (a.kind === 'event' ? -1 : 1) - (b.kind === 'event' ? -1 : 1));

  const topReasons = effectiveReasons.slice(0, 3);
  const whyLine = topReasons.length
    ? `Why here: ${topReasons.map((r) => r.label).join(' · ')}`
    : dueDate
      ? `Why here: Scheduled for ${formatMonthDay(dueDate)}`
      : 'Why here: Active follow-up';

  const guardianName = extras.guardianNameByStudent?.[item.id] ?? null;
  // CALAHR E: a trial written only in the notes still makes this a trial, not a "New lead".
  let stage = cadence.stage;
  if (audience === 'prospects' && (stage === 'new' || stage === 'contacted') && trialOn && !item.enrolled) {
    stage = trialOn >= today ? 'trial-booked' : 'trial-attended';
  }
  // v1.14.52 (CALAHR round 4, item 6): the reply and the next step follow the stage the card SHOWS. A "Trial done" card
  // used to get the new-lead text ("try a free class") and step ("offer a free trial class").
  const shown: Cadence = stage === cadence.stage ? cadence : { ...cadence, stage };
  const suggestedReply = suggestedReplyFor(item, audience, shown, guardianName, {
    today,
    storeLink: extras.storeLink,
    memberSignals,
  });
  const suggestedNextStep = suggestedNextStepFor(item, audience, shown, age, today, memberSignals);
  const history = buildDoTodayHistory(item, today, { events: externalEvents, notes: extras.notes });

  return {
    item,
    audience,
    stage,
    cadence,
    dueDate,
    bucket,
    daysOverdue,
    ageBand: age.band,
    decayMultiplier: age.multiplier,
    faded: age.faded,
    isStale: age.isStale,
    stalePrompt: age.prompt,
    eventPoints,
    taskPointsRaw,
    taskPointsDecayed,
    score,
    topReasons,
    allReasons: effectiveReasons,
    whyLine,
    suggestedReply,
    suggestedNextStep,
    history,
    guardianName,
    hasBlankAction: audience === 'members' && !(item.actionNeeded ?? '').trim(),
    isCardLinkTask,
    memberSignals,
  };
}

/**
 * Pure comparator for Do today cards:
 * - 'relevance': highest score first; ties go to earlier due date, then student name.
 * - 'due-asc': earliest (most overdue) due date first; null dates last.
 * - 'due-desc': latest due date first; null dates last.
 */
export function sortDoTodayCards(
  cards: readonly DoTodayRankedCard[],
  sort: DoTodaySort = 'relevance',
): DoTodayRankedCard[] {
  return [...cards].sort((a, b) => {
    if (sort === 'due-asc') {
      const da = a.dueDate ?? '9999-12-31';
      const db = b.dueDate ?? '9999-12-31';
      return da.localeCompare(db) || b.score - a.score || a.item.name.localeCompare(b.item.name) || a.item.id.localeCompare(b.item.id);
    }
    if (sort === 'due-desc') {
      const da = a.dueDate ?? '0000-01-01';
      const db = b.dueDate ?? '0000-01-01';
      return db.localeCompare(da) || b.score - a.score || a.item.name.localeCompare(b.item.name) || a.item.id.localeCompare(b.item.id);
    }
    // Default: relevance (higher score first; ties -> earlier due date)
    if (b.score !== a.score) return b.score - a.score;
    const da = a.dueDate ?? '9999-12-31';
    const db = b.dueDate ?? '9999-12-31';
    return da.localeCompare(db) || a.item.name.localeCompare(b.item.name) || a.item.id.localeCompare(b.item.id);
  });
}

/** Due now = due today / up to 14 days overdue, or anything with a live event (recent trial, reply, purchase…). */
export function isDueNowCard(card: Pick<DoTodayRankedCard, 'bucket' | 'daysOverdue' | 'eventPoints'>): boolean {
  if (card.bucket !== 'overdue' && card.bucket !== 'today') return false;
  return card.daysOverdue <= DO_TODAY_WEIGHTS.dueNowMaxDaysOverdue || card.eventPoints > 0;
}

export interface DoTodayPartitions {
  dueNow: DoTodayRankedCard[];
  comingUp: DoTodayRankedCard[];
  stale: DoTodayRankedCard[];
  all: DoTodayRankedCard[];
}

/**
 * Filters, scores, and partitions Office items for one audience ('prospects' or 'members').
 * - Excludes former/inactive prospects and placeholder names.
 * - Keeps due-today and up-to-14-days-overdue tasks (or ones with a live event) in `dueNow`; older overdue tasks go to
 *   `stale` ("Old & stale") and are not counted as due (CALAHR E, 23 Nov 2026).
 * - Keeps future scheduled tasks in `comingUp` (they move into `dueNow` automatically on their date).
 */
export function rankDoTodayList(
  items: readonly OfficeItem[],
  audience: DoTodayAudience,
  today: string,
  opts: { sort?: DoTodaySort; extras?: DoTodayExtras } = {},
): DoTodayPartitions {
  const sort = opts.sort ?? 'relevance';
  const extras = opts.extras ?? {};
  const scored: DoTodayRankedCard[] = [];

  for (const item of items) {
    if (isPlaceholderStudentName(item.name)) continue;
    const marks = extras.marksByStudent?.[item.id] ?? {};
    if (classifyDoTodayAudience(item, marks) !== audience) continue;
    const card = scoreDoTodayItem(item, audience, today, extras);
    // Members only belong in Do today when they actually have a due/scheduled date (or an active member signal).
    if (audience === 'members' && !card.dueDate && card.score === 0) continue;
    scored.push(card);
  }

  const dueOrOverdue = scored.filter((c) => c.bucket === 'overdue' || c.bucket === 'today');
  const dueNow = sortDoTodayCards(dueOrOverdue.filter(isDueNowCard), sort);
  const comingUp = sortDoTodayCards(
    scored.filter((c) => c.bucket === 'upcoming' || c.bucket === 'later'),
    sort === 'relevance' ? 'due-asc' : sort,
  );
  const stale = sortDoTodayCards(
    dueOrOverdue.filter((c) => !isDueNowCard(c)),
    sort,
  );

  return {
    dueNow,
    comingUp,
    stale,
    all: sortDoTodayCards(scored, sort),
  };
}

/**
 * Computes sidebar badge counts for Prospects do today and Members do today from loaded Office data.
 * CALAHR F: this is the one definition of the Do today count. It is exactly `rankDoTodayList(...).dueNow.length`,
 * the same number the screen shows in its "N tasks due now" line and on the "Due now" tab.
 */
export function countDoTodayDue(
  data: OfficeToday | null,
  marksByStudent: Readonly<Record<string, LocalMarks>> = {},
): { prospects: number; members: number } {
  if (!data) return { prospects: 0, members: 0 };
  const extras: DoTodayExtras = { marksByStudent, notes: data.notes };
  return {
    prospects: rankDoTodayList(data.items, 'prospects', data.today, { extras }).dueNow.length,
    members: rankDoTodayList(data.items, 'members', data.today, { extras }).dueNow.length,
  };
}
