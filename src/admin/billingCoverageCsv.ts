import { toCsv } from '../domain/officePrint';
import { activeBillingMemberships } from './billingSummary';
import type { AdminBilling } from './types';

export function billingCoverageCsv(billing: AdminBilling): string | null {
  const active = activeBillingMemberships(billing);
  if (!active?.memberships.length) return null;

  return toCsv([
    ['Membership', 'Students', 'Billing system', 'Monthly rate', 'Covered classes', 'Coverage missing'],
    ...active.memberships.map(({ membership, studentNames, classNames }) => [
      membership.name,
      [...studentNames.values()].sort().join('; '),
      membership.billingSystem?.trim() || 'Not recorded',
      membership.monthlyRate !== null && Number.isFinite(membership.monthlyRate) ? membership.monthlyRate.toFixed(2) : '',
      [...classNames].sort().join('; '),
      classNames.size ? 'No' : 'Yes',
    ]),
  ]);
}
