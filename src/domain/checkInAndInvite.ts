// v1.5.0-dev: "Check in on Student (why absent?)" and the Trial "Invite to Join
// Class" text. Both only ever create DRAFTS for the coach approval queue; nothing
// here sends a text, and Approve never sends in TEST mode (src/state/inbox.ts).
import { v15, type AbsentRule } from '../config/v15';
import { TEAM_SIGNOFF } from './makeupInvestigation';
import { voice } from '../config/studio';

export interface AbsentContext {
  present: boolean;
  /** v1.5.1-dev: the record is marked Absent (not just blank). */
  absent?: boolean;
  /** The class has started (Hawaii time). */
  classStarted: boolean;
  /** The roster for this class is locked (Attendance Completed). */
  locked: boolean;
  /** The record's date is before today. */
  isPast: boolean;
}

/** Is this class record Absent? (The rule for "unmarked" records is a config choice.) */
export function isAbsentRecord(c: AbsentContext, rule: AbsentRule = v15.absentRule): boolean {
  if (c.present) return false;
  switch (rule) {
    case 'marked-absent':
      return !!c.absent;
    case 'not-present':
      return true;
    case 'not-present-after-class-start':
      return c.classStarted || c.locked || c.isPast;
    case 'not-present-after-completed':
      return c.locked || c.isPast;
  }
}

/** Button label (renamed in §19). */
export const CHECK_IN_WHY_ABSENT_LABEL = 'Check in on Student (why absent?)';

function firstWord(s: string | null | undefined, fallback: string): string {
  const w = (s ?? '').trim().split(/\s+/)[0];
  return w || fallback;
}

/** §11.3 canned "we miss you" draft. */
export function checkInDraftText(opts: { parentName: string | null; studentName: string }): string {
  const parent = firstWord(opts.parentName, 'there');
  const student = firstWord(opts.studentName, 'your student');
  return `${voice().greeting} ${parent}, we're missing ${student} at class right now. Is everything alright? Hope to see you soon! ${TEAM_SIGNOFF}`;
}

/** Trial → "Invite to Join Class" parent text (draft only). */
export function trialInviteDraftText(opts: { parentName: string | null; studentName: string; classLabel: string }): string {
  const parent = firstWord(opts.parentName, 'there');
  const student = firstWord(opts.studentName, 'your student');
  const cls = opts.classLabel.replace(/^\d{1,2}:\d{2}\s*/, '').trim() || 'class';
  return (
    `${voice().greeting} ${parent}, thank you for bringing ${student} to try ${cls}! ` +
    `We'd love to have ${student} join the class. Reply to this text and we'll help you pick a schedule and get started. ${TEAM_SIGNOFF}`
  );
}

export function endsWithTeamSignoff(text: string): boolean {
  return text.trimEnd().endsWith(TEAM_SIGNOFF);
}
