// v1.14.119 (MIMA_PROMO_ELIGIBILITY: TEST on, LIVE off): promotion eligibility on the Promotions board.
// Gabe's rule (23 Nov 2026): eligible = attendance 50% or more over the previous 60 days (the app's all-classes rate).
// Read only; made-up records. Unknown stays unknown (null), never a guessed 0.
import { describe, expect, it } from 'vitest';
import { addPromoEligibility, eligibilityOf, promoEligibilityEnabled, PROMO_ELIGIBILITY_RULE } from '../server/promoEligibility.mjs';
// @ts-expect-error plain .mjs server module
import { F } from '../server/mapping.mjs';
import fs from 'node:fs';

const TODAY = '2026-11-25';
const ENR = 'recDemozIVDkJRxlx';
const CLS = 'recDemoaQylGeXTNQ';
let n = 0;
/** One Current_Attendances row for a made-up student. */
const row = (studentId: string, date: string, mark: 'present' | 'absent', extra: Record<string, unknown> = {}) => ({
  id: `recROW${String(++n).padStart(11, '0')}`,
  fields: { [F.student]: [studentId], [F.date]: date, [F.present]: mark === 'present', [F.absent]: mark === 'absent', [F.classLink]: [CLS], [F.enrollment]: [ENR], ...extra },
});
const days = (k: number) => new Date(Date.parse(`${TODAY}T12:00:00Z`) - k * 86400e3).toISOString().slice(0, 10);
const person = (id: string, name: string) => ({ id, name, firstName: name.split(' ')[0], rank: null, due: 'YES', nextRank: null, lastPromotion: null, startedOn: null, presents60Any: null });
const board = (people: Record<string, ReturnType<typeof person>>) => ({ today: TODAY, due: Object.keys(people), promotedThisMonth: [], people, rows: [], classes: [], pastSotm: [], complete: true, writes: false, sotm: false, sotmWrites: false, readAt: '' });

describe('MIMA_PROMO_ELIGIBILITY flag', () => {
  it('TEST on, LIVE off; explicit wins', () => {
    expect(promoEligibilityEnabled({ AIRTABLE_PROFILE: 'test' })).toBe(true);
    expect(promoEligibilityEnabled({ AIRTABLE_PROFILE: 'production' })).toBe(false);
    expect(promoEligibilityEnabled({ AIRTABLE_PROFILE: 'test', MIMA_PROMO_ELIGIBILITY: '0' })).toBe(false);
    expect(promoEligibilityEnabled({ AIRTABLE_PROFILE: 'production', MIMA_PROMO_ELIGIBILITY: '1' })).toBe(true);
    expect(PROMO_ELIGIBILITY_RULE).toEqual({ minPercent: 50, days: 60 });
  });
  it('is registered in the Admin feature list and wired only for today (not past class dates) in the board route', () => {
    expect(fs.readFileSync('netlify/admin/featureSettings.ts', 'utf8')).toMatch(/\['MIMA_PROMO_ELIGIBILITY',/);
    const src = fs.readFileSync('server/secure.mjs', 'utf8');
    expect(src).toMatch(/if \(cfg\.promoEligibility && !past\) board = await addPromoEligibility\(board,/);
  });
});

describe('eligibilityOf: exactly 50% or more', () => {
  it('50% is eligible; 49.x% is not (no rounding up); no classes is not judged', () => {
    expect(eligibilityOf({ attended: 8, possible: 16, percent: 50 })).toMatchObject({ eligible: true, reason: null });
    // 99/199 = 49.7% rounds to 50 for display, but is below the rule
    expect(eligibilityOf({ attended: 99, possible: 199, percent: 50 })).toMatchObject({ eligible: false, reason: 'below', percent: 50 });
    expect(eligibilityOf({ attended: 3, possible: 16, percent: 19 })).toMatchObject({ eligible: false, reason: 'below' });
    expect(eligibilityOf({ attended: 0, possible: 0, percent: 0 })).toMatchObject({ eligible: false, reason: 'no_classes', percent: null });
    expect(eligibilityOf(null)).toBeNull();
  });
});

describe('addPromoEligibility over the 60-day rows', () => {
  const A = 'recDemoMwRdYDXNQQ';
  const B = 'recDemoiGViXlPJjH';
  const C = 'recDemoIrjzHMeIYS';
  const people = { [A]: person(A, 'Leilani Kahale'), [B]: person(B, 'Briar Fujii'), [C]: person(C, 'Noa Peleke') };
  // A: 3 of 4 regular classes; B: 1 of 4 regular + 1 make-up = 2 of 4 (make-ups count) -> 50%; C: 1 of 4; a 70-day-old present is outside the window
  const records = [
    row(A, days(1), 'present'), row(A, days(8), 'present'), row(A, days(15), 'present'), row(A, days(22), 'absent'),
    row(B, days(1), 'present'), row(B, days(8), 'absent'), row(B, days(15), 'absent'), row(B, days(22), 'absent'),
    row(B, days(10), 'present', { [F.enrollment]: [], [F.detail]: 'Make Up' }),
    row(C, days(1), 'present'), row(C, days(8), 'absent'), row(C, days(15), 'absent'), row(C, days(22), 'absent'),
    row(C, days(70), 'present'),
  ];
  it('works out each student with the house rate rule and adds the rule to the board', async () => {
    const asked: string[][] = [];
    const out = await addPromoEligibility(board(people), { rows: async (fr: string[]) => { asked.push(fr); return { records, complete: true }; }, fields: F, today: TODAY });
    expect(asked.flat().sort()).toEqual(['Briar Fujii', 'Leilani Kahale', 'Noa Peleke']);
    expect(out.people[A].eligibility).toMatchObject({ attended: 3, possible: 4, percent: 75, eligible: true });
    expect(out.people[B].eligibility).toMatchObject({ attended: 2, possible: 4, percent: 50, eligible: true });
    expect(out.people[C].eligibility).toMatchObject({ attended: 1, possible: 4, percent: 25, eligible: false, reason: 'below' });
    expect(out.eligibilityRule).toEqual({ minPercent: 50, days: 60, complete: true });
    // nothing else on the board changes (due list, rows)
    expect(out.due).toEqual(Object.keys(people));
  });
  it('a failed or partial read leaves everyone "not checked" (null), never 0%', async () => {
    const failed = await addPromoEligibility(board(people), { rows: async () => { throw new Error('airtable down'); }, fields: F, today: TODAY });
    expect(Object.values(failed.people as Record<string, { eligibility: unknown }>).map((p) => p.eligibility)).toEqual([null, null, null]);
    expect(failed.eligibilityRule.complete).toBe(false);
    const partial = await addPromoEligibility(board(people), { rows: async () => ({ records, complete: false }), fields: F, today: TODAY });
    expect(partial.people[A].eligibility).toBeNull();
    expect(partial.eligibilityRule.complete).toBe(false);
  });
  it('a student whose name has no usable search text is not checked', async () => {
    const odd = 'recDemoJJunCesLpG';
    const out = await addPromoEligibility(board({ ...people, [odd]: person(odd, '"') }), { rows: async () => ({ records, complete: true }), fields: F, today: TODAY });
    expect(out.people[odd].eligibility).toBeNull();
    expect(out.people[A].eligibility.eligible).toBe(true);
    expect(out.eligibilityRule.complete).toBe(false);
  });
});
