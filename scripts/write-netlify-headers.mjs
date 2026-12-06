// Writes <outDir>/_headers from server/siteHeaders.mjs (Netlify applies it to static files).
import fs from 'node:fs';
import path from 'node:path';
import { headersFile } from '../server/siteHeaders.mjs';
const out = path.resolve(process.argv[2] || 'dist-netlify');
fs.writeFileSync(path.join(out, '_headers'), headersFile());
console.log(`wrote ${path.relative(process.cwd(), path.join(out, '_headers'))}`);
