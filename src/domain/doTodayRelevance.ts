// Pure Do today relevance v1 scoring module (read only).
// Behind MIMA_DO_TODAY_RELMILOCE (TEST on, LIVE off).
// Lives under src/domain/ with zero server, DOM, or network imports so UI and unit tests share one source of truth.
import type { OfficeItem } from '../api/contract';
import { addDays, daysBetween, formatMonthDay } from './dates';
import {
  buildDoTodayHistory,
  classifyDoTodayAudience,
  commNoteFacts,
  isHiddenDoTodayName,
  suggestedNextStepFor,
  suggestedReplyFor,
  type AgeDecayResult,
  type DoTodayAgeBand,
  type DoTodayAudience,
  type DoTodayExtras,
  type DoTodayMemberSignals,
  type DoTodayRankReason,
  type DoTodayRankedCard,
} from './doToday';
import { bucketOf, cadenceOf, relDay, type Cadence, type LocalMarks } from './pipeline';

export type DoTodayRelevanceSort = 'relevance' | 'due-date';

export type DoTodayActionKind =
  | 'card-billing'
  | 'aid-form'
  | 'pause-change'
  | 'trial-enroll'
  | 'continue-checkin'
  | 'missing'
  | 'general';

export type DoTodayWhyChipKind = 'event' | 'recency' | 'task' | 'meta';

export interface DoTodayWhyChip {
  id: string;
  label: string;
  points: number;
  kind: DoTodayWhyChipKind;
}

export interface DoTodayRelevanceSortOption {
  id: DoTodayRelevanceSort;
  label: string;
}

/** Sort toggle options when MIMA_DO_TODAY_RELMILOCE is ON (2 <= 7). */
export const DO_TODAY_RELMILOCE_SORT_OPTIONS: readonly DoTodayRelevanceSortOption[] = [
  { id: 'relevance', label: 'Most relevant' },
  { id: 'due-date', label: 'Due date' },
];

/**
 * Single exported weight configuration for Do today relevance v1.
 * - `events` and `recency` points do NOT decay inside their active window, so a fresh action or family reply
 *   lifts an old/stale task back to the top.
 * - `due`, `actionKinds`, `prospectStage`, and `attendance` points shrink according to the 4-band overdue age decay.
 * Easy to tune with Renee without touching scoring logic.
 */
export const DO_TODAY_RELMILOCE_WEIGHTS = {
  windows: {
    eventWindowDays: 7,
    freshActionWindowDays: 7,
    recentTrialThisWeekDays: 7,
    recentTrialWindowDays: 14,
    dueNowMaxDaysOverdue: 14,
  },
  events: {
    unansweredReply: 40,
    newLeadUnanswered: 40,
    trialTomorrowNoReminder: 35,
    recentTrialBase: 40,
    recentTrialThisWeekBonus: 15,
    recentTrialLastWeekBonus: 5,
    recentTrialFamilyReplied: 25,
    recentTrialNoReply: 15,
    recentTrialAwaitingBonus: 5,
    recentTrialNoFollowUp: 10,
    onlinePurchase: 25,
    academyRegistration: 25,
    recentBookingOrNoShow: 20,
    releaseSigned: 10,
  },
  recency: {
    /** Non-decaying lift when a stale/aging/old task (>14d overdue) has a fresh action within 7 days. */
    freshActionOnStale: 28,
    /** Modest recency bump when a non-stale task also has a logged action within 7 days. */
    freshActionOnFresh: 5,
  },
  due: {
    dueToday: 15,
    overdueBase: 15,
    overduePerDayBonus: 0.5,
    overdueBonusCap: 5,
  },
  actionKinds: {
    'card-billing': 22,
    'aid-form': 16,
    'pause-change': 14,
    'trial-enroll': 12,
    missing: 10,
    'continue-checkin': 8,
    general: 0,
  } as Readonly<Record<DoTodayActionKind, number>>,
  prospectStage: {
    cadenceStep: { 1: 20, 2: 15, 3: 10, 4: 5 } as Readonly<Record<number, number>>,
    warmth: {
      '01': 15,
      '02': 12,
      '03': 6,
      '04': 2,
      '05': 2,
      '06': 0,
    } as Readonly<Record<string, number>>,
  },
  attendance: {
    missedTwoPlus: 18,
    lowThresholdPercent: 50,
    lowAttendance: 15,
    dipThresholdPercent: 70,
    dipAttendance: 8,
  },
  decay: {
    freshMaxDays: 14,
    freshMultiplier: 1,
    agingMaxDays: 60,
    agingMultiplier: 0.5,
    oldMaxDays: 180,
    oldMultiplier: 0.25,
    staleMultiplier: 0.1,
  },
  maxWhyChips: 3,
} as const;

