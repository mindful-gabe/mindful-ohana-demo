// v1.9.1: retention + progression from existing data only.
// Pure functions over the read-only retention reads: who we're concerned about (attendance dropping, no class in
// 14+ days, back from a pause soon) and belt/stripe readiness hints (classes since the last promotion).
// Nothing here sends or writes: check-in drafts go to the coach review queue, promotion notes are copied.
import type { RetentionEnrollment, RetentionEvent, RetentionStudent, RetentionWindow } from '../api/contract';
import { addDays, daysBetween } from './dates';
import { isMiss, missStreak } from './absenceRule';
import { pronounsOf } from './pipeline';
import { teamSignOff, voice } from '../config/studio';

/**
 * The thresholds (Gabe to confirm; they move to the studio config when the multi-studio work lands).
 * noClassDays: no class attended for this many days and 2+ scheduled classes missed since (or 7 days more with 1 missed).
 * dropPoints: the last 4 weeks' rate is this many points below the 4 weeks before (both with >= minPossible classes).
 * pauseSoonDays: a paused enrollment ends within this many days.
 * stripe: kids (under 16): a hint after `classes` classes AND `minWeeks` weeks since the last promotion;
 * adults: their own (slower) numbers. "soon" = within `soonBy` classes of the hint.
 */
export const RETENTION_RULES = Object.freeze({
  noClassDays: 14,
  dropPoints: 30,
  minPossible: 3,
  pauseSoonDays: 14,
  newStudentDays: 28,
  kids: Object.freeze({ classes: 12, minWeeks: 6 }),
  adults: Object.freeze({ classes: 30, minWeeks: 16 }),
  soonBy: 3,
});
export type RetentionRules = typeof RETENTION_RULES;

export type ConcernKind = 'no-class' | 'dropping' | 'pause-return';
export interface Concern {
  kind: ConcernKind;
  /** One line a coach reads at a glance ("18 days since the last class", "41% → 75% before"). */
  why: string;
  /** For sorting: bigger = more urgent. */
  weight: number;
  /** Pause end date (pause-return). */
  pauseEnd?: string;
  className?: string | null;
}
export interface Period {
  possible: number;
  attended: number;
  percent: number | null;
}
export interface StudentSignals {
  student: RetentionStudent;
  lastPresent: string | null;
  daysSince: number | null;
  recent: Period;
  prior: Period;
  missedRecent: number;
  /** Scheduled classes missed since the last class attended (or in the whole window if none). */
  missedSinceLast: number;
  pausedNow: boolean;
  pauseEnd: string | null;
  pauseClass: string | null;
  classes: string[];
}
export interface Readiness {
  level: 'ready' | 'soon' | 'not-yet' | 'unknown';
  classesSince: number;
  /** true when the last promotion is older than the attendance the app reads (so the count is "at least"). */
  atLeast: boolean;
  since: string | null;
  sinceLabel: 'last promotion' | 'started' | null;
  weeksSince: number | null;
  rule: { classes: number; minWeeks: number };
  hint: string;
}

/** Windows (any order) -> each student's events, oldest first; `complete` false if any window was cut short. */
export function mergeWindows(windows: RetentionWindow[]): { events: Map<string, RetentionEvent[]>; complete: boolean; from: string | null; fullFrom: string | null } {
  const events = new Map<string, RetentionEvent[]>();
  let complete = true;
  let from: string | null = null;
  let fullFrom: string | null = null;
  for (const w of windows) {
    if (!w.complete) complete = false;
    if (!from || w.from < from) from = w.from;
    if (!w.presentOnly && (!fullFrom || w.from < fullFrom)) fullFrom = w.from;
    for (const [sid, list] of Object.entries(w.events || {})) {
      const cur = events.get(sid) ?? [];
      cur.push(...list);
      events.set(sid, cur);
    }
  }
  for (const list of events.values()) list.sort((a, b) => a[0].localeCompare(b[0]));
  return { events, complete, from, fullFrom };
}

function period(events: RetentionEvent[], from: string, to: string, today: string): Period {
  const regular = new Map<string, boolean>();
  let makeups = 0;
  for (const [d, k, p, a, cls] of events) {
    if (d < from || d > to) continue;
    if (k === 'm') {
      if (p) makeups += 1;
      continue;
    }
    if (k !== 'r') continue;
    if (d === today && !p && !a) continue; // today's class may not have happened yet
    const key = `${cls}:${d}`;
    regular.set(key, !!(p || regular.get(key)));
  }
  const possible = regular.size;
  const attended = [...regular.values()].filter(Boolean).length + makeups;
  return { possible, attended, percent: possible ? Math.min(100, Math.round((attended / possible) * 100)) : null };
}

