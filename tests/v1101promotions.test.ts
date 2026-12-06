// v1.10.1: due-first list, already promoted (date), event status, Undo disabled. Fixtures only.
import { describe, expect, it } from 'vitest';
import { demoPromotionBoard } from '../src/api/mock/promotionFixtures';
import { alreadyPromotedText, blockLabel, eventStatus, needsPromotion, todayGroups } from '../src/domain/promotions';
// @ts-expect-error mjs
import { PROMO_STU, dueSaysYes, promoPersonOf, promotedFromDue, promotionToCheck, rowBlockReason } from '../server/promotions.mjs';

const TODAY = '2026-11-18';
describe('v1.10.1 promotions refinements', () => {
  it('due needs YES; already promoted parses the date', () => {
    expect(dueSaysYes('YES - I Think')).toBe(true);
    expect(dueSaysYes('NO - PROMOTED THIS MONTH (11/16/2026)')).toBe(false);
    expect(dueSaysYes('Maybe')).toBe(false);
    expect(promotedFromDue('NO - PROMOTED THIS MONTH (11/16/2026)')).toEqual({ promoted: true, on: '2026-11-16', text: '11/16/2026' });
    expect(promotedFromDue('NO - PROMOTED THIS MONTH (2026-11-16)').on).toBe('2026-11-16');
    expect(promotedFromDue('NO - PROMOTED THIS MONTH')).toEqual({ promoted: true, on: null, text: null });
    expect(promotedFromDue('YES').promoted).toBe(false);
  });
  it.each([
    ['YES - I Think', true, false],
    ['NO - PROMOTED THIS MONTH (11/22/2026)', false, true],
    ['UNDONE 2026-11-22: promotion reversed', true, false],
    ['YES - UNDONE 2026-11-22', true, false],
    ['NO - Based on Rank Score', false, false],
  ])('maps due text %s to the board', (due, isDue, alreadyPromoted) => {
    expect(dueSaysYes(due)).toBe(isDue);
    expect(promoPersonOf({ id: 'student', fields: { [PROMO_STU.due]: due } })).toMatchObject({
      due: isDue ? due : null, alreadyPromoted,
    });
  });
  it('promotion_to must be a real rank: not blank, NA, space, To Be Confirmed', () => {
    const names = new Map([['recDemoJQMlgGColR', 'NA '], ['recDemoXPUNCNMcxl', ' '], ['recDemoEwNKOPSbNh', 'To Be Confirmed '], ['recDemoOKGPjSCQSo', '3 Yellow (GW)']]);
    expect(promotionToCheck([], names).ok).toBe(false);
    expect(promotionToCheck(['recDemoJQMlgGColR'], names).ok).toBe(false);
    expect(promotionToCheck(['recDemoXPUNCNMcxl'], names).ok).toBe(false);
    expect(promotionToCheck(['recDemoEwNKOPSbNh'], names).reason).toBe('promotion_to_tbc');
    expect(promotionToCheck(['recDemoOKGPjSCQSo'], names).ok).toBe(true);
  });
  it('promotion_to naming the current rank, or a promoted-this-week due lookup, is already_promoted (no second tick)', () => {
    const check = { ok: true, rankName: 'Gray Belt', reason: null };
    const row = { promoted: false, present: true, date: TODAY };
    expect(rowBlockReason({ person: { due: 'YES', rank: 'gray belt' }, row, check, promotedThisMonth: false, today: TODAY })).toBe('already_promoted');
    expect(rowBlockReason({ person: { due: null, alreadyPromoted: true, promotedOn: '2026-11-16' }, row, check, promotedThisMonth: false, today: TODAY })).toBe('already_promoted');
    expect(rowBlockReason({ person: { due: 'YES', rank: 'White Belt' }, row, check, promotedThisMonth: false, today: TODAY })).toBeNull();
  });
  it('list: students needing promotion first, already promoted shows the date, event status words', () => {
    const b = demoPromotionBoard(TODAY);
    const g = todayGroups(b);
    const names = g[0].lines.map((l) => l.person.name);
    expect(names.slice(0, 2).every((n) => g[0].lines.find((l) => l.person.name === n && needsPromotion(l)))).toBe(true);
    expect(names.indexOf('Pua Meadow')).toBeGreaterThan(names.indexOf('Leilani Kahale'));
    const pua = g[0].lines.find((l) => l.person.name === 'Pua Meadow')!;
    expect(alreadyPromotedText(pua.person, pua.row, (iso) => iso)).toMatch(/^already promoted \(2026-11-16\)$/);
    expect(blockLabel('already_ticked')).toMatch(/Undo needs Gabe\/Renee/);
    expect(eventStatus('Nominated For Student Of Month')).toMatchObject({ sotm: true, rank: false });
    expect(eventStatus('Nominated For Rank Promotion & Student Of Month')).toMatchObject({ sotm: true, rank: true });
    expect(eventStatus('Not Nominated')?.label).toBe('Not nominated');
  });
});
