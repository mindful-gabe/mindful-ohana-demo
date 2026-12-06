// Check release sources for private IDs and credentials. Airtable traffic belongs in the server adapters.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const clientTargets = ['src', 'dist', 'dist-test', 'dist-netlify', 'public', 'index.html', 'family.html'];
const sourceTargets = ['server', 'netlify', 'airtable', 'scripts', 'tests', '.env.example', 'netlify.toml'];

const sharedRules = [
  { name: 'Airtable personal access token', re: /\bpat(?!(?:Demo|FAKE|TEST|Test|Fake|Example|Sample|XXXX))[A-Za-z0-9]{14}\.[a-f0-9]{64}\b/ },
  { name: 'Legacy Airtable API key', re: /\bkey(?=[A-Za-z0-9]*[A-Z])(?=[A-Za-z]*[0-9])[A-Za-z0-9]{14}\b/ },
  { name: 'Unmarked Airtable ID', re: /['"`](?!(?:attendanceHistory|recordExistsClass)['"`])(?:app|tbl|fld|viw|wfl|sel|rec|usr|shr|att)(?!(?:Demo|TEST|Test|Sample|Fake|Example|XXXX))[A-Za-z0-9]{14}['"`]/ },
  { name: 'Deployment or webhook URL', re: /https?:\/\/(?:[\w-]+\.netlify\.app\b|api\.netlify\.com\/build_hooks\/|hooks\.zapier\.com\/hooks\/|script\.google\.com\/macros\/s\/)/i },
  { name: 'Office Inbox bot credential', re: /\bmimabot_[a-z][a-z0-9-]{0,39}_[A-Za-z0-9_-]{43,}\b/ },
  { name: 'Private key block', re: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----(?:\r?\n|\\n)[A-Za-z0-9+/]{32}/ },
];

const clientRules = [
  ...sharedRules,
  { name: 'Bearer token literal', re: /Bearer\s+[A-Za-z0-9._-]{20,}/ },
  { name: 'Direct Airtable REST endpoint', re: /api\.airtable\.com/ },
  { name: 'Direct Airtable content endpoint', re: /content\.airtable\.com/ },
  { name: 'AIRTABLE_* env reference in client', re: /AIRTABLE_[A-Z_]*(TOKEN|KEY|PAT)/ },
];

const problems = [];

function walk(p, rules) {
  if (!fs.existsSync(p)) return;
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const f of fs.readdirSync(p)) walk(path.join(p, f), rules);
    return;
  }
  if (p.endsWith('.map')) {
    problems.push(`${path.relative(root, p)}: source map found in output (disable sourcemaps)`);
    return;
  }
  if (!/\.(m?js|ts|tsx|html|json|css|webmanifest|txt|example|toml)$/.test(p)) return;
  const text = fs.readFileSync(p, 'utf8');
  for (const r of rules) {
    if (r.re.test(text)) problems.push(`${path.relative(root, p)}: ${r.name}`);
  }
}

for (const target of clientTargets) walk(path.join(root, target), clientRules);
for (const target of sourceTargets) walk(path.join(root, target), sharedRules);

if (problems.length) {
  console.error('\nSecret scan FAILED:\n  ' + problems.join('\n  ') + '\n');
  process.exit(1);
}
console.log('Release secret check passed.');