const isPausedEnrollment = (e: RetentionEnrollment, today: string) => e.paused || (!!e.pauseStart && !!e.pauseEnd && e.pauseStart <= today && today <= e.pauseEnd);

/** One student's attendance signals from the merged events and their current enrollments. */
export function signalsOf(student: RetentionStudent, enrollments: RetentionEnrollment[], events: RetentionEvent[], today: string): StudentSignals {
  const mine = enrollments.filter((e) => e.studentId === student.id);
  const present = events.filter((e) => e[2] === 1 && e[1] !== 'p' && e[0] <= today);
  const lastPresent = present.length ? present[present.length - 1][0] : null;
  const recent = period(events, addDays(today, -27), today, today);
  const prior = period(events, addDays(today, -55), addDays(today, -28), today);
  const since14 = addDays(today, -(RETENTION_RULES.noClassDays - 1));
  // v1.14.86 (CALAHR item 8): one rule (src/domain/absenceRule.ts): only classes MARKED Absent are misses
  const missedRecent = events.filter((e) => isMiss(e) && e[0] >= since14 && e[0] < today).length;
  const missedSinceLast = missStreak(events, lastPresent, today);
  const pausedEnr = mine.find((e) => isPausedEnrollment(e, today)) ?? null;
  const pausedRowRecently = events.some((e) => e[1] === 'p' && e[0] >= addDays(today, -7));
  const pauseEnd = mine.map((e) => e.pauseEnd).filter((d): d is string => !!d && d >= today).sort()[0] ?? null;
  return {
    student,
    lastPresent,
    daysSince: lastPresent ? daysBetween(lastPresent, today) : null,
    recent,
    prior,
    missedRecent,
    missedSinceLast,
    pausedNow: !!pausedEnr || pausedRowRecently,
    pauseEnd: pausedEnr?.pauseEnd ?? pauseEnd,
    pauseClass: (pausedEnr ?? mine.find((e) => e.pauseEnd === pauseEnd))?.className ?? null,
    classes: mine.map((e) => e.className).filter((x): x is string => !!x),
  };
}

/** Why we're concerned about this student right now (empty = not on the list). `fullFrom` = oldest date with all rows. */
export function concernsOf(s: StudentSignals, today: string, opts: { fullFrom?: string | null; rules?: RetentionRules } = {}): Concern[] {
  const r = opts.rules ?? RETENTION_RULES;
  const out: Concern[] = [];
  if (s.pauseEnd && s.pausedNow) {
    const n = daysBetween(today, s.pauseEnd);
    if (n >= 0 && n <= r.pauseSoonDays) out.push({ kind: 'pause-return', why: n === 0 ? 'Pause ends today' : n === 1 ? 'Pause ends tomorrow' : `Pause ends in ${n} days`, weight: 50 - n, pauseEnd: s.pauseEnd, className: s.pauseClass });
  }
  if (s.pausedNow) return out;
  const isNew = !!s.student.startedOn && daysBetween(s.student.startedOn, today) < r.newStudentDays;
  // 14+ days AND 2+ scheduled classes missed since (so a once-a-week student who missed one class is not flagged yet),
  // or 21+ days with any class missed.
  const longGap = s.daysSince === null || s.daysSince >= r.noClassDays + 7;
  if (s.missedRecent > 0 && (s.daysSince === null || s.daysSince >= r.noClassDays) && (s.missedSinceLast >= 2 || longGap)) {
    const covered = opts.fullFrom ? daysBetween(opts.fullFrom, today) : 59;
    const why = s.daysSince === null ? `No class in ${covered}+ days` : `${s.daysSince} days since the last class`;
    out.push({ kind: 'no-class', why, weight: 100 + Math.min(s.daysSince ?? covered, 90) });
    return out;
  }
  if (!isNew && s.recent.percent !== null && s.prior.percent !== null && s.recent.possible >= r.minPossible && s.prior.possible >= r.minPossible) {
    const drop = s.prior.percent - s.recent.percent;
    if (drop >= r.dropPoints) out.push({ kind: 'dropping', why: `${s.recent.percent}% the last 4 weeks (was ${s.prior.percent}%)`, weight: 60 + drop / 2 });
  }
  return out;
}

const parseAgeNum = (age: string | null) => {
  const m = /^\s*(\d{1,3})/.exec(age ?? '');
  return m ? Number(m[1]) : null;
};

