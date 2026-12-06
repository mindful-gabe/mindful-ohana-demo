// Platform phase 4: MiMA's server Airtable traffic (every client method: URL, query, body) and what each method
// returns are byte-identical to the recording taken BEFORE the studio map (GEN=1 regenerates; only with approval).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
// @ts-expect-error plain .mjs
import { createResponder, fixtureFieldIds, runAllReads } from './airtableDriver.mjs';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig } from '../../../server/secure.mjs';

const GOLDEN = 'tests/platform/phase4/airtable-reads.golden.json';
const FAKE_ENV = { AIRTABLE_PAT: 'patFAKEgolden0001.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', MIMA_OFFICE_WRITES: '1',
  // v1.14.18: the golden pins the OLD flag defaults (MIMA_FLAG_DEFAULTS=0) so it keeps proving the reads are unchanged.
  MIMA_FLAG_DEFAULTS: '0' };

describe('MiMA server Airtable reads (golden)', () => {
  for (const profile of ['test', 'production']) {
    it(`${profile} profile: every request and result unchanged`, async () => {
      const cfg = loadSecureConfig({ ...FAKE_ENV, AIRTABLE_PROFILE: profile });
      const responder = createResponder({ allFieldIds: fixtureFieldIds() });
      const transcript = JSON.parse(JSON.stringify(await runAllReads(cfg, responder))).slice(0, 28); // the 28 recorded steps
      const file = GOLDEN.replace('.golden.json', `.${profile}.golden.json`);
      if (process.env.GEN === '1') fs.writeFileSync(file, JSON.stringify(transcript, null, 1) + '\n');
      const golden = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(transcript.length).toBe(28);
      expect(JSON.stringify(transcript)).toBe(JSON.stringify(golden));
    });
  }
});
