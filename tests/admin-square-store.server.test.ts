import { describe, expect, it, vi } from 'vitest';
import { createSquareStoreReader } from '../netlify/admin/squareStore';
// @ts-expect-error existing product configuration is plain JavaScript
import { SALE_ITEMS } from '../server/purchases.mjs';

const items: readonly { key: string; squareId?: string }[] = SALE_ITEMS;

describe('Admin Square store reader', () => {
  it('reuses class GETs and reports only fixed prices and selected-location inventory', async () => {
    const firstClass = items.find((item) => item.key === 'ID_01')!.squareId;
    const monthlyRental = items.find((item) => item.key === 'gi-rental-month')!.squareId;
    const mockRead = vi.fn<typeof fetch>(async (url, init) => {
      const request = new URL(String(url));
      expect(request.origin).toBe('https://connect.squareup.com');
      expect(init).toMatchObject({ method: 'GET', redirect: 'error' });
      if (request.pathname.endsWith(`/${firstClass}`)) {
        return Response.json({ object: { item_data: { variations: [{
          id: 'sample-class-variation',
          item_variation_data: { pricing_type: 'FIXED_PRICING', price_money: { amount: 8200, currency: 'USD' }, track_inventory: true },
        }] } } });
      }
      if (request.pathname.endsWith(`/${monthlyRental}`)) {
        return Response.json({ object: { item_data: { variations: [{
          id: 'sample-rental-variation',
          item_variation_data: { pricing_type: 'VARIABLE_PRICING', price_money: { amount: 2000, currency: 'USD' } },
        }] } } });
      }
      if (request.pathname === '/v2/inventory/sample-class-variation') {
        expect(request.searchParams.get('location_ids')).toBe('sample-location');
        const count = { catalog_object_id: 'sample-class-variation', state: 'IN_STOCK', location_id: 'sample-location' };
        return Response.json({ counts: [{ ...count, quantity: '3' }, { ...count, location_id: 'other-location', quantity: '99' }] });
      }
      return new Response(null, { status: 404 });
    });

    const reader = createSquareStoreReader('mock authorization', 'sample-location', mockRead, () => 0);
    expect((await reader.classAvailability()).ID_01).toEqual({ status: 'checked', available: 3 });
    const callsAfterClasses = mockRead.mock.calls.length;
    const catalog = await reader.catalog();
    expect(catalog).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'ID_01', category: 'Classes', priceCents: 8200, priceSource: 'square', stock: { status: 'checked', available: 3 } }),
      expect.objectContaining({ key: 'gi-rental-month', category: 'Rentals', priceCents: null, priceSource: null, stock: { status: 'untracked' } }),
      expect.objectContaining({ key: 'rental-1day', priceCents: 1000, priceSource: 'studio', stock: null }),
      expect.objectContaining({ key: 'belt-kid', category: 'Uniforms & gear', priceCents: null, pending: true, stock: null }),
    ]));
    const gearReads = items.filter((item) => !/^ID_\d+$/.test(item.key) && item.squareId).length;
    await reader.catalog();
    expect(mockRead).toHaveBeenCalledTimes(callsAfterClasses + gearReads);
    expect(JSON.stringify(catalog)).not.toContain(firstClass);
    expect(JSON.stringify(catalog)).not.toContain('sample-class-variation');
  });

  it('keeps configured studio products visible with the Square check off', async () => {
    const mockRead = vi.fn<typeof fetch>();
    const products = await createSquareStoreReader(null, '', mockRead).catalog();
    expect(products.find((item) => item.key === 'ID_01')).toMatchObject({
      priceCents: null, stock: { status: 'unconfigured' },
    });
    expect(products.find((item) => item.key === 'rental-1day')).toMatchObject({ priceCents: 1000 });
    expect(mockRead).not.toHaveBeenCalled();
  });
});
