import { create } from 'zustand';
import { toast } from './ui';
import { useSettingsStore } from './settings';
import { webApiUrl } from '../lib/apiBase';
/**
 * Connectivity + offline-site cache state.
 *
 * The service worker (public/sw.js) serves the app shell from Cache Storage
 * when the network is down. `cacheSite()` lets the user explicitly (re)cache
 * every built asset so the whole shell is available offline even if the
 * automatic precache was interrupted. Downloaded tracks live separately in
 * IndexedDB (see store/downloads.ts).
 */

export type SiteCacheStatus = 'unknown' | 'empty' | 'partial' | 'ready' | 'caching' | 'error' | 'unsupported';

interface ShellManifest {
  version: string;
  cache: string;
  assets: string[];
}

interface OfflineState {
  online: boolean;
  swSupported: boolean;
  swReady: boolean;
  controlled: boolean;
  siteStatus: SiteCacheStatus;
  cachedCount: number;
  totalCount: number;
  initialized: boolean;
  init: () => void;
  markOnline: () => void;
  markOffline: () => void;
  refreshSiteStatus: () => Promise<void>;
  cacheSite: () => Promise<void>;
  clearSiteCache: () => Promise<void>;
}

const DEFAULT_SHELL_ASSETS = ['/', '/index.html', '/favicon.svg', '/logo.png', '/Apple%20Music.png'];

const MANIFEST_LS = 'am-shell-manifest';
let manifestPromise: Promise<ShellManifest | null> | null = null;

function readStoredManifest(): ShellManifest | null {
  try {
    const raw = localStorage.getItem(MANIFEST_LS);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data && typeof data.cache === 'string' && Array.isArray(data.assets)) return data as ShellManifest;
  } catch {
    /* ignore */
  }
  return null;
}

async function loadManifest(): Promise<ShellManifest | null> {
  if (!manifestPromise) {
    manifestPromise = (async () => {
      try {
        const res = await fetch('/sw-manifest.json', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data && typeof data.cache === 'string' && Array.isArray(data.assets)) {
            try {
              localStorage.setItem(MANIFEST_LS, JSON.stringify(data));
            } catch {
              /* ignore */
            }
            return data as ShellManifest;
          }
        }
      } catch {
        /* offline – fall back to the persisted manifest */
      }
      return readStoredManifest();
    })();
  }
  return manifestPromise;
}

async function findShellCacheName(): Promise<string | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const keys = await caches.keys();
    const shells = keys.filter((k) => k.startsWith('am-shell-')).sort();
    return shells[shells.length - 1] || null;
  } catch {
    return null;
  }
}

async function computeStatus(): Promise<{
  status: SiteCacheStatus;
  cached: number;
  total: number;
}> {
  if (typeof window === 'undefined' || typeof caches === 'undefined' || !('serviceWorker' in navigator)) {
    return { status: 'unsupported', cached: 0, total: 0 };
  }
  const manifest = await loadManifest();
  const cacheName = manifest?.cache || (await findShellCacheName());
  const assets = manifest?.assets || DEFAULT_SHELL_ASSETS;
  if (!cacheName) return { status: 'empty', cached: 0, total: assets.length };
  try {
    if (!(await caches.has(cacheName))) return { status: 'empty', cached: 0, total: assets.length };
    const cache = await caches.open(cacheName);
    let cached = 0;
    for (const asset of assets) {
      if (await cache.match(asset)) cached++;
    }
    const status: SiteCacheStatus =
      cached >= assets.length ? 'ready' : cached === 0 ? 'empty' : 'partial';
    return { status, cached, total: assets.length };
  } catch {
    return { status: 'error', cached: 0, total: assets.length };
  }
}

let initialized = false;

