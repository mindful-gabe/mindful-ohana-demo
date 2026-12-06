// v1.10.0: coach Promotions screen state. Reads the board (coach session); a tick goes: tap -> confirm on screen ->
// 10 s Undo -> ONE write (promoted? on today's row) -> 60 s read-back of the event row + rank change -> alert if
// either is missing. Undo is a separate confirmed action, gated by the server.
import { computed, signal } from '@preact/signals';
import { api, ApiError, type PromotionBoard, type PromotionRow } from '../api';
import { airtableSotmAdapter, CHECK_EVERY_MS, checkOutcome, setUndoForced, undoEnabled, undoOutcome, deviceSotmAdapter, DOUBLE_TAP_MS, UNDO_MS, type SotmAdapter } from '../domain/promotions';
import { elevation } from './store';
import { cleanPromotionBoard, lastClassBoard, promotionUndoRecent, undoRow } from '../domain/promotionsExperience';
import { memoryPracticeSotm, practicePromotionBoard } from './promotionPractice';

export const promotionsOpen = signal(false);
export const promotionPractice = signal(false);
export const practiceUndoPin = signal<string | null>(null);
export const promotionUndoPin = signal<{ rowId: string; role: 'coach' | 'admin' } | null>(null);
export const promotionsFallback = signal(false);
let generation = 0;
let loadSequence = 0;
let realBoard: PromotionBoard | null = null;
let realSotm: SotmAdapter | null = null;
let realMode: 'today' | 'due' = 'today';
let realFallback = false;
let realAwards: Record<string, AwardState> = {};
let realUndos: Record<string, UndoState> = {};

export function setPromotionPractice(on: boolean) {
  if (on === promotionPractice.value) return;
  if (on && practiceSwitchBusy.value) return;
  if (on && !(promotionBoard.value?.promoPractice && promotionBoard.value.promoPracticeAllowed)) return;
  generation++;
  undoPending();
  promoConfirm.value = null;
  practiceUndoPin.value = null;
  promotionUndoPin.value = null;
  promotionsError.value = null;
  promotionsLoading.value = false;
  if (on) {
    realBoard = promotionBoard.value;
    realMode = promotionsMode.value;
    realFallback = promotionsFallback.value;
    realSotm = sotm;
    realAwards = awardStates.value;
    realUndos = undoStates.value;
    promotionPractice.value = true;
    resetPractice();
  } else {
    promotionPractice.value = false;
    promotionBoard.value = realBoard;
    promotionsMode.value = realMode;
    promotionsFallback.value = realFallback;
    if (realSotm) sotm = realSotm;
    awardStates.value = realAwards;
    undoStates.value = realUndos;
    refreshSotm();
    realBoard = null;
    realSotm = null;
  }
}
export function resetPractice() {
  if (!promotionPractice.value) return;
  generation++;
  undoPending();
  promoConfirm.value = null;
  practiceUndoPin.value = null;
  promotionUndoPin.value = null;
  promotionBoard.value = practicePromotionBoard(realBoard?.today ?? new Date().toISOString().slice(0, 10));
  promotionsMode.value = 'today';
  awardStates.value = {};
  undoStates.value = {};
  lastTap.clear();
  sotm = memoryPracticeSotm();
  refreshSotm();
}
/** Local rehearsal only: the pad simulates authorization; it never checks or stores a real PIN. */
export function completePracticeUndo() {
  const rowId = practiceUndoPin.value;
  practiceUndoPin.value = null;
  const b = promotionBoard.value;
  if (!promotionPractice.value || !b || !rowId) return;
  const row = undoRow(b, rowId);
  if (!row || !promotionUndoRecent(row.recordedAt)) return;
  promotionBoard.value = { ...b, rows: b.rows.map((r) => r.rowId === rowId ? { ...r, promoted: false, blocked: null, recordedAt: undefined } : r),
    people: { ...b.people, [row.studentId]: { ...b.people[row.studentId], alreadyPromoted: false, due: 'YES - nominated' } },
    due: [...new Set([...b.due, row.studentId])] };
  setState(rowId, null);
  setUndo(rowId, { state: 'undone', dueRestored: true });
}

