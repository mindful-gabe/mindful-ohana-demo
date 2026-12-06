// @ts-expect-error existing server module is plain JavaScript
import { assertBaseForStudio } from '../../server/config.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { UpstreamError } from '../../server/airtable.mjs';
import type { AdminRateCardResult } from '../../src/admin/rateCardTypes';

const rateCardFields = [
  'card_name', 'program_group', 'classes_per_week', 'list_price', 'legacy_price', 'card_status',
];

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;

export function adminRateCard(records: { id: string; fields?: Record<string, unknown> }[]): AdminRateCardResult {
  const plans = records.map(({ id, fields: row = {} }) => ({
    id, name: text(row.card_name) || 'Unnamed plan',
    program: text(row.program_group) || 'Program not recorded',
    classesPerWeek: number(row.classes_per_week),
    monthlyRate: number(row.list_price),
    legacyRate: number(row.legacy_price),
    status: text(row.card_status) || 'Status not recorded',
  })).sort((a, b) => a.program.localeCompare(b.program)
    || (a.classesPerWeek ?? Infinity) - (b.classesPerWeek ?? Infinity) || a.name.localeCompare(b.name));

  // Verified Airtable Billing_Memberships.discount_type choice "Sibling 20%".
  // The Rate_Card table has no sibling field or eligibility rules.
  return { plans, siblingDiscountPercent: 20 };
}

type RateRecord = { id: string; fields?: { [key: string]: unknown } };

export async function readRatePlans(
  cfg: { baseId: string; profile?: string; airtableMap?: unknown; pat: string },
  fetchImpl: typeof fetch,
  schedule: (read: () => Promise<{ records: RateRecord[]; offset?: string }>) => Promise<unknown>,
) {
  const baseId = assertBaseForStudio(cfg.baseId, cfg.profile ?? 'test', cfg.airtableMap);
  const records: RateRecord[] = [];
  let offset: string | undefined;
  for (let count = 0; count < 5; count += 1) {
    const params = new URLSearchParams({ pageSize: '100', returnFieldsByFieldId: 'false' });
    for (const field of rateCardFields) params.append('fields[]', field);
    if (offset) params.set('offset', offset);
    const page = await schedule(async () => {
      const response = await fetchImpl(`https://api.airtable.com/v0/${baseId}/Rate_Card?${params}`, {
        method: 'GET', headers: { Authorization: `Bearer ${cfg.pat}` }, signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) {
        const unavailable = [403, 404, 422].includes(response.status);
        throw new UpstreamError(unavailable ? 404 : 503, 'rate_card_unavailable', 'Rate Card could not be read.', response.status);
      }
      return response.json();
    }) as { records: RateRecord[]; offset?: string };
    records.push(...page.records);
    offset = page.offset;
    if (!offset) return { records, complete: true };
  }
  return { records, complete: false };
}
