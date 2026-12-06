// v1.8.4 (UI only): the Purchase window's catalog. Items and Square ids come
// (pulled read-only from Square, 17 Nov 2026). Prices are NEVER written in this file: they come from a read-only Square
// catalog read on the server, an item's own studio price, or (v1.14.112, MIMA_PRICE_LIST) the one-file price list in
// src/config/priceList.ts, always labelled "price list". Earlier note:
// catalog read on the server, or show "Price from Square" when that read is off. Pending items have no price and
// no Square item yet (Gabe approves name, price and image first). No sizes anywhere: staff size in the studio.
import { studio } from '../config/studio';
import { PRICE_LIST } from '../config/priceList';
import { DEFAULT_CLASS_LINKS, DEFAULT_GI_LINK } from './trialTexts';

export type PurchaseCategory = 'rentals' | 'tshirts' | 'classes' | 'uniforms' | 'belts' | 'other';

/** Order: the two very common categories first. Platform phase 4: from the studio config (store.categories). */
export const PURCHASE_CATEGORIES: { id: PurchaseCategory; label: string; common?: boolean }[] = studio.store.categories as { id: PurchaseCategory; label: string; common?: boolean }[];

export interface PurchaseItem {
  key: string;
  category: PurchaseCategory;
  name: string;
  /** Group heading inside a category (classes: day + ages). */
  group?: string;
  squareId: string | null;
  /** Not in the Square store yet: greyed "Coming soon (pending Gabe)". */
  pending?: boolean;
  /** v1.12.x: a studio price for items with no Square product (one-day uniform rental $10, Gabe t266u). */
  priceCents?: number;
}

// Platform phase 4: the items (and their Square ids) live in the studio config (store.items); MiMA's list is unchanged.
export const PURCHASE_ITEMS: PurchaseItem[] = studio.store.items as PurchaseItem[];

const GI_ADULT_URL = studio.store.giAdultLink;

/** v1.8.5 (display only): the public Square Online page of a live item ; pending -> null. */
export function itemUrl(item: PurchaseItem): string | null {
  if (item.pending) return null;
  if (item.category === 'classes') return DEFAULT_CLASS_LINKS.find((l) => l.code === item.key)?.link ?? null;
  if (item.key === 'gi-child') return DEFAULT_GI_LINK;
  if (item.key === 'gi-adult') return GI_ADULT_URL;
  return null;
}

export function itemsIn(category: PurchaseCategory): PurchaseItem[] {
  return PURCHASE_ITEMS.filter((i) => i.category === category);
}

/** v1.14.71: a category a coach can actually sell from (at least one item that is not pending Gabe). */
export function hasSellableItems(category: PurchaseCategory): boolean {
  return itemsIn(category).some((i) => !i.pending);
}

/** v1.14.71: the store categories shown as Purchase options in the star menu: never one with only pending items. */
export function sellableCategories(): typeof PURCHASE_CATEGORIES {
  return PURCHASE_CATEGORIES.filter((c) => hasSellableItems(c.id));
}

/**
 * v1.14.112: where an item's price comes from, in this order: a live Square price, the item's studio price (mima.studio.json),
 * then (only with MIMA_PRICE_LIST on) the studio price list in src/config/priceList.ts. 'list' prices are always labelled.
 */
export type PriceSource = 'square' | 'studio' | 'list';
export function priceOf(item: PurchaseItem, prices: Record<string, number>, priceList = false): { cents: number; source: PriceSource } | null {
  if (item.pending) return null;
  const ok = (c: unknown): c is number => typeof c === 'number' && Number.isInteger(c) && c >= 0;
  if (item.squareId && ok(prices[item.squareId])) return { cents: prices[item.squareId], source: 'square' };
  if (ok(item.priceCents)) return { cents: item.priceCents, source: 'studio' };
  const entry = priceList && studio.id === PRICE_LIST.gymId ? PRICE_LIST.items[item.key] : undefined;
  if (entry && ok(entry.cents)) return { cents: entry.cents, source: 'list' };
  return null;
}
export const PRICE_LIST_LABEL = 'price list';

/** "$45.00" from cents; a price-list price reads "$40.00 · price list" (v1.14.112). No price -> "Price: see Square" (v1.14.105);
 * pending -> "Price TBD by Gabe". Never a made-up number. */
export function priceText(item: PurchaseItem, prices: Record<string, number>, priceList = false): string {
  if (item.pending) return studio.store.priceTbdText;
  const p = priceOf(item, prices, priceList);
  if (!p) return studio.store.noPriceText;
  return `$${(p.cents / 100).toFixed(2)}${p.source === 'list' ? ` · ${PRICE_LIST_LABEL}` : ''}`;
}

/**
 * v1.14.105 (CALAHR on TEST 1.14.95, item 18: "No price" on purchase items, Square prices not connected). There is no price list
 * in the app to fall back to (prices are never written in code, and the Airtable Rate_Card is monthly plans, not these Square
 * items), so an item without a price says so plainly, and why the sale can't be recorded here.
 */
export const NO_PRICE_EXPLAINER = "The app doesn't have this price yet (Square prices aren't connected), so it can't record this sale or send a consent text. Ring it up in Square for now.";
/** True when an item can't be sold in the app for lack of a price (not pending, no Square price, no studio price). */
export function missingPrice(item: PurchaseItem, prices: Record<string, number>, priceList = false): boolean {
  return !item.pending && priceCentsOf(item, prices, priceList) === null;
}

/** v1.12.x: list price in cents (Square read for Square items, the studio price otherwise); null = unknown. */
export function priceCentsOf(item: PurchaseItem, prices: Record<string, number>, priceList = false): number | null {
  return priceOf(item, prices, priceList)?.cents ?? null;
}

/** "$7.00" */
export const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
