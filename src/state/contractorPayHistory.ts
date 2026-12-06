// Contractor app part 3 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): read-only pay history across past months & weeks.
// Own data only (personal coach passcode). Never writes, pays, exports or sends anything.
import { signal } from '@preact/signals';
import { api, ApiError, NetworkError, type ContractorPayHistory } from '../api';
import { requirePersonalCoach } from './personal';

export const payHistory = signal<ContractorPayHistory | null>(null);
export const payHistoryBusy = signal(false);
export const payHistoryError = signal<string | null>(null);
export const payHistoryYear = signal<number | null>(null);

const msg = (e: unknown, fallback: string) =>
  e instanceof NetworkError
    ? "Couldn't reach the server. Check the wifi and try again."
    : e instanceof ApiError && e.message
      ? e.message
      : fallback;

export async function loadPayHistory(year: number | null = payHistoryYear.value): Promise<void> {
  const me = await requirePersonalCoach('to see your pay history');
  if (!me) return;
  payHistoryYear.value = year;
  payHistoryBusy.value = true;
  payHistoryError.value = null;
  try {
    payHistory.value = await api.getContractorPayHistory(year, me.token);
  } catch (e) {
    payHistoryError.value = msg(e, "Couldn't load your pay history.");
  } finally {
    payHistoryBusy.value = false;
  }
}

export function resetPayHistory() {
  payHistory.value = null;
  payHistoryBusy.value = false;
  payHistoryError.value = null;
  payHistoryYear.value = null;
}
