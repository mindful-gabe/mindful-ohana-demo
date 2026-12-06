// v1.9.0: Renee's prospect pipeline. Pure rules: stage, cadence (Gabe's weekly x3 then week-4 last note),
// what is due, and warm draft texts (Aloha / Mahalo / "- Mindful Martial Arts team"). No sending here, ever.
import type { OfficeItem } from '../api/contract';
import { displayPersonName } from './names';
import { addDays, daysBetween, formatMonthDay, weekdayName } from './dates';
import { studio, teamSignOff, thanksLower, voice } from '../config/studio';

export type Stage = 'new' | 'contacted' | 'trial-booked' | 'trial-attended' | 'enrolled' | 'not-now';
export const STAGES: Stage[] = ['new', 'contacted', 'trial-booked', 'trial-attended', 'enrolled', 'not-now'];
export const STAGE_LABEL: Record<Stage, string> = {
  new: 'New lead',
  contacted: 'Contacted',
  'trial-booked': 'Trial booked',
  'trial-attended': 'Trial done',
  enrolled: 'Enrolled',
  'not-now': 'Not now',
};

/** Renee's own marks kept on this iPad (until Airtable writes are approved, proposal P2). */
export interface LocalMarks {
  stage?: Stage;
  /** HST date of her latest action (overrides Airtable's last_action_taken_on if newer). */
  lastActionOn?: string;
  /** Her next follow-up date (overrides the cadence). */
  nextBy?: string | null;
  /** Skipped until this date (exclusive). */
  skipUntil?: string;
}

const has = (types: string[], s: string) => types.some((t) => t.toLowerCase().includes(s));

export function stageOf(it: OfficeItem, today: string, marks: LocalMarks = {}): Stage {
  if (marks.stage) return marks.stage;
  if (it.enrolled && !it.prospect) return 'enrolled';
  if (has(it.types, 'inactive prospect') || (it.warmth ?? '').toLowerCase().startsWith('former prospect')) return 'not-now';
  if (it.trialDate && it.trialDate >= today) return 'trial-booked';
  if (it.trialing && !it.trialDate) return 'trial-booked';
  if (it.trialDate && it.trialDate < today) return it.enrolled ? 'enrolled' : 'trial-attended';
  if (it.enrolled) return 'enrolled';
  const last = latest(it.lastActionOn, marks.lastActionOn);
  return last ? 'contacted' : 'new';
}

function latest(a?: string | null, b?: string | null): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return a > b ? a : b;
}

/** Days between touches from phase_or_warmth (null = only as scheduled in action_needed_by). */
export function intervalDays(warmth: string | null): number | null {
  const w = (warmth ?? '').toLowerCase();
  if (w.startsWith('01.')) return 1;
  if (w.startsWith('02.')) return 2;
  if (w.startsWith('03.')) return 7;
  if (w.startsWith('04.')) return 14;
  if (w.startsWith('05.')) return 30;
  if (w.startsWith('06.')) return null;
  return 7; // Gabe's default: weekly
}

export interface Cadence {
  stage: Stage;
  /** Next follow-up date, or null when nothing is planned (enrolled / not now / waiting on a booked trial). */
  due: string | null;
  /** 1..4 for the after-trial / after-contact weekly cadence; 4 = the last friendly note. 0 = before the cadence. */
  step: number;
  /** Past the week-4 note with no answer: suggest moving to Not now. */
  suggestNotNow: boolean;
  why: string;
}

/**
 * Gabe's cadence: after the trial (or the first contact if there was no trial), follow up weekly for 3 weeks, then a
 * last warm note in week 4, then Not now. An explicit action_needed_by (Airtable) or Renee's own next date wins.
 */
