// v1.7.7 (Gabe, 16 Nov 2026): in Coach mode every roster card (students and staff) shows both 60-day
// rates, "this class / all classes". One read-only coach-session request per class and date
// (GET /api/rates); nothing is written. Outside Coach mode nothing is fetched or shown.
import { effect, signal } from '@preact/signals';
import { api, type CardRatePair, type CardRates, type ClassRatesResponse } from '../api';
import { markOf, type MarkableRow } from '../domain/attendanceMark';
import { isOnline } from '../sync/syncEngine';
import { activeClass, activeRows, elevation, selectedDate } from './store';
import { offlineCoachPending } from './offlineCoach';
import { rosterMode } from './rosterMode';

export const CARD_RATES_TTL_MS = 5 * 60_000;

type Entry = { at: number; rates: ClassRatesResponse['rates'] };
const cache = new Map<string, Entry>();
/** Rates for the class and date on screen (key = date:classId), or null while loading / unavailable. */
export const cardRates = signal<{ key: string; rates: ClassRatesResponse['rates'] } | null>(null);

export const ratesKey = (date: string, classId: string) => `${date}:${classId}`;

/** Fetch (or reuse, for 5 minutes) the rates for one class and date. Errors leave the cards showing "—". */
export async function loadCardRates(date: string, classId: string, now = Date.now(), opts: { force?: boolean } = {}): Promise<void> {
  const key = ratesKey(date, classId);
  const hit = cache.get(key);
  if (!opts.force && hit && now - hit.at < CARD_RATES_TTL_MS) {
    cardRates.value = { key, rates: hit.rates };
    return;
  }
  const token = elevation.value?.token;
  if (!isOnline.value || offlineCoachPending.value || !token) return;
  try {
    const out = await api.getClassRates(date, classId, token);
    cache.set(key, { at: now, rates: out.rates });
    if (rosterMode.value === 'coach' && ratesKey(selectedDate.value, activeClass.value?.id ?? '') === key) cardRates.value = { key, rates: out.rates };
  } catch {
    // Not loaded: the cards show "—" (never a made-up number).
  }
}

export function resetCardRates() {
  cache.clear();
  cardRates.value = null;
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
}

/**
 * v1.10.9 (Gabe t261u, 18 Nov 2026): after a mark changes, re-read the class's rates once the taps settle,
 * so the numbers also match Airtable (the card already shows the right % from byMark at once).
 */
export const CARD_RATES_REFRESH_MS = 6_000;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
export function scheduleCardRatesRefresh(date: string, classId: string, ms = CARD_RATES_REFRESH_MS) {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void loadCardRates(date, classId, Date.now(), { force: true });
  }, ms);
}

/** The pair to show for a card's current mark: the proxy's byMark entry when it sent one, else the plain pair. */
export function pickCardRates(r: CardRates | null | undefined, row: MarkableRow): CardRatePair | null {
  if (!r) return null;
  const m = r.byMark?.[markOf(row)];
  return m ?? { thisClass: r.thisClass, allClasses: r.allClasses };
}

let stop: (() => void) | null = null;
/** Started with the roster modes: loads the rates whenever Coach mode is on for a class and date. */
export function startCardRates() {
  stop?.();
  stop = effect(() => {
    const mode = rosterMode.value;
    const cls = activeClass.value;
    const date = selectedDate.value;
    if (mode !== 'coach' || !cls) {
      cardRates.value = null;
      return;
    }
    const key = ratesKey(date, cls.id);
    if (cardRates.peek()?.key !== key) cardRates.value = null;
    void loadCardRates(date, cls.id);
  });
  // v1.10.9: a mark change on the class on screen -> one quiet re-read a few seconds after the last tap.
  let lastSig: string | null = null;
  const stopMarks = effect(() => {
    const mode = rosterMode.value;
    const cls = activeClass.value;
    const date = selectedDate.value;
    const sig = `${date}:${cls?.id ?? ''}|${activeRows.value.map((r) => `${r.id}=${markOf(r)}`).join(',')}`;
    const prev = lastSig;
    lastSig = sig;
    if (mode !== 'coach' || !cls || prev === null) return;
    if (prev.split('|')[0] !== sig.split('|')[0]) return;
    if (prev !== sig) scheduleCardRatesRefresh(date, cls.id);
  });
  const stopRates = stop;
  stop = () => {
    stopRates?.();
    stopMarks();
  };
}

/**
 * The rates for one card, only in Coach mode on the class on screen. null = not shown ("—").
 * v1.10.9: pass the row (with this iPad's pending mark) to get the % for the mark on screen right now.
 */
export function cardRatesFor(rowId: string, date: string, classId: string, row?: MarkableRow): CardRatePair | null {
  const c = cardRates.value;
  if (!c || c.key !== ratesKey(date, classId)) return null;
  const r = c.rates[rowId] ?? null;
  return row ? pickCardRates(r, row) : r;
}
