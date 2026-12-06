// Contractor app part 4 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): a coach's own upcoming classes & profile.
// Own data only (personal coach passcode). Strictly read-only: never writes Airtable or sends anything.
import { signal } from '@preact/signals';
import { api, ApiError, NetworkError, type ContractorClasses } from '../api';
import { requirePersonalCoach } from './personal';

export const contractorClasses = signal<ContractorClasses | null>(null);
export const contractorClassesBusy = signal(false);
export const contractorClassesError = signal<string | null>(null);
/** Optional YYYY-MM-DD prefill when a coach taps "Note time off" from a class day in My classes. */
export const timeOffDraftDate = signal<string | null>(null);

const msg = (e: unknown, fallback: string) =>
  e instanceof NetworkError
    ? "Couldn't reach the server. Check the wifi and try again."
    : e instanceof ApiError && e.message
      ? e.message
      : fallback;

export async function loadContractorClasses(): Promise<void> {
  const me = await requirePersonalCoach('to see your upcoming classes');
  if (!me) return;
  contractorClassesBusy.value = true;
  contractorClassesError.value = null;
  try {
    contractorClasses.value = await api.getContractorClasses(me.token);
  } catch (e) {
    contractorClassesError.value = msg(e, "Couldn't load your upcoming classes.");
  } finally {
    contractorClassesBusy.value = false;
  }
}

export function resetContractorClasses() {
  contractorClasses.value = null;
  contractorClassesBusy.value = false;
  contractorClassesError.value = null;
  timeOffDraftDate.value = null;
}
