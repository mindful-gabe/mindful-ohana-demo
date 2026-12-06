/** @vitest-environment happy-dom */
// v1.10.0 coach Promotions on the iPad: confirm -> 10 s Undo -> ONE write -> 60 s read-back; SOTM on-device. Made-up data.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNDO_MS } from '../src/domain/promotions';
import { demoPromotionBoard } from '../src/api/mock/promotionFixtures';

const TODAY = '2026-11-18';
describe('v1.10.0 flow: confirm -> 10 s Undo -> one write -> read-back', () => {
  let mod: typeof import('../src/state/promotions');
  let apiMod: typeof import('../src/api');
  let store: typeof import('../src/state/store');
  beforeEach(async () => {
    vi.useFakeTimers();
    mod = await import('../src/state/promotions');
    apiMod = await import('../src/api');
    store = await import('../src/state/store');
    mod.resetPromotions();
    store.elevation.value = { token: 'coach-token', role: 'coach', gymId: 'x', expiresAt: Date.now() + 600_000 } as never;
    mod.promotionBoard.value = demoPromotionBoard(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  it('Undo inside 10 s sends nothing; double taps are one tap; then one write and a confirmed read-back', async () => {
    const award = vi.spyOn(apiMod.api, 'awardPromotion').mockResolvedValue({ ok: true, entry: { id: 'pl_1', at: new Date().toISOString(), rowId: 'recDemoPromoRow01', studentId: 'recDemoPromo00001', result: 'applied' } });
    const check = vi.spyOn(apiMod.api, 'checkPromotion').mockResolvedValue({ rowId: 'recDemoPromoRow01', promoted: true, eventFound: true, events: 1, rankChanged: true, rankMatches: true, rankText: 'x', beforeRankText: 'y', expectedRank: 'x', at: '' });
    const row = mod.promotionBoard.value!.rows.find((r) => r.blocked === null)!;
    const t0 = Date.now();
    mod.askPromotion(row, 'Award 3 Yellow (GW) to Leilani?', t0);
    mod.askPromotion(row, 'Award 3 Yellow (GW) to Leilani?', t0 + 100);
    expect(mod.promoConfirm.value?.text).toBe('Award 3 Yellow (GW) to Leilani?');
    mod.confirmYes();
    vi.advanceTimersByTime(UNDO_MS - 1000);
    mod.undoPending();
    vi.advanceTimersByTime(5000);
    expect(award).not.toHaveBeenCalled();
    mod.askPromotion(row, 'Award?', t0 + 20_000);
    mod.confirmYes();
    await vi.advanceTimersByTimeAsync(UNDO_MS + 10);
    expect(award).toHaveBeenCalledTimes(1);
    expect(mod.awardStates.value[row.rowId]).toMatchObject({ state: 'checking' });
    await vi.advanceTimersByTimeAsync(5100);
    expect(check).toHaveBeenCalled();
    expect(mod.awardStates.value[row.rowId]).toEqual({ state: 'confirmed' });
    expect(award).toHaveBeenCalledTimes(1);
  });
  it('no event/rank after 60 s -> alert, and the write is never retried', async () => {
    const award = vi.spyOn(apiMod.api, 'awardPromotion').mockResolvedValue({ ok: true, entry: { id: 'pl_1', at: '', rowId: 'recDemoPromoRow01', studentId: 'recDemoPromo00001', result: 'applied' } });
    vi.spyOn(apiMod.api, 'checkPromotion').mockResolvedValue({ rowId: 'recDemoPromoRow01', promoted: true, eventFound: false, events: 0, rankChanged: false, rankMatches: false, rankText: 'y', beforeRankText: 'y', expectedRank: 'x', at: '' });
    const row = mod.promotionBoard.value!.rows.find((r) => r.blocked === null)!;
    mod.askPromotion(row, 'Award?', Date.now());
    mod.confirmYes();
    await vi.advanceTimersByTimeAsync(UNDO_MS + 70_000);
    expect(mod.awardStates.value[row.rowId]).toMatchObject({ state: 'alert' });
    expect(award).toHaveBeenCalledTimes(1);
  });
  it('a refused row (Not nominated) cannot be asked', () => {
    const row = mod.promotionBoard.value!.rows.find((r) => r.blocked === 'promotion_to_blank')!;
    mod.askPromotion(row, 'Award?', Date.now());
    expect(mod.promoConfirm.value).toBeNull();
  });
  it('SOTM on-device: confirm + Undo window, then kept locally (no API call)', async () => {
    const sotm = vi.spyOn(apiMod.api, 'awardSotm');
    mod.askSotm('recDemoPromo00001', 'Leilani', Date.now());
    expect(mod.promoConfirm.value?.text).toBe('Student of the Month for Leilani?');
    mod.confirmYes();
    await vi.advanceTimersByTimeAsync(UNDO_MS + 10);
    expect(mod.sotmMarked.value).toContain('recDemoPromo00001');
    expect(sotm).not.toHaveBeenCalled();
  });
});
