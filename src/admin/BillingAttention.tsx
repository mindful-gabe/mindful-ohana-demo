import { useMemo, useState } from 'preact/hooks';
import { activeBillingMemberships } from './billingSummary';
import type { AdminBilling } from './types';
import './billing-attention.css';

type MembershipGroup = NonNullable<ReturnType<typeof activeBillingMemberships>>['memberships'][number];
const PAGE_SIZE = 25;

export function BillingAttention({ billing }: { billing: AdminBilling }) {
  const active = useMemo(() => activeBillingMemberships(billing), [billing]);
  if (!active?.memberships.length) return null;
  const uncovered = active.memberships.filter(({ classNames }) => !classNames.size);
  const missingRate = active.memberships.filter(({ membership }) =>
    membership.monthlyRate === null || !Number.isFinite(membership.monthlyRate));
  return (
    <details class="mima-admin-panel mima-admin-billing-attention">
      <summary>Review billing gaps</summary>
      <div class="mima-admin-billing-attention-groups">
        <BillingGap label="No covered enrollment" rows={uncovered} empty="Every active plan has coverage." />
        <BillingGap label="Missing monthly rate" rows={missingRate} empty="Every active plan has a recorded rate." />
      </div>
    </details>
  );
}

function BillingGap({ label, rows, empty }: { label: string; rows: MembershipGroup[]; empty: string }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  return (
    <section aria-label={label}>
      <h3>{label} <span class="mima-admin-chip">{rows.length}</span></h3>
      {rows.length ? (
        <ul>
          {rows.slice(0, limit).map(({ membership, studentNames }) => (
            <li key={membership.id}>
              <strong>{membership.name}</strong>
              <span>{[...studentNames.values()].sort().join(', ')}</span>
              <small>{membership.billingSystem?.trim() || 'Billing system not recorded'}</small>
            </li>
          ))}
        </ul>
      ) : <p class="mima-admin-empty">{empty}</p>}
      {rows.length > limit && <button type="button" onClick={() => setLimit((value) => value + PAGE_SIZE)}
        aria-label={`Show more: ${label.toLowerCase()}`}>Show more</button>}
    </section>
  );
}