export type DoTodayRelevanceWeights = typeof DO_TODAY_RELMILOCE_WEIGHTS;

export interface DoTodayRelevanceCard extends DoTodayRankedCard {
  actionKind: DoTodayActionKind;
  recencyPoints: number;
  hasLiveLift: boolean;
  whyChips: DoTodayWhyChip[];
}

export interface DoTodayRelevancePartitions {
  dueNow: DoTodayRelevanceCard[];
  comingUp: DoTodayRelevanceCard[];
  stale: DoTodayRelevanceCard[];
  all: DoTodayRelevanceCard[];
}

/**
 * 4-band overdue age decay:
 * - <= 14 days overdue: x1 (fresh)
 * - 15-60 days overdue: x0.5 (aging)
 * - 61-180 days overdue: x0.25 (old, faded)
 * - > 180 days overdue: x0.1 (stale, faded, "Stale: close or reschedule?")
 */
export function relevanceAgeDecayFor(
  daysOverdue: number,
  weights: DoTodayRelevanceWeights = DO_TODAY_RELMILOCE_WEIGHTS,
): AgeDecayResult {
  const days = Math.max(0, Math.floor(daysOverdue));
  const d = weights.decay;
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

/** Human-readable overdue chip label (e.g. "Overdue 12 days", "Overdue 4 mo", "Overdue 1+ yr"). */
export function overdueChipLabel(days: number): string {
  const n = Math.max(1, Math.floor(days));
  if (n === 1) return 'Overdue 1 day';
  if (n <= 60) return `Overdue ${n} days`;
  if (n < 365) return `Overdue ${Math.round(n / 30)} mo`;
  const years = Math.floor(n / 365);
  return `Overdue ${years}+ ${years === 1 ? 'yr' : 'yrs'}`;
}

/** Classifies free-text `actionNeeded` (plus member signals) into one action kind. */
export function classifyActionTextKind(
  item: Pick<OfficeItem, 'actionNeeded' | 'actionNeededBy'>,
  audience: DoTodayAudience,
  memberSignals: DoTodayMemberSignals = {},
): DoTodayActionKind {
  const text = (item.actionNeeded ?? '').trim();
  if (memberSignals.cardIssue || /\b(card|autopay|declined|billing link|payment method|spark)\b/i.test(text)) {
    return 'card-billing';
  }
  if (/\b(aid|scholarship|financial)\b/i.test(text)) {
    return 'aid-form';
  }
  if (
    memberSignals.pauseOrLastDayWithin14Days ||
    /\b(pause|paused|last day|switching|cancelling|reducing|leaving|break|trip)\b/i.test(text)
  ) {
    return 'pause-change';
  }
  if (/\b(trial|enroll|enrollment|onboarding|register|registration)\b/i.test(text)) {
    return 'trial-enroll';
  }
  if (/\b(continue|continuing|summer|back to school|returning|renew)\b/i.test(text)) {
    return 'continue-checkin';
  }
  if (!text && (audience === 'members' || Boolean(item.actionNeededBy))) {
    return 'missing';
  }
  return 'general';
}

const ACTION_KIND_CHIP_LABEL: Readonly<Record<DoTodayActionKind, string | null>> = {
  'card-billing': 'Card link needed',
  'aid-form': 'Aid form follow-up',
  'pause-change': 'Pause / change soon',
  'trial-enroll': 'Enroll / trial step',
  'continue-checkin': 'Continue check-in',
  missing: 'No action text',
  general: null,
};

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

function withinPastWindow(date: string, today: string, windowDays: number): boolean {
  const diff = daysBetween(date, today);
  return diff >= 0 && diff <= windowDays;
}

function latestDate(...dates: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const d of dates) {
    if (!d) continue;
    if (!best || d > best) best = d;
  }
  return best;
}

