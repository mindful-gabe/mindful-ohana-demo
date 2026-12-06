import type { ContactShareRequest } from '../src/api/contactShare';
import type { ContactShareGuardian } from './contactShare.mjs';
export type GuardianApproval = { guardianId: string; status: 'pending' | 'approved' | 'declined' };
export type GuardianReleaseReason = 'expired' | 'unknown-guardian' | 'opted-out' | 'declined' | 'missing-approval' | 'no-phone' | 'bad-phone' | 'incomplete-contact' | 'unselected-recipient';
export interface GuardianRelease {
  guardianApprovals: GuardianApproval[];
  deliveries: { phone: string; recipientGuardianIds: string[]; studentIds: string[];
    contacts: { guardianId: string; name: string; phone: string; email: string }[] }[];
  exclusions: { guardianId: string; reason: GuardianReleaseReason }[];
}
export function guardianApprovalState(selectedGuardianIds: readonly string[], approvals: readonly GuardianApproval[]): GuardianApproval[];
export function computeGuardianRelease(input: {
  request: ContactShareRequest; offeringGuardians: readonly ContactShareGuardian[];
  recipients: readonly (ContactShareGuardian & { studentId: string })[]; now: number;
}): GuardianRelease;
