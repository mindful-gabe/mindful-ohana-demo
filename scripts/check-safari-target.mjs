// Platform reliability: checks a built bundle still runs on older iPad Safari. Usage: node scripts/check-safari-target.mjs [dist-netlify]
// v1.10.2 (old-iPad incident 18 Nov 2026): the build targets Safari 12 / iOS 12.
// - every JS file parses as ES2020 minus ?. ?? and BigInt (= Safari 12: optional catch binding, import(); no optional chaining, ??, class fields, logical assignment, static blocks ...)
// - no regex lookbehind (?<= (?<! and no regex d / v flags, as a literal OR a string handed to new RegExp(): Safari before
//   16.4 throws "SyntaxError" the moment such a regex is built, and no bundler can transpile it (this is what broke the
//   roster on Gabe's older iPad: "Could not load the roster (app error: SyntaxError)")
// - none of the unpolyfilled newer APIs the app must not depend on.
// v1.10.4 (old iPad, today-only failure 18 Nov 2026): also RegExp(..., 'd'/'v') flag strings, lookbehind in template
//   strings, findLastIndex / toSorted / groupBy / fromAsync / withResolvers / hasIndices. Self-tested in tests/v1104today.test.ts.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const acorn = require('acorn');
// tiny AST walker (no extra dependency)
const walkAst = { full(node, cb) { if (!node || typeof node.type !== 'string') return; cb(node); for (const k in node) { const v = node[k]; if (Array.isArray(v)) for (const c of v) walkAst.full(c, cb); else if (v && typeof v === 'object' && typeof v.type === 'string') walkAst.full(v, cb); } } };
const dist = path.resolve(process.argv[2] || 'dist-netlify');
// v1.10.4: + findLastIndex, change-array-by-copy, groupBy, Array.fromAsync, Promise.withResolvers, RegExp hasIndices
// (all newer than Safari 15.0 and not polyfilled in src/platform/polyfills.ts).
const banned = [
  [/\bstructuredClone\(/, 'structuredClone'],
  [/\.findLast(Index)?\(/, 'findLast / findLastIndex'],
  [/\bAbortSignal\.(timeout|any)\(/, 'AbortSignal.timeout / any'],
  [/\.(toSorted|toReversed|toSpliced)\(/, 'change-array-by-copy (toSorted ...)'],
  [/\b(Object|Map)\.groupBy\(/, 'groupBy'],
  [/\bArray\.fromAsync\(/, 'Array.fromAsync'],
  [/\bPromise\.withResolvers\(/, 'Promise.withResolvers'],
  [/\.hasIndices\b/, 'RegExp hasIndices (d flag)'],
];
/** RegExp("…", "gd") / new RegExp(x, 'v'): the flags string is only checked when the engine builds it, so look at it here. */
function regexpCallFlags(node) {
  if ((node.type !== 'NewExpression' && node.type !== 'CallExpression') || !node.callee) return null;
  const c = node.callee;
  const named = (c.type === 'Identifier' && c.name === 'RegExp') || (c.type === 'MemberExpression' && !c.computed && c.property && c.property.name === 'RegExp');
  if (!named) return null;
  const f = node.arguments && node.arguments[1];
  if (f && f.type === 'Literal' && typeof f.value === 'string') return f.value;
  if (f && f.type === 'TemplateLiteral' && f.expressions.length === 0) return f.quasis.map((q) => q.value.cooked).join('');
  return null;
}
const LOOKBEHIND = /\(\?<[=!]/;
const problems = [];
let n = 0;
(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.js') && f !== 'legacy-check.js') {
      n++;
      const t = fs.readFileSync(p, 'utf8');
      const isScript = f === 'sw.js' || (f.startsWith('workbox-') && !f.includes('window'));
      try {
        const ast = acorn.parse(t, { ecmaVersion: 2020, sourceType: isScript ? 'script' : 'module' });
        walkAst.full(ast, (node) => {
          // ES2020 parses (Safari 12 has dynamic import() and import.meta), but not ?. ?? or BigInt literals:
          if (node.type === 'ChainExpression') problems.push(`${f}: optional chaining ?. at ${node.start}`);
          if (node.type === 'LogicalExpression' && node.operator === '??') problems.push(`${f}: ?? at ${node.start}`);
          if (node.type === 'Literal' && node.bigint) problems.push(`${f}: BigInt literal at ${node.start}`);
          if (node.type === 'Literal' && node.regex) {
            if (LOOKBEHIND.test(node.regex.pattern)) problems.push(`${f}: regex lookbehind /${node.regex.pattern.slice(0, 50)}/`);
            if (/[dv]/.test(node.regex.flags)) problems.push(`${f}: regex flag ${node.regex.flags}`);
          } else if (node.type === 'Literal' && typeof node.value === 'string' && LOOKBEHIND.test(node.value)) {
            problems.push(`${f}: lookbehind in a string (new RegExp?) "${node.value.slice(0, 50)}"`);
          } else if (node.type === 'TemplateElement' && LOOKBEHIND.test(node.value.cooked || node.value.raw || '')) {
            problems.push(`${f}: lookbehind in a template string (new RegExp?)`);
          }
          const rf = regexpCallFlags(node);
          if (rf !== null && /[dv]/.test(rf)) problems.push(`${f}: new RegExp(..., "${rf}") uses the d / v flag at ${node.start}`);
        });
      } catch (e) {
        problems.push(`${f}: not Safari 12 syntax (${e.message})`);
      }
      for (const [re, name] of banned) if (re.test(t)) problems.push(`${f}: uses ${name}`);
    }
  }
})(dist);
if (problems.length) {
  console.error('Old-Safari (12) check FAILED:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log(`Old-Safari (12) check passed (${n} JS files: Safari 12 syntax, no regex lookbehind).`);
