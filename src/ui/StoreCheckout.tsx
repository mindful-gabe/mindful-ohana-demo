// v1.12.4 (Gabe t274u / t275u, 18 Nov 2026 7:02–7:04 PM HST): the iPad RECORDS a sale; it never charges anyone.
// Checkout after picking an item: discount, total, then how the family pays:
//   Already paid  — cash / check / card in person / other. Recorded only.
//   Venmo         — recorded as "paying by Venmo".
//   Charge via Spark — the coach picks a guardian, edits the consent text (Gabe's wording by default) and sends it from the
//                   studio Quo line with their personal PIN. A clear YES puts the sale in Spark Bot's billing queue, where
//                   Gabe approves the actual charge. Anything unclear goes to a person. No Square calls from the app.
// A CONFIRM screen comes before anything is recorded or sent. LIVE stays off until Gabe turns it on (MIMA_PURCHASES).
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, NetworkError, type GuardianContact, type PaidKind, type SaleMethod, type SaleRecord, type StoreConfig } from '../api';
import { NO_PRICE_EXPLAINER, PRICE_LIST_LABEL, priceOf, usd, type PurchaseItem } from '../domain/purchaseCatalog';
import { PRICE_LIST } from '../config/priceList';
import { formatMonthDay } from '../domain/dates';
import { studio } from '../config/studio';
import { randomId } from '../lib/sha256';
import { requirePersonalCoach } from '../state/personal';
import { requestPin, showToast } from '../state/store';
import { ConsentBadge } from './SalesConsentList';

export interface CheckoutJob {
  studentName: string;
  studentId?: string | null;
  rowId?: string | null;
  classLabel?: string;
  date?: string;
  /** v1.14.70: the store opens on this category (chosen in the star menu). */
  category?: string;
}

const PAID_KINDS: [PaidKind, string][] = [
  ['cash', 'Cash'],
  ['check', 'Check'],
  ['card-in-person', 'Card in person'],
  ['other', 'Other'],
];
export const METHOD_LABEL: Record<SaleMethod, string> = { paid: 'Already paid', venmo: 'Venmo', charge: 'Charge via Spark (consent text)' };
const first = (s: string) => s.trim().split(/\s+/)[0] || '';

