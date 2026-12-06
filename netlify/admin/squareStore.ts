// @ts-expect-error existing product configuration is plain JavaScript
import { SALE_ITEMS } from '../../server/purchases.mjs';
import type { SquareCheck } from '../../src/admin/types';
import type { StoreCategory, StoreProduct } from '../../src/admin/storeCatalogTypes';

interface SquareLocation {
  present_at_all_locations?: boolean;
  present_at_location_ids?: string[];
  absent_at_location_ids?: string[];
}

interface SquareVariation extends SquareLocation {
  id: string;
  is_deleted?: boolean;
  item_variation_data?: {
    track_inventory?: boolean;
    pricing_type?: string;
    price_money?: { amount?: number; currency?: string };
    location_overrides?: { location_id: string; track_inventory?: boolean; sold_out?: boolean }[];
  };
}

interface SquareItem extends SquareLocation {
  is_deleted?: boolean;
  item_data?: {
    is_archived?: boolean;
    ecom_visibility?: string;
    variations?: SquareVariation[];
  };
}

interface SquareCount {
  state: string;
  quantity: string;
  location_id: string;
  catalog_object_id: string;
}

function atLocation(object: SquareLocation, location: string) {
  return !object.absent_at_location_ids?.includes(location) &&
    (object.present_at_all_locations !== false || object.present_at_location_ids?.includes(location));
}

type SaleItem = {
  key: string;
  name: string;
  squareId?: string;
  priceCents?: number;
  pending?: boolean;
  rental?: string;
};

const products: readonly SaleItem[] = SALE_ITEMS;
const categoryOf = (item: SaleItem): StoreCategory =>
  /^ID_\d+$/.test(item.key) ? 'Classes' : item.rental ? 'Rentals' : 'Uniforms & gear';

type SquareProduct = { priceCents: number | null; stock: SquareCheck };

function fixedPrice(variations: SquareVariation[]): number | null {
  const prices = variations.map(({ item_variation_data: data }) => {
    const amount = data?.price_money?.amount;
    return data?.pricing_type === 'FIXED_PRICING' && data.price_money?.currency === 'USD' &&
      typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
  });
  return prices.length && prices.every((price) => price === prices[0]) ? prices[0] : null;
}

export function createSquareStoreReader(token: string | null, location: string, fetchImpl: typeof fetch, now = Date.now) {
  const headers = { Authorization: `Bearer ${token}`, 'Square-Version': '2024-11-20' };

  async function read(squareId: string, signal: AbortSignal): Promise<SquareProduct> {
    let priceCents: number | null = null;
    const get = (path: string) => fetchImpl(`https://connect.squareup.com/v2/${path}`, {
      method: 'GET', headers, redirect: 'error', signal,
    });

    async function check(): Promise<SquareCheck> {
      if (!token || !location) return { status: 'unconfigured' };
      const catalog = await get(`catalog/object/${encodeURIComponent(squareId)}`);
      if (!catalog.ok) return { status: catalog.status === 401 || catalog.status === 403 ? 'unconfigured' : 'unavailable' };
      const { object }: { object?: SquareItem } = await catalog.json();
      if (!object?.item_data) return { status: 'unavailable' };
      const variations = (object.item_data.variations ?? []).filter((variation) => !variation.is_deleted && atLocation(variation, location));
      if (object.is_deleted || object.item_data.is_archived || !atLocation(object, location)) {
        return { status: 'checked', available: 0 };
      }
      priceCents = fixedPrice(variations);
      if (['HIDDEN', 'UNAVAILABLE'].includes(object.item_data.ecom_visibility ?? '')) {
        return { status: 'checked', available: 0 };
      }
      if (variations.length !== 1) return { status: variations.length ? 'untracked' : 'unavailable' };
      const variation = variations[0];
      if (!variation.item_variation_data) return { status: 'unavailable' };
      const override = variation.item_variation_data.location_overrides?.find((entry) => entry.location_id === location);
      if (override?.sold_out) return { status: 'checked', available: 0 };
      if (!(override?.track_inventory ?? variation.item_variation_data.track_inventory)) return { status: 'untracked' };
      const query = new URLSearchParams({ location_ids: location });
      let available = 0;
      const seenCursors = new Set<string>();
      for (;;) {
        const inventory = await get(`inventory/${encodeURIComponent(variation.id)}?${query}`);
        if (!inventory.ok) return { status: inventory.status === 401 || inventory.status === 403 ? 'unconfigured' : 'unavailable' };
        const { counts, cursor }: { counts?: SquareCount[]; cursor?: string } = await inventory.json();
        for (const item of counts ?? []) {
          if (item.location_id !== location || item.catalog_object_id !== variation.id || item.state !== 'IN_STOCK') continue;
          if (!item.quantity.trim() || !Number.isFinite(Number(item.quantity))) return { status: 'unavailable' };
          available += Number(item.quantity);
        }
        if (!cursor) return Number.isSafeInteger(available)
          ? { status: 'checked', available: Math.max(0, available) }
          : { status: 'unavailable' };
        if (seenCursors.has(cursor)) return { status: 'unavailable' };
        seenCursors.add(cursor);
        query.set('cursor', cursor);
      }
    }

    try {
      return { stock: await check(), priceCents };
    } catch {
      return { stock: { status: 'unavailable' }, priceCents };
    }
  }

  async function readProducts(items: readonly SaleItem[]) {
    const signal = AbortSignal.timeout(8000);
    const result: Record<string, SquareProduct> = {};
    for (let i = 0; i < items.length; i += 3) {
      await Promise.all(items.slice(i, i + 3).map(async ({ key, squareId }) => {
        if (squareId) result[key] = await read(squareId, signal);
      }));
    }
    return result;
  }

  function cachedRead(items: readonly SaleItem[]) {
    let cache: { expires: number; data: ReturnType<typeof readProducts> } | undefined;
    return () => {
      if (!cache || cache.expires <= now()) cache = { expires: now() + 5 * 60_000, data: readProducts(items) };
      return cache.data;
    };
  }

  const classes = cachedRead(products.filter((item) => categoryOf(item) === 'Classes'));
  const gear = cachedRead(products.filter((item) => categoryOf(item) !== 'Classes'));

  return {
    async classAvailability(): Promise<Record<string, SquareCheck>> {
      return Object.fromEntries(Object.entries(await classes()).map(([key, { stock }]) => [key, stock]));
    },
    async catalog(): Promise<StoreProduct[]> {
      const [classProducts, gearProducts] = await Promise.all([classes(), gear()]);
      const square = { ...classProducts, ...gearProducts };
      return products.map((item) => {
        const match = square[item.key];
        return {
          key: item.key,
          name: item.name,
          category: categoryOf(item),
          priceCents: item.priceCents ?? match?.priceCents ?? null,
          priceSource: item.priceCents !== undefined ? 'studio' : match?.priceCents != null ? 'square' : null,
          pending: item.pending === true,
          stock: match?.stock ?? null,
        };
      });
    },
  };
}

export function readSquareAvailability(token: string | null, location: string, fetchImpl: typeof fetch) {
  return createSquareStoreReader(token, location, fetchImpl).classAvailability();
}
