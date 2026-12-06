// v1.12.4 (Gabe t274u): consent texts waiting for a reply, and replies a person must look at. Opened from Purchase >
// "Charge replies". While open it asks the server to read new replies from Quo (read only) every 45 s. A clear YES moves
// the sale to Spark Bot's billing queue ("Consented — awaiting Spark charge"); anything unclear says "Needs a person"
// and a coach / Renee decides it with their personal PIN after reading the reply. Nothing here charges anyone.
// v1.14.16 (Gabe t372u): a YES first texts Gabe; only his "YES <code>" sends it to Spark. Any other reply from him holds it.
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, type SaleRecord } from '../api';
import { usd } from '../domain/purchaseCatalog';
import { requirePersonalCoach } from '../state/personal';
import { requestPin, showToast } from '../state/store';

const BADGE: Record<string, [string, string]> = {
  pending: ['Pending reply', 'pending'],
  yes: ['Consented — awaiting Spark charge', 'yes'],
  no: ['Declined', 'no'],
  expired: ['Expired (no reply in 3 days)', 'expired'],
  'needs-review': ['Needs a person', 'review'],
};

const BILLING_BADGE: Record<string, [string, string]> = {
  'awaiting-owner-approval': ["Consented — waiting for Gabe's OK by text", 'pending'],
  'held-needs-person': ['Held — needs a person', 'review'],
  'awaiting-spark-charge': ['Gabe approved — awaiting Spark charge', 'yes'],
  charged: ['Charged · receipt texted', 'yes'],
};

export function ConsentBadge({ sale }: { sale: SaleRecord }) {
  if (sale.method !== 'charge') return null;
  const [label, cls] = (sale.consent.status === 'yes' && BILLING_BADGE[sale.billing]) || BADGE[sale.consent.status] || ['—', 'pending'];
  return <span class={`consent-badge consent-badge--${cls}`}>{label}</span>;
}