export const promotionsMode = signal<'today' | 'due'>('today');
export const promotionBoard = signal<PromotionBoard | null>(null);
export const promotionsLoading = signal(false);
export const promotionsError = signal<string | null>(null);

export type AwardState = { state: 'writing' } | { state: 'checking'; since: number } | { state: 'confirmed' } | { state: 'alert'; message: string } | { state: 'failed'; message: string };
/** Per row (promotion) / per student (SOTM, key "sotm:<id>"). */
export const awardStates = signal<Record<string, AwardState>>({});
/** What the confirm card asks about. */
/** v1.10.6: per row, the undo request's progress (only ever used when undoEnabled()). */
export type UndoState = { state: 'confirm' } | { state: 'requesting' } | { state: 'waiting'; since: number } | { state: 'undone'; dueRestored: boolean } | { state: 'blocked'; message: string } | { state: 'failed'; message: string };
export const undoStates = signal<Record<string, UndoState>>({});
export const practiceSwitchBusy = computed(() => !promotionPractice.value && (Object.values(awardStates.value).some((s) => s.state === 'writing' || s.state === 'checking') || Object.values(undoStates.value).some((s) => s.state === 'requesting' || s.state === 'waiting')));
const setUndo = (rowId: string, s: UndoState | null) => {
  const next = { ...undoStates.value };
  if (s) next[rowId] = s;
  else delete next[rowId];
  undoStates.value = next;
};
/** Tap Undo -> a confirm step (nothing is sent yet). */
export function askUndo(rowId: string) {
  if (!undoEnabled(promotionBoard.value?.promotionUndo)) return;
  const s = undoStates.value[rowId];
  if (s && s.state !== 'failed') return;
  setUndo(rowId, { state: 'confirm' });
}
export function cancelUndo(rowId: string) {
  if (undoStates.value[rowId]?.state === 'confirm') setUndo(rowId, null);
  if (promotionUndoPin.value?.rowId === rowId) promotionUndoPin.value = null;
  if (practiceUndoPin.value === rowId) practiceUndoPin.value = null;
}
/** Yes on the undo confirm: ONE request (the server unticks promoted?; Airtable's N1a/N1b do the undo), then read undo_status back every 5 s for 60 s. Never retried. */
export async function confirmUndo(rowId: string): Promise<void> {
  if (!undoEnabled(promotionBoard.value?.promotionUndo) || undoStates.value[rowId]?.state !== 'confirm') return;
  const board = promotionBoard.value!;
  const row = undoRow(board, rowId);
  if (promotionPractice.value) {
    if (!row || !promotionUndoRecent(row.recordedAt)) return setUndo(rowId, { state: 'failed', message: 'For older promotions, ask Gabe or Renee.' });
    practiceUndoPin.value = rowId;
    return;
  }
  if (board.promoPractice) {
    promotionUndoPin.value = { rowId, role: promotionUndoRecent(row?.recordedAt) ? 'coach' : 'admin' };
    return;
  }
  await sendPromotionUndo(rowId);
}
/** Use the existing auth endpoint/pad without changing Coach Mode or reusing a phone's cached elevation. */
export async function submitPromotionUndoPin(value: string): Promise<{ ok: boolean; message?: string }> {
  const pending = promotionUndoPin.value;
  if (!pending || promotionPractice.value) return { ok: false };
  const epoch = generation;
  try {
    const session = await api.auth(value, pending.role);
    if (epoch !== generation || promotionUndoPin.value !== pending || promotionPractice.value) return { ok: false };
    promotionUndoPin.value = null;
    await sendPromotionUndo(pending.rowId, session.token);
    return { ok: true };
  } catch {
    if (epoch !== generation) return { ok: false };
    return { ok: false, message: 'Could not confirm the PIN. Try again or cancel.' };
  }
}
async function sendPromotionUndo(rowId: string, confirmedToken?: string): Promise<void> {
  const epoch = generation;
  const t = confirmedToken ?? token();
  if (!t) return setUndo(rowId, { state: 'failed', message: 'Coach mode timed out. Nothing was changed. Enter the coach PIN and try again.' });
  setUndo(rowId, { state: 'requesting' });
  try {
    await api.requestPromotionUndo(rowId, newRequestId(), t);
    if (epoch !== generation) return;
  } catch (e) {
    if (epoch !== generation) return;
    const code = e instanceof ApiError ? e.code : '';
    const msg = (code === 'too_old' || code === 'undo_in_progress') && e instanceof ApiError ? e.message : code === 'promotion_undo_off' ? 'Undo is off on this site. Ask Gabe/Renee.' : code === 'not_found' || code === 'event_not_found' ? "Can't undo this one from here (Airtable has no recorded promotion for this class row). Ask Gabe/Renee." : code === 'not_recorded' || code === 'no_event_record' || code === 'not_ticked' ? "Airtable hasn't recorded this promotion (or it is already unticked), so nothing was changed. Ask Gabe/Renee." : "Couldn't confirm the undo. Refresh to check before trying again.";
    return setUndo(rowId, { state: 'failed', message: msg });
  }
  const since = Date.now();
  setUndo(rowId, { state: 'waiting', since });
  for (;;) {
    await new Promise((r) => setTimeout(r, CHECK_EVERY_MS));
    if (epoch !== generation) return;
    const tk = confirmedToken ?? token();
    let c = null;
    try {
      if (tk) c = await api.checkPromotionUndo(rowId, tk);
    } catch {
      c = null;
    }
    if (epoch !== generation) return;
    const out = undoOutcome(c, Date.now() - since);
    if (out.state === 'waiting') continue;
    if (out.state === 'undone') {
      setState(rowId, null);
      setUndo(rowId, { state: 'undone', dueRestored: c?.dueRestored === true });
      await loadPromotions(promotionBoard.value?.viewDate);
    } else {
      setUndo(rowId, { state: out.state === 'blocked' ? 'blocked' : 'failed', message: out.message });
    }
    return;
  }
}

