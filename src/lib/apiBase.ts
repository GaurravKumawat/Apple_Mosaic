/**
 * Where the media/download backend lives.
 *
 * - Empty (the default): same origin. Vite proxies `/api` to :8787 in dev, and
 *   a combined `npm start` deployment serves both frontend and API together.
 * - Production split hosting (Vercel frontend + Docker backend): set
 *   `VITE_API_BASE_URL` at build time, e.g. `https://api.example.com`.
 *   Either `https://api.example.com` or `https://api.example.com/api` works.
 *
 * Browsing metadata, search, lyrics, artwork and stream resolution use the
 * same-origin `/api/*` routes (Vercel Functions in production, Express in dev);
 * only downloads and audio relay fallback need the Docker backend below.
 * Accounts and library sync talk directly to Supabase (see `supabase.ts`).
 */
function normalizeApiBase(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '').replace(/\/api$/i, '');
  if (!trimmed) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

export const API_BASE = normalizeApiBase(import.meta.env.VITE_API_BASE_URL || '');

/** Build an absolute (or same-origin) URL for a backend path such as `/api/download/...`. */
export function apiUrl(path: string): string {
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE}${suffix}`;
}

/**
 * Same-origin metadata API path. In production Vercel Functions serve these;
 * in local/combined hosting the Express server (or Vite proxy) serves them.
 */
export function webApiUrl(path: string): string {
  return path.startsWith('/') ? path : `/${path}`;
}

/** True when `url` points at the same-origin metadata endpoint `path` (e.g. `/api/img`). */
export function isWebApiUrl(url: URL, path: string): boolean {
  try {
    const base = new URL(webApiUrl(path), typeof location !== 'undefined' ? location.origin : 'http://localhost');
    return url.origin === base.origin && url.pathname === base.pathname;
  } catch {
    return false;
  }
}