/** Belt/stripe readiness: classes attended since the last promotion (or since starting) against the hint rule. */
export function readinessOf(student: RetentionStudent, events: RetentionEvent[], today: string, opts: { from?: string | null; rules?: RetentionRules } = {}): Readiness {
  const r = opts.rules ?? RETENTION_RULES;
  const age = parseAgeNum(student.age);
  const rule = age !== null && age >= 16 ? r.adults : r.kids;
  const since = student.lastPromotion ?? student.startedOn ?? null;
  const sinceLabel = student.lastPromotion ? 'last promotion' : student.startedOn ? 'started' : null;
  if (!since) return { level: 'unknown', classesSince: 0, atLeast: false, since: null, sinceLabel: null, weeksSince: null, rule, hint: 'No promotion or start date in Airtable yet.' };
  const seen = new Set<string>();
  for (const [d, k, p, , cls] of events) if (p && k !== 'p' && d > since && d <= today) seen.add(`${cls}:${d}`);
  const classesSince = seen.size;
  const atLeast = !!opts.from && since < opts.from;
  const weeksSince = Math.floor(daysBetween(since, today) / 7);
  const n = `${atLeast ? 'At least ' : ''}${classesSince} class${classesSince === 1 ? '' : 'es'}`;
  const sinceText = `since ${sinceLabel === 'started' ? 'starting' : 'the last promotion'} (${weeksSince} wk${weeksSince === 1 ? '' : 's'})`;
  let level: Readiness['level'] = 'not-yet';
  if (classesSince >= rule.classes && weeksSince >= rule.minWeeks) level = 'ready';
  else if (classesSince >= rule.classes - r.soonBy && weeksSince >= rule.minWeeks - 2) level = 'soon';
  const tail = level === 'ready' ? ' Worth a stripe check?' : level === 'soon' ? ' Close to a stripe check.' : '';
  return { level, classesSince, atLeast, since, sinceLabel, weeksSince, rule, hint: `${n} ${sinceText}.${tail}` };
}

/** A note for Gabe's promotion list (copied, never sent to a family). */
export function promotionNoteFor(s: StudentSignals, rd: Readiness): string {
  const parts = [`Stripe check: ${s.student.name}`, s.student.rank ? `(${s.student.rank})` : null, `- ${rd.hint.replace(/ Worth a stripe check\?| Close to a stripe check\./, '')}`];
  const rate = s.recent.percent !== null ? ` Last 4 weeks: ${s.recent.attended} of ${s.recent.possible} classes.` : '';
  const sixty = s.student.presents60 !== null ? ` ${s.student.presents60} classes in 60 days.` : '';
  return `${parts.filter(Boolean).join(' ')}${rate}${sixty}`;
}

/** Platform phase 3: the studio's team sign-off (config). */
const SIGN = teamSignOff();
const firstOf = (x: string | null | undefined) => (x ?? '').trim().split(/\s+/)[0] || '';

/** The warm check-in draft for one concern (a coach approves it in Messages; never sent automatically). */
export function checkinDraft(s: StudentSignals, c: Concern, guardianName: string | null, today: string): string {
  const g = firstOf(guardianName) || 'there';
  const kid = s.student.firstName || firstOf(s.student.name) || 'your child';
  const p = pronounsOf(s.student.gender, kid);
  if (c.kind === 'pause-return') {
    const n = c.pauseEnd ? daysBetween(today, c.pauseEnd) : null;
    const when = n === 0 ? 'today' : n === 1 ? 'tomorrow' : c.pauseEnd ? `on ${new Date(`${c.pauseEnd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })}` : 'soon';
    const cls = c.className ? ` in ${c.className}` : '';
    return `${voice().greeting} ${g}! ${kid}'s pause ends ${when}, and we're excited to have ${p.obj} back on the mats${cls}. If anything has changed with your schedule, just reply here and we'll help. ${voice().thanks}! ${SIGN}`;
  }
  if (c.kind === 'no-class') {
    return `${voice().greeting} ${g}! We've been missing ${kid} on the mats. It's been a little while since ${p.poss} last class, and we wanted to check in. Is everything okay? If the schedule has been tricky, we're happy to help find a make-up class. ${voice().thanks}! ${SIGN}`;
  }
  return `${voice().greeting} ${g}! Just checking in on ${kid}. We've seen ${p.obj} a little less often lately and want to make sure ${p.subj === kid ? kid : p.subj} is still having fun and feeling good in class. Is there anything we can help with, like the schedule or a make-up class? ${voice().thanks}! ${SIGN}`;
}