export const useOfflineStore = create<OfflineState>((set, get) => ({
  online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  swSupported: typeof window !== 'undefined' && typeof caches !== 'undefined' && 'serviceWorker' in navigator,
  swReady: false,
  controlled: false,
  siteStatus: 'unknown',
  cachedCount: 0,
  totalCount: 0,
  initialized: false,

  init: () => {
    if (initialized || typeof window === 'undefined') return;
    initialized = true;
    const swSupported = typeof caches !== 'undefined' && 'serviceWorker' in navigator;
    set({ initialized: true, swSupported, online: navigator.onLine !== false });

    window.addEventListener('online', () => {
      set({ online: true });
      void get().refreshSiteStatus();
    });
    window.addEventListener('offline', () => {
      set({ online: false });
    });

    if (swSupported) {
      if (navigator.serviceWorker.controller) set({ controlled: true });
      navigator.serviceWorker.addEventListener('controllerchange', () => set({ controlled: true }));
      if (import.meta.env.PROD) {
        navigator.serviceWorker
          .register('/sw.js')
          .then(() => navigator.serviceWorker.ready)
          .then(() => {
            set({ swReady: true, controlled: !!navigator.serviceWorker.controller });
            // Give a freshly installed worker a moment to finish precaching.
            window.setTimeout(() => void get().refreshSiteStatus(), 500);
            window.setTimeout(() => void get().refreshSiteStatus(), 2500);
            // Auto-cache the whole site in the background when enabled.
            window.setTimeout(() => {
              const s = get();
              if (useSettingsStore.getState().autoCacheSite && s.online && s.siteStatus !== 'ready' && s.siteStatus !== 'caching') {
                void s.cacheSite();
              }
            }, 1800);
          })
          .catch(() => {
            /* service worker unavailable – runtime still works online */
          });
      }
    }

    // Turning "Auto-cache site" on in Settings kicks off caching immediately.
    useSettingsStore.subscribe((s, prev) => {
      if (s.autoCacheSite && !prev.autoCacheSite) {
        const st = get();
        if (st.online && st.siteStatus !== 'ready' && st.siteStatus !== 'caching') void st.cacheSite();
      }
    });

    // Recover from "lie-fi" / emulated offline states where the browser still
    // claims to be online but requests fail: probe the server periodically.
    const check = () => {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 4000);
      fetch(webApiUrl('/api/health'), { signal: ctrl.signal, cache: 'no-store' })
        .then((r) => {
          if (r.ok) get().markOnline();
          else get().markOffline();
        })
        .catch(() => get().markOffline())
        .finally(() => window.clearTimeout(timer));
    };
    const probeIfOffline = () => {
      if (get().online === false || navigator.onLine === false) check();
    };
    window.setInterval(probeIfOffline, 8_000);
    window.addEventListener('online', () => get().markOnline());
    window.addEventListener('focus', probeIfOffline);
    // Establish connectivity on load even when no API data has been requested yet
    // (e.g. opening the Downloads page directly while offline).
    window.setTimeout(check, 250);

    void get().refreshSiteStatus();
  },

  markOnline: () => {
    if (get().online) return;
    set({ online: true });
    void get().refreshSiteStatus();
  },

  markOffline: () => {
    if (!get().online) return;
    set({ online: false });
  },

  refreshSiteStatus: async () => {
    if (get().siteStatus === 'caching') return;
    const r = await computeStatus();
    if (get().siteStatus === 'caching') return;
    set({ siteStatus: r.status, cachedCount: r.cached, totalCount: r.total });
  },

  cacheSite: async () => {
    const st = get();
    if (st.siteStatus === 'caching') return;
    if (typeof caches === 'undefined' || !('serviceWorker' in navigator)) {
      set({ siteStatus: 'unsupported' });
      toast('Offline site caching is not supported in this browser', 'alert');
      return;
    }
    if (get().online === false || navigator.onLine === false) {
      toast('You’re offline — connect to the internet to cache the site', 'alert');
      return;
    }
    set({ siteStatus: 'caching', cachedCount: 0 });
    try {
      if (import.meta.env.PROD) {
        await navigator.serviceWorker.register('/sw.js');
        await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((_, reject) => window.setTimeout(() => reject(new Error('Service worker timed out')), 12000)),
        ]);
        set({ swReady: true });
      }
      const manifest = await loadManifest();
      const cacheName = manifest?.cache || (await findShellCacheName()) || 'am-shell-manual';
      const resources = performance
        .getEntriesByType('resource')
        .map((e) => {
          try {
            const u = new URL(e.name);
            if (u.origin !== location.origin || u.pathname.startsWith('/api/')) return '';
            return u.pathname + u.search;
          } catch {
            return '';
          }
        })
        .filter(Boolean);
      const assets = Array.from(
        new Set(manifest?.assets || [...DEFAULT_SHELL_ASSETS, ...resources]),
      );
      const cache = await caches.open(cacheName);

      // Always store a fresh copy of the document shell.
      const htmlRes = await fetch('/', { cache: 'no-store' });
      if (!htmlRes.ok) throw new Error(`Could not fetch the site shell (${htmlRes.status})`);
      const html = await htmlRes.text();
      const htmlHeaders = { 'Content-Type': 'text/html; charset=UTF-8' };
      await cache.put('/', new Response(html, { headers: htmlHeaders }));
      await cache.put('/index.html', new Response(html, { headers: htmlHeaders }));

      let done = 2;
      set({ cachedCount: done, totalCount: Math.max(assets.length, 3) });
      for (const asset of assets) {
        if (asset === '/' || asset === '/index.html') continue;
        try {
          const res = await fetch(asset, { cache: 'no-store' });
          if (res.ok) {
            await cache.put(asset, res.clone());
          }
        } catch {
          /* leave this asset uncached and report partial below */
        }
        done++;
        set({ cachedCount: done });
      }

      const result = await computeStatus();
      set({ siteStatus: result.status, cachedCount: result.cached, totalCount: result.total });
      if (result.status === 'ready') {
        /* success is shown in the Offline card */
      } else toast('Some files couldn’t be cached — try again while online', 'alert');
    } catch (err: any) {
      const result = await computeStatus().catch(() => null);
      set({
        siteStatus: 'error',
        cachedCount: result?.cached || 0,
        totalCount: result?.total || 0,
      });
      toast(err?.message || 'Could not cache the site for offline use', 'alert');
    }
  },

  clearSiteCache: async () => {
    try {
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.startsWith('am-shell-')).map((k) => caches.delete(k)));
      }
    } catch {
      /* ignore */
    }
    if (get().siteStatus === 'caching') set({ siteStatus: 'unknown' });
    await get().refreshSiteStatus();
  },
}));
