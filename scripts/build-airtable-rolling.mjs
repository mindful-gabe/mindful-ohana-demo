// Builds the two paste-ready Airtable automation scripts (airtable/rolling/*.js) from src/core.js + src/<name>.main.js.
// Airtable automation scripts are one file each, so the shared core is copied into both. Run: node scripts/build-airtable-rolling.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'airtable', 'rolling');
/** The shared rules block as pasted into the scripts: src/rules.js with `export ` removed (the app imports the file itself). */
export function rulesForScripts() {
  return readFileSync(join(dir, 'src', 'rules.js'), 'utf8').replace(/^export /gm, '');
}
export function buildRolling(name) {
  const main = readFileSync(join(dir, 'src', `${name}.main.js`), 'utf8');
  const core = readFileSync(join(dir, 'src', 'core.js'), 'utf8');
  const [head, ...rest] = main.split(/\n(?=async function main)/);
  return `${head}\n\n${rulesForScripts()}\n${core}\n${rest.join('\n')}`;
}
/**
 * The dry-run cleanup has no write step. The live path
 * (v1.14.18: tagging; there is no delete anywhere) is cut out, so it can only count. cleanup.js keeps the tag step for the
 * later, separate GO.
 */
export function buildCleanupDryRunOnly() {
  const full = buildRolling('cleanup');
  const start = full.indexOf("  if (DRY_RUN) { output.set('tagged', 0); return { ...report, tagged: 0 }; }");
  const end = full.indexOf('\n}\nawait main(Date.now());');
  if (start < 0 || end < 0) throw new Error('cleanup markers not found');
  const head = full.slice(0, start).replace(/^const LIVE_TAGS_OK = .*$/m, '// (no LIVE_TAGS_OK: this build has no tag step)');
  return `${head}  // DRY-RUN-ONLY BUILD: counts only. There is no tag, delete or write step in this script.\n  output.set('tagged', 0);\n  return { ...report, tagged: 0 };${full.slice(end)}`;
}
const HEAD = '// GENERATED from airtable/rolling/src by scripts/build-airtable-rolling.mjs. Paste this whole file into the Airtable script step.\n';
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const n of ['generate', 'cleanup']) writeFileSync(join(dir, `${n}.js`), `${HEAD}${buildRolling(n)}`);
  writeFileSync(join(dir, 'cleanup-dryrun.js'), `${HEAD}// DRY-RUN-ONLY build of CLEANUP: no tag or delete step exists in this file.\n${buildCleanupDryRunOnly()}`);
  console.log('built airtable/rolling/generate.js, cleanup.js and cleanup-dryrun.js');
}
