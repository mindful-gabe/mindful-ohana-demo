import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { AdminLoading, AdminReadError } from './AdminReadState';
import type { AdminRateCardResult } from './rateCardTypes';
import { useAdminResource } from './useAdminResource';
import './rate-card.css';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function RateCard({ session, onUnauthorized }: { session: AdminSession; onUnauthorized: () => void }) {
  const [revision, setRevision] = useState(0);
  const { data, failed, errorStatus } = useAdminResource<AdminRateCardResult>('rate-card', session, revision, onUnauthorized, true);
  const refresh = () => setRevision((current) => current + 1);
  return (
    <section aria-labelledby="admin-rate-card">
      <div class="mima-admin-section-heading">
        <h2 id="admin-rate-card">Rate Card</h2>
        <button type="button" onClick={refresh}>Refresh</button>
      </div>
      {failed && (errorStatus === 404
        ? <p class="mima-admin-empty" role="status">Rate Card is unavailable in this Airtable base.</p>
        : <AdminReadError label="rate card" status={errorStatus} onRetry={refresh} />)}
      {data ? <>
        <div class="mima-admin-panel mima-admin-sibling-rate">
          <strong>Sibling discount</strong> <span class="mima-admin-chip">{data.siblingDiscountPercent}%</span>
          <p>Airtable billing discount label.</p>
        </div>
        {data.plans.length ? <div class="mima-admin-rate-plans">
          {data.plans.map((plan) => <article key={plan.id} class="mima-admin-panel mima-admin-rate-plan" aria-label={plan.name}>
            <h3>{plan.name}</h3>
            <p>{plan.program} · {plan.classesPerWeek === null ? 'Frequency not recorded' : `${plan.classesPerWeek} per week`}</p>
            <dl>
              <dt>Monthly list rate</dt><dd>{plan.monthlyRate === null ? 'Not recorded' : usd.format(plan.monthlyRate)}</dd>
              {plan.legacyRate !== null && <><dt>Legacy rate</dt><dd>{usd.format(plan.legacyRate)}</dd></>}
            </dl>
            <span class="mima-admin-chip">{plan.status}</span>
          </article>)}
        </div> : <p class="mima-admin-empty" role="status">No rate plans are recorded.</p>}
      </> : !failed && <AdminLoading label="rate card" />}
    </section>
  );
}
