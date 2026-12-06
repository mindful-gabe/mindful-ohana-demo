/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSession, PromotionBoard } from '../src/api/contract';
import { practicePromotionBoard } from '../src/state/promotionPractice';
import { PROMOTION_UNDO_RULE } from '../src/domain/promotionsExperience';
import { PLACEHOLDER_STUDENT_ID } from '../src/domain/placeholder';
import { UNDO_MS, setUndoForced } from '../src/domain/promotions';

vi.mock('../src/api', () => ({ api: {
  auth: vi.fn(), getPromotionBoard: vi.fn(), awardPromotion: vi.fn(), checkPromotion: vi.fn(),
  requestPromotionUndo: vi.fn(), checkPromotionUndo: vi.fn(), awardSotm: vi.fn(),
}, ApiError: class extends Error {} }));
vi.mock('../src/state/store', async () => {
  const { signal } = await import('@preact/signals');
  return { elevation: signal<AuthSession | null>(null) };
});
vi.mock('../src/state/office', async () => {
  const { signal } = await import('@preact/signals');
  return { officeStatus: signal(null) };
});
import { api } from '../src/api';
import { elevation } from '../src/state/store';
import * as state from '../src/state/promotions';
import { PromotionsSheet } from '../src/ui/Promotions';

let host: HTMLDivElement;
let network: ReturnType<typeof vi.fn>;
const TODAY = '2026-11-22';
const base = () => practicePromotionBoard(TODAY);
const row = () => state.promotionBoard.value!.rows.find((r) => r.blocked === null)!;
const click = async (text: string) => {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  expect(button).toBeTruthy();
  await act(async () => button!.click());
};
const draw = async () => act(async () => render(<PromotionsSheet />, host));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-22T20:00:00Z'));
  vi.resetAllMocks();
  state.resetPromotions();
  state.promotionsMode.value = 'today';
  setUndoForced(null);
  elevation.value = { token: 'test-session', role: 'coach', gymId: 'unit', expiresAt: Date.now() + 600_000 } as AuthSession;
  state.promotionBoard.value = base();
  state.promotionsOpen.value = true;
  host = document.createElement('div'); document.body.append(host);
  network = vi.fn(() => { throw new Error('Unexpected network in rehearsal'); });
  vi.stubGlobal('fetch', network);
});
afterEach(async () => {
  await act(async () => render(null, host)); host.remove();
  state.resetPromotions(); state.promotionsOpen.value = false;
  vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe('Job M practice screen and state', () => {
  it('runs load, award, read-back feedback, PIN rehearsal undo, SOTM, reset and close with ZERO API/network/storage calls', async () => {
    const storage = vi.spyOn(Storage.prototype, 'setItem');
    state.setPromotionPractice(true);
    const first = row();
    await state.loadPromotions();
    await state.loadPromotions('2026-11-20');
    state.askPromotion(first, 'Award?'); state.confirmYes();
    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(state.awardStates.value[first.rowId]).toEqual({ state: 'confirmed' });
    expect(state.promotionBoard.value!.rows.find((r) => r.rowId === first.rowId)?.promoted).toBe(true);
    state.askUndo(first.rowId); await state.confirmUndo(first.rowId);
    expect(state.practiceUndoPin.value).toBe(first.rowId);
    await draw();
    expect(host.textContent).toContain('Practice PIN');
    // Runtime-generated digits, never a literal PIN. Keyboard reaches the existing pad.
    const digits = Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => String(n % 10)).join('');
    for (const key of digits) await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key })); });
    expect(state.undoStates.value[first.rowId]).toEqual({ state: 'undone', dueRestored: true });
    expect(state.promotionBoard.value!.rows.find((r) => r.rowId === first.rowId)?.promoted).toBe(false);
    state.askSotm(first.studentId, 'River'); state.confirmYes();
    await act(async () => { await vi.advanceTimersByTimeAsync(UNDO_MS); });
    expect(state.sotmMarked.value).toContain(first.studentId);
    state.unmarkSotmOnDevice(first.studentId);
    expect(state.sotmMarked.value).not.toContain(first.studentId);
    state.resetPractice();
    expect(state.promotionBoard.value!.classes).toHaveLength(4);
    expect(state.promotionBoard.value!.due).toHaveLength(6);
    expect(state.sotmMarked.value).toEqual([]);
    state.closePromotions();
    expect(state.promotionPractice.value).toBe(false);
    expect(state.promotionBoard.value?.rows.find((r) => r.rowId === first.rowId)?.promoted).toBe(false);
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled(); expect(storage).not.toHaveBeenCalled();
    storage.mockRestore();
  });
  it('shows the banner, compact instructions, details, grouped search and consistent confirm text', async () => {
    state.setPromotionPractice(true); await draw();
    expect(host.textContent).toContain('PRACTICE — nothing is saved, nothing changes in Airtable.');
    expect(host.querySelector('.office__hint')?.textContent).toContain('after you’ve awarded');
    expect(host.textContent).not.toContain('due = Airtable says YES');
    expect(host.querySelectorAll('details').length).toBeGreaterThan(1);
    expect(host.querySelector('button[disabled]')?.textContent).toContain('Promoted');
    await act(async () => { state.promotionsMode.value = 'due'; });
    expect(host.querySelectorAll('.promo__group')).toHaveLength(3);
    const input = host.querySelector('input[type="search"]') as HTMLInputElement;
    await act(async () => { input.value = 'river'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(host.querySelectorAll('.promo__card')).toHaveLength(1);
    await click('Promoted');
    expect(host.querySelector('.promo__confirm')?.textContent).toContain(PROMOTION_UNDO_RULE);
    expect(host.querySelector('.promo__confirm')?.textContent).toContain(`${UNDO_MS / 1000} seconds`);
  });
  it('hides booking placeholders and nameless SOTM from rows, All due and header counts', async () => {
    const b = state.promotionBoard.value!; const original = b.rows[0];
    b.people[PLACEHOLDER_STUDENT_ID] = { ...b.people[original.studentId], id: PLACEHOLDER_STUDENT_ID, name: 'Booking placeholder' };
    b.rows.push({ ...original, rowId: 'booking-row', studentId: PLACEHOLDER_STUDENT_ID, name: 'Booking placeholder' });
    b.due.push(PLACEHOLDER_STUDENT_ID);
    b.pastSotm.push({ id: 'nameless-event', studentId: 'unknown-student', name: null, date: TODAY });
    await draw();
    expect(host.textContent).not.toContain('Booking placeholder');
    expect(host.textContent).not.toContain('Past Students of the Month');
    expect(host.querySelector('.office__title small')?.textContent).toContain('6 due');
    await act(async () => { state.promotionsMode.value = 'due'; });
    expect(host.querySelectorAll('.promo__card')).toHaveLength(6);
    expect(host.textContent).not.toContain('Booking placeholder');
  });
  it('cancel/reset/close discard pending practice writes and never leak a pending action into real mode', async () => {
    state.setPromotionPractice(true);
    state.askPromotion(row(), 'Award?'); state.confirmYes(); state.undoPending();
    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(Object.keys(state.awardStates.value)).toEqual([]);
    state.askPromotion(row(), 'Award?', Date.now() + 1000); state.confirmYes();
    state.setPromotionPractice(false);
    await vi.advanceTimersByTimeAsync(UNDO_MS + 60_000);
    expect(api.awardPromotion).not.toHaveBeenCalled();
    expect(state.promoPending.value).toBeNull();
  });
  it('ignores a late real-board response once practice starts', async () => {
    let resolve!: (board: PromotionBoard) => void;
    vi.mocked(api.getPromotionBoard).mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const loading = state.loadPromotions();
    state.setPromotionPractice(true);
    const practice = state.promotionBoard.value;
    resolve({ ...base(), rows: [] }); await loading;
    expect(state.promotionBoard.value).toBe(practice);
    expect(state.promotionsLoading.value).toBe(false);
    expect(api.getPromotionBoard).toHaveBeenCalledTimes(1);
    expect(network).not.toHaveBeenCalled();
  });
  it('refuses practice entry without the flag or server permission', () => {
    for (const over of [{ promoPractice: false }, { promoPracticeAllowed: false }]) {
      state.promotionBoard.value = { ...base(), ...over }; state.setPromotionPractice(true);
      expect(state.promotionPractice.value).toBe(false);
    }
  });
  it('never performs a practice undo outside the elapsed 24-hour boundary', async () => {
    state.setPromotionPractice(true);
    const b = state.promotionBoard.value!; const awarded = b.rows.find((r) => r.promoted)!;
    awarded.recordedAt = new Date(Date.now() - 86400_001).toISOString();
    state.askUndo(awarded.rowId); await state.confirmUndo(awarded.rowId);
    expect(state.practiceUndoPin.value).toBeNull();
    expect(state.undoStates.value[awarded.rowId]?.state).toBe('failed');
    expect(api.requestPromotionUndo).not.toHaveBeenCalled();
  });
});

