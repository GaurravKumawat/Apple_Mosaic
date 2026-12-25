import { webApiUrl } from './apiBase';

/**
 * Route artwork through the backend image proxy. YouTube / Google hosts throttle
 * hot-linked images (429) and lack CORS headers (breaking canvas colour sampling),
 * so proxying keeps thumbnails reliable and lets the ambient palette extractor read
 * pixels. mzstatic (Apple) images support CORS and are left untouched.
 */
const PROXY_HOSTS = new Set([
  'music.youtube.com',
  'yt3.googleusercontent.com',
  'yt3.ggpht.com',
  'i.ytimg.com',
  'lh3.googleusercontent.com',
]);

export function imgUrl(u?: string | null): string {
  if (!u) return '';
  if (u.startsWith('/api/img')) return webApiUrl(u);
  try {
    const parsed = new URL(u);
    if (parsed.protocol === 'https:' && PROXY_HOSTS.has(parsed.hostname)) {
      return webApiUrl(`/api/img?u=${encodeURIComponent(u)}`);
    }
  } catch {
    /* not an absolute URL – use as-is */
  }
  return u;
}
