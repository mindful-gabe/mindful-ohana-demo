// v1.5.3 production bundle check (runs after `npm run build:netlify`). Fails if the client
// bundle carries anything that belongs only on the server or only in the mock demo:
// PIN values/hashes and their salt, mock fixtures, Airtable base/table/field IDs, tokens.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dist = path.join(root, process.argv[2] || 'dist-netlify');
const { quo: { studioLine } } = JSON.parse(fs.readFileSync(path.join(root, 'src/config/gyms/mima.json'), 'utf8'));
const fixtures = fs.readFileSync(path.join(root, 'src/api/mock/fixtures.ts'), 'utf8');
const salt = /PIN_SALT = '([^']+)'/.exec(fixtures)?.[1];
const testPin = /TEST_PIN = '([^']+)'/.exec(fixtures)?.[1];
const mockHash = salt && testPin ? crypto.createHash('sha256').update(salt + testPin).digest('hex') : null;

const rules = [
  { name: 'mock PIN salt', test: (t) => !!salt && t.includes(salt) },
  { name: 'mock PIN hash', test: (t) => !!mockHash && t.includes(mockHash) },
  { name: 'server PIN hash format', test: (t) => /scrypt:\d+:\d+:\d+:/.test(t) },
  { name: 'session secret / env names', test: (t) => /SESSION_SECRET|MIMA_(STUDIO|COACH|ADMIN)_PIN_HASH|AIRTABLE_PAT/.test(t) },
  { name: 'Airtable base id', test: (t) => /\bapp[A-Za-z0-9]{14}\b/.test(t) },
  { name: 'Airtable table id', test: (t) => /\btbl[A-Za-z0-9]{14}\b/.test(t) },
  { name: 'Airtable field id', test: (t) => /\bfld[A-Za-z0-9]{14}\b/.test(t) },
  { name: 'Airtable token', test: (t) => /\bpat[A-Za-z0-9]{14}\.[a-f0-9]{64}\b/.test(t) },
  { name: 'Airtable API host', test: (t) => t.includes('api.airtable.com') },
  { name: 'mock adapter', test: (t) => t.includes('MockProxyAdapter') || t.includes('mockGuardianShareReply(') && t.includes('MOCK_STATE_VERSION') },
  // v1.7.4: the full-size Coach view / Students' View must show real data or greyed placeholders, never fixtures.
  { name: 'mock fixture record ids', test: (t) => /\brecTEST[A-Za-z0-9]/.test(t) },
  { name: 'mock fixture phone numbers', test: (t) => [...t.matchAll(/\+1[2-9]\d{2}55501\d{2}/g)].some(([phone]) => phone !== studioLine) },
];
const problems = [];
let files = 0;
(function walk(p) {
  for (const f of fs.readdirSync(p)) {
    const q = path.join(p, f);
    if (fs.statSync(q).isDirectory()) walk(q);
    else if (/\.(m?js|html|json|css|webmanifest|txt)$|^_headers$|^_redirects$/.test(f)) {
      files++;
      const t = fs.readFileSync(q, 'utf8');
      for (const r of rules) if (r.test(t)) problems.push(`${path.relative(root, q)}: ${r.name}`);
    }
  }
})(dist);
if (problems.length) {
  console.error('Production bundle check FAILED:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log(`Production bundle check passed (${files} files): no PINs/hashes, mock data, Airtable IDs or tokens.`);
