/**
 * Supabase client for accounts (Auth) and cross-device library sync (Postgres).
 *
 * Both values are public frontend configuration: every request is still
 * protected by Supabase Auth + Row Level Security. Never put a secret or
 * service_role key in `VITE_*` variables.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const CONFIGURED_SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
export const SUPABASE_ANON_KEY = (
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  ''
).trim();

/**
 * On Vercel (`*.vercel.app`) all Supabase traffic goes through the same-origin
 * `/sb/*` rewrite in `vercel.json` (proxied to the Supabase project). This
 * keeps sign-in working on networks whose DNS blocks/resolves *.supabase.co
 * incorrectly. Elsewhere (local dev, self-hosted Express) use the configured
 * project URL directly.
 */
export const SUPABASE_PROXY_PREFIX = '/sb';
export const USE_SUPABASE_PROXY =
  typeof window !== 'undefined' && /\.vercel\.app$/i.test(window.location.hostname);

export const SUPABASE_URL = USE_SUPABASE_PROXY
  ? `${window.location.origin}${SUPABASE_PROXY_PREFIX}`
  : CONFIGURED_SUPABASE_URL;

/** localStorage key owned by supabase-js for the persisted session. */
export const SUPABASE_STORAGE_KEY = 'am-auth-v2';

export const isSupabaseConfigured = Boolean(CONFIGURED_SUPABASE_URL && SUPABASE_ANON_KEY);
export const SUPABASE_CONFIG_ERROR =
  'Accounts are not configured for this build. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY and redeploy.';

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        storageKey: SUPABASE_STORAGE_KEY,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        flowType: 'pkce',
      },
      global: {
        headers: { 'X-Client-Info': 'apple-mosaic-web' },
        // Never serve auth/library reads from the browser's HTTP cache: after
        // a sync push, another reconcile (or another tab) must see fresh rows.
        fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
      },
    });
  }
  return client;
}
