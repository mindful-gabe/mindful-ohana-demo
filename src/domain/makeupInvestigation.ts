// TEST-mode mock "Investigate make-up" checks. Nothing here talks to Wix,
// Square, Quo, or Airtable — the findings are simulated so a coach can
// review a drafted parent text.
import { formatFull } from './dates';
import { gymConfig } from '../config/gymConfig';
import { voice } from '../config/studio';

/** Platform: the studio's team sign-off (config, src/config/studio.ts); MiMA = "- Mindful Martial Arts team". */
export const TEAM_SIGNOFF: string = gymConfig.signOff;

export type InvestigationCheckId = 'wix-square-booking' | 'quo-texts' | 'enrollment-changes' | 'gmail';
export type CheckStatus = 'hit' | 'miss' | 'none';

export interface InvestigationCheck {
  id: InvestigationCheckId;
  label: string;
  status: CheckStatus;
  summary: string;
}

export interface MakeupInvestigationInput {
  studentName: string;
  guardianName?: string | null;
  classLabel: string;
  date: string;
  isNewStudent: boolean;
  studentId?: string | null;
}

export interface MakeupInvestigationResult {
  checks: InvestigationCheck[];
  findings: string[];
  draftText: string;
}

function firstName(full: string): string {
  const t = full.trim();
  if (!t) return 'your child';
  if (/^child of /i.test(t)) return 'your child';
  return t.split(/\s+/)[0] ?? t;
}

function greeting(guardianName: string | null | undefined, student: string): string {
  const g = guardianName?.trim();
  if (g) return `${voice().casualGreeting} ${g.split(/\s+/)[0]},`;
  return `${voice().casualGreeting} ${firstName(student)}'s family,`;
}

/** Deterministic scenario so the same student always gets the same mock findings. */
export function mockScenario(input: MakeupInvestigationInput): 'booked-missed' | 'text-only' | 'none' {
  if (input.isNewStudent) return 'none';
  const key = (input.studentName + (input.studentId ?? '')).toLowerCase();
  if (/akoni|isla/.test(key)) return 'booked-missed';
  if (/gina/.test(key)) return 'text-only';
  let h = 0;
  for (const c of key) h = (h + c.charCodeAt(0)) % 2;
  return h === 0 ? 'booked-missed' : 'text-only';
}

export function runMockMakeupInvestigation(input: MakeupInvestigationInput): MakeupInvestigationResult {
  const scenario = mockScenario(input);
  const when = formatFull(input.date);
  const who = input.studentName.trim() || 'this student';
  const cls = input.classLabel;

  const booking: InvestigationCheck = {
    id: 'wix-square-booking',
    label: 'Wix / Square booking',
    status: 'none',
    summary: 'No make-up booking found in the TEST Wix/Square records.',
  };
  const texts: InvestigationCheck = {
    id: 'quo-texts',
    label: 'Quo texts mentioning make-up',
    status: 'none',
    summary: 'No studio-line texts mentioning a make-up were found in the TEST Quo history.',
  };
  const enroll: InvestigationCheck = {
    id: 'enrollment-changes',
    label: 'Recent enrollment changes',
    status: 'none',
    summary: 'No recent enrollment change was found in the TEST records.',
  };

  if (scenario === 'booked-missed') {
    booking.status = 'hit';
    booking.summary = `A TEST Wix/Square make-up booking was found for ${who} in ${cls}, and that booked class looks like it was missed.`;
    texts.status = 'hit';
    texts.summary = 'A TEST Quo thread mentions scheduling a make-up for this student.';
    enroll.status = 'miss';
    enroll.summary = 'Enrollment is unchanged in the TEST records — no recent switch or new class was added.';
  } else if (scenario === 'text-only') {
    booking.status = 'miss';
    booking.summary = 'No Wix/Square make-up booking was found (TEST).';
    texts.status = 'hit';
    texts.summary = 'A TEST Quo text from the family mentions coming in for a make-up.';
    enroll.status = 'miss';
    enroll.summary = 'No recent enrollment change was found in the TEST records.';
  }

  const findings = [booking, texts, enroll].map((c) => `${c.label}: ${c.summary}`);

  const bullets = findings.map((f) => `• ${f}`).join('\n');
  const draftText = [
    greeting(input.guardianName, who),
    '',
    scenario === 'none'
      ? `${firstName(who) === 'your child' ? 'Your child' : firstName(who)} came to ${cls} on ${when}, and we marked the visit as a make-up. We looked at bookings, texts, and recent enrollment changes (TEST checks only) and did not find a matching make-up booking, a make-up text, or a recent enrollment change. Was this meant to be a make-up, or should we treat it as a trial / first visit?`
      : `${firstName(who) === 'your child' ? 'Your child' : firstName(who)} came to ${cls} on ${when} as a make-up. We looked back at bookings, texts, and recent enrollment changes (TEST checks only):\n\n${bullets}\n\nDoes that match what you had in mind, or should we treat this visit differently?`,
    '',
    TEAM_SIGNOFF,
  ].join('\n');

  return { checks: [booking, texts, enroll], findings, draftText };
}
