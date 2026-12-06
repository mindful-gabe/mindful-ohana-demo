/** In-app store catalog for the Student-view Purchase button (v1.4.5).
 *  Gi rental and gi prices were snapshotted read-only from the Square catalog
 *  on 14 Nov 2026 (Hawaii). Belt, t-shirt, and Other were not in that catalog,
 *  so they are clearly labeled placeholders. Nothing is charged in TEST MODE. */
import type { StoreCategory, StoreItem, StorePaymentStatus } from '../api/contract';

export const STORE_PAYMENT_STATUSES: StorePaymentStatus[] = [
  'Paid online',
  'Will Venmo',
  'Saw Venmo',
  'Still owes',
];

export const STORE_CATEGORIES: { id: StoreCategory; label: string }[] = [
  { id: 'uniform_rental', label: 'Uniform rental (monthly)' },
  { id: 'gi', label: 'Gi (kids / adult)' },
  { id: 'belt', label: 'Belt' },
  { id: 'tshirt', label: 'T-shirt' },
  { id: 'other', label: 'Other' },
];

/** Square catalog snapshot (read-only list, 14 Nov 2026) plus labeled placeholders. */
export const STORE_ITEMS: StoreItem[] = [
  {
    id: 'sq-gi-rental-month',
    category: 'uniform_rental',
    name: 'Gi Rental - 1 Month',
    priceCents: 4000,
    currency: 'USD',
    source: 'square',
    variationName: 'Regular',
  },
  {
    id: 'sq-gi-child-new',
    category: 'gi',
    name: 'Gi Child (New)',
    priceCents: 6900,
    currency: 'USD',
    source: 'square',
    variationName: 'Regular',
  },
  {
    id: 'sq-gi-adult-new',
    category: 'gi',
    name: 'Gi Adult (New)',
    priceCents: 9900,
    currency: 'USD',
    source: 'square',
    variationName: 'Regular',
  },
  {
    id: 'ph-belt',
    category: 'belt',
    name: 'Belt',
    priceCents: 1200,
    currency: 'USD',
    source: 'placeholder',
  },
  {
    id: 'ph-tshirt',
    category: 'tshirt',
    name: 'T-shirt',
    priceCents: 2000,
    currency: 'USD',
    source: 'placeholder',
  },
  {
    id: 'ph-other',
    category: 'other',
    name: 'Other',
    priceCents: null,
    currency: 'USD',
    source: 'placeholder',
  },
];

export function formatUsd(cents: number): string {
  return `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
}

export function itemsInCategory(category: StoreCategory): StoreItem[] {
  return STORE_ITEMS.filter((i) => i.category === category);
}
