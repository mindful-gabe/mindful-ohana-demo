// v1.9.6: Office › "Added by hand" for Renee. Pure helpers: one card per
// student per day, a plain-language history line, and a SUGGESTED next step with the exact Airtable lines to change by
// hand. Nothing here writes, links, marks or texts anything.
import type { OfficeWalkIns, WalkInEnrollment, WalkInEvent, WalkInRow, WalkInStudent } from '../api/contract';
import { formatMonthDay } from './dates';

export type SuggestionKind = 'enroll' | 'trial' | 'no-student' | 'link' | 'absent' | 'makeup';
export interface Suggestion {
  kind: SuggestionKind;
  title: string;
  why: string;
  /** Exact changes Renee can make in Airtable by hand (the app makes none). */
  airtable: string[];
}
export interface WalkInCard {
  key: string;
  date: string;
  name: string;
  studentId: string | null;
  student: WalkInStudent | null;
  rows: WalkInRow[];
  classLabel: string;
  enrollments: WalkInEnrollment[];
  current: WalkInEnrollment[];
  history: string;
  visits90: number;
  suggestion: Suggestion;
}

/** Lower = more urgent. */
export const SUGGESTION_ORDER: Record<SuggestionKind, number> = { enroll: 0, trial: 1, 'no-student': 2, link: 3, absent: 4, makeup: 5 };
export const SUGGESTION_LABEL: Record<SuggestionKind, string> = {
  enroll: 'Needs enrollment / follow-up',
  trial: 'Trial: follow up',
  'no-student': 'No Students record',
  link: 'Link to enrollment',
  absent: 'Check: marked absent',
  makeup: 'Make-up (enrolled)',
};

const md = (d: string) => formatMonthDay(d);
const kindOf = (detail: string | null | undefined): 'trial' | 'drop-in' | 'make-up' | 'other' => {
  const d = String(detail ?? '').toLowerCase();
  if (/trial/.test(d)) return 'trial';
  if (/drop[\s-]?in|^di\b/.test(d)) return 'drop-in';
  if (/make[\s-]?up|^mu\b/.test(d)) return 'make-up';
  return 'other';
};
const isTrial = (r: WalkInRow) => kindOf(r.detail) === 'trial';
const isMakeupLike = (r: WalkInRow) => !r.detail || kindOf(r.detail) === 'make-up' || /^regular$/i.test(r.detail ?? '');

export function classLabelOf(id: string | null | undefined, names: Record<string, string>): string {
  return (id && names[id]) || 'a class';
}

/**
 * "Booked drop-in 11/3 – missed; booked trial 11/10 – missed; came today." From the 90-day history before the card's
 * day: bookings (trial / drop-in / make-up / rows with no enrollment), newest 4. Then the card's own day.
 */
export function historyLine(events: WalkInEvent[], card: { date: string; rows: WalkInRow[]; studentId?: string | null }, today: string): string {
  const before = events.filter((e) => e[0] < card.date);
  const bookings = before.filter((e) => !e[5] || kindOf(e[2]) !== 'other');
  const parts = bookings.slice(-4).map((e) => {
    const k = kindOf(e[2]);
    const what = k === 'other' ? 'came without an enrollment' : `booked ${k}`;
    const result = e[3] ? 'came' : e[4] ? 'missed' : 'not marked';
    return k === 'other' ? `${md(e[0])} – ${e[3] ? 'came (no enrollment)' : e[4] ? 'missed (no enrollment)' : 'not marked (no enrollment)'}` : `${what} ${md(e[0])} – ${result}`;
  });
  if (bookings.length > 4) parts.unshift(`${bookings.length - 4} earlier booking${bookings.length - 4 === 1 ? '' : 's'}`);
  const regular = before.filter((e) => e[5] && kindOf(e[2]) === 'other' && e[3]).length;
  if (regular) parts.push(`came ${regular} time${regular === 1 ? '' : 's'} on an enrollment`);
  const present = card.rows.some((r) => r.present);
  const absent = card.rows.every((r) => r.absent);
  const day = card.date === today ? 'today' : md(card.date);
  parts.push(present ? `showed up ${day}` : absent ? `marked absent ${day}` : `not marked yet ${day}`);
  if (card.studentId === null) parts.unshift('No Students record linked, so no history to check');
  else if (!before.length) parts.unshift('No other visits or bookings in the last 90 days');
  const s = parts.join('; ');
  return s.charAt(0).toUpperCase() + s.slice(1) + '.';
}

