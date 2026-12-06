// t292 (Gabe t292u, 19 Nov 2026): the "Suggest as…" button in Coach-mode Student details. Its label follows the row's
// CURRENT attendance type (if-then wording). It only files a suggestion for Renee (Admin); it never creates an Enrollment or
// changes any Airtable record. Pure: no state, no API.
import { lookupDetail } from './attendanceDetail';

export interface SuggestTarget {
  /** The button text. */
  label: string;
  /** The Enrollments.status Admin would set: Enrolled!, Junior Assistant, Assistant or Coaching Staff. */
  proposedStatus: string;
}

/** The Enrollments.status names a suggestion may propose (server/suggestions.mjs keeps the same list). */
export const SUGGEST_STATUSES = ['Enrolled!', 'Junior Assistant', 'Assistant', 'Coaching Staff', 'On break', 'Cancelling Soon'] as const;

/**
 * Make Up / Trial / Drop In (and aliases) -> Suggest as regular class (Enrolled!).
 * Assisting / Assistant / Junior Assistant -> Suggest as recurring assistant (Junior Assistant for Junior Assistant, else Assistant).
 * Coach / Coaching Staff -> Suggest as recurring coach (Coaching Staff).
 * Regular or anything else -> null (no button; the space is kept).
 */
export function suggestLabelFor(detail: string | null | undefined): SuggestTarget | null {
  const d = (detail ?? '').trim();
  if (!d) return null;
  const opt = lookupDetail(d);
  const badge = opt?.badge;
  if (badge === 'MAKEUP' || badge === 'TRIAL' || badge === 'DROPIN') return { label: 'Suggest as regular class', proposedStatus: 'Enrolled!' };
  if (d === 'Junior Assistant') return { label: 'Suggest as recurring assistant', proposedStatus: 'Junior Assistant' };
  if (d === 'Assisting' || d === 'Assistant') return { label: 'Suggest as recurring assistant', proposedStatus: 'Assistant' };
  if (d === 'Coach' || d === 'Coaching Staff') return { label: 'Suggest as recurring coach', proposedStatus: 'Coaching Staff' };
  return null;
}

/** One suggestion per student + class + proposed status per 7 days (client and server use the same key). */
export function suggestionKey(studentId: string | null | undefined, classId: string, proposedStatus: string): string {
  return `${studentId || 'new'}|${classId}|${proposedStatus}`;
}

export const SUGGEST_DEDUPE_MS = 7 * 24 * 60 * 60 * 1000;
