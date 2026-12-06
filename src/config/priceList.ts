// THE STUDIO PRICE LIST (v1.14.112). Edit prices HERE, in this one file. Amounts are in cents: 4000 = $40.00; null = not on the
// list yet (the app then says "Price: see Square" and cannot record that sale). Never put a guessed number here.
//
// Used only when MIMA_PRICE_LIST is on (TEST on, LIVE off until Gabe says so) and only when there is no live Square price
// (SQUARE_ACCESS_TOKEN not set, or Square did not answer). Everywhere a list price shows, it is labelled "price list", so nobody
// mistakes it for a live Square price. Keys are the item keys in src/config/gyms/mima.studio.json (store.items).
// Items that already carry a studio price there (one-day uniform rental $10, water $1) keep it and are not repeated here.

export interface PriceListEntry {
  /** Cents, or null when the price is not on the list yet. */
  cents: number | null;
  /** Where the number came from (shown to nobody; for whoever edits this file). */
  source: string;
}

export const PRICE_LIST = {
  /** The studio this list belongs to (other studios get no list prices). */
  gymId: 'mima',
  /** Date of the newest price on the list (shown in checkout: "price list, 14 Nov 2026"). */
  asOf: '2026-11-14',
  items: {
    // Uniforms and rentals: read-only Square catalog snapshot, 14 Nov 2026.
    'gi-rental-month': { cents: 4000, source: 'Square catalog snapshot 14 Nov 2026' },
    'gi-child': { cents: 6900, source: 'Square catalog snapshot 14 Nov 2026' },
    'gi-adult': { cents: 9900, source: 'Square catalog snapshot 14 Nov 2026' },
    // 1 month of classes: NOT recorded anywhere in the repo yet. Gabe / Renee: fill these in from Square.
    ID_01: { cents: null, source: 'to fill in' },
    ID_02: { cents: null, source: 'to fill in' },
    ID_03: { cents: null, source: 'to fill in' },
    ID_04: { cents: null, source: 'to fill in' },
    ID_05: { cents: null, source: 'to fill in' },
    ID_06: { cents: null, source: 'to fill in' },
    ID_07: { cents: null, source: 'to fill in' },
    ID_08: { cents: null, source: 'to fill in' },
    ID_09: { cents: null, source: 'to fill in' },
    ID_10: { cents: null, source: 'to fill in' },
    ID_11: { cents: null, source: 'to fill in' },
    ID_12: { cents: null, source: 'to fill in' },
  } as Record<string, PriceListEntry>,
} as const;
