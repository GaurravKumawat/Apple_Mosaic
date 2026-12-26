/*
 * Apple Music Web — offline app-shell + artwork cache service worker.
 *
 * The cache name and precache list are injected at build time by
 * scripts/inject-sw.mjs (run as part of `npm run build`).
 *
 * Strategy:
 *   - navigations: network-first, falling back to the cached index.html
 *   - same-origin static assets: cache-first (hashed bundles are immutable)
 *   - artwork images (iTunes / YouTube / /api/img): cache-first into a
 *     persistent `am-images-v1` bucket, so covers are fetched once and then
 *     load instantly (and offline) while browsing
 *   - other /api/*, /sb/* (Supabase proxy), /sw.js and /sw-manifest.json are
 *     never intercepted
 *   - downloaded music lives in IndexedDB (see src/store/downloads.ts)
 */
const SHELL_CACHE = '__SW_CACHE_NAME__';
const PRECACHE = /*__PRECACHE__*/[];
const IMAGE_CACHE = 'am-images-v1';
const FLAGS_CACHE = 'am-flags-v1';
const IMAGE_FLAG_URL = '/__image-cache-enabled';
const IMAGE_CACHE_MAX = 900;
const IMAGE_CACHE_TRIM_TO = 700;
const IMAGE_HOST_RE = /(^|\.)(mzstatic\.com|googleusercontent\.com|ggpht\.com|ytimg\.com|gstatic\.com)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      const assets = PRECACHE.length
        ? PRECACHE
        : ['/', '/index.html', '/favicon.svg', '/logo.png', '/Apple%20Music.png'];
      await Promise.all(
        assets.map(async (url) => {
          try {
            const res = await fetch(url, { cache: 'reload' });
            if (res && res.ok) await cache.put(url, res.clone());
          } catch {
            /* individual failures are tolerated; status will report partial */
          }
        }),
      );
      // Make sure the SPA document is stored under both keys.
      try {
        const cached = (await cache.match('/')) || (await cache.match('/index.html'));
        let html = cached ? await cached.clone().text() : '';
        if (!html) {
          const res = await fetch('/', { cache: 'reload' });
          if (res && res.ok) html = await res.text();
        }
        if (html) {
          const headers = { 'Content-Type': 'text/html; charset=UTF-8' };
          await cache.put('/', new Response(html, { headers }));
          await cache.put('/index.html', new Response(html, { headers }));
        }
      } catch {
        /* ignore */
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => k.startsWith('am-shell-') && k !== SHELL_CACHE)
            .map((k) => caches.delete(k)),
        );
      } catch {
        /* ignore */
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data.type === 'SET_IMAGE_CACHE') {
    event.waitUntil(setImageCacheEnabled(!!event.data.enabled));
  }
});

/** The "Cache artwork as it loads" setting is mirrored in a tiny flag cache. */
async function imageCacheEnabled() {
  try {
    const flags = await caches.open(FLAGS_CACHE);
    const flag = await flags.match(IMAGE_FLAG_URL);
    return !flag || (await flag.text()) !== 'off';
  } catch {
    return true;
  }
}

async function setImageCacheEnabled(enabled) {
  try {
    const flags = await caches.open(FLAGS_CACHE);
    if (enabled) await flags.delete(IMAGE_FLAG_URL);
    else await flags.put(IMAGE_FLAG_URL, new Response('off'));
  } catch {
    /* ignore */
  }
}

function isImageRequest(req, url) {
  if (req.destination === 'image') return true;
  if (url.origin === self.location.origin) return url.pathname === '/api/img';
  return IMAGE_HOST_RE.test(url.hostname);
}

async function trimImageCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length <= IMAGE_CACHE_MAX) return;
    const excess = keys.length - IMAGE_CACHE_TRIM_TO;
    await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
  } catch {
    /* ignore */
  }
}

async function handleImage(req, url) {
  const enabled = await imageCacheEnabled();
  const cache = await caches.open(IMAGE_CACHE);
  if (enabled) {
    const cached = await cache.match(req, { ignoreVary: true });
    if (cached) return cached;
  }

  let fresh = null;
  try {
    if (url.origin !== self.location.origin) {
      // Prefer a readable CORS response (so the client can measure/use it);
      // fall back to the original request for hosts without CORS headers.
      try {
        fresh = await fetch(new Request(req.url, { mode: 'cors', credentials: 'omit' }));
      } catch {
        fresh = await fetch(req);
      }
    } else {
      fresh = await fetch(req);
    }
  } catch (err) {
    if (enabled) {
      const fallback = await cache.match(req, { ignoreVary: true });
      if (fallback) return fallback;
    }
    throw err;
  }

  if (enabled && fresh && (fresh.ok || fresh.type === 'opaque')) {
    const copy = fresh.clone();
    cache
      .put(req, copy)
      .then(() => trimImageCache(cache))
      .catch(() => {});
  }
  return fresh;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (req.headers.has('range')) return;

  // Artwork images (same-origin proxy, iTunes, YouTube thumbnails): cache-first.
  if (isImageRequest(req, url)) {
    event.respondWith(handleImage(req, url));
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  // Same-origin Supabase proxy (Vercel rewrite): live auth/library data must
  // always hit the network, never the static-asset cache below.
  if (url.pathname.startsWith('/sb/')) return;
  if (url.pathname === '/sw.js' || url.pathname === '/sw-manifest.json') return;

  // SPA navigations: network-first, cached shell as fallback.
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.ok) {
            const type = fresh.headers.get('content-type') || '';
            if (type.includes('text/html')) {
              try {
                const html = await fresh.clone().text();
                const headers = { 'Content-Type': 'text/html; charset=UTF-8' };
                await cache.put('/', new Response(html, { headers }));
                await cache.put('/index.html', new Response(html, { headers }));
              } catch {
                /* ignore */
              }
            }
            return fresh;
          }
          throw new Error('Bad navigation response');
        } catch {
          const cached =
            (await cache.match('/index.html')) ||
            (await cache.match('/')) ||
            (await cache.match(req, { ignoreSearch: true }));
          if (cached) return cached;
          return new Response(
            '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title></head><body style="margin:0;background:#0a0a0c;color:#fff;font-family:system-ui;display:grid;place-items:center;min-height:100vh;text-align:center;padding:24px"><div><h1>You are offline</h1><p style="color:#999">This site has not been cached for offline use yet. Reconnect once to save it.</p></div></body></html>',
            { status: 200, headers: { 'Content-Type': 'text/html; charset=UTF-8' } },
          );
        }
      })(),
    );
    return;
  }

  // Static assets: cache-first, then network and store for next time.
  event.respondWith(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      const cached = await cache.match(req);
      if (cached) return cached;
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok && fresh.type === 'basic') {
          cache.put(req, fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch (err) {
        const fallback = await cache.match(req, { ignoreSearch: true });
        if (fallback) return fallback;
        throw err;
      }
    })(),
  );
});
