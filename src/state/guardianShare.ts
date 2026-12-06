import { computed } from '@preact/signals';
import { officeStatus } from './office';
import type { ContactShareCommand } from '../api/contactShare';

// Server flag MIMA_CONTACT_SHARE (TEST on by default; LIVE only with =1, v1.14.71). No status or missing flag = hidden.
export const guardianShareOn = computed(() => officeStatus.value?.contactShare === true);

/** Project the ID-only draft; extra properties (including student contacts) never survive. */
export function guardianShareCommand(input: ContactShareCommand): ContactShareCommand {
  const ids = (values: string[]) => [...new Set(values)].sort();
  if (!input.selectedGuardianIds.length || !input.friendStudentIds.length || input.friendStudentIds.length > 5
    || input.friendStudentIds.includes(input.requesterStudentId)) throw new Error('Choose guardians and one to five friends.');
  return { requestId: input.requestId, requesterStudentId: input.requesterStudentId,
    friendStudentIds: ids(input.friendStudentIds), selectedGuardianIds: ids(input.selectedGuardianIds) };
}
