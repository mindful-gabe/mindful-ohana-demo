// Platform phase 4: Sample Dojo's server reads go to ITS (mock) base with ITS table/field IDs and field names,
// never a MiMA ID, and the app gets exactly what MiMA's code would get from an equivalent base.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
// @ts-expect-error plain .mjs
import { createResponder, fixtureFieldIds, runAllReads } from './airtableDriver.mjs';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig } from '../../../server/secure.mjs';
// @ts-expect-error plain .mjs
import { STUDIO_AIRTABLE, createTranslator, validateAirtableMap } from '../../../server/airtableMap.mjs';
// @ts-expect-error plain .mjs
import { CANONICAL_TABLES, canonicalFields } from '../../../server/airtableSchema.mjs';
// @ts-expect-error plain .mjs
import { assertBaseForStudio, LIVE_BASE_ID, PROFILES } from '../../../server/config.mjs';

const ENV = { AIRTABLE_PAT: 'patFAKEgolden0001.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', MIMA_OFFICE_WRITES: '1', AIRTABLE_PROFILE: 'test' };
const MIMA = STUDIO_AIRTABLE.mima;
const SD = STUDIO_AIRTABLE['sample-dojo'];
// Independent of the translator: sample ID -> logical name -> MiMA ID, straight from the two map files.
const sdToMima = new Map(Object.entries(SD.fields).map(([k, id]) => [id as string, MIMA.fields[k] as string]));
const mimaToSd = new Map(Object.entries(MIMA.fields).map(([k, id]) => [id as string, SD.fields[k] as string]));

describe('Airtable maps', () => {
  it("MiMA's map is exactly the IDs the server code uses (one schema), and covers every field ID in the code", () => {
    expect(MIMA.tables).toEqual(CANONICAL_TABLES);
    expect(MIMA.fields).toEqual(canonicalFields());
    expect(MIMA.bases.test.baseId).toBe(PROFILES.test.baseId);
    expect(MIMA.bases.production.baseId).toBe(LIVE_BASE_ID);
    const known = new Set(Object.values(MIMA.fields));
    for (const f of fs.readdirSync('server').filter((x) => x.endsWith('.mjs'))) {
      const code = fs.readFileSync(`server/${f}`, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of code.matchAll(/\bfld[A-Za-z0-9]{14}\b/g)) expect(known.has(m[0]), `${f}: ${m[0].slice(0, 5)}… not in the map`).toBe(true);
    }
    expect(createTranslator(MIMA)).toBeNull();
  });

  it('Sample Dojo map validates; a broken map is refused', () => {
    expect(validateAirtableMap(SD)).toEqual([]);
    const { 'F.date': _drop, ...rest } = SD.fields;
    expect(validateAirtableMap({ ...SD, fields: rest })).toContain('fields.F.date: missing or bad id');
    expect(validateAirtableMap({ ...SD, tables: { ...SD.tables, students: MIMA.tables.students } })).toContain('tables.students: MiMA table id');
    expect(validateAirtableMap({ ...SD, bases: { test: { baseId: MIMA.bases.test.baseId } } })).toContain('uses a MiMA base id');
    expect(() => createTranslator({ ...SD, fields: rest })).toThrow(/invalid/);
  });

  it('base guard: Sample Dojo only on its mock TEST base; never a MiMA base; never production', () => {
    expect(assertBaseForStudio(SD.bases.test.baseId, 'test', SD)).toBe('appSampleDojoMock');
    expect(() => assertBaseForStudio(MIMA.bases.test.baseId, 'test', SD)).toThrow(/never use a MiMA base/);
    expect(() => assertBaseForStudio(LIVE_BASE_ID, 'test', SD)).toThrow(/never use a MiMA base/);
    expect(() => assertBaseForStudio('appAnotherBase0001', 'test', SD)).toThrow();
    expect(() => assertBaseForStudio(SD.bases.test.baseId, 'production', SD)).toThrow(/fictional/);
    expect(() => loadSecureConfig({ ...ENV, STUDIO_ID: 'sample-dojo', AIRTABLE_BASE_ID: MIMA.bases.test.baseId })).toThrow(/never use a MiMA base/);
    expect(loadSecureConfig({ ...ENV, STUDIO_ID: 'sample-dojo' }).baseId).toBe('appSampleDojoMock');
    // JSON of the config is unchanged in shape (the map is not enumerable).
    expect(Object.keys(loadSecureConfig({ ...ENV, STUDIO_ID: 'sample-dojo' }))).toEqual(Object.keys(loadSecureConfig(ENV)));
  });

  it('every Sample Dojo request uses its base, tables, fields and names; results equal MiMA', async () => {
    const mimaRun = JSON.parse(JSON.stringify(await runAllReads(loadSecureConfig(ENV), createResponder({ allFieldIds: fixtureFieldIds() }))));
    // TEST is a LIVE duplicate (22 Nov 2026) so MiMA now also reads the tag field; Sample Dojo's mock base has none. Compare without it.
    const stripTag = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (k, x) => (k === 'fldDemoZHoykdiCNX' ? undefined : x)));
    const mimaRunNoTag = stripTag(mimaRun) as typeof mimaRun;
    const cfg = loadSecureConfig({ ...ENV, STUDIO_ID: 'sample-dojo' });
    const responder = createResponder({ allFieldIds: fixtureFieldIds().map((id: string) => mimaToSd.get(id) ?? id), toCanon: (id: string) => sdToMima.get(id) ?? id });
    const sdRun = JSON.parse(JSON.stringify(await runAllReads(cfg, responder)));
    const mimaIds = [...(Object.values(MIMA.bases) as { baseId: string }[]).map((b) => b.baseId), ...Object.values(MIMA.tables), ...Object.values(MIMA.fields)] as string[];
    let formulas = '';
    for (const step of sdRun) {
      for (const c of step.calls) {
        const u = new URL(c.url);
        expect(u.pathname.split('/')[2], `${step.step} base`).toBe('appSampleDojoMock');
        const text = decodeURIComponent(c.url) + JSON.stringify(c.body ?? null);
        for (const id of mimaIds) expect(text.includes(id), `${step.step}: sent a MiMA id`).toBe(false);
        formulas += (u.searchParams.get('filterByFormula') || '') + '|' + u.searchParams.getAll('sort[0][field]').join(',');
      }
    }
    expect(formulas).not.toContain('{attendance_date}');
    expect(formulas).toContain('{class_date}');
    expect(formulas).toContain('student_full_name');
    expect(sdRun.map((s: { step: string }) => s.step)).toEqual(mimaRun.map((s: { step: string }) => s.step));
    for (let i = 0; i < sdRun.length; i++) {
      expect(sdRun[i].calls.length, sdRun[i].step).toBe(mimaRun[i].calls.length);
      expect(JSON.stringify(sdRun[i].result ?? sdRun[i].error), sdRun[i].step).toBe(JSON.stringify(mimaRunNoTag[i].result ?? mimaRunNoTag[i].error));
    }
  });
});
