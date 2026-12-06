// Platform phase 4: (re)writes server/studios/mima.airtable.mjs from the constants the server code uses, and the
// fictional Sample Dojo mock map (deterministic made-up IDs). Run after test adds Airtable fields/tables:
//   node scripts/platform/make-airtable-maps.mjs   (then npx vitest run tests/platform/phase4)
import { CANONICAL_TABLES, canonicalFields } from '../../server/airtableSchema.mjs';
import { PROFILES, LIVE_BASE_ID } from '../../server/config.mjs';
import fs from 'node:fs';
const fields = canonicalFields();
const j = (o) => JSON.stringify(o, null, 2).replace(/"([A-Za-z_][A-Za-z0-9_]*)":/g, '$1:').replace(/"([^"]+)":/g, "'$1':").replace(/"/g, "'");
const mima = `// Platform phase 4: MiMA's Airtable map (server only; IDs never reach the iPad). Generated once from the constants
// the server code uses (server/airtableSchema.mjs); a test keeps them equal. Bases are pinned per profile and checked
// on every request (server/config.mjs). absent_yes_no differs per base: the production profile uses LIVE_ABSENT_FIELD.
export default Object.freeze({
  studioId: 'mima',
  bases: {
    test: { baseId: '${PROFILES.test.baseId}', label: '${PROFILES.test.label}' },
    production: { baseId: '${LIVE_BASE_ID}', label: '${PROFILES.production.label}' },
  },
  tables: ${j(CANONICAL_TABLES).replace(/\n/g, '\n  ')},
  /** Field names used inside filterByFormula / sort (Airtable formulas need names). Identity for MiMA. */
  fieldNames: {},
  fields: ${j(fields).replace(/\n/g, '\n  ')},
});
`;
fs.writeFileSync(new URL('../../server/studios/', import.meta.url).pathname + 'mima.airtable.mjs', mima);
// Sample Dojo: a fictional MOCK base. Deterministic fake IDs (never a real base); every logical name mapped.
const crypto = await import('node:crypto');
const fake = (prefix, s) => prefix + crypto.createHash('sha256').update('sample-dojo:' + s).digest('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 14);
const sdTables = Object.fromEntries(Object.keys(CANONICAL_TABLES).map((k) => [k, fake('tbl', k)]));
const sdFields = Object.fromEntries(Object.keys(fields).map((k) => [k, fake('fld', k)]));
const sd = `// Platform phase 4: Sample Dojo (FICTIONAL) Airtable map. It points at a MOCK base that does not exist in Airtable:
// the IDs are made up (sha256 of the logical name), so the only thing that can answer them is a local fake
// (tests/platform/phase4, scripts/fake-airtable.mjs). The test profile only; the server refuses sample-dojo on production.
export default Object.freeze({
  studioId: 'sample-dojo',
  mock: true,
  bases: {
    test: { baseId: 'appSampleDojoMock', label: 'Sample Dojo MOCK (no real base)' },
  },
  tables: ${j(sdTables).replace(/\n/g, '\n  ')},
  /** Their base names a few fields differently; formulas and sorts are rewritten to these names. */
  fieldNames: {
    attendance_date: 'class_date',
    student: 'student_full_name',
  },
  fields: ${j(sdFields).replace(/\n/g, '\n  ')},
});
`;
fs.writeFileSync(new URL('../../server/studios/', import.meta.url).pathname + 'sample-dojo.airtable.mjs', sd);
console.log(Object.keys(fields).length, 'fields');