export function cadenceOf(it: OfficeItem, today: string, marks: LocalMarks = {}): Cadence {
  const stage = stageOf(it, today, marks);
  const last = latest(it.lastActionOn, marks.lastActionOn);
  const explicit = marks.nextBy !== undefined ? marks.nextBy : it.actionNeededBy;
  const start = it.trialDate && it.trialDate < today ? it.trialDate : it.inquiryDate ?? it.createdOn ?? last ?? today;
  const stepAt = (d: string) => Math.max(1, Math.min(4, Math.floor(Math.max(0, daysBetween(start, d) - 1) / 7) + 1));
  if (stage === 'enrolled' || stage === 'not-now') {
    // Members can still have an action due (member requests); prospects that are Not now have none.
    return { stage, due: explicit ?? null, step: 0, suggestNotNow: false, why: explicit ? 'Action needed by (Airtable)' : '' };
  }
  if (explicit) return { stage, due: explicit, step: stage === 'new' || stage === 'trial-booked' ? 0 : stepAt(explicit), suggestNotNow: false, why: marks.nextBy !== undefined ? 'Your next follow-up date' : 'Action needed by (Airtable)' };
  if (stage === 'new') return { stage, due: it.inquiryDate ?? it.createdOn ?? today, step: 0, suggestNotNow: false, why: 'New lead: reply the same day' };
  if (stage === 'trial-booked') {
    if (!it.trialDate) return { stage, due: null, step: 0, suggestNotNow: false, why: 'Trial date not set' };
    const remind = addDays(it.trialDate, -1);
    const reminded = !!last && last >= remind;
    return { stage, due: reminded ? null : remind < today ? today : remind, step: 0, suggestNotNow: false, why: reminded ? 'Reminder done' : 'Reminder the day before the trial' };
  }
  const every = intervalDays(it.warmth);
  if (every === null) return { stage, due: null, step: 0, suggestNotNow: false, why: 'Follow up as scheduled' };
  // After a trial with no action since: the next day.
  const anchor = last && last >= start ? last : null;
  const due = anchor ? addDays(anchor, every) : addDays(start, 1);
  const step = stepAt(due);
  const finished = !!anchor && daysBetween(start, anchor) >= 22; // the week-4 note has been sent
  return { stage, due: finished ? null : due, step, suggestNotNow: finished, why: finished ? 'Week-4 note sent: move to Not now?' : `Week ${step} of 4` };
}

export type DueBucket = 'overdue' | 'today' | 'upcoming' | 'later' | 'none';
export function bucketOf(due: string | null, today: string, marks: LocalMarks = {}): DueBucket {
  if (!due) return 'none';
  if (marks.skipUntil && marks.skipUntil > today) return 'later';
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  if (due <= addDays(today, 7)) return 'upcoming';
  return 'later';
}

export interface Pron {
  subj: string;
  obj: string;
  poss: string;
}
/** From Students.gender only; never guessed (blank -> the child's name is used instead of a pronoun). */
export function pronounsOf(gender: string | null, first: string): Pron {
  const g = (gender ?? '').toLowerCase();
  if (g.startsWith('m')) return { subj: 'he', obj: 'him', poss: 'his' };
  if (g.startsWith('f')) return { subj: 'she', obj: 'her', poss: 'her' };
  return { subj: first, obj: first, poss: `${first}'s` };
}

/** Platform phase 3: the studio's team sign-off (config). */
const SIGN = teamSignOff();
const HI = () => voice().greeting;
const THANKS = () => voice().thanks;
const firstOf = (s: string | null | undefined) => (s ?? '').trim().split(/\s+/)[0] || '';

