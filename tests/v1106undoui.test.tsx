/** @vitest-environment happy-dom */
// The checked award opens a confirm step and reports the result of Airtable’s undo automation.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { setUndoForced } from '../src/domain/promotions';
import { demoPromotionBoard } from '../src/api/mock/promotionFixtures';

const TODAY = '2026-11-18';
describe('promotion undo checkbox', () => {
  let mod: typeof import('../src/state/promotions');
  let ui: typeof import('../src/ui/Promotions');
  let apiMod: typeof import('../src/api');
  let store: typeof import('../src/state/store');
  let root: HTMLElement;
  const text = () => root.textContent || '';
  const flush = async (ms = 0) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  beforeEach(async () => {
    vi.useFakeTimers();
    mod = await import('../src/state/promotions');
    ui = await import('../src/ui/Promotions');
    apiMod = await import('../src/api');
    store = await import('../src/state/store');
    mod.resetPromotions();
    store.elevation.value = { token: 'coach-token', role: 'coach', gymId: 'x', expiresAt: Date.now() + 600_000 } as never;
    const b = demoPromotionBoard(TODAY);
    const r = b.rows.find((x) => x.blocked === null)!;
    r.promoted = true;
    r.blocked = 'already_ticked';
    mod.promotionBoard.value = b;
    mod.promotionsOpen.value = true;
    mod.promotionsMode.value = 'today';
    root = document.createElement('div');
    document.body.appendChild(root);
    b.promotionUndo = true;
    setUndoForced(null);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
    setUndoForced(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const rowId = () => mod.promotionBoard.value!.rows.find((x) => x.blocked === 'already_ticked')!.rowId;
  const draw = async () => {
    await act(async () => {
      render(<ui.PromotionsSheet />, root);
    });
  };
  const undoBtn = () => root.querySelector('.promo__undo-btn') as HTMLButtonElement | null;
  const click = async (el: Element | null) => {
    await act(async () => {
      (el as HTMLElement).click();
    });
  };
  const yes = () => Array.from(root.querySelectorAll('button')).find((b) => /Yes, undo/.test(b.textContent || ''));

  it('Undo asks first; Cancel sends nothing', async () => {
    const req = vi.spyOn(apiMod.api, 'requestPromotionUndo');
    await draw();
    expect(undoBtn()!.disabled).toBe(false);
    expect(undoBtn()!.getAttribute('aria-checked')).toBe('true');
    await click(undoBtn());
    expect(root.querySelector('[data-testid="undo-confirm"]')).not.toBeNull();
    expect(req).not.toHaveBeenCalled();
    await click(Array.from(root.querySelectorAll('button')).find((b) => b.textContent === 'Cancel')!);
    expect(root.querySelector('[data-testid="undo-confirm"]')).toBeNull();
    expect(req).not.toHaveBeenCalled();
  });
  it('shows the exact warning for a recorded promotion over 14 days old before sending undo', async () => {
    const id = rowId();
    const history = structuredClone(mod.promotionBoard.value!);
    history.viewDate = '2026-11-01';
    history.writes = false;
    const row = history.rows.find((r) => r.rowId === id)!;
    row.date = history.viewDate;
    row.awardedOn = '2026-11-03';
    const getBoard = vi.spyOn(apiMod.api, 'getPromotionBoard').mockResolvedValue(history);
    const req = vi.spyOn(apiMod.api, 'requestPromotionUndo').mockRejectedValue(
      new apiMod.ApiError(409, 'too_old', 'Undo is available for today and the previous 14 days. Ask Gabe/Renee.'),
    );
    await draw();
    const date = root.querySelector<HTMLInputElement>('input[type="date"]')!;
    await act(async () => {
      date.value = history.viewDate!;
      date.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(getBoard).toHaveBeenCalledWith(expect.any(String), history.viewDate);
    await click(undoBtn());
    const dialog = root.querySelector('[role="alertdialog"]');
    expect(dialog?.querySelector('h2')?.textContent).toBe('This promotion is more than 14 days old. Are you sure you want to undo it?');
    expect(dialog?.querySelector('[data-testid="undo-old-note"]')?.textContent).toMatch(/^Undo may be blocked/);
    expect(req).not.toHaveBeenCalled();
    await click(dialog?.querySelector('button') ?? null);
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    expect(req).not.toHaveBeenCalled();
    await click(undoBtn());
    await click(yes()!);
    expect(req).toHaveBeenCalledTimes(1);
    expect(req.mock.calls[0][0]).toBe(id);
    expect(text()).toContain('Undo is available for today and the previous 14 days.');
  });

  it('uses the normal confirmation exactly 14 days after the class date, whatever the tick (award) date says', async () => {
    const row = mod.promotionBoard.value!.rows.find((r) => r.rowId === rowId())!;
    row.date = '2026-11-04';
    row.awardedOn = '2026-11-01';
    const req = vi.spyOn(apiMod.api, 'requestPromotionUndo');
    await draw();
    await click(undoBtn());
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    expect(text()).toContain('Undo this promotion?');
    expect(req).not.toHaveBeenCalled();
  });

  it('warns from the Current_Attendances class date, not a later tick (award) date', async () => {
    const row = mod.promotionBoard.value!.rows.find((r) => r.rowId === rowId())!;
    row.date = '2026-11-03';
    row.awardedOn = '2026-11-17';
    const req = vi.spyOn(apiMod.api, 'requestPromotionUndo');
    await draw();
    await click(undoBtn());
    expect(root.querySelector('[role="alertdialog"] h2')?.textContent).toBe('This promotion is more than 14 days old. Are you sure you want to undo it?');
    expect(req).not.toHaveBeenCalled();
  });

  it('a blocked undo keeps the box ticked with the blocked reason, also after a refresh reads promoted? = false', async () => {
    const id = rowId();
    vi.spyOn(apiMod.api, 'requestPromotionUndo').mockResolvedValue({ ok: true, status: 'Undo Requested' });
    vi.spyOn(apiMod.api, 'checkPromotionUndo').mockResolvedValue({ rowId: id, status: 'Undo Blocked', reason: 'rank changed since', at: '' });
    const refreshed = structuredClone(mod.promotionBoard.value!);
    const r = refreshed.rows.find((x) => x.rowId === id)!;
    r.promoted = false;
    r.blocked = 'promoted_this_month';
    vi.spyOn(apiMod.api, 'getPromotionBoard').mockResolvedValue(refreshed);
    await draw();
    await click(undoBtn());
    await click(yes()!);
    await flush(5000);
    const box = () => root.querySelector('.promo__undo-btn') as HTMLButtonElement | null;
    expect(root.querySelector('[data-testid="undo-blocked"]')?.textContent).toContain('Undo blocked: the rank has changed since');
    expect(box()?.getAttribute('aria-checked')).toBe('true');
    expect(box()?.disabled).toBe(true);
    await act(async () => {
      await mod.loadPromotions();
    });
    expect(root.querySelector('[data-testid="undo-blocked"]')).not.toBeNull();
    expect(box()?.getAttribute('aria-checked')).toBe('true');
    const card = root.querySelector('[data-testid="undo-blocked"]')!.closest('.promo__card')!;
    expect(card.querySelector('button[role="checkbox"][aria-checked="false"]')).toBeNull();
  });

  it('Yes sends ONE request, then shows Undone when undo_status says so', async () => {
    const req = vi.spyOn(apiMod.api, 'requestPromotionUndo').mockResolvedValue({ ok: true, status: 'Undo Requested' });
    const id = rowId();
    const refreshed = structuredClone(mod.promotionBoard.value!);
    const row = refreshed.rows.find((r) => r.rowId === id)!;
    row.promoted = false;
    row.blocked = null;
    vi.spyOn(apiMod.api, 'getPromotionBoard').mockResolvedValue(refreshed);
    const chk = vi.spyOn(apiMod.api, 'checkPromotionUndo')
      .mockResolvedValueOnce({ rowId: id, status: 'Undo Requested', reason: null, at: '' })
      .mockResolvedValueOnce({ rowId: id, status: 'Undone', rowEvent: 'Promotion Recorded', reason: null, dueRestored: true, at: '' })
      .mockResolvedValue({ rowId: id, status: 'Undone', rowEvent: 'Promotion Undone', reason: null, dueRestored: true, at: '' });
    await draw();
    await click(undoBtn());
    await click(yes()!);
    await flush(0);
    expect(req).toHaveBeenCalledTimes(1);
    expect(req.mock.calls[0][0]).toBe(id);
    await mod.confirmUndo(id); // second tap within the debounce window
    expect(text()).toMatch(/Undo requested/);
    await flush(5000);
    expect(text()).toMatch(/Undo requested/);
    await flush(5000);
    expect(text()).toMatch(/Undo requested/);
    await flush(5000);
    expect(root.querySelector('[data-testid="undo-undone"]')).not.toBeNull();
    expect(text()).toContain('Undone · back to due');
    await click(Array.from(root.querySelectorAll('[role="tab"]')).find((tab) => tab.textContent?.includes('All due'))!);
    const restoredCard = root.querySelector('[data-testid="undo-undone"]')!.closest('.promo__card')!;
    const unchecked = restoredCard.querySelector('button[role="checkbox"][aria-checked="false"]');
    expect(unchecked).not.toBeNull();
    await click(unchecked);
    expect(mod.promoConfirm.value?.rowId).toBe(id);
    expect(req).toHaveBeenCalledTimes(1);
    expect(chk).toHaveBeenCalledTimes(3);
  });
  it.each([
    ['rank changed since', 'the rank has changed since'],
    ['already undone', 'it was already undone'],
    ['no stored prior rank', 'Airtable has no saved previous rank'],
    ['too_old', 'it is more than 14 days old'],
  ])('shows the blocked reason %s in plain text', async (reason, explanation) => {
    vi.spyOn(apiMod.api, 'requestPromotionUndo').mockResolvedValue({ ok: true, status: 'Undo Requested' });
    vi.spyOn(apiMod.api, 'checkPromotionUndo').mockResolvedValue({ rowId: rowId(), status: 'Undo Blocked', reason, at: '' });
    await draw();
    await click(undoBtn());
    await click(yes()!);
    await flush(5000);
    const b = root.querySelector('[data-testid="undo-blocked"]');
    expect(b?.textContent).toContain(`Undo blocked: ${explanation}`);
    expect(b?.getAttribute('role')).toBe('alert');
  });
  it('warns when the prior due text was not restored', async () => {
    const id = rowId();
    const refreshed = structuredClone(mod.promotionBoard.value!);
    const row = refreshed.rows.find((r) => r.rowId === id)!;
    row.promoted = false;
    row.blocked = 'already_promoted';
    refreshed.people[row.studentId].due = null;
    refreshed.people[row.studentId].alreadyPromoted = true;
    vi.spyOn(apiMod.api, 'getPromotionBoard').mockResolvedValue(refreshed);
    vi.spyOn(apiMod.api, 'requestPromotionUndo').mockResolvedValue({ ok: true });
    vi.spyOn(apiMod.api, 'checkPromotionUndo').mockResolvedValue({ rowId: id, status: 'Undone', reason: null, dueRestored: false, at: '' });
    await draw();
    await click(undoBtn());
    await click(yes()!);
    await flush(5000);
    const result = root.querySelector('[data-testid="undo-undone"]');
    expect(result?.getAttribute('role')).toBe('alert');
    expect(result?.textContent).toBe("Undone, but 'due' was not restored. Tell Gabe/Renee.");
    expect(result?.closest('.promo__card')?.querySelector('button[role="checkbox"]')).toBeNull();
  });
  it('a refused request says nothing was changed; no polling; no auto retry', async () => {
    const { ApiError } = apiMod;
    const req = vi.spyOn(apiMod.api, 'requestPromotionUndo').mockRejectedValue(new ApiError(404, 'not_found', 'x'));
    const chk = vi.spyOn(apiMod.api, 'checkPromotionUndo');
    await draw();
    await click(undoBtn());
    await click(yes()!);
    await flush(30_000);
    expect(text()).toMatch(/Can't undo this one from here/);
    expect(req).toHaveBeenCalledTimes(1);
    expect(chk).not.toHaveBeenCalled();
  });
  it('flag off (the shipped default): disabled button and the old words, nothing sends', async () => {
    const b = mod.promotionBoard.value!;
    mod.promotionBoard.value = { ...b, promotionUndo: false };
    const req = vi.spyOn(apiMod.api, 'requestPromotionUndo');
    await draw();
    expect(undoBtn()!.disabled).toBe(true);
    expect(text()).toMatch(/Undo needs Gabe\/Renee/);
    mod.askUndo(rowId());
    await confirmNothing();
    expect(req).not.toHaveBeenCalled();
    async function confirmNothing() {
      await mod.confirmUndo(rowId());
    }
  });
});