describe('Job M real data and OFF compatibility', () => {
  it('default loading chooses the last class day and labels it', async () => {
    vi.mocked(api.getPromotionBoard).mockImplementation(async (_token, date) => ({ ...base(), rows: date === '2026-11-21' ? base().rows.map((r) => ({ ...r, date })) : [] }));
    await state.loadPromotions(); await draw();
    expect(state.promotionBoard.value?.viewDate).toBe('2026-11-21');
    expect(host.textContent).toContain('(no classes today)');
    expect(host.querySelector('input[type="date"]')).toBeTruthy();
  });
  it('no recent class day falls back to All due; an explicit date does not auto-skip', async () => {
    vi.mocked(api.getPromotionBoard).mockResolvedValue({ ...base(), rows: [] });
    await state.loadPromotions();
    expect(state.promotionsMode.value).toBe('due');
    vi.mocked(api.getPromotionBoard).mockClear();
    await state.loadPromotions('2026-11-20');
    expect(api.getPromotionBoard).toHaveBeenCalledTimes(1);
  });
  it('asks for a PIN for real undo, with Admin for old or unknown recording times; cancel sends nothing', async () => {
    const r = state.promotionBoard.value!.rows.find((r) => r.promoted)!;
    state.askUndo(r.rowId); await state.confirmUndo(r.rowId);
    expect(state.promotionUndoPin.value).toEqual({ rowId: r.rowId, role: 'coach' });
    expect(api.auth).not.toHaveBeenCalled();
    expect(api.requestPromotionUndo).not.toHaveBeenCalled();
    state.cancelUndo(r.rowId);
    expect(state.promotionUndoPin.value).toBeNull();
    r.recordedAt = new Date(Date.now() - 86400_001).toISOString();
    state.askUndo(r.rowId); await state.confirmUndo(r.rowId);
    expect(state.promotionUndoPin.value?.role).toBe('admin');
  });
  it('uses a newly confirmed PIN session for undo without changing the active coach', async () => {
    const r = state.promotionBoard.value!.rows.find((r) => r.promoted)!;
    const active = elevation.value;
    vi.mocked(api.auth).mockResolvedValue({ ...active!, token: 'confirmed-session' });
    vi.mocked(api.requestPromotionUndo).mockResolvedValue({ ok: true, status: 'Untick sent' });
    vi.mocked(api.checkPromotionUndo).mockResolvedValue({ status: 'Undo Blocked', reason: null } as never);
    state.askUndo(r.rowId); await state.confirmUndo(r.rowId);
    const digits = Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => String(n % 10)).join('');
    const done = state.submitPromotionUndoPin(digits);
    await vi.advanceTimersByTimeAsync(5_100);
    await done;
    expect(api.auth).toHaveBeenCalledWith(digits, 'coach');
    expect(api.requestPromotionUndo).toHaveBeenCalledWith(r.rowId, expect.any(String), 'confirmed-session');
    expect(elevation.value).toBe(active);
  });
  it('a refused undo PIN leaves the promotion ticked and sends no write', async () => {
    const r = state.promotionBoard.value!.rows.find((r) => r.promoted)!;
    vi.mocked(api.auth).mockRejectedValueOnce(new Error('Refused'));
    state.askUndo(r.rowId); await state.confirmUndo(r.rowId);
    const digits = Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => String(n % 10)).join('');
    expect((await state.submitPromotionUndoPin(digits)).ok).toBe(false);
    expect(api.requestPromotionUndo).not.toHaveBeenCalled();
    expect(r.promoted).toBe(true);
  });
  it('OFF preserves old loading, flat All due, instructions, confirmation and missing date picker', async () => {
    const old: PromotionBoard = { ...base(), promoPractice: false, promoPracticeAllowed: false, promotionUndo: false, rows: [] };
    vi.mocked(api.getPromotionBoard).mockResolvedValue(old);
    await state.loadPromotions(); await draw();
    expect(api.getPromotionBoard).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('No classes with students today.');
    expect(host.textContent).toContain('due = Airtable says YES');
    expect(host.textContent).not.toContain('Practice mode');
    expect(host.querySelector('input[type="date"]')).toBeNull();
    await act(async () => { state.promotionsMode.value = 'due'; });
    expect(host.querySelector('input[type="search"]')).toBeNull();
    expect(host.querySelectorAll('.promo__group')).toHaveLength(1);
    state.promotionBoard.value = { ...old, rows: base().rows };
    await act(async () => { state.askPromotion(row(), 'Award?'); });
    expect(host.querySelector('.promo__confirm')?.textContent).toContain('After 10 seconds, ask Gabe or Renee');
  });
  it('OFF keeps the original delayed API write and read-back', async () => {
    state.promotionBoard.value = { ...base(), promoPractice: false };
    vi.mocked(api.awardPromotion).mockResolvedValue({ ok: true, entry: { id: 'unit', at: '', rowId: row().rowId, studentId: row().studentId, result: 'applied' } });
    vi.mocked(api.checkPromotion).mockResolvedValue({ rowId: row().rowId, promoted: true, eventFound: true, events: 1, rankChanged: true, rankMatches: true, rankText: 'next', beforeRankText: 'old', expectedRank: 'next', at: '' });
    const id = row().rowId; state.askPromotion(row(), 'Award?'); state.confirmYes();
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1); expect(api.awardPromotion).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1); expect(api.awardPromotion).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000); expect(state.awardStates.value[id].state).toBe('confirmed');
  });
});
