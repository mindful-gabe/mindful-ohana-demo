// v1.14.132: the live Square price path now that a read-only SQUARE_ACCESS_TOKEN is set on LIVE and TEST. Server-only token, good
// reads cached 10 minutes, 401/403 remembered 10 minutes, other failures 60 seconds, last good prices used for up to 6 hours while
// Square fails, otherwise { live: false } so the app falls back to the price list. Made-up catalog; no network.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { createSquarePriceSource, SQUARE_AUTH_FAIL_MS, SQUARE_FAIL_MS, SQUARE_OK_MS, SQUARE_STALE_OK_MS, STORE_SQUARE_ITEMS } from '../server/secure.mjs';

const TOKEN = 'EAAA' + 'x'.repeat(60);
function fakeSquare() {
  const calls: { url: string; auth: string; method: string }[] = [];
  let mode: 'ok' | 401 | 403 | 500 | 'net' = 'ok';
  const fetchImpl = async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), auth: String((init.headers as Record<string, string>).Authorization), method: String(init.method) });
    if (mode === 'net') throw new TypeError('network down');
    if (mode !== 'ok') return new Response('{}', { status: mode });
    const id = STORE_SQUARE_ITEMS[0];
    return new Response(JSON.stringify({ objects: [{ id, type: 'ITEM', item_data: { variations: [{ item_variation_data: { price_money: { amount: 6900, currency: 'USD' } } }] } }] }), { status: 200 });
  };
  return { calls, fetchImpl, set: (m: typeof mode) => { mode = m; } };
}

describe('Square price source', () => {
  it('reads once and caches 10 minutes; read-only POST to the catalog batch-retrieve only, token in the header only', async () => {
    const sq = fakeSquare();
    let t = 1_000_000;
    const logs: string[] = [];
    const read = createSquarePriceSource({ token: TOKEN, fetchImpl: sq.fetchImpl, now: () => t, log: (x: string) => logs.push(x) });
    const a = await read();
    expect(a).toMatchObject({ live: true });
    expect(a.prices[STORE_SQUARE_ITEMS[0]]).toBe(6900);
    t += SQUARE_OK_MS - 1;
    await read();
    expect(sq.calls).toHaveLength(1);
    expect(sq.calls[0]).toMatchObject({ url: 'https://connect.squareup.com/v2/catalog/batch-retrieve', method: 'POST', auth: `Bearer ${TOKEN}` });
    expect(JSON.stringify(a)).not.toContain(TOKEN);
    expect(logs.join(' ')).not.toContain(TOKEN);
  });
  it('a 401 / 403 is remembered 10 minutes (no call on every open) and falls back with live:false', async () => {
    for (const code of [401, 403] as const) {
      const sq = fakeSquare();
      sq.set(code);
      let t = 5_000_000;
      const logs: string[] = [];
      const read = createSquarePriceSource({ token: TOKEN, fetchImpl: sq.fetchImpl, now: () => t, log: (x: string) => logs.push(x) });
      expect(await read()).toMatchObject({ live: false, prices: {}, reason: 'square_auth' });
      t += SQUARE_AUTH_FAIL_MS - 1;
      await read();
      expect(sq.calls).toHaveLength(1);
      t += 2;
      await read();
      expect(sq.calls).toHaveLength(2);
      expect(logs[0]).toBe(`square prices unavailable (status ${code})`);
    }
  });
  it('5xx / network failures retry after 60 seconds; last good prices are used for up to 6 hours meanwhile', async () => {
    const sq = fakeSquare();
    let t = 9_000_000;
    const read = createSquarePriceSource({ token: TOKEN, fetchImpl: sq.fetchImpl, now: () => t });
    await read(); // good
    sq.set(500);
    t += SQUARE_OK_MS; // cache expired
    expect(await read()).toMatchObject({ live: true, stale: true });
    t += SQUARE_FAIL_MS - 1;
    await read();
    expect(sq.calls).toHaveLength(2); // still inside the 60 s failure window
    sq.set('net');
    t += 2;
    expect(await read()).toMatchObject({ live: true, stale: true });
    expect(sq.calls).toHaveLength(3);
    t += SQUARE_STALE_OK_MS; // too old to trust
    expect(await read()).toMatchObject({ live: false, reason: 'square_unavailable' });
    sq.set('ok');
    t += SQUARE_FAIL_MS;
    expect(await read()).toMatchObject({ live: true });
  });
  it('no token: never calls Square', async () => {
    const sq = fakeSquare();
    const read = createSquarePriceSource({ token: null, fetchImpl: sq.fetchImpl });
    expect(await read()).toMatchObject({ live: false, reason: 'no_token' });
    expect(sq.calls).toHaveLength(0);
  });
});
