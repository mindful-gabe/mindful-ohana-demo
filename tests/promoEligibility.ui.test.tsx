/** @vitest-environment happy-dom */
// v1.14.119 (MIMA_PROMO_ELIGIBILITY): the Promotions board shows each student's eligibility (Gabe's rule: 50% or more over the
// last 60 days) and "All due" filters All / Eligible / Not yet. Information only: ticking is unchanged. Made-up students.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { demoPromotionBoard, withDemoEligibility } from '../src/api/mock/promotionFixtures';
import { eligibilityCounts, eligibilityLabel } from '../src/domain/promoEligibility';

const TODAY = '2026-11-18';
const RULE = { minPercent: 50, days: 60, complete: true };

describe('eligibility words', () => {
  it('eligible, not yet, no classes, not checked, and nothing when the flag is off', () => {
    expect(eligibilityLabel({ percent: 75, attended: 12, possible: 16, eligible: true, reason: null }, RULE)).toMatchObject({ text: 'Eligible · 75%', tone: 'ok' });
    const low = eligibilityLabel({ percent: 44, attended: 7, possible: 16, eligible: false, reason: 'below' }, RULE)!;
    expect(low).toMatchObject({ text: 'Not yet · 44% (needs 50%)', tone: 'low' });
    expect(low.title).toMatch(/7 of 16 classes in the last 60 days/);
    expect(eligibilityLabel({ percent: null, attended: 0, possible: 0, eligible: false, reason: 'no_classes' }, RULE)?.text).toBe('No classes in 60 days');
    expect(eligibilityLabel(null, RULE)?.text).toBe('Attendance not checked');
    expect(eligibilityLabel(undefined, RULE)).toBeNull();
    expect(eligibilityLabel({ percent: 75, attended: 12, possible: 16, eligible: true, reason: null }, undefined)).toBeNull();
  });
});

describe('Promotions board with eligibility', () => {
  let mod: typeof import('../src/state/promotions');
  let ui: typeof import('../src/ui/Promotions');
  let store: typeof import('../src/state/store');
  let root: HTMLElement;
  const chips = () => [...root.querySelectorAll('[data-testid=promo-eligibility]')].map((e) => e.textContent);
  const names = () => [...root.querySelectorAll('.promo__name')].map((e) => e.textContent);
  beforeEach(async () => {
    mod = await import('../src/state/promotions');
    ui = await import('../src/ui/Promotions');
    store = await import('../src/state/store');
    mod.resetPromotions();
    store.elevation.value = { token: 'coach-token', role: 'coach', gymId: 'x', expiresAt: Date.now() + 600_000 } as never;
    mod.promotionsOpen.value = true;
    root = document.createElement('div');
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
  });

  it('flag off (no eligibilityRule): no chips and no filter, exactly as before', async () => {
    mod.promotionBoard.value = demoPromotionBoard(TODAY);
    mod.promotionsMode.value = 'due';
    await act(async () => render(<ui.PromotionsSheet />, root));
    expect(chips()).toEqual([]);
    expect(root.querySelector('[data-testid=elig-filter-all]')).toBeNull();
  });

  it('shows a chip per student and filters All due by eligibility', async () => {
    const b = withDemoEligibility(demoPromotionBoard(TODAY));
    mod.promotionBoard.value = b;
    mod.promotionsMode.value = 'due';
    await act(async () => render(<ui.PromotionsSheet />, root));
    // 6 due: Leilani 14, Briar 11, Ava 9, Kai 10 (eligible) / Noa 7, Jordan 5 (not yet) of 16
    expect(names()).toHaveLength(6);
    expect(chips()).toContain('Eligible · 88%');
    expect(chips()).toContain('Not yet · 31% (needs 50%)');
    expect(root.querySelector('[data-testid=elig-filter-eligible]')!.textContent).toMatch(/Eligible\s*4/);
    expect(root.querySelector('[data-testid=elig-filter-not_yet]')!.textContent).toMatch(/Not yet\s*2/);
    expect(root.textContent).toMatch(/Eligible = 50% or more attendance over the last 60 days/);

    await act(async () => root.querySelector<HTMLButtonElement>('[data-testid=elig-filter-not_yet]')!.click());
    expect(names().sort()).toEqual(['Jordan Marsh', 'Noa Peleke']);
    expect(root.querySelector('[data-testid=elig-filter-not_yet]')!.getAttribute('aria-pressed')).toBe('true');

    await act(async () => root.querySelector<HTMLButtonElement>('[data-testid=elig-filter-eligible]')!.click());
    expect(names()).toHaveLength(4);
    expect(names()).not.toContain('Noa Peleke');

    await act(async () => root.querySelector<HTMLButtonElement>('[data-testid=elig-filter-all]')!.click());
    expect(names()).toHaveLength(6);
  });

  it("today's classes show the chip too; ticking is unchanged (a not-yet student who is due can still be ticked)", async () => {
    mod.promotionBoard.value = withDemoEligibility(demoPromotionBoard(TODAY));
    mod.promotionsMode.value = 'today';
    await act(async () => render(<ui.PromotionsSheet />, root));
    expect(chips().length).toBe(7);
    // eligibility is advice only: the award buttons are the same as with the flag off
    const withFlag = root.querySelectorAll('button.promo__award').length;
    render(null, root);
    mod.promotionBoard.value = demoPromotionBoard(TODAY);
    await act(async () => render(<ui.PromotionsSheet />, root));
    expect(root.querySelectorAll('button.promo__award').length).toBe(withFlag);
  });

  it('counts one per student', () => {
    const p = (id: string, eligible: boolean) => ({ person: { id, eligibility: { percent: 60, attended: 6, possible: 10, eligible, reason: null } } }) as never;
    expect(eligibilityCounts([p('a', true), p('a', true), p('b', false)])).toEqual({ all: 2, eligible: 1, not_yet: 1 });
  });
});
