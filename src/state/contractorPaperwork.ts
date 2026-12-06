// v1.14.121 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): the contractor's own paperwork checklist (Contractor Welcome Kit).
// Ticks only: done / not done + date. No documents, tax numbers or bank details are ever typed, stored or sent.
import { signal } from '@preact/signals';
import { api, ApiError, NetworkError, type ContractorPaperwork, type TimeOffNote } from '../api';
import { contractorClasses } from './contractorClasses';
import { requirePersonalCoach } from './personal';

export const paperwork = signal<ContractorPaperwork | null>(null);
export const paperworkBusy = signal<string | null>(null);
export const paperworkError = signal<string | null>(null);

const msg = (e: unknown, fallback: string) => (e instanceof NetworkError ? "Couldn't reach the server. Check the wifi and try again." : e instanceof ApiError && e.message ? e.message : fallback);

export async function loadPaperwork(): Promise<void> {
  const me = await requirePersonalCoach('to see your paperwork');
  if (!me) return;
  paperworkError.value = null;
  try {
    paperwork.value = await api.getContractorPaperwork(me.token);
  } catch (e) {
    paperworkError.value = msg(e, "Couldn't load your paperwork list.");
  }
}

export async function markPaperwork(item: string, done: boolean): Promise<void> {
  const me = await requirePersonalCoach('to update your paperwork');
  if (!me) return;
  paperworkBusy.value = item;
  paperworkError.value = null;
  try {
    paperwork.value = await api.markContractorPaperwork({ item, done }, me.token);
  } catch (e) {
    paperworkError.value = msg(e, "Couldn't save that. Try again.");
  } finally {
    paperworkBusy.value = null;
  }
}

export function resetPaperwork() {
  timeOff.value = null;
  timeOffError.value = null;
  paperwork.value = null;
  paperworkBusy.value = null;
  paperworkError.value = null;
}

// v1.14.126 (MIMA_CONTRACTOR_APP): the contractor's own time-off notes (a written note for Gabe; nothing is sent or approved here).
export const timeOff = signal<TimeOffNote[] | null>(null);
export const timeOffBusy = signal(false);
export const timeOffError = signal<string | null>(null);

export async function loadTimeOff(): Promise<void> {
  const me = await requirePersonalCoach('to see your time off');
  if (!me) return;
  timeOffError.value = null;
  try {
    timeOff.value = (await api.getTimeOff(me.token)).items;
  } catch (e) {
    timeOffError.value = msg(e, "Couldn't load your time off.");
  }
}

export async function writeTimeOff(input: { from: string; to: string; note?: string } | { id: string; withdraw: true }): Promise<boolean> {
  const me = await requirePersonalCoach('to save your time off');
  if (!me) return false;
  timeOffBusy.value = true;
  timeOffError.value = null;
  try {
    timeOff.value = (await api.writeTimeOff(input, me.token)).items;
    // Refresh My classes next time it opens so newly saved/withdrawn time off reflects on upcoming class days.
    contractorClasses.value = null;
    return true;
  } catch (e) {
    timeOffError.value = msg(e, "Couldn't save that. Try again.");
    return false;
  } finally {
    timeOffBusy.value = false;
  }
}
