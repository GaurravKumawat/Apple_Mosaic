/**
 * Post-build step: inject the hashed asset list and a fresh cache version into
 * dist/sw.js so the service worker precaches the whole app shell, and emit
 * dist/sw-manifest.json consumed by the client (src/store/offline.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const swPath = path.join(DIST, 'sw.js');

if (!fs.existsSync(swPath)) {
  console.warn('[sw] dist/sw.js not found — skipping offline manifest injection');
  process.exit(0);
}

const assetsDir = path.join(DIST, 'assets');
const files = fs.existsSync(assetsDir)
  ? fs
      .readdirSync(assetsDir)
      .filter((f) => /\.(js|css|woff2?|png|jpe?g|svg|webp)$/i.test(f))
      .sort()
  : [];

const assets = Array.from(
  new Set([
    '/',
    '/index.html',
    '/favicon.svg',
    '/logo.png',
    '/Apple%20Music.png',
    '/manifest.webmanifest',
    ...files.map((f) => `/assets/${f}`),
  ]),
);
const version = `am-shell-v${Date.now().toString(36)}`;

let sw = fs.readFileSync(swPath, 'utf8');
if (!sw.includes('__SW_CACHE_NAME__') || !sw.includes('/*__PRECACHE__*/[]')) {
  console.warn('[sw] placeholders already consumed or missing — writing manifest only');
} else {
  sw = sw
    .replace('__SW_CACHE_NAME__', version)
    .replace('/*__PRECACHE__*/[]', JSON.stringify(assets));
  fs.writeFileSync(swPath, sw);
}

fs.writeFileSync(
  path.join(DIST, 'sw-manifest.json'),
  JSON.stringify({ version, cache: version, assets }, null, 2),
);
console.log(`[sw] precache manifest injected (${assets.length} assets, ${version})`);