export const promoConfirm = signal<{ kind: 'promotion' | 'sotm'; key: string; rowId: string | null; studentId: string; text: string } | null>(null);
/** The 10-second Undo window (one at a time). */
export const promoPending = signal<{ kind: 'promotion' | 'sotm'; key: string; rowId: string | null; studentId: string; text: string; until: number } | null>(null);
/** SOTM marks shown on screen (from the adapter). */
export const sotmMarked = signal<string[]>([]);

let pendingTimer: ReturnType<typeof setTimeout> | null = null;
const lastTap = new Map<string, number>();
let sotm: SotmAdapter = deviceSotmAdapter();

const token = () => (elevation.value && elevation.value.expiresAt > Date.now() ? elevation.value.token : null);
const month = () => (promotionBoard.value?.today ?? new Date().toISOString().slice(0, 10)).slice(0, 7);
const setState = (key: string, s: AwardState | null) => {
  const next = { ...awardStates.value };
  if (s) next[key] = s;
  else delete next[key];
  awardStates.value = next;
};
export function newRequestId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export function sotmAdapter(): SotmAdapter {
  return sotm;
}
function refreshSotm() {
  sotmMarked.value = sotm.marked(month());
}

export async function loadPromotions(date?: string): Promise<void> {
  if (promotionPractice.value) return; // Refresh and date selection are entirely local during practice.
  const epoch = generation;
  const sequence = ++loadSequence;
  const t = token();
  if (!t) {
    promotionsError.value = 'Coach mode timed out. Tap Coach Mode and enter the PIN again.';
    return;
  }
  promotionsLoading.value = true;
  promotionsError.value = null;
  try {
    let b = await api.getPromotionBoard(t, date);
    if (epoch !== generation || sequence !== loadSequence) return;
    promotionsFallback.value = false;
    if (b.promoPractice) {
      b = cleanPromotionBoard(b);
      if (!date && !b.rows.length) {
        const previous = await lastClassBoard(b, async (day) => {
          if (epoch !== generation || sequence !== loadSequence) throw new Error('superseded');
          return api.getPromotionBoard(t, day);
        });
        if (epoch !== generation || sequence !== loadSequence) return;
        if (previous) { b = previous; promotionsFallback.value = true; }
        else promotionsMode.value = 'due';
      }
    }
    if (b.viewDate) promotionsMode.value = 'today';
    promotionBoard.value = b;
    // Keep this session's ticks on screen (the server read may lag the automation).
    sotm = b.sotmWrites ? airtableSotmAdapter(b.pastSotm) : deviceSotmAdapter();
    refreshSotm();
  } catch (e) {
    if (epoch !== generation || sequence !== loadSequence) return;
    promotionsError.value = e instanceof ApiError ? (e.status === 404 ? 'Promotions are off on this site.' : e.status === 403 ? 'Coach mode timed out. Enter the coach PIN again.' : e.message) : "Couldn't load promotions. Check the connection and try again.";
  } finally {
    if (epoch === generation && sequence === loadSequence) promotionsLoading.value = false;
  }
}