export function StoreCheckout({ job, item, prices, priceList = false, onBack, onDone }: { job: CheckoutJob; item: PurchaseItem; prices: Record<string, number>; priceList?: boolean; onBack: () => void; onDone: () => void }) {
  // v1.14.112: a live Square price, the item's studio price, or (MIMA_PRICE_LIST) the studio price list, labelled "price list"
  const priced = priceOf(item, prices, priceList);
  const list = priced?.cents ?? null;
  const fromList = priced?.source === 'list';
  const [cfg, setCfg] = useState<StoreConfig | null>(null);
  const [cfgErr, setCfgErr] = useState(false);
  const [discount, setDiscount] = useState(0);
  const [guardians, setGuardians] = useState<GuardianContact[]>([]);
  const [payer, setPayer] = useState('');
  const [method, setMethod] = useState<SaleMethod | null>(null);
  const [kind, setKind] = useState<PaidKind | null>(null);
  const [received, setReceived] = useState<'yes' | 'no' | null>(null);
  const [text, setText] = useState('');
  const [edited, setEdited] = useState(false);
  const [step, setStep] = useState<'build' | 'confirm' | 'done'>('build');
  const [busy, setBusy] = useState(false);
  const [dupAsk, setDupAsk] = useState(false);
  // One request id per checkout: a retry after a dropped connection never records (or texts) twice.
  const [reqId] = useState(() => randomId('sale'));
  const [sale, setSale] = useState<SaleRecord | null>(null);
  const total = list === null ? null : Math.max(0, list - discount);
  const guardian = guardians.find((g) => g.name === payer) ?? null;

  useEffect(() => {
    void (async () => {
      const s = await requestPin('coach', 'Purchases need the coach PIN.');
      if (!s) return setCfgErr(true);
      try {
        setCfg(await api.getStoreConfig(s.token));
      } catch {
        setCfgErr(true);
      }
      if (job.rowId) {
        try {
          const g = (await api.getGuardians(job.rowId, s.token)).guardians;
          setGuardians(g);
          if (g[0]) setPayer(g[0].name);
        } catch {
          // payer can be typed
        }
      }
    })();
  }, [item.key, job.studentId]);

  // Gabe's default wording, refreshed while the coach hasn't edited it (discount / payer changes update the numbers).
  const loadTemplate = async (force = false) => {
    if (edited && !force) return;
    const s = await requestPin('coach', 'Purchases need the coach PIN.');
    if (!s) return;
    try {
      const r = await api.getConsentTemplate({ itemKey: item.key, discountCents: discount, studentFirst: first(job.studentName), parentFirst: first(payer) }, s.token);
      setText(r.text);
      if (force) setEdited(false);
    } catch {
      if (!text) setText('');
    }
  };
  useEffect(() => {
    if (method === 'charge') void loadTemplate();
  }, [method, discount, payer]);

  const step$ = (d: number) => setDiscount((x) => Math.min(list ?? 0, Math.max(0, x + d)));
  const chargeOk = method !== 'charge' || (!!guardian?.phone && text.trim().length >= 10 && (total ?? 0) >= 100);
  const ready = total !== null && !!method && !!job.studentId && (method !== 'paid' || !!kind) && chargeOk && total <= (cfg?.maxCents ?? 0);

  const submit = async (confirmDuplicate = false) => {
    if (!ready || busy || total === null || !method) return;
    const me = await requirePersonalCoach(method === 'charge' ? 'to send the consent text' : 'to record this sale');
    const s = await requestPin('coach', 'Purchases need the coach PIN.');
    if (!me || !s) return;
    setBusy(true);
    setDupAsk(false);
    try {
      const r = await api.recordSale(
        {
          requestId: reqId,
          studentId: job.studentId!,
          studentName: job.studentName,
          rowId: job.rowId ?? null,
          itemKey: item.key,
          discountCents: discount,
          method,
          ...(method === 'paid' ? { paidKind: kind! } : {}),
          ...(method === 'charge' ? { payerPhone: guardian!.phone!, consentText: text.trim() } : {}),
          ...(confirmDuplicate ? { confirmDuplicate: true } : {}),
          payerName: payer.trim() || undefined,
          note: received ? (received === 'yes' ? 'Item already received' : 'Item not received yet') : undefined,
          expectCents: total,
        },
        s.token,
        me.token,
      );
      setSale(r.sale);
      setStep('done');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'price_changed') {
        showToast('The price changed on the server. Check the total and confirm again.', 'warn');
        setStep('build');
      } else if (e instanceof ApiError && e.code === 'duplicate') setDupAsk(true);
      else showToast(e instanceof NetworkError ? 'No wifi: nothing was recorded or sent. Try again.' : e instanceof ApiError && e.message ? e.message : 'The sale did not go through.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const off = cfgErr || (cfg && !cfg.enabled);

  if (step === 'done' && sale) {
    return (
      <div class="store__review checkout">
        <div class="section-label">Done</div>
        <div class="checkout__result">
          {sale.method === 'charge' ? (
            <>
              <b>
                Consent text {sale.consent.dryRun ? 'ready (TEST: not really sent)' : 'sent'} to {sale.payerName || 'the guardian'} (…{sale.payerPhoneLast4}) for {usd(sale.totalCents)}.
              </b>
              <span>
                <ConsentBadge sale={sale} /> When they reply YES, Gabe gets a text to approve the charge; only then Spark Bot charges it. Nothing was charged.
              </span>
            </>
          ) : (
            <b>
              Recorded {usd(sale.totalCents)} ({sale.method === 'venmo' ? 'Venmo' : PAID_KINDS.find((k) => k[0] === sale.paidKind)?.[1] ?? 'paid'}). Nothing was charged.
            </b>
          )}
          {sale.test && <span class="checkout__mock">TEST site: no money moves and no real parent is texted.</span>}
          <span class="checkout__who">Logged by {sale.byLabel}.</span>
        </div>
        <div class="msg-card__actions">
          <button type="button" class="msg-btn msg-btn--primary" onClick={onDone}>
            Done
          </button>
        </div>
      </div>
    );
  }

  if (step === 'confirm' && total !== null && method) {
    return (
      <div class="store__review checkout">
        <div class="section-label">Confirm</div>
        <dl class="checkout__sum">
          <dt>Item</dt>
          <dd>{item.name}</dd>
          <dt>Price</dt>
          <dd>{usd(list!)}</dd>
          <dt>Discount</dt>
          <dd>{discount ? `−${usd(discount)}` : 'none'}</dd>
          <dt>Total</dt>
          <dd class="checkout__total">{usd(total)}</dd>
          <dt>Student</dt>
          <dd>{job.studentName}</dd>
          <dt>Payer</dt>
          <dd>{payer || '—'}</dd>
          <dt>How</dt>
          <dd>
            {METHOD_LABEL[method]}
            {method === 'paid' && kind ? ` · ${PAID_KINDS.find((k) => k[0] === kind)?.[1]}` : ''}
          </dd>
          {method === 'charge' && (
            <>
              <dt>Text to</dt>
              <dd>
                {guardian?.name} · {guardian?.phone}
              </dd>
              <dt>Message</dt>
              <dd class="checkout__consent-preview">{text.trim()}</dd>
            </>
          )}
        </dl>
        {method === 'charge' && <div class="msg-card__note">Your name is added to the end. The app never charges: a YES texts Gabe, and only his OK sends it to Spark Bot.</div>}
        {dupAsk && <div class="msg-card__note">This exact text already went to this number in the last 24 hours. Send it again anyway?</div>}
        <div class="msg-card__actions">
          <button type="button" class="msg-btn" onClick={() => setStep('build')}>
            Back
          </button>
          <button type="button" class="msg-btn msg-btn--primary" disabled={busy} onClick={() => void submit(dupAsk)}>
            {busy ? 'Working…' : dupAsk ? 'Send again anyway' : method === 'charge' ? 'Send consent text with my PIN' : `Record ${usd(total)} with my PIN`}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div class="store__review checkout">
      <div class="section-label">Checkout</div>
      <div class="store__line">
        <b>{item.name}</b>
        <span>{list === null ? studio.store.noPriceText : `${usd(list)}${fromList ? ` · ${PRICE_LIST_LABEL}` : ''}`}</span>
      </div>
      {fromList && <div class="msg-card__note" data-testid="checkout-price-list">From the studio's price list ({formatMonthDay(PRICE_LIST.asOf)}), not a live Square price. Check it matches Square before you charge.</div>}
      {/* v1.14.105 (CALAHR item 18): say why nothing can be recorded, instead of a bare "No price" */}
      {list === null && <div class="msg-card__note" data-testid="checkout-no-price">{NO_PRICE_EXPLAINER}</div>}
      {off ? (
        <div class="msg-card__note checkout__off">Recording sales from the app is not turned on yet (pending Gabe). Nothing is recorded or sent from here.</div>
      ) : (
        <>
          <div class="checkout__row">
            <span class="checkout__lbl">Discount</span>
            <button type="button" class="msg-btn" aria-label="Less discount" disabled={discount <= 0} onClick={() => step$(-100)}>
              −$1
            </button>
            <span class="checkout__disc">{discount ? `−${usd(discount)}` : '$0'}</span>
            <button type="button" class="msg-btn" aria-label="More discount" disabled={list === null || discount >= list} onClick={() => step$(100)}>
              +$1
            </button>
            <span class="checkout__lbl">Total</span>
            <b class="checkout__total">{total === null ? '—' : usd(total)}</b>
          </div>
          <div class="checkout__row">
            <span class="checkout__lbl">Payer</span>
            {guardians.map((g) => (
              <button key={g.name} type="button" class={`chip ${payer === g.name ? 'chip--on' : ''}`} onClick={() => setPayer(g.name)}>
                {g.name}
              </button>
            ))}
            <input class="input checkout__payer" value={payer} maxLength={80} placeholder="Name" onInput={(e) => setPayer((e.target as HTMLInputElement).value)} aria-label="Payer name" />
          </div>
          <div class="checkout__methods" role="radiogroup" aria-label="How they pay">
            <button type="button" role="radio" aria-checked={method === 'paid'} disabled={!cfg?.methods.paid} class={`trial-out__opt ${method === 'paid' ? 'is-on' : ''}`} onClick={() => setMethod('paid')}>
              Already paid <small>cash / other</small>
            </button>
            <button type="button" role="radio" aria-checked={method === 'venmo'} disabled={!cfg?.methods.venmo} class={`trial-out__opt ${method === 'venmo' ? 'is-on' : ''}`} onClick={() => setMethod('venmo')}>
              Venmo
            </button>
            <button type="button" role="radio" aria-checked={method === 'charge'} disabled={!cfg?.methods.charge} class={`trial-out__opt ${method === 'charge' ? 'is-on' : ''}`} onClick={() => setMethod('charge')}>
              Charge via Spark <small>consent text</small>
            </button>
          </div>
          {cfg && !cfg.methods.charge && <div class="msg-card__note">Charge via Spark needs parent texting turned on.</div>}
          {method === 'paid' && (
            <div class="chips">
              {PAID_KINDS.map(([k, l]) => (
                <button key={k} type="button" class={`chip ${kind === k ? 'chip--on' : ''}`} onClick={() => setKind(k)}>
                  {l}
                </button>
              ))}
            </div>
          )}
          {method === 'charge' && (
            <div class="checkout__consent">
              {!guardians.some((g) => g.phone) && <div class="msg-card__note">No guardian with a phone number on file, so no consent text can go out. Record it another way.</div>}
              {guardian && !guardian.phone && <div class="msg-card__note">{guardian.name} has no phone on file. Pick a guardian with a phone.</div>}
              {guardian?.phone && (
                <span class="checkout__who">
                  Text goes to {guardian.name} · {guardian.phone} from the studio line.
                </span>
              )}
              <textarea
                class="input checkout__text"
                rows={4}
                maxLength={1200}
                value={text}
                aria-label="Consent text"
                onInput={(e) => {
                  setText((e.target as HTMLTextAreaElement).value);
                  setEdited(true);
                }}
              />
              <div class="checkout__row">
                <span class="checkout__who">You can edit the wording. Your name is added at the end.</span>
                {edited && (
                  <button type="button" class="msg-btn msg-btn--ghost" onClick={() => void loadTemplate(true)}>
                    Reset to default wording
                  </button>
                )}
              </div>
            </div>
          )}
          <div class="store__received" role="radiogroup" aria-label="Has the student received the item?">
            <button type="button" role="radio" aria-checked={received === 'yes'} class={`trial-out__opt ${received === 'yes' ? 'is-on' : ''}`} onClick={() => setReceived('yes')}>
              Already received the item
            </button>
            <button type="button" role="radio" aria-checked={received === 'no'} class={`trial-out__opt ${received === 'no' ? 'is-on' : ''}`} onClick={() => setReceived('no')}>
              Not yet received the item
            </button>
          </div>
          {!job.studentId && <div class="msg-card__note">This student has no Students record yet, so a sale can't be logged.</div>}
          {method === 'charge' && total !== null && total < 100 && <div class="msg-card__note">Charges under $1.00 aren't sent to Spark. Record it as already paid instead.</div>}
          {cfg && total !== null && total > cfg.maxCents && <div class="msg-card__note">Over the in-app limit ({usd(cfg.maxCents)}). Ask Gabe.</div>}
        </>
      )}
      <div class="msg-card__actions">
        <button type="button" class="msg-btn" onClick={onBack}>
          Back to items
        </button>
        {!off && (
          <button type="button" class="msg-btn msg-btn--primary" disabled={!ready} onClick={() => setStep('confirm')}>
            Review {total === null ? '' : usd(total)}
          </button>
        )}
      </div>
    </div>
  );
}
