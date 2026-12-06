// v1.8.4 (UI only): Purchase window. A category sidebar (the two very common categories first), item lists
// (classes grouped by day and ages), prices from a READ-ONLY Square catalog read (never invented), pending items greyed
// "Coming soon (pending Gabe)". v1.12.x: choosing an item opens the checkout (StoreCheckout.tsx: discount, payer, method,
// confirm; v1.12.4 record only + consent text for Spark, no Square charges; off on LIVE until Gabe turns it on). No sizes.
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';
import { studio } from '../config/studio';
import { StoreCheckout, type CheckoutJob } from './StoreCheckout';
import { SalesConsentList } from './SalesConsentList';
import { itemsIn, missingPrice, priceText, sellableCategories, type PurchaseCategory, type PurchaseItem } from '../domain/purchaseCatalog';
import { CloseIcon } from './icons';

export const storePicker = signal<CheckoutJob | null>(null);
const prices = signal<{ live: boolean; prices: Record<string, number>; priceList?: boolean } | null>(null);

export function openStorePicker(studentName: string, more: Omit<CheckoutJob, 'studentName'> = {}) {
  storePicker.value = { studentName, ...more };
  if (!prices.value?.live) {
    api.getStorePrices().then(
      (p) => (prices.value = p),
      () => (prices.value = { live: false, prices: {} }),
    );
  }
}

function ItemList({ category, onPick }: { category: PurchaseCategory; onPick: (i: PurchaseItem) => void }) {
  // v1.14.72 (CALAHR): items pending Gabe (no price, can't be sold) are not listed
  const list = itemsIn(category).filter((i) => !i.pending);
  const p = prices.value?.prices ?? {};
  const pl = prices.value?.priceList === true; // v1.14.112: the studio price list (MIMA_PRICE_LIST)
  const groups = [...new Set(list.map((i) => i.group ?? ''))];
  // v1.14.105 (CALAHR item 18): one plain line when some prices are missing (Square prices not connected)
  const unpriced = list.filter((i) => missingPrice(i, p, pl)).length;
  return (
    <div class="store__items">
      {unpriced > 0 && (
        <div class="msg-card__note" data-testid="store-no-price-note">
          {unpriced === list.length ? "Prices aren't connected to Square yet" : `${unpriced} of these ${unpriced === 1 ? "has no price" : "have no price"} in the app yet (Square prices aren't connected)`}: those can't be recorded here. Ring them up in Square for now.
        </div>
      )}
      {groups.map((g) => (
        <div key={g} class="store__group">
          {g && <div class="section-label">{g}</div>}
          {list
            .filter((i) => (i.group ?? '') === g)
            .map((i) =>
              i.pending ? (
                <div key={i.key} class="store__item is-pending" aria-disabled="true">
                  <span class="store__name">{i.name}</span>
                  <span class="store__soon">{studio.store.comingSoonText}</span>
                </div>
              ) : (
                <button key={i.key} type="button" class="store__item" onClick={() => onPick(i)}>
                  <span class="store__name">{i.name}</span>
                  <span class="store__price">{priceText(i, p, pl)}</span>
                </button>
              ),
            )}
        </div>
      ))}
    </div>
  );
}

export function StorePicker() {
  const job = storePicker.value;
  const [cat, setCat] = useState<PurchaseCategory | 'replies'>('rentals');
  const [item, setItem] = useState<PurchaseItem | null>(null);
  useEffect(() => {
    setItem(null);
    // v1.14.70: opened from the star menu's Purchase options -> start on that category
    const c = job?.category;
    const sellable = sellableCategories();
    // v1.14.72: a requested category with nothing to sell (or none) falls back to the first sellable one
    if (c && sellable.some((x) => x.id === c)) setCat(c as PurchaseCategory);
    else setCat((cur) => (cur === 'replies' || sellable.some((x) => x.id === cur) ? cur : (sellable[0]?.id ?? cur)));
  }, [job]);
  if (!job) return null;
  const close = () => {
    storePicker.value = null;
    setItem(null);
  };
  const live = prices.value?.live;
  return (
    <>
      <div class="scrim" onClick={close} />
      <div class="store" role="dialog" aria-modal="true" aria-label="Purchase">
        <header class="store__head">
          <h2>Purchase</h2>
          <span class="store__sub">
            For {job.studentName}. {live ? 'Prices from Square.' : 'Live Square prices are not connected yet.'}
          </span>
          {/* v1.14.62 (CALAHR): the same red Close as the student details window, so the two never look different. */}
          <button type="button" class="cv__close store__close" onClick={close} aria-label="Close purchase">
            <CloseIcon size={20} />
            <span class="cv__close-text">Close</span>
          </button>
        </header>
        {item ? (
          <StoreCheckout job={job} item={item} prices={prices.value?.prices ?? {}} priceList={prices.value?.priceList === true} onBack={() => setItem(null)} onDone={close} />
        ) : (
          <div class="store__body">
            <nav class="store__nav" aria-label="Purchase categories">
              {/* v1.14.72 (CALAHR): a category with nothing sellable yet (T-shirts, Belts: all pending Gabe) is not listed */}
              {sellableCategories().map((c) => (
                <button key={c.id} type="button" class={`cv-nav__item ${cat === c.id ? 'cv-nav__item--on' : ''}`} aria-current={cat === c.id ? 'page' : undefined} onClick={() => setCat(c.id)}>
                  {c.label}
                  {c.common && <span class="store__common">common</span>}
                </button>
              ))}
              <button type="button" class={`cv-nav__item store__replies ${cat === 'replies' ? 'cv-nav__item--on' : ''}`} aria-current={cat === 'replies' ? 'page' : undefined} onClick={() => setCat('replies')}>
                Charge replies
              </button>
            </nav>
            {cat === 'replies' ? <SalesConsentList /> : <ItemList category={cat} onPick={(i) => setItem(i)} />}
          </div>
        )}
      </div>
    </>
  );
}