/** Debounce: a second tap within DOUBLE_TAP_MS, or any tap while something is confirming / waiting / writing, is ignored. */
export function tapAllowed(key: string, now = Date.now()): boolean {
  const prev = lastTap.get(key) ?? 0;
  lastTap.set(key, now);
  if (now - prev < DOUBLE_TAP_MS) return false;
  if (promoConfirm.value || promoPending.value) return false;
  const s = awardStates.value[key];
  return !s || s.state === 'failed';
}

export function askPromotion(row: PromotionRow, text: string, now = Date.now()) {
  if (!promotionBoard.value?.writes || row.blocked !== null || row.promoted) return;
  if (promotionBoard.value?.promoPractice && !cleanPromotionBoard(promotionBoard.value).rows.some((r) => r.rowId === row.rowId)) return;
  if (!tapAllowed(row.rowId, now)) return;
  promoConfirm.value = { kind: 'promotion', key: row.rowId, rowId: row.rowId, studentId: row.studentId, text };
}
export function askSotm(studentId: string, firstName: string, now = Date.now()) {
  const key = `sotm:${studentId}`;
  if (!promotionBoard.value?.sotm || sotmMarked.value.includes(studentId)) return;
  if (!tapAllowed(key, now)) return;
  promoConfirm.value = { kind: 'sotm', key, rowId: null, studentId, text: `Student of the Month for ${firstName}?` };
}
export function cancelConfirm() {
  promoConfirm.value = null;
}
/** Yes on the confirm card -> the 10-second Undo window, then the write. */
export function confirmYes(now = Date.now()) {
  const c = promoConfirm.value;
  if (!c) return;
  promoConfirm.value = null;
  promoPending.value = { ...c, until: now + UNDO_MS };
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = setTimeout(() => void commitPending(), UNDO_MS);
}
export function undoPending() {
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = null;
  promoPending.value = null;
}

async function commitPending() {
  const p = promoPending.value;
  pendingTimer = null;
  promoPending.value = null;
  if (!p) return;
  if (p.kind === 'promotion' && p.rowId) await writePromotion(p.rowId);
  else await writeSotm(p.studentId);
}

