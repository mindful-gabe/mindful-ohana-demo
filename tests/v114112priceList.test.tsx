/** @vitest-environment happy-dom */
// v1.14.112 (28 Nov, pending Gabe's OK: "Keep a fixed price list in the app, editable in one file, and label it 'price list'").
// src/config/priceList.ts is the one file; MIMA_PRICE_LIST (TEST on, LIVE off) lets the app use it. A live Square price wins, then
// the item's studio price, then the list; a list price always reads "price list"; an empty entry is never guessed. Mock API only.
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { PRICE_LIST } from '../src/config/priceList';
import { itemsIn, missingPrice, priceOf, priceText } from '../src/domain/purchaseCatalog';
import { openStorePicker, StorePicker, storePicker } from '../src/ui/StorePicker';
import { priceListEnabled } from '../server/priceList.mjs';
// @ts-expect-error plain .mjs server module
import { createSecureHandler, hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';

afterEach(() => { storePicker.value = null; vi.restoreAllMocks(); document.body.innerHTML = ''; });
const byKey = (k: string) => [...itemsIn('rentals'), ...itemsIn('uniforms'), ...itemsIn('classes')].find((i) => i.key === k)!;

describe('the flag', () => {
  it('unset: on for TEST, off for LIVE; explicit wins; MIMA_FLAG_DEFAULTS=0 turns the TEST default off', () => {
    expect(priceListEnabled({}, 'test')).toBe(true);
    expect(priceListEnabled({}, 'production')).toBe(false);
    expect(priceListEnabled({ MIMA_PRICE_LIST: '1' }, 'production')).toBe(true);
    expect(priceListEnabled({ MIMA_PRICE_LIST: 'off' }, 'test')).toBe(false);
    expect(priceListEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
  });
  it('the server tells the app in the store prices answer (TEST yes, LIVE no)', async () => {
    for (const [profile, want] of [['test', true], ['production', false]] as const) {
      const SECRET = 's'.repeat(48);
      const cfg = loadSecureConfig({ AIRTABLE_PAT: 'patFAKEpricelist.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'),
        MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL' });
      const h2 = createSecureHandler(cfg, { store: memoryStore(), fetchImpl: (async () => new Response('{}')) as never });
      const tok = signSession({ role: 'device', gymId: cfg.gymId, now: Date.now() }, SECRET).token;
      const r = await h2(new Request('http://x.test/api/store/prices', { headers: { Authorization: `Bearer ${tok}`, Origin: 'http://x.test' } }));
      const j = JSON.parse(await r.text());
      expect(j).toMatchObject({ live: false, prices: {}, priceList: want });
    }
  });
});

describe('the price list (one file)', () => {
  it('holds only sourced numbers; entries not known yet are null, never guessed', () => {
    for (const [, e] of Object.entries(PRICE_LIST.items)) {
      if (e.cents === null) expect(e.source).toBe('to fill in');
      else { expect(Number.isInteger(e.cents)).toBe(true); expect(e.source).toMatch(/Square catalog snapshot/); }
    }
    expect(PRICE_LIST.items['gi-child'].cents).toBe(6900);
    expect(PRICE_LIST.items.ID_01.cents).toBeNull();
  });
  it('order: live Square price, then the studio price, then the list; list prices say "price list"', () => {
    const gi = byKey('gi-child');
    expect(priceOf(gi, {}, true)).toEqual({ cents: 6900, source: 'list' });
    expect(priceText(gi, {}, true)).toBe('$69.00 · price list');
    expect(priceOf(gi, { [gi.squareId!]: 7500 }, true)).toEqual({ cents: 7500, source: 'square' }); // live Square wins
    expect(priceText(gi, { [gi.squareId!]: 7500 }, true)).toBe('$75.00');
    expect(priceText(byKey('rental-1day'), {}, true)).toBe('$10.00'); // studio price unchanged
  });
  it('flag off: no list prices (as before); an item not on the list still says "Price: see Square"', () => {
    expect(priceText(byKey('gi-child'), {}, false)).toBe('Price: see Square');
    expect(missingPrice(byKey('gi-child'), {}, false)).toBe(true);
    expect(priceText(byKey('ID_01'), {}, true)).toBe('Price: see Square');
    expect(missingPrice(byKey('ID_01'), {}, true)).toBe(true);
  });
  it('the Purchase window shows list prices labelled "price list" when the server allows it', async () => {
    vi.spyOn(api, 'getStorePrices').mockResolvedValue({ live: false, prices: {}, priceList: true } as never);
    const host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => { openStorePicker('Sample Kid', { category: 'uniforms' } as never); });
    await act(async () => render(h(StorePicker, {}), host));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const prices = [...host.querySelectorAll('.store__price')].map((e) => e.textContent);
    expect(prices).toContain('$69.00 · price list');
    expect(prices).toContain('$99.00 · price list');
    expect(host.querySelector('[data-testid=store-no-price-note]')).toBeNull(); // every uniform has a price now
    await act(async () => render(null, host));
  });
  it('checkout labels a list price and says to check it against Square before charging', () => {
    const src = fs.readFileSync('src/ui/StoreCheckout.tsx', 'utf8');
    expect(src).toMatch(/fromList \? ` · \$\{PRICE_LIST_LABEL\}`/);
    expect(src).toMatch(/data-testid="checkout-price-list">From the studio's price list/);
  });
});