export function SalesConsentList() {
  const [sales, setSales] = useState<SaleRecord[] | null>(null);
  const [done, setDone] = useState<SaleRecord[]>([]);
  const [quo, setQuo] = useState<string>('');
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = async (poll: boolean) => {
    const s = await requestPin('coach', 'Purchases need the coach PIN.');
    if (!s) return;
    try {
      if (poll) {
        const r = await api.checkConsents(s.token);
        setQuo(r.quo);
        if (r.sales.length) setDone((d) => [...r.sales.filter((x) => x.consent.status !== 'needs-review'), ...d.filter((x) => !r.sales.some((y) => y.id === x.id))].slice(0, 20));
      }
      setSales(await api.getOpenSales(s.token));
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 429)) showToast(e instanceof ApiError && e.message ? e.message : 'Could not check replies.', 'error');
      setSales((x) => x ?? []);
    }
  };
  useEffect(() => {
    void refresh(true);
    const t = setInterval(() => void refresh(true), 45_000);
    return () => clearInterval(t);
  }, []);

  const decide = async (sale: SaleRecord, decision: 'yes' | 'no' | 'expired') => {
    const me = await requirePersonalCoach('to decide this reply');
    const s = await requestPin('coach', 'Purchases need the coach PIN.');
    if (!me || !s) return;
    setBusy(sale.id);
    try {
      const r = await api.resolveConsent(sale.id, decision, s.token, me.token);
      setDone((d) => [r.sale, ...d.filter((x) => x.id !== sale.id)].slice(0, 20));
      showToast(decision === 'yes' ? 'Saved. Gabe gets a text to approve the charge. Nothing was charged.' : 'Saved.');
      await refresh(false);
    } catch (e) {
      showToast(e instanceof ApiError && e.message ? e.message : 'Could not save that.', 'error');
    } finally {
      setBusy(null);
    }
  };
  const simulate = async (sale: SaleRecord, reply: string) => {
    const s = await requestPin('coach', 'Purchases need the coach PIN.');
    if (!s) return;
    try {
      const r = await api.simulateConsent(sale.id, reply, s.token);
      if (r.sale.consent.status !== 'needs-review') setDone((d) => [r.sale, ...d.filter((x) => x.id !== sale.id)].slice(0, 20));
      await refresh(false);
    } catch (e) {
      showToast(e instanceof ApiError && e.message ? e.message : 'Could not pretend a reply.', 'error');
    }
  };

  const simulateOwner = async (yes: boolean) => {
    const s = await requestPin('coach', 'Purchases need the coach PIN.');
    if (!s) return;
    try {
      const code = (sales ?? []).find((x) => x.ownerApproval?.status === 'waiting')?.ownerApproval?.code ?? '';
      const r = await api.simulateOwnerReply(yes ? `YES ${code}` : 'Hold on, let me check', s.token);
      setDone((d) => [...r.sales, ...d.filter((x) => !r.sales.some((y) => y.id === x.id))].slice(0, 20));
      await refresh(false);
    } catch (e) {
      showToast(e instanceof ApiError && e.message ? e.message : "Could not pretend Gabe's reply.", 'error');
    }
  };
  const waitingForGabe = (sale: SaleRecord) => sale.consent.status === 'yes' && sale.ownerApproval?.status === 'waiting';

  const row = (sale: SaleRecord, open: boolean) => (
    <div key={sale.id} class="consent-row">
      <div class="consent-row__top">
        <b>
          {sale.studentName} · {sale.item} · {usd(sale.totalCents)}
        </b>
        <ConsentBadge sale={sale} />
      </div>
      <span class="checkout__who">
        To {sale.payerName || 'guardian'} (…{sale.payerPhoneLast4}) · by {sale.byLabel} · {new Date(sale.at).toLocaleString('en-US', { timeZone: 'Pacific/Honolulu', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
      </span>
      {sale.consent.replyText && <span class="consent-row__reply">Reply: “{sale.consent.replyText}”</span>}
      {sale.ownerApproval?.status === 'to-send' && sale.ownerApproval.lastError && <span class="consent-row__reply">Gabe's approval text has not gone out yet ({sale.ownerApproval.lastError}); it is tried again on the next check.</span>}
      {sale.test && waitingForGabe(sale) && (
        <div class="chips">
          <button type="button" class="msg-btn msg-btn--ghost" onClick={() => void simulateOwner(true)}>
            TEST: pretend Gabe replied “YES {sale.ownerApproval?.code}”
          </button>
          <button type="button" class="msg-btn msg-btn--ghost" onClick={() => void simulateOwner(false)}>
            TEST: pretend Gabe held it
          </button>
        </div>
      )}
      {open && (sale.consent.status === 'pending' || sale.consent.status === 'needs-review') && (
        <div class="chips">
          <button type="button" class="msg-btn" disabled={busy === sale.id} onClick={() => void decide(sale, 'yes')}>
            They said yes
          </button>
          <button type="button" class="msg-btn" disabled={busy === sale.id} onClick={() => void decide(sale, 'no')}>
            They said no
          </button>
          <button type="button" class="msg-btn msg-btn--ghost" disabled={busy === sale.id} onClick={() => void decide(sale, 'expired')}>
            Drop it
          </button>
          {sale.test && sale.consent.status === 'pending' && (
            <>
              <button type="button" class="msg-btn msg-btn--ghost" onClick={() => void simulate(sale, 'Yes')}>
                TEST: pretend “Yes”
              </button>
              <button type="button" class="msg-btn msg-btn--ghost" onClick={() => void simulate(sale, 'Can I pay Friday?')}>
                TEST: pretend unclear reply
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div class="store__items consent-list">
      <div class="section-label">Charge replies</div>
      <div class="checkout__who">
        Replies are read from the studio Quo line while this is open. A clear YES texts Gabe the details; only his reply “YES + code” sends it to Spark Bot to charge. The app never charges.
        {quo === 'no_key' ? ' (TEST: no Quo key, use the TEST buttons.)' : quo === 'failed' ? ' Quo could not be reached; try again.' : ''}
      </div>
      {sales === null ? <span>Checking…</span> : sales.length === 0 ? <span>No consent texts waiting.</span> : sales.map((s) => row(s, true))}
      {done.length > 0 && (
        <>
          <div class="section-label">Just decided</div>
          {done.map((s) => row(s, false))}
        </>
      )}
      <div class="msg-card__actions">
        <button type="button" class="msg-btn" onClick={() => void refresh(true)}>
          Check for replies now
        </button>
      </div>
    </div>
  );
}