function freshActionChipLabel(actionDate: string, today: string, isStaleTask: boolean): string {
  const diff = Math.max(0, daysBetween(actionDate, today));
  const prefix = isStaleTask ? 'Fresh action' : 'Recent action';
  if (diff === 0) return `${prefix} today`;
  if (diff === 1) return `${prefix} yesterday`;
  return `${prefix} ${diff} days ago`;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

const KIND_PRIORITY: Readonly<Record<DoTodayWhyChipKind, number>> = {
  event: 0,
  recency: 1,
  task: 2,
  meta: 3,
};

/**
 * Pure relevance v1 scorer for a single Member or Prospect item.
 * Reads only data already fetched by the Do today / Office handler (plus optional extras).
 */
export function scoreDoTodayRelevanceItem(
  item: OfficeItem,
  audience: DoTodayAudience,
  today: string,
  extras: DoTodayExtras = {},
  weights: DoTodayRelevanceWeights = DO_TODAY_RELMILOCE_WEIGHTS,
): DoTodayRelevanceCard {
  const marks: LocalMarks = extras.marksByStudent?.[item.id] ?? {};
  const cadence = cadenceOf(item, today, marks);
  const dueDate = cadence.due;
  const bucket = bucketOf(dueDate, today, marks);
  const daysOverdue = dueDate && dueDate < today ? daysBetween(dueDate, today) : 0;
  const age = relevanceAgeDecayFor(daysOverdue, weights);
  const memberSignals = extras.memberSignalsByStudent?.[item.id] ?? {};
  const externalEvents = extras.eventsByStudent?.[item.id] ?? [];

  const facts = commNoteFacts(item, today);
  const lastActionOn = latestDate(item.lastActionOn, marks.lastActionOn);
  const lastContactOn = latestDate(lastActionOn, facts.lastOutgoingOn);
  const latestActivityOn = latestDate(
    lastActionOn,
    facts.lastOutgoingOn,
    facts.lastIncomingOn,
    ...externalEvents
      .filter((ev) => ev.date <= today && (ev.kind === 'action' || ev.kind === 'call' || ev.kind === 'reply' || ev.kind === 'note'))
      .map((ev) => ev.date),
  );

  const eventChips: DoTodayWhyChip[] = [];
  const recencyChips: DoTodayWhyChip[] = [];
  const taskChips: DoTodayWhyChip[] = [];

  const win = weights.windows.eventWindowDays;

  // --- 1. Non-decaying live event signals (within active window) ---
  const recentReplyEv = externalEvents.find(
    (ev) => (ev.kind === 'reply' || ev.kind === 'call') && ev.unanswered !== false && ev.direction !== 'outgoing' && withinPastWindow(ev.date, today, win),
  );
  if (recentReplyEv) {
    eventChips.push({
      id: recentReplyEv.kind === 'call' ? 'unanswered-call' : 'family-replied',
      label: recentReplyEv.kind === 'call' ? `Unanswered call (${relDay(recentReplyEv.date, today)})` : `Replied ${relDay(recentReplyEv.date, today)}`,
      points: weights.events.unansweredReply,
      kind: 'event',
    });
  }

  const trialOn = item.trialDate ?? (audience === 'prospects' ? facts.trialDate : null);
  const trialKnown = Boolean(item.trialDate || item.trialing || (audience === 'prospects' && facts.trialDate));
  const leadIsRecent = daysOverdue <= weights.windows.dueNowMaxDaysOverdue;

  if (audience === 'prospects' && cadence.stage === 'new' && !lastContactOn && !trialKnown && leadIsRecent) {
    eventChips.push({
      id: 'new-lead',
      label: 'New lead',
      points: weights.events.newLeadUnanswered,
      kind: 'event',
    });
  }

  if (
    audience === 'prospects' &&
    item.trialDate &&
    item.trialDate === addDays(today, 1) &&
    (!lastActionOn || lastActionOn < today)
  ) {
    eventChips.push({
      id: 'trial-tomorrow',
      label: 'Trial tomorrow',
      points: weights.events.trialTomorrowNoReminder,
      kind: 'event',
    });
  }

  const recentPurchase = externalEvents.find((ev) => ev.kind === 'purchase' && withinPastWindow(ev.date, today, win));
  if (recentPurchase) {
    eventChips.push({
      id: 'online-purchase',
      label: 'Online purchase',
      points: weights.events.onlinePurchase,
      kind: 'event',
    });
  }

  const recentAcademyForm = externalEvents.find((ev) => ev.kind === 'academy-form' && withinPastWindow(ev.date, today, win));
  if (recentAcademyForm) {
    eventChips.push({
      id: 'academy-form',
      label: 'Academy form',
      points: weights.events.academyRegistration,
      kind: 'event',
    });
  }

  const daysSinceTrial = trialOn ? daysBetween(trialOn, today) : null;
  let recentTrialScored = false;
  if (
    audience === 'prospects' &&
    !item.enrolled &&
    trialOn &&
    daysSinceTrial !== null &&
    daysSinceTrial >= 1 &&
    daysSinceTrial <= weights.windows.recentTrialWindowDays
  ) {
    recentTrialScored = true;
    const isThisWeek = daysSinceTrial <= weights.windows.recentTrialThisWeekDays;
    eventChips.push({
      id: isThisWeek ? 'trial-this-week' : 'trial-last-week',
      label: isThisWeek ? 'Trial this week' : 'Trial last week',
      points: weights.events.recentTrialBase + (isThisWeek ? weights.events.recentTrialThisWeekBonus : weights.events.recentTrialLastWeekBonus),
      kind: 'event',
    });

    const replyEvAfterTrial = externalEvents.find(
      (ev) => ev.kind === 'reply' && ev.direction !== 'outgoing' && ev.date >= trialOn && withinPastWindow(ev.date, today, weights.windows.recentTrialWindowDays),
    );
    const outgoingEvDates = externalEvents.filter((ev) => ev.direction === 'outgoing').map((ev) => ev.date);
    const lastOut = latestDate(lastContactOn, ...outgoingEvDates);
    const lastIn = latestDate(facts.lastIncomingOn, replyEvAfterTrial?.date);
    const familyReplied = Boolean(lastIn && (!lastOut || lastIn > lastOut) && !facts.awaitingReply);

    if (familyReplied) {
      eventChips.push({
        id: 'trial-family-replied',
        label: 'Family replied',
        points: weights.events.recentTrialFamilyReplied,
        kind: 'event',
      });
    } else if (lastOut || facts.awaitingReply) {
      eventChips.push({
        id: 'trial-awaiting-reply',
        label: 'Awaiting reply',
        points: weights.events.recentTrialNoReply + (facts.awaitingReply ? weights.events.recentTrialAwaitingBonus : 0),
        kind: 'event',
      });
    }

    if (!lastOut || lastOut < trialOn) {
      eventChips.push({
        id: 'trial-no-followup',
        label: 'No follow-up since trial',
        points: weights.events.recentTrialNoFollowUp,
        kind: 'event',
      });
    }
  } else if (
    !recentReplyEv &&
    facts.lastIncomingOn &&
    withinPastWindow(facts.lastIncomingOn, today, win) &&
    (!facts.lastOutgoingOn || facts.lastIncomingOn > facts.lastOutgoingOn) &&
    !facts.awaitingReply
  ) {
    // Family replied in Communication Notes within 7 days (for members or non-recent-trial prospects)
    eventChips.push({
      id: 'comm-family-replied',
      label: `Replied ${relDay(facts.lastIncomingOn, today)}`,
      points: weights.events.unansweredReply,
      kind: 'event',
    });
  }

  const recentBookingEv = externalEvents.find(
    (ev) => (ev.kind === 'booked' || ev.kind === 'no-show') && withinPastWindow(ev.date, today, win),
  );
  if (recentBookingEv) {
    eventChips.push({
      id: recentBookingEv.kind === 'no-show' ? 'trial-no-show' : 'booked-class',
      label: recentBookingEv.kind === 'no-show' ? 'Trial no-show' : 'Booked class',
      points: weights.events.recentBookingOrNoShow,
      kind: 'event',
    });
  } else if (
    !recentTrialScored &&
    item.trialDate &&
    Math.abs(daysBetween(today, item.trialDate)) <= win &&
    (item.trialing || cadence.stage === 'trial-booked' || cadence.stage === 'trial-attended')
  ) {
    eventChips.push({
      id: item.trialDate >= today ? 'trial-booked' : 'recent-trial',
      label: item.trialDate === today ? 'Trial today' : item.trialDate > today ? 'Trial booked' : 'Trial this week',
      points: weights.events.recentBookingOrNoShow,
      kind: 'event',
    });
  }

  const recentRelease = externalEvents.find((ev) => ev.kind === 'release-signed' && withinPastWindow(ev.date, today, win));
  if (recentRelease) {
    eventChips.push({
      id: 'release-signed',
      label: 'Release signed',
      points: weights.events.releaseSigned,
      kind: 'event',
    });
  }

  // --- 2. Non-decaying fresh-action recency signal (from lastActionOn / marks / dated commNote) ---
  // A fresh logged action within 7 days lifts an aging/old/stale task back into Due now.
  const hasFreshAction = Boolean(
    latestActivityOn && withinPastWindow(latestActivityOn, today, weights.windows.freshActionWindowDays),
  );
  const alreadyHasReplyEvent = eventChips.some((c) => c.id === 'family-replied' || c.id === 'comm-family-replied' || c.id === 'unanswered-call');
  if (hasFreshAction && latestActivityOn && !alreadyHasReplyEvent) {
    const isStaleTask = daysOverdue > weights.decay.freshMaxDays;
    const pts = isStaleTask ? weights.recency.freshActionOnStale : weights.recency.freshActionOnFresh;
    if (pts > 0) {
      recencyChips.push({
        id: isStaleTask ? 'fresh-action-lift' : 'recent-action',
        label: freshActionChipLabel(latestActivityOn, today, isStaleTask),
        points: pts,
        kind: 'recency',
      });
    }
  }

  // --- 3. Task signals (decay by overdue age band) ---
  const actionKind = classifyActionTextKind(item, audience, memberSignals);
  const actionKindPoints = weights.actionKinds[actionKind];
  const actionKindLabel = ACTION_KIND_CHIP_LABEL[actionKind];
  if (actionKindPoints > 0 && actionKindLabel) {
    taskChips.push({
      id: `action-${actionKind}`,
      label: actionKindLabel,
      points: actionKindPoints,
      kind: 'task',
    });
  }

  if (audience === 'prospects') {
    if (cadence.step >= 1 && cadence.step <= 4) {
      const stepPts = weights.prospectStage.cadenceStep[cadence.step] ?? 0;
      if (stepPts > 0) {
        taskChips.push({
          id: `cadence-w${cadence.step}`,
          label: `Week ${cadence.step} of 4`,
          points: stepPts,
          kind: 'task',
        });
      }
    }
    const code = warmthCodeOf(item.warmth, item.temp);
    if (code) {
      const warmthPts = weights.prospectStage.warmth[code] ?? 0;
      if (warmthPts > 0) {
        const label = code === '01' ? 'Warmth 01 (hot)' : code === '02' ? 'Warmth 02 (trial)' : `Warmth ${code}`;
        taskChips.push({
          id: `warmth-${code}`,
          label,
          points: warmthPts,
          kind: 'task',
        });
      }
    }
  }

  if (audience === 'members') {
    const attPct = typeof memberSignals.attendancePercent === 'number' ? Math.round(memberSignals.attendancePercent) : null;
    if (memberSignals.missedTwoPlus) {
      taskChips.push({
        id: 'missed-two-plus',
        label: 'Missed 2+ classes',
        points: weights.attendance.missedTwoPlus,
        kind: 'task',
      });
    } else if (attPct !== null && attPct < weights.attendance.lowThresholdPercent) {
      taskChips.push({
        id: 'attendance-low',
        label: `Attendance ${attPct}%`,
        points: weights.attendance.lowAttendance,
        kind: 'task',
      });
    } else if (attPct !== null && attPct < weights.attendance.dipThresholdPercent) {
      taskChips.push({
        id: 'attendance-dip',
        label: `Attendance ${attPct}%`,
        points: weights.attendance.dipAttendance,
        kind: 'task',
      });
    }
  }

  if (dueDate && dueDate <= today) {
    if (daysOverdue === 0) {
      taskChips.push({
        id: 'due-today',
        label: 'Due today',
        points: weights.due.dueToday,
        kind: 'task',
      });
    } else {
      const bonus = Math.min(weights.due.overdueBonusCap, daysOverdue * weights.due.overduePerDayBonus);
      taskChips.push({
        id: 'overdue',
        label: overdueChipLabel(daysOverdue),
        points: round1(weights.due.overdueBase + bonus),
        kind: 'task',
      });
    }
  }

  // --- 4. Totals & age decay ---
  const eventPoints = round1(eventChips.reduce((sum, c) => sum + c.points, 0));
  const recencyPoints = round1(recencyChips.reduce((sum, c) => sum + c.points, 0));
  const taskPointsRaw = round1(taskChips.reduce((sum, c) => sum + c.points, 0));
  const taskPointsDecayed = round1(taskPointsRaw * age.multiplier);
  const score = round1(eventPoints + recencyPoints + taskPointsDecayed);
  const hasLiveLift = eventPoints > 0 || (daysOverdue > weights.decay.freshMaxDays && recencyPoints > 0);

  const allChips: DoTodayWhyChip[] = [
    ...eventChips,
    ...recencyChips,
    ...taskChips.map((c) => ({ ...c, points: round1(c.points * age.multiplier) })),
  ].sort(
    (a, b) =>
      b.points - a.points ||
      KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] ||
      a.label.localeCompare(b.label),
  );

  const whyChips: DoTodayWhyChip[] =
    allChips.length > 0
      ? allChips.slice(0, weights.maxWhyChips)
      : [
          {
            id: dueDate ? 'scheduled' : 'active',
            label: dueDate ? `Scheduled ${formatMonthDay(dueDate)}` : 'Active follow-up',
            points: 0,
            kind: 'meta',
          },
        ];

  const allReasons: DoTodayRankReason[] = allChips.map((c) => ({
    label: c.label,
    points: c.points,
    kind: c.kind === 'event' || c.kind === 'recency' ? 'event' : 'task',
  }));
  const topReasons: DoTodayRankReason[] = whyChips.map((c) => ({
    label: c.label,
    points: c.points,
    kind: c.kind === 'event' || c.kind === 'recency' ? 'event' : 'task',
  }));
  const whyLine = `Why here: ${whyChips.map((c) => c.label).join(' · ')}`;

  const guardianName = extras.guardianNameByStudent?.[item.id] ?? null;
  let stage = cadence.stage;
  if (audience === 'prospects' && (stage === 'new' || stage === 'contacted') && trialOn && !item.enrolled) {
    stage = trialOn >= today ? 'trial-booked' : 'trial-attended';
  }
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
    ageBand: age.band as DoTodayAgeBand,
    decayMultiplier: age.multiplier,
    faded: age.faded && !hasLiveLift,
    isStale: age.isStale && !hasLiveLift,
    stalePrompt: hasLiveLift ? null : age.prompt,
    eventPoints,
    recencyPoints,
    taskPointsRaw,
    taskPointsDecayed,
    score,
    hasLiveLift,
    actionKind,
    whyChips,
    topReasons,
    allReasons,
    whyLine,
    suggestedReply,
    suggestedNextStep,
    history,
    guardianName,
    hasBlankAction: actionKind === 'missing',
    isCardLinkTask: audience === 'members' && actionKind === 'card-billing',
    memberSignals,
  };
}

