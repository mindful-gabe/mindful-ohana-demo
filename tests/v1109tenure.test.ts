// v1.10.9: the roster-card tenure chip uses the same earliest-date logic as the Students' View.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs
import { applyHistoricalStarts } from '../server/studentView.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { HIST } from '../server/mapping.mjs';

const A = 'recDemolJtucWHTWz', B = 'recDemoLlKmVlHLfe', C = 'recDemooCZaVOdWNI';
const mk = () => ({ rows: [
  { studentId: A, studentName: 'Milo Hartwell', startedOn: '2026-08-03' },
  { studentId: B, studentName: 'Finn Rowan', startedOn: null },
  { studentId: C, studentName: 'Kai Sample', startedOn: '2024-01-01' },
  { studentId: null, studentName: 'No Id', startedOn: null },
] });

describe('applyHistoricalStarts', () => {
  it('Historical wins when earlier; fills unknown; never moves a date later; unknown stays null', async () => {
    const dates: Record<string, string | null> = { [A]: '2026-02-02', [B]: '2023-05-01', [C]: '2025-06-01' };
    const roster = mk();
    await applyHistoricalStarts({ historicalStart: async (id: string) => dates[id] ?? null }, roster);
    expect(roster.rows.map((r: any) => r.startedOn)).toEqual(['2026-02-02', '2023-05-01', '2024-01-01', null]);
  });
  it('a failing or missing lookup keeps the enrollment date and never throws', async () => {
    const roster = mk();
    await applyHistoricalStarts({ historicalStart: async () => { throw new Error('x'); } }, roster);
    expect(roster.rows[0].startedOn).toBe('2026-08-03');
    const r2 = mk();
    await applyHistoricalStarts({}, r2);
    expect(r2.rows[1].startedOn).toBeNull();
  });
  it('a slow lookup cannot hold the roster past the budget', async () => {
    const roster = mk();
    const t = Date.now();
    await applyHistoricalStarts({ historicalStart: () => new Promise(() => {}) }, roster, () => {}, 50);
    expect(Date.now() - t).toBeLessThan(1000);
    expect(roster.rows[0].startedOn).toBe('2026-08-03');
  });
});

describe('client.historicalStart (read only, cached)', () => {
  it('one sorted GET by field ID, ID-checked, cached on the second call', async () => {
    const calls: string[] = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method || 'GET'} ${url}`);
      return new Response(JSON.stringify({ records: [
        { id: 'h1', fields: { [HIST.student]: ['recOTHER0000000001'], [HIST.date]: '2019-01-01', [HIST.code]: 'Present' } },
        { id: 'h2', fields: { [HIST.student]: [A], [HIST.date]: '2024-03-05', [HIST.code]: 'Present' } },
      ] }), { status: 200 });
    };
    const cfg = loadSecureConfig({ AIRTABLE_PAT: 'patFAKEunitTest1109.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test' });
    const client: any = createAirtableClient(cfg, { fetchImpl, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
    expect(await client.historicalStart(A, 'Milo Hartwell')).toBe('2024-03-05');
    expect(await client.historicalStart(A, 'Milo Hartwell')).toBe('2024-03-05');
    expect(calls.length).toBe(1);
    expect(calls[0].startsWith('GET ')).toBe(true);
    expect(calls[0]).toContain('sort%5B0%5D%5Bfield%5D=' + HIST.date);
  });
});
