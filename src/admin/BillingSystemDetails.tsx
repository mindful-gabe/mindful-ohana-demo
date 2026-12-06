import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AdminValue } from './AdminValue';
import { activeBillingMemberships, billingSystemName } from './billingSummary';
import type { AdminBilling } from './types';
import './billing-system-details.css';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const PAGE_SIZE = 25;

export function BillingSystemDetails({ billing, system }: { billing: AdminBilling; system: string }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const rows = useMemo(() => (activeBillingMemberships(billing)?.memberships ?? [])
    .filter(({ membership }) => billingSystemName(membership).toLowerCase() === system.toLowerCase())
    .sort((a, b) => a.membership.name.localeCompare(b.membership.name)), [billing, system]);

  return (
    <section class="mima-admin-panel mima-admin-billing-system-detail" aria-labelledby="admin-billing-system-title">
      <h3 id="admin-billing-system-title" tabIndex={-1} ref={heading}>{system} plans</h3>
      <p role="status">{rows.length} active {rows.length === 1 ? 'plan' : 'plans'}</p>
      <ul>
        {rows.slice(0, limit).map(({ membership, studentNames, classNames }) => (
          <li key={membership.id}>
            <strong>{membership.name}</strong>
            <dl>
              <dt>Students</dt><dd>{[...studentNames.values()].sort().join(', ')}</dd>
              <dt>Monthly rate</dt><dd>
                <AdminValue value={membership.monthlyRate !== null && Number.isFinite(membership.monthlyRate)
                  ? dollars.format(membership.monthlyRate) : null} />
              </dd>
              <dt>Covered classes</dt><dd>{[...classNames].sort().join(', ') || 'No linked classes'}</dd>
            </dl>
          </li>
        ))}
      </ul>
      {rows.length > limit && <button type="button" onClick={() => setLimit((value) => value + PAGE_SIZE)}>Show more plans</button>}
    </section>
  );
}
