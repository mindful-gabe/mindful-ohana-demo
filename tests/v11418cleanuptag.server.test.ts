// v1.14.18 (Gabe, 22 Nov 2026): Sunday CLEANUP tags rows instead of deleting them. The server ignores tagged rows by field ID
// (LIVE base only: the tag fields don't exist in the TEST base), and GENERATE treats them as non-existent.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';

const TAG = 'fldDemoZHoykdiCNX';
const env = (profile: string) => ({ AIRTABLE_PAT: 'patFAKEtag001.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile });

function client(profile: string) {
  const urls: string[] = [];
  const fetchImpl = async (url: string) => {
    urls.push(decodeURIComponent(url));
    const row = (id: string, tagged: boolean) => ({ id, createdTime: '2026-11-20T00:00:00.000Z', fields: { fldDemoGnUMhzyagw: '2026-11-23', fldDemoNGvSZjUkeG: ['recSTU0000000001'], fldDemovHFTpZsbKZ: ['recCLS0000000001'], ...(tagged ? { [TAG]: true } : {}) } });
    return new Response(JSON.stringify({ records: [row('recKEEP000000001', false), row('recTAGGED0000001', true)] }), { status: 200 });
  };
  const cfg = loadSecureConfig(env(profile));
  return { c: createAirtableClient(cfg, { fetchImpl, limiter: (fn: () => unknown) => Promise.resolve().then(fn) }), urls, cfg };
}

describe('v1.14.18 tagged rows are ignored by field ID', () => {
  it('LIVE: the roster read asks for the tag field and drops tagged rows', async () => {
    const { c, urls, cfg } = client('production');
    expect(cfg.fields.tagged).toBe(TAG);
    const rows = await c.listByDate('2026-11-23');
    expect(rows.map((r: { id: string }) => r.id)).toEqual(['recKEEP000000001']);
    expect(urls[0]).toContain(`fields[]=${TAG}`);
  });
  it('TEST (LIVE duplicate of 22 Nov 2026): the tag field exists there too, so it is read', async () => {
    const { c, urls, cfg } = client('test');
    expect(cfg.fields.tagged).toBe(TAG);
    await c.listByDate('2026-11-23');
    expect(urls[0]).toContain(TAG);
  });
  it('GENERATE (app): tagged rows count as non-existent, so a fresh row is planned for that slot', async () => {
    const { c } = client('production');
    const rows = await c.rowsBetween('2026-11-23', '2026-12-13', ['fldDemoGnUMhzyagw', 'fldDemoNGvSZjUkeG', 'fldDemovHFTpZsbKZ']);
    expect(rows.records.map((r: { id: string }) => r.id)).toEqual(['recKEEP000000001']);
    expect(rows.tagged).toBe(1);
  });
});