/** The pre-drafted text for this person right now (Renee edits, then Approve sends it to coach review). */
export function draftFor(it: OfficeItem, c: Cadence, guardianName: string | null, opts: { storeLink?: string; today?: string } = {}): string {
  // v1.14.52 (CALAHR round 4, item 6): ALL-CAPS names from the forms ("OWEN") read in title case in the text.
  const g = displayPersonName(firstOf(guardianName)) || 'there';
  // v1.14.54 (CALAHR round 5, item 5): a placeholder "Child of X" lead reads "your child" in the text.
  const raw = it.firstName || firstOf(it.name);
  const placeholder = /^\s*(child|kid|son|daughter)\b/i.test(raw ?? '') || /^\s*child\s+of\b/i.test(it.name ?? '');
  const s = (placeholder ? '' : displayPersonName(raw)) || 'your child';
  const p = pronounsOf(it.gender, s);
  const store = opts.storeLink ? ` Here's our store to pick a class spot: ${opts.storeLink}.` : '';
  if (c.stage === 'new')
    return `${HI()} ${g}! ${THANKS()} for reaching out about classes for ${s}. We'd love to have ${p.obj} try a free class with us. Which day works best for a trial? ${SIGN}`;
  if (c.stage === 'trial-booked') {
    const day = it.trialDate ? `${weekdayName(it.trialDate)}, ${formatMonthDay(it.trialDate)}` : '';
    const when = !it.trialDate ? 'coming up' : opts.today && it.trialDate === opts.today ? `today (${day})` : opts.today && it.trialDate === addDays(opts.today, 1) ? `tomorrow (${day})` : day;
    return `${HI()} ${g}! A friendly reminder that ${s}'s free trial class is ${when}. Comfortable clothes are perfect, and please come 5-10 minutes early so we can say hi. We can't wait to meet ${p.obj}! ${SIGN}`;
  }
  if (c.stage === 'enrolled' || c.stage === 'not-now') return `${HI()} ${g}! ${SIGN}`;
  const tried = c.stage === 'trial-attended';
  if (c.step <= 1)
    return tried
      ? `${HI()} ${g}, ${thanksLower()} for bringing ${s} to try class! How did ${p.subj === s ? s : p.subj} feel about it?${store} Happy to answer any questions. ${SIGN}`
      : `${HI()} ${g}! Following up on your message about ${s}. We'd love to have ${p.obj} try a free class. Is there a day that works this week? ${SIGN}`;
  if (c.step === 2)
    return `${HI()} ${g}! Checking in on ${s}. We'd love to see ${p.obj} on the mat${tried ? ' again' : ''}. Any questions about class times or pricing we can help with? ${SIGN}`;
  if (c.step === 3)
    return `${HI()} ${g}, we still have a spot for ${s} and would love to have ${p.obj} join. If the timing isn't right, just let us know and we'll check back later. ${THANKS()}! ${SIGN}`;
  return `${HI()} ${g}, this is our last check-in for now so we don't crowd your messages. The door is always open for ${s}; just reply here any time. ${THANKS()} for considering ${studio.name}! ${SIGN}`;
}

/** "today", "yesterday", "3 days ago", "in 2 days". */
export function relDay(d: string | null, today: string): string {
  if (!d) return '';
  const n = daysBetween(today, d);
  if (n === 0) return 'today';
  if (n === -1) return 'yesterday';
  if (n === 1) return 'tomorrow';
  return n < 0 ? `${-n} days ago` : `in ${n} days`;
}

/** Lead-to-member counts by lead source (Gymdesk-style report), from what Office has loaded. */
export function leadSourceReport(items: OfficeItem[], today: string, marks: Record<string, LocalMarks> = {}) {
  const out = new Map<string, { source: string; leads: number; trials: number; enrolled: number }>();
  for (const it of items) {
    if (!it.prospect && !it.trialDate && !it.trialing) continue;
    const k = it.leadSource || 'Unknown';
    const row = out.get(k) ?? { source: k, leads: 0, trials: 0, enrolled: 0 };
    const st = stageOf(it, today, marks[it.id]);
    row.leads += 1;
    if (st === 'trial-booked' || st === 'trial-attended' || st === 'enrolled') row.trials += 1;
    if (st === 'enrolled') row.enrolled += 1;
    out.set(k, row);
  }
  return [...out.values()].sort((a, b) => b.leads - a.leads || a.source.localeCompare(b.source));
}

/** relDay for display: "12 days ago" up to 60 days, then "about 4 months ago" / "over 6 years ago" (CALAHR E). */
export function relDayLong(d: string | null, today: string): string {
  if (!d) return '';
  const n = Math.abs(daysBetween(today, d));
  if (n <= 60) return relDay(d, today);
  const past = d < today;
  if (n < 365) {
    const m = Math.round(n / 30);
    return past ? `about ${m} months ago` : `in about ${m} months`;
  }
  const y = Math.floor(n / 365);
  const yrs = `${y} ${y === 1 ? 'year' : 'years'}`;
  return past ? `over ${yrs} ago` : `in over ${yrs}`;
}
