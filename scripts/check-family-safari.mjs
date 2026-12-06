// Phase 5: extra old-iPad checks for the family/kids/staff bundles, run after `npm run build:netlify`
// (the platform's check-safari-target.mjs already parses every file as ES2022). Usage: node scripts/check-family-safari.mjs [dist-netlify]
// - no post-Safari-15.0 JS APIs or CSS features in the family chunks
// - gzip size budget so the first load stays quick on an old iPad over studio Wi-Fi
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const dist = path.resolve(process.argv[2] || 'dist-netlify');
const assets = path.join(dist, 'assets');
const BUDGET = { js: 75 * 1024, css: 14 * 1024 }; // gzip bytes, family entry + its chunks
const JS = [[/\.at\(-?\d/, '.at()'], [/crypto\.randomUUID\(/, 'crypto.randomUUID'], [/\.toSorted\(|\.toReversed\(/, 'toSorted/toReversed'], [/\bObject\.groupBy\(/, 'Object.groupBy'], [/\.showModal\(/, 'dialog.showModal']];
const CSS = [[/:has\(/, ':has()'], [/\d(dvh|svh|lvh)\b/, 'dynamic viewport units'], [/color-mix\(/, 'color-mix'], [/@container\b/, '@container'], [/@layer\b/, '@layer']];
const html = fs.readFileSync(path.join(dist, 'family.html'), 'utf8');
const entry = [...html.matchAll(/(?:src|href)="\/assets\/([^"]+\.(?:js|css))"/g)].map((m) => m[1]);
// follow static imports from the family entry so shared chunks count too
const seen = new Set();
const queue = [...entry];
while (queue.length) {
  const f = queue.shift();
  if (seen.has(f) || !fs.existsSync(path.join(assets, f))) continue;
  seen.add(f);
  if (f.endsWith('.js')) for (const m of fs.readFileSync(path.join(assets, f), 'utf8').matchAll(/["'`]\.\/([\w.-]+\.(?:js|css))["'`]/g)) queue.push(m[1]);
}
const problems = [];
const size = { js: 0, css: 0 };
for (const f of seen) {
  const t = fs.readFileSync(path.join(assets, f), 'utf8');
  const kind = f.endsWith('.css') ? 'css' : 'js';
  size[kind] += zlib.gzipSync(t).length;
  for (const [re, name] of kind === 'js' ? JS : CSS) if (re.test(t)) problems.push(`${f}: ${name}`);
}
for (const k of ['js', 'css']) if (size[k] > BUDGET[k]) problems.push(`family ${k} is ${(size[k] / 1024).toFixed(1)} KB gzip (budget ${BUDGET[k] / 1024} KB)`);
if (!seen.size) problems.push('family.html references no assets');
if (problems.length) {
  console.error('Family Safari 15 check FAILED:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log(`Family Safari 15 check passed (${seen.size} files; JS ${(size.js / 1024).toFixed(1)} KB, CSS ${(size.css / 1024).toFixed(1)} KB gzip).`);