/**
 * Pure comparator for relevance v1 cards:
 * - 'relevance': highest score first; ties go to earlier due date, then student name, then id.
 * - 'due-date': earliest due date first (most overdue first, null dates last); ties go to higher score, then name.
 */
export function sortDoTodayRelevanceCards(
  cards: readonly DoTodayRelevanceCard[],
  sort: DoTodayRelevanceSort = 'relevance',
): DoTodayRelevanceCard[] {
  return [...cards].sort((a, b) => {
    const da = a.dueDate ?? '9999-12-31';
    const db = b.dueDate ?? '9999-12-31';
    if (sort === 'due-date') {
      return da.localeCompare(db) || b.score - a.score || a.item.name.localeCompare(b.item.name) || a.item.id.localeCompare(b.item.id);
    }
    if (b.score !== a.score) return b.score - a.score;
    return da.localeCompare(db) || a.item.name.localeCompare(b.item.name) || a.item.id.localeCompare(b.item.id);
  });
}

/** Due now = due today / up to 14 days overdue, OR lifted by a live event or fresh action. */
export function isDueNowRelevanceCard(
  card: Pick<DoTodayRelevanceCard, 'bucket' | 'daysOverdue' | 'hasLiveLift'>,
  weights: DoTodayRelevanceWeights = DO_TODAY_RELMILOCE_WEIGHTS,
): boolean {
  if (card.bucket !== 'overdue' && card.bucket !== 'today') return false;
  return card.daysOverdue <= weights.windows.dueNowMaxDaysOverdue || card.hasLiveLift;
}

