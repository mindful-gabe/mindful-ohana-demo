/** Student-view Purchase sheet. TEST MODE records a mock sale; nothing is charged. */
import { useEffect, useState } from 'preact/hooks';
import { api, type StoreCategory, type StoreItem, type StorePaymentStatus, type StoreSale } from '../api';
import {
  STORE_CATEGORIES,
  STORE_PAYMENT_STATUSES,
  formatUsd,
  itemsInCategory,
} from '../domain/storeCatalog';
import { randomId } from '../lib/sha256';
import { purchaseSheet, showToast } from '../state/store';

export function PurchaseSheet() {
  const job = purchaseSheet.value;
  const [category, setCategory] = useState<StoreCategory | null>(null);
  const [item, setItem] = useState<StoreItem | null>(null);
  const [status, setStatus] = useState<StorePaymentStatus | null>(null);
  const [otherName, setOtherName] = useState('');
  const [otherDollars, setOtherDollars] = useState('');
  const [sales, setSales] = useState<StoreSale[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCategory(null);
    setItem(null);
    setStatus(null);
    setOtherName('');
    setOtherDollars('');
    if (!job) return;
    void api.listStoreSales(job.studentId).then(setSales).catch(() => setSales([]));
  }, [job?.studentId]);

  if (!job) return null;
  const close = () => (purchaseSheet.value = null);
  const items = category ? itemsInCategory(category) : [];

  const record = async () => {
    if (!item || !status || busy) return;
    let name = item.name;
    let cents = item.priceCents;
    if (item.category === 'other') {
      name = otherName.trim() || 'Other';
      const dollars = Number(otherDollars);
      if (!Number.isFinite(dollars) || dollars < 0) {
        showToast('Enter a price for Other.', 'warn');
        return;
      }
      cents = Math.round(dollars * 100);
    }
    if (cents == null) {
      showToast('That item needs a price.', 'warn');
      return;
    }
    setBusy(true);
    try {
      const sale = await api.recordStoreSale({
        studentId: job.studentId,
        itemId: item.id,
        itemName: name,
        category: item.category,
        priceCents: cents,
        paymentStatus: status,
        clientRequestId: randomId('sale'),
      });
      setSales((prev) => [sale, ...prev]);
      setCategory(null);
      setItem(null);
      setStatus(null);
      setOtherName('');
      setOtherDollars('');
      showToast(`Recorded ${name} · ${status} (mock, nothing charged).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not record that sale.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="sheet-overlay" role="dialog" aria-modal="true" aria-labelledby="purchase-title">
      <div class="sheet-overlay__scrim" onClick={close} />
      <div class="purchase-sheet">
        <div class="share-sheet__top">
          <h1 id="purchase-title">Purchase</h1>
          <button type="button" class="icon-btn" onClick={close} aria-label="Close">
            ✕
          </button>
        </div>
        <p class="share-sheet__lede">
          For {job.studentName}. TEST MODE — records a mock sale on this iPad. Nothing is charged.
        </p>

        <div class="section-label">Store options</div>
        <div class="purchase-cats">
          {STORE_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              class={`chip ${category === c.id ? 'chip--on' : ''}`}
              onClick={() => {
                setCategory(c.id);
                setItem(null);
                setStatus(null);
              }}
            >
              {c.label}
            </button>
          ))}
        </div>

        {category && (
          <>
            <div class="section-label">Items</div>
            <div class="purchase-items">
              {items.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  class={`purchase-item ${item?.id === it.id ? 'is-on' : ''}`}
                  onClick={() => setItem(it)}
                >
                  <span class="purchase-item__name">{it.name}</span>
                  <span class="purchase-item__price">
                    {it.priceCents == null ? 'Enter amount' : formatUsd(it.priceCents)}
                  </span>
                  <span class={`purchase-item__src purchase-item__src--${it.source}`}>
                    {it.source === 'square' ? 'Square catalog' : 'Placeholder price'}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        {item?.category === 'other' && (
          <div class="purchase-other">
            <label>
              Description
              <input type="text" value={otherName} placeholder="e.g. sparring gear" onInput={(e) => setOtherName((e.currentTarget as HTMLInputElement).value)} />
            </label>
            <label>
              Amount (USD)
              <input type="number" min="0" step="0.01" value={otherDollars} placeholder="0.00" onInput={(e) => setOtherDollars((e.currentTarget as HTMLInputElement).value)} />
            </label>
          </div>
        )}

        {item && (
          <>
            <div class="section-label">Payment status</div>
            <div class="chips">
              {STORE_PAYMENT_STATUSES.map((s) => (
                <button key={s} type="button" class={`chip ${status === s ? 'chip--on' : ''}`} onClick={() => setStatus(s)}>
                  {s}
                </button>
              ))}
            </div>
            <button type="button" class="btn btn--dark purchase-record" disabled={!status || busy} onClick={() => void record()}>
              {busy ? 'Saving…' : 'Record mock sale'}
            </button>
          </>
        )}

        {sales.length > 0 && (
          <div class="purchase-log">
            <div class="section-label">Recorded on this iPad</div>
            {sales.map((s) => (
              <div class="purchase-log__row" key={s.id}>
                <span>
                  {s.itemName} · {formatUsd(s.priceCents)}
                </span>
                <span class="purchase-log__status">{s.paymentStatus}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
