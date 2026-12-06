// VitePWA writes dist/sw.js at the end of the build, so this runs after `vite build`
// and appends a GET_VERSION / SKIP_WAITING handshake if it is not already there.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = process.argv[2] || 'dist';
const swPath = path.join(root, outDir, 'sw.js');
const versionPath = path.join(root, outDir, 'version.json');

if (!fs.existsSync(swPath) || !fs.existsSync(versionPath)) {
  console.error('append-sw-version: dist/sw.js or dist/version.json is missing');
  process.exit(1);
}

const version = JSON.parse(fs.readFileSync(versionPath, 'utf8')).version;
if (typeof version !== 'string' || !version) {
  console.error('append-sw-version: version.json has no version');
  process.exit(1);
}

const marker = '/* mima-app-version */';
const snippet = `\n${marker}\nself.addEventListener('message', (event) => {\n  if (event.data && event.data.type === 'GET_VERSION') {\n    const port = event.ports && event.ports[0];\n    if (port) port.postMessage({ version: ${JSON.stringify(version)} });\n  }\n  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();\n});\n`;

let current = fs.readFileSync(swPath, 'utf8');
if (!current.includes(marker)) {
  current += snippet;
  fs.writeFileSync(swPath, current);
}

// v1.14.12 (Gabe: an iPhone in Safari stuck on v1.8.6): on activate, delete every cache an OLDER build left behind. Workbox's
// cleanupOutdatedCaches only removes its own older precache formats, and our cacheId (the cache-name prefix) changes with
// every version, so old builds' caches stayed. Keeps only the caches whose names start with THIS build's prefix.
const cleanupMarker = '/* mima-old-cache-cleanup */';
const prefix = (/setCacheNameDetails\(\{prefix:"([^"]+)"\}\)/.exec(current) || [])[1];
if (!prefix) {
  console.error('append-sw-version: no cache prefix (setCacheNameDetails) found in sw.js');
  process.exit(1);
}
if (!current.includes(cleanupMarker)) {
  // v1.14.12: workbox's own self.skipWaiting() runs inside its async loader callback, which Chromium did not honour on an
  // update() check (the new worker stayed "waiting"; verify-v11412-sw.mjs). Calling it from a top-level install listener
  // is the reliable form: the new worker activates by itself as soon as it is installed (no page reload).
  // v1.14.25 (Gabe 22 Nov, LIVE update loop; found with real service workers): with an older page open, Chromium often
  // ignores a skipWaiting() made DURING install and the new worker stays "installed" (waiting) for good. The same call made
  // AFTER install, while the worker waits, activates it at once (that is what an update tap's SKIP_WAITING does). So the new
  // worker also asks again 1.5 / 4 / 9 / 20 s after install by itself: no page code needed (an old page may never ask).
  current += `\n${cleanupMarker}\nself.addEventListener('install', () => { self.skipWaiting(); [1500, 4000, 9000, 20000].forEach((ms) => setTimeout(() => { self.skipWaiting(); }, ms)); });\nself.addEventListener('activate', (event) => {\n  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.indexOf(${JSON.stringify(prefix + '-')}) !== 0).map((k) => caches.delete(k)))).catch(() => undefined));\n});\n`;
  fs.writeFileSync(swPath, current);
}
// v1.14.25 (Gabe 22 Nov: LIVE desktop Chrome / iPad looping "New version — tap to update" -> "Updating…" -> the same banner):
// the old page's OWN update code is what failed, and we can't change code that is already on a device. This worker can:
// when it takes over FROM an older worker, it asks every open page what it runs (MIMA_SW_ACTIVATED). Pages on v1.14.25+
// answer and update themselves; a page that does not answer within 3 s is an older build, so the worker reloads it, and the
// reload is served by THIS worker = the new build. A first install (no older worker) reloads nothing.
const rescueMarker = '/* mima-rescue-old-pages */';
if (!current.includes(rescueMarker)) {
  current += `\n${rescueMarker}\nlet mimaHadOlderWorker = false;\nself.addEventListener('install', () => { mimaHadOlderWorker = !!(self.registration && self.registration.active); });\nself.addEventListener('activate', (event) => {\n  if (!mimaHadOlderWorker) return;\n  event.waitUntil((async () => {\n    try { await self.clients.claim(); } catch (e) { /* already claimed */ }\n    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });\n    await Promise.all(pages.map((page) => new Promise((resolve) => {\n      let answered = false;\n      try {\n        const channel = new MessageChannel();\n        channel.port1.onmessage = () => { answered = true; resolve(); };\n        page.postMessage({ type: 'MIMA_SW_ACTIVATED', version: ${JSON.stringify(version)} }, [channel.port2]);\n      } catch (e) { /* the page cannot take messages: treat as old */ }\n      setTimeout(() => {\n        if (!answered && typeof page.navigate === 'function') page.navigate(page.url).catch(() => undefined);\n        resolve();\n      }, 3000);\n    })));\n  })());\n});\n`;
  fs.writeFileSync(swPath, current);
}
if (!current.includes(marker) || !current.includes(JSON.stringify(version))) {
  console.error('append-sw-version: failed to stamp', version, 'into dist/sw.js');
  process.exit(1);
}
console.log('SW version handshake:', version);
