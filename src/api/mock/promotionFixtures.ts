// v1.10.0 demo: made-up students for the Promotions screen (mock build + tests). No real names.
import type { PromotionBoard, PromotionPerson, PromotionRow } from '../contract';

const P = (id: string, name: string, rank: string, over: Partial<PromotionPerson> = {}): PromotionPerson => ({ id, name, firstName: name.split(' ')[0], rank, due: null, nextRank: null, lastPromotion: null, startedOn: null, presents60Any: null, ...over });

export function demoPromotionBoard(today: string): PromotionBoard {
  const d = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
  const people: Record<string, PromotionPerson> = {
    recDemoPromo00001: P('recDemoPromo00001', 'Leilani Kahale', 'Gray-White Belt, 2 Yellow Stripes', { due: 'YES - I Think', nextRank: '3 Yellow (GW)', lastPromotion: d(-62), startedOn: d(-400), presents60Any: 14 }),
    recDemoPromo00002: P('recDemoPromo00002', 'Briar Fujii', 'White Belt, 3 Red Stripes', { due: 'YES - I Think', nextRank: '4 Red (W)', lastPromotion: d(-70), startedOn: d(-300), presents60Any: 11 }),
    recDemoPromo00003: P('recDemoPromo00003', 'Ava Lindqvist', 'White Belt, 4 Yellow Stripes', { due: 'YES - I Think', nextRank: '0 (GW)', lastPromotion: d(-95), startedOn: d(-250), presents60Any: 9 }),
    recDemoPromo00004: P('recDemoPromo00004', 'Noa Peleke', 'Gray Belt, 1 White Stripe', { due: 'YES - I Think', nextRank: '2 White (G)', lastPromotion: d(-60), startedOn: d(-500), presents60Any: 7 }),
    recDemoPromo00005: P('recDemoPromo00005', 'Marlo Moreno', 'White Belt, 1 Yellow Stripe', { startedOn: d(-200), presents60Any: 12 }),
    recDemoPromo00006: P('recDemoPromo00006', 'Kai Sorensen', 'White Belt, 2 Yellow Stripes', { due: 'YES - I Think', nextRank: '3 Yellow (W)', lastPromotion: d(-120), startedOn: d(-420), presents60Any: 10 }),
    recDemoPromo00008: P('recDemoPromo00008', 'Pua Meadow', 'Gray Belt, 2 White Stripes', { due: null, alreadyPromoted: true, promotedOn: d(-2), promotedText: null, nextRank: '1 Yellow (G)', lastPromotion: d(-2), startedOn: d(-600), presents60Any: 13 }),
    recDemoPromo00007: P('recDemoPromo00007', 'Jordan Marsh', 'Gray Belt', { due: 'YES - I Think', nextRank: '1 White (G)', lastPromotion: d(-150), startedOn: d(-900), presents60Any: 5 }),
  };
  const R = (n: number, cls: 'a' | 'b', over: Partial<PromotionRow> = {}): PromotionRow => {
    const p = people[`recDemoPromo0000${n}`];
    return { rowId: `recDemoPromoRow0${n}`, studentId: p.id, name: p.name, classId: `recDemoPromoClass${cls}`, className: cls === 'a' ? '4:00 Samurai Squad' : '5:00 Mindful Warriors', detail: 'Regular', rank: p.rank, startedOn: p.startedOn, presents60Class: Math.max(0, (p.presents60Any ?? 0) - 2), presents60Any: p.presents60Any, promoted: false, present: true, date: today, promotionTo: p.nextRank, blocked: p.due ? null : 'not_due', ...over };
  };
  const rows = [
    R(8, 'a', { promotionTo: 'Gray Belt, 2 White Stripes', blocked: 'already_promoted', promotionEvent: 'Not Nominated' }),
    R(5, 'a'),
    R(1, 'a', { promotionEvent: 'Nominated for Rank Promotion' }),
    R(2, 'a', { promotionEvent: 'Nominated For Student Of Month' }),
    R(3, 'a', { promotionTo: null, blocked: 'promotion_to_blank' }),
    R(4, 'b', { present: false, blocked: 'not_present' }),
    R(6, 'b', { promotionEvent: 'Nominated For Rank Promotion & Student Of Month' }),
  ];
  return {
    today,
    due: Object.values(people).filter((p) => p.due).map((p) => p.id),
    promotedThisMonth: [],
    people,
    rows,
    classes: [
      { id: 'recDemoPromoClassa', label: '4:00 Samurai Squad' },
      { id: 'recDemoPromoClassb', label: '5:00 Mindful Warriors' },
    ],
    pastSotm: [
      { id: 'recDemoQBosoAAAdp', studentId: 'recDemoPromo00005', date: d(-30), name: 'Marlo Moreno' },
      { id: 'recDemopFHBeanlOY', studentId: 'recDemoPromo00007', date: d(-61), name: 'Jordan Marsh' },
    ],
    complete: true,
    writes: true,
    sotm: true,
    sotmWrites: false,
    readAt: new Date().toISOString(),
  };
}

/** v1.14.119 (MIMA_PROMO_ELIGIBILITY demo): made-up 60-day numbers, 16 scheduled classes each; attended = presents60Any. */
export function withDemoEligibility(board: PromotionBoard): PromotionBoard {
  const people = Object.fromEntries(Object.entries(board.people).map(([id, p]) => {
    const attended = p.presents60Any ?? 0;
    const possible = 16;
    const eligible = attended * 100 >= 50 * possible;
    return [id, { ...p, eligibility: { percent: Math.min(100, Math.round((attended / possible) * 100)), attended, possible, eligible, reason: eligible ? null : 'below' as const } }];
  }));
  return { ...board, people, eligibilityRule: { minPercent: 50, days: 60, complete: true } };
}
