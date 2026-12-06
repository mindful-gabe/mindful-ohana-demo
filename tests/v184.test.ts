// v1.8.4 (UI only): Purchase catalog. Prices only from a read-only Square read; never invented.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
import { itemsIn, itemUrl, priceText, PURCHASE_CATEGORIES, PURCHASE_ITEMS } from '../src/domain/purchaseCatalog';

const NOW = Date.parse('2026-11-16T22:00:00Z');
function setup(extra: Record<string, string> = {}) {
  const env = { AIRTABLE_PAT: 'patFAKEunitTest184.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', ...extra };
  const cfg = loadSecureConfig(env);
  const calls: { url: string; method: string; body: string }[] = [];
  const fetchImpl = async (url: string, init: { method: string; body: string }) => {
    calls.push({ url, method: init.method, body: init.body });
    const item = (id: string, amounts: number[]) => ({ type: 'ITEM', id, item_data: { variations: amounts.map((a) => ({ item_variation_data: { price_money: { amount: a, currency: 'USD' } } })) } });
    return new Response(JSON.stringify({ objects: [item('CJC6P5YFWJZ2PJLIR44EPWMV', [6500]), item('GNE4KBYBM5ZVCJUGJYACDVFF', [12000, 9900]), item('NOTOURITEM00000000000000', [1])] }), { status: 200 });
  };
  const h = createSecureHandler(cfg, { client: { fields: {} }, store: memoryStore(), now: () => NOW, fetchImpl });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const get = () => h(new Request('http://x.test/api/store/prices', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${device}` } }), { ip: '1.1.1.1' });
  return { get, calls };
}

describe('v1.8.4 Purchase catalog', () => {
  it('no Square token -> no prices, no calls', async () => {
    const { get, calls } = setup();
    expect(await (await get()).json()).toEqual({ live: false, prices: {}, priceList: true }); // v1.14.112: + may the app use the studio price list (TEST yes)
    expect(calls).toHaveLength(0);
  });

  it('read-only Square read: one fixed price kept; several prices or unknown items left out', async () => {
    const { get, calls } = setup({ SQUARE_ACCESS_TOKEN: 'sq-read-only-test' });
    expect(await (await get()).json()).toEqual({ live: true, prices: { CJC6P5YFWJZ2PJLIR44EPWMV: 6500 }, priceList: true });
    expect(calls[0].url).toBe('https://connect.squareup.com/v2/catalog/batch-retrieve');
    expect(calls.every((c) => c.url.includes('/v2/catalog/batch-retrieve'))).toBe(true);
  });

  it('categories in order, pending items never priced, no invented prices', () => {
    expect(PURCHASE_CATEGORIES.map((c) => c.label)).toEqual(['Rentals', 'T-shirts', 'Classes', 'Uniforms', 'Belts', 'Other']);
    for (const i of PURCHASE_ITEMS.filter((x) => x.pending)) expect(priceText(i, { anything: 1 })).toBe('Price TBD by Gabe');
    expect(priceText(itemsIn('uniforms')[0], {})).toBe('Price: see Square'); // v1.14.105 (CALAHR item 18): clearer label
    expect(priceText(itemsIn('uniforms')[0], { CJC6P5YFWJZ2PJLIR44EPWMV: 6500 })).toBe('$65.00');
    expect(itemsIn('classes')).toHaveLength(12);
    // v1.8.5: every live item links to its public store page; pending items never do
    // v1.12.x: rentals (one-day $10 studio price, 1-month gi rental) have no public store page; pending items never link
    for (const i of PURCHASE_ITEMS) expect(Boolean(itemUrl(i))).toBe(!i.pending && i.category !== 'rentals' && i.category !== 'other');
    expect(itemUrl(itemsIn('classes').find((i) => i.key === 'ID_05')!)).toContain('id-05-tuesdays-4pm');
  });
});
