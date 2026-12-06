import { countsEnrollmentSpot } from '../shared/enrollmentRules.mjs';

export const statusGroups = ['Active', 'Paused (spot held)', 'Leaving', 'Not held', 'Trial / waitlist', 'Staff', 'Ended / other'] as const;
export type StatusGroup = typeof statusGroups[number];

export function countsTowardSpots(status: string) {
  return countsEnrollmentSpot(status);
}

export function enrollmentStatusGroup(raw: string): StatusGroup {
  const status = raw.trim();
  if (/spot not held/i.test(status)) return 'Not held';
  if (/^enrolled! - paused(?: for summer)?$/i.test(status)) return 'Paused (spot held)';
  if (/^enrolled! - (cancell?ing|switching|reducing) soon/i.test(status)) return 'Leaving';
  if (/^(enrolled!?|enrolled-b2s|enrolled! - (for summer|temporarily|b2sc)|enrolled! bts_26)$/i.test(status)) return 'Active';
  if (/^(onboarding\/trial|waitlisted)$/i.test(status)) return 'Trial / waitlist';
  if (/^(coaching staff|assisting(?: - paused)?|assistant|junior assistant)$/i.test(status)) return 'Staff';
  return 'Ended / other';
}
