// v1.6.0 (Gabe, 16 Nov 2026): "Why Present?" in Coach view, next to "Check in on Student (why absent?)".
// For a student who showed up (often an unbooked make-up), look for texts and emails about that
// student / their guardians around the class date (make-up requests, schedule changes), show the
// findings to the coach, and draft a text asking the family to book make-ups through the website.
//
// Same pattern as Why Absent: the draft goes to the approval sheet and is NEVER sent from the iPad.
// Backend status: like Why Absent / Investigate make-up, there is no Quo or Gmail search behind the
// iPad yet. The mock/demo build simulates TEST findings; the production (Netlify) build makes no
// search at all and says so, then still offers the draft (copy only).
import { formatFull } from './dates';
import { TEAM_SIGNOFF, type InvestigationCheck, type MakeupInvestigationResult } from './makeupInvestigation';
import { studio, voice } from '../config/studio';

export const WHY_PRESENT_LABEL = 'Why Present?';
/** Platform phase 3: from the studio config (operations.makeupBookingUrl / makeupCode). */
export const MAKEUP_BOOKING_URL = studio.operations.makeupBookingUrl;
export const MAKEUP_CODE = studio.operations.makeupCode;
/** Days before and after the class date that the search covers. */
export const WHY_PRESENT_WINDOW_DAYS = 7;

export interface WhyPresentInput {
  studentName: string;
  guardianName?: string | null;
  classLabel: string;
  date: string;
  studentId?: string | null;
}

function first(name: string | null | undefined, fallback: string): string {
  const t = (name ?? '').trim();
  if (!t || /^child of /i.test(t)) return fallback;
  return t.split(/\s+/)[0] ?? fallback;
}

/** The proposed guardian text (draft only). */
export function whyPresentDraftText(opts: { parentName: string | null; studentName: string }): string {
  const parent = first(opts.parentName, 'there');
  const student = first(opts.studentName, 'your student');
  return (
    `${voice().greeting} ${parent}, it was great to see ${student} in class today! ` +
    `In the future, could you please book make-up classes through our system? It really helps us streamline in-class attendance. ` +
    `You can book here: ${MAKEUP_BOOKING_URL} (use code ${MAKEUP_CODE} at checkout). ${voice().thanks}! ${TEAM_SIGNOFF}`
  );
}

/** Deterministic TEST scenario so the same student always gets the same mock findings. */
export function whyPresentScenario(input: WhyPresentInput): 'text-request' | 'email-change' | 'none' {
  const key = (input.studentName + (input.studentId ?? '')).toLowerCase();
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) % 3;
  return h === 0 ? 'text-request' : h === 1 ? 'email-change' : 'none';
}

/**
 * Runs the Why Present checks. `connected: false` (production build): no search is made, and
 * both checks say so. `connected: true` is the mock/demo build: simulated TEST findings.
 */
export function runWhyPresentSearch(input: WhyPresentInput, opts: { connected: boolean }): MakeupInvestigationResult {
  const who = input.studentName.trim() || 'this student';
  const fam = input.guardianName?.trim() ? `${input.guardianName.trim()} (guardian)` : 'the guardians on file';
  const span = `${WHY_PRESENT_WINDOW_DAYS} days either side of ${formatFull(input.date)}`;
  const quo: InvestigationCheck = { id: 'quo-texts', label: 'Quo texts (studio line)', status: 'none', summary: '' };
  const mail: InvestigationCheck = { id: 'gmail', label: 'Gmail', status: 'none', summary: '' };

  if (!opts.connected) {
    quo.summary = 'Not searched: Quo search is not connected to the iPad in this version. Ask Admin (or the assistant) to check the studio line.';
    mail.summary = 'Not searched: Gmail search is not connected to the iPad in this version.';
  } else {
    const sc = whyPresentScenario(input);
    quo.status = sc === 'text-request' ? 'hit' : 'miss';
    quo.summary =
      sc === 'text-request'
        ? `TEST: a text from ${fam} asks to bring ${who} in for a make-up this week. No booking was made on the website.`
        : `TEST: no texts from ${fam} about ${who} in the ${span}.`;
    mail.status = sc === 'email-change' ? 'hit' : 'miss';
    mail.summary =
      sc === 'email-change'
        ? `TEST: an email from ${fam} mentions a schedule change for ${who} (different day this week).`
        : `TEST: no emails about ${who} (make-up requests or schedule changes) in the ${span}.`;
  }
  const checks = [quo, mail];
  return {
    checks,
    findings: checks.map((c) => `${c.label}: ${c.summary}`),
    draftText: whyPresentDraftText({ parentName: input.guardianName ?? null, studentName: who }),
  };
}
