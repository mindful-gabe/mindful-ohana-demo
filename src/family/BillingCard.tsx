// Mindful Ohana (v1.14.116, FAMILY_FLAG_SHOW_BILLING: TEST on, LIVE off): "Membership & billing" on the Family tab. READ ONLY: the
// memberships the signed-in guardian pays for (status, monthly rate, discounts / scholarship, next charge, last paid). Nothing here
// changes billing, charges or messages anyone; changes go through Renee.
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError, type FamilyBilling } from './api';
import { prettyDate } from './domain';
import { config } from './store';

const usd = (c: number) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;
const statusClass = (s: string) => (/active/i.test(s) ? 'f-pill--green' : /cancel|end|inactive|stop/i.test(s) ? '' : 'f-pill--amber');

export function BillingCard() {
  const on = !!config.value?.flags.showBilling;
  const [data, setData] = useState<FamilyBilling | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const aliveRef = useRef(true);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .billing()
      .then((d) => {
        if (!aliveRef.current) return;
        setData(d);
        setLoading(false);
      })
      .catch((e) => {
        if (!aliveRef.current) return;
        setError(e instanceof ApiError ? e.message : "Couldn't load your billing summary right now.");
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    if (!on) {
      setData(null);
      setError(null);
      setLoading(false);
      return () => {
        aliveRef.current = false;
      };
    }
    load();
    return () => {
      aliveRef.current = false;
    };
  }, [on, load]);

  if (!on) return null;
  const admin = config.value?.studio.adminName ?? 'Renee';
  return (
    <section class="f-card f-bill" aria-labelledby="f-bill-h" data-testid="billing-card">
      <h2 id="f-bill-h">Membership &amp; billing</h2>
      {loading && !data && (
        <p class="f-fine" role="status" data-testid="billing-loading">
          Loading your membership summary…
        </p>
      )}
      {error && (
        <div class="f-bill__error" role="alert" data-testid="billing-error">
          <p class="f-muted">{error}</p>
          <button type="button" class="f-btn f-btn--soft f-btn--small" data-testid="billing-retry" onClick={load}>
            Try again
          </button>
        </div>
      )}
      {!loading && !error && data && !data.available && (
        <p class="f-muted" data-testid="billing-unavailable">
          Billing details aren't available in the app yet. Ask {admin} if you have a question.
        </p>
      )}
      {!loading && !error && data?.available && data.memberships.length === 0 && (
        <p class="f-muted" data-testid="billing-empty">
          No membership is billed to you. If another family member pays, they will see it here.
        </p>
      )}
      {!loading &&
        !error &&
        data?.available &&
        data.memberships.map((mb, i) => (
          <div class="f-bill__item" key={i} data-testid="billing-membership">
            <div class="f-bill__top">
              <strong>
                {mb.kids.length ? mb.kids.join(' & ') : 'Membership'}
                {mb.plan ? ` · ${mb.plan}` : ''}
              </strong>
              <span class={`f-pill ${statusClass(mb.status)}`.trim()}>{mb.status}</span>
            </div>
            {mb.classes.length > 0 && <p class="f-fine">{mb.classes.join(' · ')}</p>}
            <dl class="f-bill__facts">
              {mb.monthlyCents != null && (
                <>
                  <dt>Monthly</dt>
                  <dd>{usd(mb.monthlyCents)}</dd>
                </>
              )}
              {(mb.discounts.length > 0 || mb.scholarshipPercent) && (
                <>
                  <dt>Discount</dt>
                  <dd>{[...mb.discounts, ...(mb.scholarshipPercent ? [`${mb.scholarshipPercent}% scholarship`] : [])].join(', ')}</dd>
                </>
              )}
              {mb.nextCharge && (
                <>
                  <dt>Next charge</dt>
                  <dd>
                    {prettyDate(mb.nextCharge.date, { weekday: false })}
                    {mb.nextCharge.cents != null ? ` · ${usd(mb.nextCharge.cents)}` : ''}
                  </dd>
                </>
              )}
              {mb.lastPaid && (
                <>
                  <dt>Last paid</dt>
                  <dd>{prettyDate(mb.lastPaid, { weekday: false })}</dd>
                </>
              )}
              {mb.startDate && (
                <>
                  <dt>Since</dt>
                  <dd>{prettyDate(mb.startDate, { weekday: false })}</dd>
                </>
              )}
              {mb.endDate && (
                <>
                  <dt>Ends</dt>
                  <dd>{prettyDate(mb.endDate, { weekday: false })}</dd>
                </>
              )}
              {mb.paidVia && (
                <>
                  <dt>Billed through</dt>
                  <dd>{mb.paidVia}</dd>
                </>
              )}
            </dl>
          </div>
        ))}
      {data?.sample && data.memberships.length > 0 && <p class="f-fine">Sample data (test site).</p>}
      {!error && (
        <p class="f-fine">
          Read only. To change a membership, a card or a pause, ask {admin}; nothing here charges or changes your billing.
        </p>
      )}
    </section>
  );
}
