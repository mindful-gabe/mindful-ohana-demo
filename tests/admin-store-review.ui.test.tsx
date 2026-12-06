/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { StoreCatalog } from '../src/admin/StoreCatalog';
import { requestAdmin } from '../src/admin/api';
import type { StoreProduct } from '../src/admin/storeCatalogTypes';

vi.mock('../src/admin/api', () => ({ requestAdmin: vi.fn(), AdminRequestError: Error }));

const squareItem: Omit<StoreProduct, 'key' | 'name'> = {
  category: 'Uniforms & gear', priceCents: 3000, priceSource: 'square', pending: false,
  stock: { status: 'checked', available: 2 },
};
const products: StoreProduct[] = [
  { ...squareItem, key: 'in', name: 'Sample in stock' },
  { ...squareItem, key: 'out', name: 'Sample sold out', stock: { status: 'checked', available: 0 } },
  { ...squareItem, key: 'unknown', name: 'Sample unknown stock', stock: { status: 'untracked' } },
  { ...squareItem, key: 'pending', name: 'Sample pending', stock: null, pending: true, priceCents: null, priceSource: null },
  { ...squareItem, key: 'price', name: 'Sample missing price', priceCents: null, priceSource: null },
  { key: 'studio', name: 'Sample day rental', category: 'Rentals', stock: null, pending: false, priceCents: 1000, priceSource: 'studio' },
];

it('filters availability and combines review status with category without requesting more data', async () => {
  vi.mocked(requestAdmin).mockResolvedValueOnce(products);
  const host = document.createElement('div');
  document.body.append(host);
  try {
    act(() => render(<StoreCatalog session={{ coachToken: '' }} onUnauthorized={() => {}} />, host));
    const matches = () => [...host.querySelectorAll('article h3')].map((heading) => heading.textContent);
    await vi.waitFor(() => expect(matches()).toHaveLength(6));
    const [category, availability] = host.querySelectorAll('select');
    const select = (field: HTMLSelectElement, value: string) => act(() => {
      field.value = value;
      field.dispatchEvent(new Event('change'));
    });

    select(availability, 'in-stock');
    expect(matches()).toEqual(['Sample in stock', 'Sample missing price']);
    select(availability, 'unavailable');
    expect(matches()).toEqual(['Sample sold out']);
    select(availability, 'needs-review');
    expect(matches()).toEqual(['Sample unknown stock', 'Sample pending', 'Sample missing price']);
    select(category, 'Rentals');
    expect(host.querySelector('.mima-admin-empty')?.textContent).toBe('No products match these filters.');
    expect(requestAdmin).toHaveBeenCalledExactlyOnceWith('store-catalog', expect.anything(), expect.anything());
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});