export function suggestionFor(card: Pick<WalkInCard, 'name' | 'date' | 'rows' | 'studentId' | 'current' | 'classLabel'>, names: Record<string, string>): Suggestion {
  const r0 = card.rows[0];
  const when = `${md(card.date)} ${card.classLabel}`;
  const rowLine = `Current_Attendances › ${card.name}, ${when}`;
  if (!card.studentId) {
    return {
      kind: 'no-student',
      title: 'Link the right Students record',
      why: 'This row has no student linked, so it counts for nobody.',
      airtable: [`${rowLine} › student_linked: find them by the FULL combined last name (or add them as a new student)`],
    };
  }
  const present = card.rows.some((r) => r.present);
  const same = card.current.find((e) => e.classId && card.rows.some((r) => r.classId === e.classId));
  if (same) {
    return {
      kind: 'link',
      title: 'Link to the existing enrollment',
      why: `${card.name} is enrolled in this class (${same.status ?? 'enrolled'}), but today's row isn't linked to it, so it won't count toward their attendance.`,
      airtable: [`${rowLine} › enrollment_linked = ${card.name} – ${classLabelOf(same.classId, names)} (${same.status ?? 'Enrolled!'})`],
    };
  }
  if (!present && card.rows.every((r) => r.absent)) {
    return {
      kind: 'absent',
      title: 'Check whether this row was a mistake',
      why: 'Someone added them by hand but they are marked absent.',
      airtable: [`If they never came: hide the card on the roster (Hide) — never delete the row.`],
    };
  }
  if (card.current.length) {
    const other = card.current.map((e) => classLabelOf(e.classId, names)).join(', ');
    const lines = r0 && kindOf(r0.detail) !== 'make-up' ? [`${rowLine} › attendance_detail = Make Up (it says "${r0.detail ?? 'blank'}")`] : [];
    return { kind: 'makeup', title: 'Make-up for an enrolled student — likely fine', why: `Enrolled in ${other}.`, airtable: lines };
  }
  if (card.rows.some(isTrial)) {
    return {
      kind: 'trial',
      title: present ? 'Trial done — follow up about enrolling' : 'Trial not attended — follow up',
      why: 'No current enrollment.',
      airtable: [`Students › ${card.name} › action_needed: follow up after the trial on ${md(card.date)}`, 'Enrollments › only if the family signs up: new enrollment in the class they choose'],
    };
  }
  return {
    kind: 'enroll',
    title: 'Needs an enrollment or a follow-up',
    why: card.rows.some(isMakeupLike) ? 'Not enrolled in any class right now, but they were added as a make-up or regular student.' : 'Not enrolled in any class right now.',
    airtable: [
      `Students › ${card.name} › action_needed: follow up after the visit on ${md(card.date)}`,
      `Enrollments › only if the family signs up: new enrollment for ${card.name} in ${card.classLabel}`,
      `Then ${rowLine} › enrollment_linked = that enrollment`,
    ],
  };
}

/** One card per student per day (or per row when no student is linked), most urgent first, newest first. */
export function buildWalkInCards(data: OfficeWalkIns): WalkInCard[] {
  const students = new Map(data.students.map((s) => [s.id, s]));
  const groups = new Map<string, WalkInRow[]>();
  for (const r of data.rows) {
    const key = `${r.studentId ?? r.id}:${r.date}`;
    const g = groups.get(key);
    if (g) g.push(r);
    else groups.set(key, [r]);
  }
  const cards: WalkInCard[] = [];
  for (const [key, rows] of groups) {
    const r0 = rows[0];
    const student = r0.studentId ? students.get(r0.studentId) ?? null : null;
    const enrollments = data.enrollments.filter((e) => r0.studentId && e.studentId === r0.studentId);
    const current = enrollments.filter((e) => e.current);
    const events = (r0.studentId && data.history[r0.studentId]) || [];
    const name = student?.name ?? r0.name;
    const classLabel = [...new Set(rows.map((r) => classLabelOf(r.classId, data.classNames)))].join(' + ');
    const base = { key, date: r0.date, name, studentId: r0.studentId, student, rows, classLabel, enrollments, current };
    cards.push({
      ...base,
      history: historyLine(events, base, data.today),
      visits90: events.filter((e) => e[3]).length,
      suggestion: suggestionFor(base, data.classNames),
    });
  }
  cards.sort((a, b) => SUGGESTION_ORDER[a.suggestion.kind] - SUGGESTION_ORDER[b.suggestion.kind] || b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
  return cards;
}

/** "Added on the iPad" / "Added in Airtable", plus when (HST) if Airtable gave a created time. */
export function addedByLine(card: WalkInCard, fmtTime: (iso: string) => string): string {
  const r = card.rows[0];
  const who = r.source === 'ipad' ? 'Added on the iPad (Add student)' : 'Added in Airtable or by another automation';
  return r.createdAt ? `${who} · ${fmtTime(r.createdAt)}` : who;
}

/** Text for a Request (Renee's own list on this iPad) when she flags a card for follow-up. */
export function requestDetailsFor(card: WalkInCard): string {
  return [`Added by hand ${md(card.date)} (${card.classLabel}).`, card.history, `Suggested: ${card.suggestion.title}.`, ...card.suggestion.airtable.map((l) => `• ${l}`)].join('\n');
}
