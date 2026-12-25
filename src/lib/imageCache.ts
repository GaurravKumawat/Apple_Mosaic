import { useSettingsStore } from '../store/settings';
import { isWebApiUrl } from './apiBase';

/**
 * Persistent artwork cache (Cache Storage, shared with the service worker).
 *
 * Every artwork image that loads in the page is written here, and the service
 * worker serves image requests cache-first from the same bucket. That means
 * covers are downloaded once and then appear instantly while browsing, and
 * they are also available offline.
 */
export const IMAGE_CACHE = 'am-images-v1';
export const IMAGE_CACHE_EVENT = 'am-image-cache';

const IMAGE_HOST_RE = /(^|\.)(mzstatic\.com|googleusercontent\.com|ggpht\.com|ytimg\.com|gstatic\.com)$/i;
const inflight = new Set<string>();

export function isCacheableImageUrl(raw?: string | null): boolean {
  if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) return false;
  try {
    const url = new URL(raw, location.origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (isWebApiUrl(url, '/api/img')) return true;
    if (url.origin === location.origin) {
      return /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(url.pathname);
    }
    return IMAGE_HOST_RE.test(url.hostname);
  } catch {
    return false;
  }
}

/** Store one image in the persistent artwork cache (no-op when already cached). */
export async function cacheImage(raw?: string | null): Promise<void> {
  if (!raw || typeof caches === 'undefined') return;
  if (!useSettingsStore.getState().cacheArtwork) return;
  if (!isCacheableImageUrl(raw)) return;

  let href: string;
  try {
    href = new URL(raw, location.origin).href;
  } catch {
    return;
  }
  if (inflight.has(href)) return;
  inflight.add(href);
  try {
    const cache = await caches.open(IMAGE_CACHE);
    if (await cache.match(href)) return;

    const sameOrigin = new URL(href).origin === location.origin;
    let res: Response;
    try {
      res = await fetch(href, { mode: sameOrigin ? 'same-origin' : 'cors', credentials: 'omit' });
    } catch {
      // Host does not allow CORS reads — the service worker still caches the
      // opaque image response when it intercepts the <img> request.
      return;
    }
    if (!res || !(res.ok || res.type === 'opaque')) return;
    if (await cache.match(href)) return;
    await cache.put(href, res.clone());
    window.dispatchEvent(new Event(IMAGE_CACHE_EVENT));
  } catch {
    /* best effort — never break artwork rendering */
  } finally {
    inflight.delete(href);
  }
}

/** Mirror the artwork-cache preference to the service worker. */
function postImageCacheFlag(enabled: boolean) {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.ready
    .then((reg) => {
      (reg.active || navigator.serviceWorker.controller)?.postMessage({ type: 'SET_IMAGE_CACHE', enabled });
    })
    .catch(() => {
      /* service worker unavailable */
    });
}

function cacheVisibleImages() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('img').forEach((img) => {
    if (img.complete && img.naturalWidth > 0) void cacheImage(img.currentSrc || img.src);
  });
}

/**
 * Listen for every image that finishes loading in the document and cache it.
 * Returns a cleanup function.
 */
export function installImageCache(): () => void {
  const onLoad = (e: Event) => {
    const t = e.target as HTMLElement | null;
    if (t && t.tagName === 'IMG') {
      const img = t as HTMLImageElement;
      void cacheImage(img.currentSrc || img.src);
    }
  };
  document.addEventListener('load', onLoad, true);
  // Catch images that already finished before this listener was attached.
  cacheVisibleImages();

  // Keep the service worker's cache-first image handler in sync with the setting.
  postImageCacheFlag(useSettingsStore.getState().cacheArtwork);
  const unsubscribe = useSettingsStore.subscribe((s, prev) => {
    if (s.cacheArtwork === prev.cacheArtwork) return;
    postImageCacheFlag(s.cacheArtwork);
    if (s.cacheArtwork) cacheVisibleImages();
  });

  return () => {
    document.removeEventListener('load', onLoad, true);
    unsubscribe();
  };
}

export interface ImageCacheStats {
  count: number;
  bytes: number;
}

export async function getImageCacheStats(): Promise<ImageCacheStats> {
  if (typeof caches === 'undefined') return { count: 0, bytes: 0 };
  try {
    const cache = await caches.open(IMAGE_CACHE);
    const keys = await cache.keys();
    let bytes = 0;
    for (const req of keys) {
      try {
        const res = await cache.match(req);
        if (!res) continue;
        if (res.type === 'opaque') {
          // Opaque responses don't expose their size; use a typical cover size.
          bytes += 48 * 1024;
          continue;
        }
        const len = Number(res.headers.get('content-length'));
        if (len > 0) bytes += len;
        else bytes += (await res.clone().blob()).size;
      } catch {
        /* ignore one unreadable entry */
      }
    }
    return { count: keys.length, bytes };
  } catch {
    return { count: 0, bytes: 0 };
  }
}

export async function clearImageCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(IMAGE_CACHE);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(IMAGE_CACHE_EVENT));
}
