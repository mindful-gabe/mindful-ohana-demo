// v1.14.119 (MIMA_PROMO_ELIGIBILITY: TEST on, LIVE off): promotion eligibility on the coach Promotions board.
// Gabe's rule (23 Nov 2026): a student is eligible when their attendance is 50% or more
// over the previous 60 days (HST, ending today). The rate is the app's existing "all classes" 60-day rate (rateFor: regular
// classes possible, make-ups attended count toward it). READ ONLY: this adds facts to the board read; it never writes, never
// awards, and never changes who Airtable says is "due". Unknown attendance stays unknown (null), never a guessed 0.
import { flagDefaultsOn } from './flagDefaults.mjs';
import { formulaNameFragment, rateFor, studentEvents } from './mapping.mjs';

export const PROMO_ELIGIBILITY_RULE = Object.freeze({ minPercent: 50, days: 60 });
/** At most this many students get a rate per board read (keeps the Airtable read bounded; the rest show "not checked"). */
export const PROMO_ELIGIBILITY_MAX = 160;

export function promoEligibilityEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env.MIMA_PROMO_ELIGIBILITY ?? '').trim();
  if (/^(0|off|false|no)$/i.test(v)) return false;
  if (/^(1|on|true|yes)$/i.test(v)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}

/** One student's eligibility from a rateFor() result. Exact fraction (49.6% is not 50%); no classes in the window = not judged. */
export function eligibilityOf(rate) {
  if (!rate) return null;
  const { attended, possible, percent } = rate;
  if (!possible) return { percent: null, attended, possible: 0, eligible: false, reason: 'no_classes' };
  const eligible = attended * 100 >= PROMO_ELIGIBILITY_RULE.minPercent * possible;
  return { percent, attended, possible, eligible, reason: eligible ? null : 'below' };
}

/**
 * Adds `eligibility` to each person on the board and `eligibilityRule` to the board. `rows(fragments)` reads the 60-day
 * Current_Attendances rows ({records, complete}); a failed or partial read leaves eligibility null (shown as "couldn't check").
 */
export async function addPromoEligibility(board, { rows, fields, today, log = () => {} }) {
  const ids = Object.keys(board.people).slice(0, PROMO_ELIGIBILITY_MAX);
  const frag = new Map(ids.map((id) => [id, formulaNameFragment(board.people[id]?.name)]));
  const fragments = [...new Set([...frag.values()].filter(Boolean))];
  let records = [];
  let complete = false;
  if (fragments.length) {
    try {
      const out = await rows(fragments);
      records = out.records;
      complete = out.complete;
    } catch {
      log('promo_eligibility_read_failed');
    }
  }
  const people = { ...board.people };
  let counted = 0;
  for (const [id, p] of Object.entries(people)) {
    let eligibility = null;
    if (complete && frag.get(id)) {
      eligibility = eligibilityOf(rateFor(studentEvents(records, id, fields), { today }));
      counted++;
    }
    people[id] = { ...p, eligibility };
  }
  return { ...board, people, eligibilityRule: { ...PROMO_ELIGIBILITY_RULE, complete: complete && counted === Object.keys(people).length } };
}
