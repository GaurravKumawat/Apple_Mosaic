/**
 * Same-origin image proxy for artwork hosts that throttle hot-linking or lack
 * CORS headers. Shared by the Express server (`server/index.mjs`) and the
 * Vercel metadata functions (`api/[...path].js`).
 */
import { TTLCache, fetchWithTimeout } from './cache.mjs';

const imgCache = new TTLCache(600);
const IMG_HOSTS = new Set([
  'music.youtube.com',
  'yt3.googleusercontent.com',
  'yt3.ggpht.com',
  'i.ytimg.com',
  'lh3.googleusercontent.com',
  'is1-ssl.mzstatic.com',
  'is2-ssl.mzstatic.com',
  'is3-ssl.mzstatic.com',
  'is4-ssl.mzstatic.com',
  'is5-ssl.mzstatic.com',
]);
const imgInflight = new Map();

// Google's thumbnail URLs accept an on-the-fly resize directive. Cards render at
// ~200 CSS px (≈400 device px on retina), so ask for 400px variants instead of
// the full 544px images to cut bytes and upstream latency.
function shrinkGoogleThumb(url) {
  if (url.hostname !== 'yt3.googleusercontent.com' && url.hostname !== 'yt3.ggpht.com' && url.hostname !== 'lh3.googleusercontent.com') {
    return url;
  }
  const shrunk = url.href.replace(/=w\d+-h\d+(-[a-z0-9,-]+)?$/i, '=w400-h400$1');
  return shrunk !== url.href ? new URL(shrunk) : url;
}

async function fetchImage(url) {
  const upstream = await fetchWithTimeout(url.href, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Referer: 'https://music.youtube.com/',
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    },
  }, 12000);
  if (!upstream.ok) {
    upstream.body?.cancel?.().catch(() => {});
    const err = new Error(`Upstream responded ${upstream.status}`);
    err.status = upstream.status === 404 ? 404 : 502;
    throw err;
  }
  const type = upstream.headers.get('content-type') || 'image/jpeg';
  if (!/^image\//i.test(type)) {
    upstream.body?.cancel?.().catch(() => {});
    const err = new Error('Upstream did not return an image');
    err.status = 502;
    throw err;
  }
  const buf = Buffer.from(await upstream.arrayBuffer());
  return { buf, type };
}

/** Validate `raw` and return `{ buf, type }` for the proxied image. */
export async function getProxiedImage(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    const err = new Error('Invalid image url');
    err.status = 400;
    throw err;
  }
  const hostOk =
    url.protocol === 'https:' &&
    IMG_HOSTS.has(url.hostname) &&
    (url.hostname !== 'music.youtube.com' || url.pathname.startsWith('/image/'));
  if (!hostOk) {
    const err = new Error('Image host not allowed');
    err.status = 400;
    throw err;
  }
  const key = shrinkGoogleThumb(url).href;
  const hit = imgCache.get(key);
  if (hit) return hit;
  let pending = imgInflight.get(key);
  if (!pending) {
    pending = fetchImage(new URL(key))
      .then((result) => {
        imgCache.set(key, result, 6 * 60 * 60_000);
        return result;
      })
      .finally(() => imgInflight.delete(key));
    imgInflight.set(key, pending);
  }
  return pending;
}