async function writePromotion(rowId: string) {
  if (promotionPractice.value) {
    const b = promotionBoard.value!;
    const row = undoRow(b, rowId);
    if (!row || row.blocked || row.promoted) return;
    promotionBoard.value = { ...b, rows: b.rows.map((r) => r.rowId === rowId ? { ...r, promoted: true, blocked: 'already_ticked', recordedAt: new Date().toISOString() } : r) };
    setState(rowId, { state: 'confirmed' });
    return;
  }
  const epoch = generation;
  const t = token();
  if (!t) return setState(rowId, { state: 'failed', message: 'Coach mode timed out before saving. Nothing was saved. Enter the coach PIN and try again.' });
  setState(rowId, { state: 'writing' });
  try {
    await api.awardPromotion(rowId, newRequestId(), t);
    if (epoch !== generation) return;
  } catch (e) {
    if (epoch !== generation) return;
    const code = e instanceof ApiError ? e.code : '';
    const msg = code === 'promotion_to_blank' || code === 'promotion_to_na' || code === 'promotion_to_unknown' || code === 'promotion_to_many' ? 'Not nominated — ask Gabe/Renee. Nothing was saved.' : code === 'promoted_this_month' ? 'Already promoted this month. Nothing was saved.' : code === 'already_ticked' ? 'Already ticked in Airtable.' : code === 'not_present' ? 'Mark them present first. Nothing was saved.' : "Didn't save. Check the connection, then try again.";
    setState(rowId, { state: 'failed', message: msg });
    return;
  }
  setUndo(rowId, null);
  const b = promotionBoard.value;
  if (b) promotionBoard.value = { ...b, rows: b.rows.map((r) => (r.rowId === rowId ? { ...r, promoted: true, blocked: 'already_ticked', ...(b.promoPractice ? { recordedAt: new Date().toISOString() } : {}) } : r)) };
  const since = Date.now();
  setState(rowId, { state: 'checking', since });
  void pollCheck(rowId, since, epoch);
}

/** Read-back every 5 s for 60 s. Never re-sends the tick. */
async function pollCheck(rowId: string, since: number, epoch: number): Promise<void> {
  for (;;) {
    await new Promise((r) => setTimeout(r, CHECK_EVERY_MS));
    if (epoch !== generation) return;
    const t = token();
    let c = null;
    try {
      if (t) c = await api.checkPromotion(rowId, t);
    } catch {
      c = null;
    }
    if (epoch !== generation) return;
    const active = awardStates.value[rowId];
    if (active?.state !== 'checking' || active.since !== since) return;
    const out = checkOutcome(c, Date.now() - since);
    if (out.state === 'waiting') continue;
    setState(rowId, out.state === 'confirmed' ? { state: 'confirmed' } : { state: 'alert', message: out.message });
    return;
  }
}

async function writeSotm(studentId: string) {
  const epoch = generation;
  const key = `sotm:${studentId}`;
  if (sotm.kind === 'device') {
    sotm.mark(studentId, month());
    refreshSotm();
    setState(key, { state: 'confirmed' });
    return;
  }
  const t = token();
  if (!t) return setState(key, { state: 'failed', message: 'Coach mode timed out before saving. Nothing was saved.' });
  setState(key, { state: 'writing' });
  try {
    await api.awardSotm(studentId, newRequestId(), t);
    if (epoch !== generation) return;
    sotm.mark(studentId, month());
    refreshSotm();
    setState(key, { state: 'confirmed' });
  } catch {
    if (epoch !== generation) return;
    setState(key, { state: 'failed', message: "Didn't save. Check the connection, then try again." });
  }
}

/** On-device marks only: take one back. */
export function unmarkSotmOnDevice(studentId: string) {
  if (sotm.kind !== 'device' || !sotm.unmark) return;
  sotm.unmark(studentId, month());
  refreshSotm();
  setState(`sotm:${studentId}`, null);
}

export const sotmCount = computed(() => sotmMarked.value.length);

export function closePromotions() {
  if (promotionPractice.value) setPromotionPractice(false);
  promotionsOpen.value = false;
  promotionUndoPin.value = null;
  promoConfirm.value = null;
  // A pending Undo window is cancelled when the screen closes (nothing written).
  undoPending();
}
/** Tests only. */
export function resetPromotions() {
  if (promotionPractice.value) setPromotionPractice(false);
  generation++;
  promotionsFallback.value = false;
  practiceUndoPin.value = null;
  promotionUndoPin.value = null;
  undoPending();
  promotionBoard.value = null;
  awardStates.value = {};
  undoStates.value = {};
  promoConfirm.value = null;
  promotionsError.value = null;
  sotmMarked.value = [];
  lastTap.clear();
  sotm = deviceSotmAdapter();
}

// v1.10.6: dev server only (never in a production build): lets the local harness force the undo UI on for a screenshot.
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __mimaForceUndo?: (v: boolean | null) => void }).__mimaForceUndo = setUndoForced;