/**
 * Filters, scores, and partitions Do today items for one audience ('prospects' or 'members'):
 * - Excludes placeholder/test names and former/inactive prospects.
 * - `dueNow`: items due today or <= 14 days overdue, plus any older overdue item lifted by a live event or fresh action.
 * - `comingUp`: items scheduled for a future date (`dueDate > today`); they move into `dueNow` automatically on their date.
 * - `stale`: items > 14 days overdue without a live lift.
 */
export function rankDoTodayRelevanceList(
  items: readonly OfficeItem[],
  audience: DoTodayAudience,
  today: string,
  opts: { sort?: DoTodayRelevanceSort; extras?: DoTodayExtras; weights?: DoTodayRelevanceWeights } = {},
): DoTodayRelevancePartitions {
  const sort = opts.sort ?? 'relevance';
  const extras = opts.extras ?? {};
  const weights = opts.weights ?? DO_TODAY_RELMILOCE_WEIGHTS;
  const scored: DoTodayRelevanceCard[] = [];

  for (const item of items) {
    if (isHiddenDoTodayName(item.name)) continue;
    const marks = extras.marksByStudent?.[item.id] ?? {};
    if (classifyDoTodayAudience(item, marks) !== audience) continue;
    const card = scoreDoTodayRelevanceItem(item, audience, today, extras, weights);
    if (audience === 'members' && !card.dueDate && card.score === 0) continue;
    scored.push(card);
  }

  const dueOrOverdue = scored.filter((c) => c.bucket === 'overdue' || c.bucket === 'today');
  const dueNow = sortDoTodayRelevanceCards(
    dueOrOverdue.filter((c) => isDueNowRelevanceCard(c, weights)),
    sort,
  );
  const comingUp = sortDoTodayRelevanceCards(
    scored.filter((c) => c.bucket === 'upcoming' || c.bucket === 'later'),
    'due-date',
  );
  const stale = sortDoTodayRelevanceCards(
    dueOrOverdue.filter((c) => !isDueNowRelevanceCard(c, weights)),
    sort,
  );

  return {
    dueNow,
    comingUp,
    stale,
    all: sortDoTodayRelevanceCards(scored, sort),
  };
}
