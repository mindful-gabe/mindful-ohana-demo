/** @vitest-environment happy-dom */
// v1.14.105 (CALAHR on TEST 1.14.95, item 18: "No price" on purchase items; Square prices aren't connected). There is no price list
// in the app to fall back to (prices are never written in code), so an item without a price says so plainly, the Purchase window
// says once why those items can't be recorded, and the checkout explains it instead of a bare "No price". Never a made-up number.
// No network: the Square price read is mocked as off.
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { itemsIn, missingPrice, NO_PRICE_EXPLAINER, priceText } from '../src/domain/purchaseCatalog';
import { openStorePicker, StorePicker, storePicker } from '../src/ui/StorePicker';

afterEach(() => { storePicker.value = null; vi.restoreAllMocks(); document.body.innerHTML = ''; });

describe('item 18: an item with no price says so plainly', () => {
  it('the label is "Price: see Square" (never a made-up number); a studio price still shows; pending stays "Price TBD by Gabe"', () => {
    const uniform = itemsIn('uniforms')[0];
    expect(priceText(uniform, {})).toBe('Price: see Square');
    expect(missingPrice(uniform, {})).toBe(true);
    expect(missingPrice(uniform, { [uniform.squareId!]: 4500 })).toBe(false);
    const rental = itemsIn('rentals').find((i) => i.key === 'rental-1day')!;
    expect(priceText(rental, {})).toBe('$10.00');
    expect(missingPrice(rental, {})).toBe(false);
  });
  it('the Purchase window says once why unpriced items cannot be recorded here', async () => {
    vi.spyOn(api, 'getStorePrices').mockResolvedValue({ live: false, prices: {} } as never);
    const host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => { openStorePicker('Sample Kid', { category: 'uniforms' } as never); });
    await act(async () => render(h(StorePicker, {}), host));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const note = host.querySelector('[data-testid=store-no-price-note]');
    expect(note?.textContent).toMatch(/can't be recorded here\. Ring them up in Square for now\./);
    expect(host.textContent).not.toContain('No price');
    await act(async () => render(null, host));
  });
  it('the checkout explains it instead of a bare "No price"', () => {
    const src = fs.readFileSync('src/ui/StoreCheckout.tsx', 'utf8');
    expect(src).not.toMatch(/'No price'/);
    expect(src).toMatch(/list === null && <div class="msg-card__note" data-testid="checkout-no-price">\{NO_PRICE_EXPLAINER\}<\/div>/);
    expect(NO_PRICE_EXPLAINER).toMatch(/Square prices aren't connected.*can't record this sale or send a consent text/);
  });
});
