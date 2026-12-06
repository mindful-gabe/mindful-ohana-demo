// Job P: pure release rule. Inputs come from trusted readers, never browser contacts/approvals.
import { normalizePhone, dedupe } from '../src/shared/contactPrimitives.mjs';

/** Every selected identity gets its own state; absent or ambiguous evidence remains pending. */
export function guardianApprovalState(selectedGuardianIds, approvals) {
  return dedupe(selectedGuardianIds).map((guardianId) => {
    const records = approvals.filter((a) => a.guardianId === guardianId);
    return { guardianId, status: records.length === 1 && ['approved', 'declined'].includes(records[0].status)
      ? records[0].status : 'pending' };
  });
}

/** Returns data only, never sends, queues, stores, or accepts student contact fields. */
export function computeGuardianRelease({ request, offeringGuardians, recipients, now }) {
  const exclusions = [];
  const contacts = [];
  const states = guardianApprovalState(request.selectedGuardianIds, request.guardianApprovals ?? []);
  const expired = request.status === 'expired' || !Number.isFinite(now) || !Number.isFinite(Date.parse(request.expiresAt)) || now >= Date.parse(request.expiresAt);
  const optedOutPhones = new Set([...offeringGuardians, ...recipients].filter((g) => g.optedOut)
    .map((g) => normalizePhone(g.phone).phone).filter(Boolean));
  for (const state of states) {
    const matches = offeringGuardians.filter((g) => g.guardianId === state.guardianId);
    const guardian = matches.length === 1 ? matches[0] : null;
    const phone = normalizePhone(guardian?.phone, guardian?.email);
    const reason = expired ? 'expired' : !guardian ? 'unknown-guardian'
      : guardian.optedOut || optedOutPhones.has(phone.phone) ? 'opted-out'
      : state.status === 'declined' ? 'declined' : state.status !== 'approved' ? 'missing-approval'
      : phone.status === 'No Number' ? 'no-phone' : phone.status !== 'Valid' ? 'bad-phone'
      : !guardian.name?.trim() || !phone.email ? 'incomplete-contact' : null;
    if (reason) { exclusions.push({ guardianId: state.guardianId, reason }); continue; }
    // Project fields explicitly: no spread of a guardian or student input into releasable data.
    contacts.push({ guardianId: guardian.guardianId, name: guardian.name.trim(), phone: phone.phone, email: phone.email });
  }
  const deliveries = new Map();
  for (const recipient of recipients) {
    const phone = normalizePhone(recipient.phone);
    const reason = !request.friendStudentIds.includes(recipient.studentId) || recipient.studentId === request.requesterStudentId
      ? 'unselected-recipient' : recipient.optedOut || optedOutPhones.has(phone.phone) ? 'opted-out'
      : phone.status === 'No Number' ? 'no-phone' : phone.status !== 'Valid' ? 'bad-phone' : null;
    if (reason) { exclusions.push({ guardianId: recipient.guardianId, reason }); continue; }
    if (!contacts.length) continue;
    let delivery = deliveries.get(phone.phone);
    if (!delivery) {
      delivery = { phone: phone.phone, recipientGuardianIds: [], studentIds: [], contacts: contacts.map((c) => ({ ...c })) };
      deliveries.set(phone.phone, delivery);
    }
    delivery.recipientGuardianIds = dedupe([...delivery.recipientGuardianIds, recipient.guardianId]).sort();
    delivery.studentIds = dedupe([...delivery.studentIds, recipient.studentId]).sort();
  }
  return { guardianApprovals: states, deliveries: [...deliveries.values()].sort((a, b) => a.phone.localeCompare(b.phone)), exclusions };
}
