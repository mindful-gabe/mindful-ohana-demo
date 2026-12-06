// v1.8.5 / v1.14: the absence check-in draft. Never sent by itself.
// Wording (A2):
//   Aloha <Guardian>, we missed <Student> in the <Class> class <dayword>! Hope all is well. I hope to see him/her back on the mat soon.
//   (GDB-25, Gabe 30 Nov 2026; was "Will we see him/her back on the mats next week?". {when} is still filled if a template uses it.)
// The sign-off ("Aloha, Mindful Martial Arts Team (message reviewed by Coach <Name> for accuracy)") is added by the server at send time.
// The template lives in the studio voice (server/voice.mjs + src/config/gyms/<id>.studio.json), not here.
// Pronouns only from Students.gender (He / She); "they" or unknown -> the child's first name.
import type { Pronoun } from '../api/contract';
import { voice } from '../config/studio';
import { nextClassWhen, type Closure } from './closures';

export interface AbsenceKid {
  rowId: string;
  firstName: string;
  classLabel: string;
  pronoun: Pronoun | null;
}

/** "Mon 3:10pm Mini Ninjas" -> "Mini Ninjas" (day and time dropped); falls back to "class". */
export function classShortName(label: string): string {
  const s = String(label ?? '')
    .replace(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/gi, '')
    .replace(/\b\d{1,2}(:\d{2})?\s*(am|pm)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s || 'class';
}

/** v1.14 (A2): "the Samurai Squad class", "the Teen and Adult class"; a name that already ends in "class" is not doubled. */
export function classPhrase(label: string): string {
  const s = classShortName(label).replace(/^the\s+/i, '');
  if (s.toLowerCase() === 'class') return 'class';
  return /\bclass$/i.test(s) ? `the ${s}` : `the ${s} class`;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

/** v1.14 (A3): "today" / "yesterday" / "on Monday", from the studio-time dates (YYYY-MM-DD). Never "today" for a past day. */
export function dayWord(missedDate: string, today: string): string {
  const diff = dayNum(today) - dayNum(missedDate);
  if (!Number.isFinite(diff) || diff <= 0) return 'today';
  if (diff === 1) return 'yesterday';
  return `on ${WEEKDAYS[new Date(`${missedDate}T00:00:00Z`).getUTCDay()]}`;
}

function names(list: string[]): string {
  return list.length <= 1 ? list[0] ?? '' : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** Only absent students who are enrolled in this class count (not trials or make-ups, not paused/hidden/withdrawn rows). */
export function isCheckInAbsence(r: { role: string; present: boolean; enrollmentId: string | null; attendanceDetail: string | null }): boolean {
  return r.role === 'student' && !r.present && !!r.enrollmentId && !/pause|withdraw|hidden|cancel|misfire|trial|make[\s-]?up|drop[\s-]?in|observ|^\s*(mu|di|t)\s*-/i.test(r.attendanceDetail || '');
}

export interface AbsenceWording {
  /** The missed class's date (YYYY-MM-DD). */
  missedDate: string;
  /** Today in studio time (YYYY-MM-DD): the day word is worked out against it. */
  today: string;
  /** "next week" (default), "on Thursday, Dec 3" or "after the break" (A4, nextClassWhen). */
  when?: string;
}

/**
 * v1.14 (A2): the draft body. One child: "…we missed Teal in the Samurai Squad class yesterday! … Will we see him back on the
 * mats next week?". Siblings on one text: "…we missed Sam and Alex in class today! … Will we see them back on the mats next week?".
 */
/**
 * GDB-25 (Gabe 30 Nov 2026): the coach can change the default missed-student text in the app (Messages > "Edit default message",
 * Coach Mode). Saved on this iPad (src/state/messageTemplate.ts); the studio's built-in wording is the fallback.
 */
let templateOverride: string | null = null;
export function setAbsenceTemplateOverride(t: string | null) {
  templateOverride = t && t.trim() ? t.trim() : null;
}
export function absenceTemplateNow(): string {
  return templateOverride ?? voice().absenceTemplate;
}
/** The placeholders the editor explains. */
export const ABSENCE_PLACEHOLDERS = [
  // GDB-25 review fix 5: a plain label for each placeholder (shown on the chips and in "Reads as"), plus the longer note.
  { key: '{guardian}', label: "Guardian's first name", what: "the guardian's first name" },
  { key: '{student}', label: "Student's first name", what: "the student's first name (siblings: both names)" },
  { key: '{obj}', label: 'him / her', what: 'him / her from the gender field (unknown: the first name; siblings: them)' },
  { key: '{class}', label: 'Class name', what: 'the class, e.g. "the Mini Ninjas class"' },
  { key: '{dayword}', label: 'Which day', what: 'today / yesterday / on Monday' },
  { key: '{greeting}', label: 'Greeting', what: 'Aloha' },
] as const;

/** The template in plain words, split into text and labelled placeholders (for the editor's "Reads as" line). */
export function labelledTemplate(t: string): { text: string; label?: string }[] {
  const out: { text: string; label?: string }[] = [];
  for (const part of t.split(/(\{[a-z]+\})/i)) {
    if (!part) continue;
    const p = ABSENCE_PLACEHOLDERS.find((x) => x.key === part);
    out.push(p ? { text: part, label: p.label } : { text: part });
  }
  return out;
}

export function absenceText(guardianFirst: string, kids: AbsenceKid[], w?: AbsenceWording, template: string = absenceTemplateNow()): string {
  const v = voice();
  const g = guardianFirst || 'there';
  const day = w ? dayWord(w.missedDate, w.today) : 'today';
  const when = w?.when || 'next week';
  const one = kids.length === 1 ? kids[0] : null;
  const student = one ? one.firstName : names(kids.map((k) => k.firstName));
  const sameClass = kids.every((k) => classShortName(k.classLabel) === classShortName(kids[0]?.classLabel ?? ''));
  const cls = kids.length && sameClass ? classPhrase(kids[0].classLabel) : 'class';
  const obj = one ? (one.pronoun === 'he' ? 'him' : one.pronoun === 'she' ? 'her' : one.firstName) : 'them';
  // Every use of a placeholder is filled (an edited template may use one twice).
  const fill: [string, string][] = [['{greeting}', v.greeting], ['{guardian}', g], ['{student}', student], ['{class}', cls], ['{dayword}', day], ['{obj}', obj], ['{when}', when]];
  return fill.reduce((t, [k, val]) => t.split(k).join(val), template);
}

/** A4 convenience: the "when" words and the reason chip for one student. */
export function absenceWhen(p: { today: string; weekdays: number[]; closures: Closure[] | null }): { when: string; reason: string | null } {
  return nextClassWhen(p);
}
