import { expect, it, vi } from 'vitest';
// @ts-expect-error existing server module is plain JavaScript
import { PROFILES } from '../server/config.mjs';
import { adminRateCard } from '../netlify/admin/rateCard';
import { createAdminAirtable, createAdminData } from '../netlify/functions/admin-app';

it('reads Rate_Card by field name from the configured base using only GET', async () => {
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(String(input));
    expect(options?.method).toBe('GET');
    expect(url.pathname).toBe(`/v0/${PROFILES.test.baseId}/Rate_Card`);
    expect(url.searchParams.get('returnFieldsByFieldId')).toBe('false');
    expect(url.searchParams.getAll('fields[]')).toEqual([
      'card_name', 'program_group', 'classes_per_week', 'list_price', 'legacy_price', 'card_status',
    ]);
    return Response.json({ records: [
      { id: 'plan-b', fields: { card_name: 'Sample 2x', program_group: 'Youth', classes_per_week: 2, list_price: 200, card_status: 'Draft' } },
      { id: 'plan-a', fields: { card_name: 'Sample 1x', program_group: 'Youth', classes_per_week: 1, list_price: 100, legacy_price: 0, card_status: 'Confirmed' } },
    ] });
  });
  const client = createAdminAirtable({
    baseId: PROFILES.test.baseId, profile: 'test', pat: 'fixture-only', fields: { absent: 'fixture-absent' },
  }, fetchImpl, (run) => run());
  await expect(createAdminData(client, 'fixture-absent').rateCard()).resolves.toEqual({
    siblingDiscountPercent: 20,
    plans: [
      { id: 'plan-a', name: 'Sample 1x', program: 'Youth', classesPerWeek: 1, monthlyRate: 100, legacyRate: 0, status: 'Confirmed' },
      { id: 'plan-b', name: 'Sample 2x', program: 'Youth', classesPerWeek: 2, monthlyRate: 200, legacyRate: null, status: 'Draft' },
    ],
  });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(adminRateCard([]).plans).toEqual([]);
});

it.each([403, 404, 422, 429])('classifies Rate_Card response %i without a cross-base fallback', async (status) => {
  const fetchImpl = vi.fn(async () => new Response('', { status }));
  const client = createAdminAirtable({
    baseId: PROFILES.test.baseId, profile: 'test', pat: 'fixture-only', fields: { absent: 'fixture-absent' },
  }, fetchImpl, (run) => run());
  await expect(createAdminData(client, 'fixture-absent').rateCard()).rejects.toMatchObject({
    status: status === 429 ? 503 : 404,
  });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});
