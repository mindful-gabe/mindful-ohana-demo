// v1.14.119 (MIMA_PROMO_ELIGIBILITY: TEST on, LIVE off): plain words + filtering for promotion eligibility on the board.
// Gabe's rule (23 Nov 2026): eligible = attendance 50% or more over the previous 60 days. The server works the numbers out
// (server/promoEligibility.mjs); this only words them. It is information for the coach: it never blocks or awards anything.
import type { PromotionBoard, PromotionEligibility } from '../api/contract';
import type { PromotionLine } from './promotions';

export type EligibilityFilter = 'all' | 'eligible' | 'not_yet';
export type EligibilityTone = 'ok' | 'low' | 'unknown';

/** The chip text for one student, or null when the board has no eligibility (flag off). */
export function eligibilityLabel(e: PromotionEligibility | null | undefined, rule: PromotionBoard['eligibilityRule']): { text: string; tone: EligibilityTone; title: string } | null {
  if (!rule || e === undefined) return null;
  const why = `Gabe's rule: ${rule.minPercent}% or more attendance over the last ${rule.days} days.`;
  if (e === null) return { text: 'Attendance not checked', tone: 'unknown', title: `Couldn't read this student's last ${rule.days} days. Tap Refresh. ${why}` };
  if (e.reason === 'no_classes' || e.percent === null) return { text: `No classes in ${rule.days} days`, tone: 'unknown', title: `No scheduled classes in the last ${rule.days} days, so there's nothing to judge. ${why}` };
  const nums = `${e.attended} of ${e.possible} classes`;
  if (e.eligible) return { text: `Eligible · ${e.percent}%`, tone: 'ok', title: `${nums} in the last ${rule.days} days. ${why}` };
  return { text: `Not yet · ${e.percent}% (needs ${rule.minPercent}%)`, tone: 'low', title: `${nums} in the last ${rule.days} days. ${why}` };
}

export function matchesEligibility(line: Pick<PromotionLine, 'person'>, f: EligibilityFilter): boolean {
  if (f === 'all') return true;
  const e = line.person.eligibility;
  return f === 'eligible' ? !!e?.eligible : !e?.eligible;
}

/** Counts for the filter buttons (one per student, even when a student shows in two classes). */
export function eligibilityCounts(lines: Pick<PromotionLine, 'person'>[]): { all: number; eligible: number; not_yet: number } {
  const seen = new Map<string, boolean>();
  for (const l of lines) seen.set(l.person.id, !!l.person.eligibility?.eligible);
  const eligible = [...seen.values()].filter(Boolean).length;
  return { all: seen.size, eligible, not_yet: seen.size - eligible };
}
