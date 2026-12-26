/**
 * Keeps the local library store and the signed-in account's Supabase library
 * in sync. Signed-out users keep using localStorage exactly as before; signing
 * in merges local + remote data (never silently dropping either side) and then
 * pushes changes with a short debounce.
 */
import { useAuthStore } from '../store/auth';
import { useLibraryStore, type LibrarySnapshot } from '../store/library';
import { AuthApiError, libraryApi } from './authApi';
import type { RecentSearchHighlight, Track, UserPlaylist } from '../types';

const MAX_LIKED = 800;
const MAX_PLAYLISTS = 200;
const MAX_PLAYLIST_TRACKS = 1000;
const MAX_RECENT = 40;
const MAX_HISTORY = 12;
const MAX_HIGHLIGHTS = 200;
const PUSH_DEBOUNCE_MS = 1200;
const RETRY_MS = 15_000;

function snapshot(): LibrarySnapshot {
  const s = useLibraryStore.getState();
  return {
    likedSongs: s.likedSongs,
    playlists: s.playlists,
    recent: s.recent,
    searchHistory: s.searchHistory,
    searchHighlights: s.searchHighlights,
  };
}

function sanitizeTracks(raw: unknown, limit: number): Track[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const track = item as Track;
    if (typeof track.id !== 'string' || !track.id || seen.has(track.id)) continue;
    seen.add(track.id);
    out.push({ ...track });
    if (out.length >= limit) break;
  }
  return out;
}

function sanitizePlaylists(raw: unknown): UserPlaylist[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: UserPlaylist[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const pl = item as Partial<UserPlaylist>;
    if (typeof pl.id !== 'string' || !pl.id || seen.has(pl.id)) continue;
    seen.add(pl.id);
    const createdAt = Number(pl.createdAt) || 0;
    const updatedAt = Number(pl.updatedAt) || createdAt;
    out.push({
      id: pl.id,
      name: typeof pl.name === 'string' && pl.name.trim() ? pl.name : 'Playlist',
      description: typeof pl.description === 'string' ? pl.description : '',
      tracks: sanitizeTracks(pl.tracks, MAX_PLAYLIST_TRACKS),
      createdAt,
      updatedAt,
    });
    if (out.length >= MAX_PLAYLISTS) break;
  }
  return out;
}

function sanitizeHistory(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const text = typeof item === 'string' ? item.trim() : '';
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= MAX_HISTORY) break;
  }
  return out;
}

function sanitizeHighlights(raw: unknown): Record<string, RecentSearchHighlight> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const seen = new Set<string>();
  const out: Record<string, RecentSearchHighlight> = {};
  for (const [rawKey, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    if (rawKey === '__proto__' || rawKey === 'constructor' || rawKey === 'prototype') continue;
    const highlight = value as RecentSearchHighlight;
    const key = String(highlight.query || rawKey).trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    seen.add(key);
    out[key] = highlight;
    if (seen.size >= MAX_HIGHLIGHTS) break;
  }
  return out;
}

/** Normalize + cap any local/remote library snapshot before storing or uploading. */
export function sanitizeLibrary(raw: unknown): LibrarySnapshot {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    likedSongs: sanitizeTracks(src.likedSongs, MAX_LIKED),
    playlists: sanitizePlaylists(src.playlists),
    recent: sanitizeTracks(src.recent, MAX_RECENT),
    searchHistory: sanitizeHistory(src.searchHistory),
    searchHighlights: sanitizeHighlights(src.searchHighlights),
  };
}

function mergeTracks(local: Track[], remote: Track[], limit: number): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const track of [...local, ...remote]) {
    if (!track?.id || seen.has(track.id)) continue;
    seen.add(track.id);
    out.push(track);
    if (out.length >= limit) break;
  }
  return out;
}

function mergePlaylists(local: UserPlaylist[], remote: UserPlaylist[]): UserPlaylist[] {
  const map = new Map<string, UserPlaylist>();
  for (const pl of remote) {
    if (pl?.id) map.set(pl.id, pl);
  }
  for (const pl of local) {
    if (!pl?.id) continue;
    const other = map.get(pl.id);
    if (!other) {
      map.set(pl.id, pl);
      continue;
    }
    const newer = (pl.updatedAt || 0) >= (other.updatedAt || 0) ? pl : other;
    const older = newer === pl ? other : pl;
    const tracks: Track[] = [];
    const seenTracks = new Set<string>();
    for (const track of [...(newer.tracks || []), ...(older.tracks || [])]) {
      if (!track?.id || seenTracks.has(track.id)) continue;
      seenTracks.add(track.id);
      tracks.push(track);
      if (tracks.length >= MAX_PLAYLIST_TRACKS) break;
    }
    const createdAt = Math.min(Number(pl.createdAt) || 0, Number(other.createdAt) || 0);
    map.set(pl.id, {
      id: pl.id,
      name: newer.name || older.name || 'Playlist',
      description: newer.description ?? older.description ?? '',
      tracks,
      createdAt: createdAt || pl.createdAt || other.createdAt || Date.now(),
      updatedAt: Math.max(Number(pl.updatedAt) || 0, Number(other.updatedAt) || 0),
    });
  }
  // Keep local playlist order first, then remote-only playlists.
  const order = [
    ...local.map((p) => p?.id).filter(Boolean),
    ...remote.map((p) => p?.id).filter(Boolean),
  ];
  const seen = new Set<string>();
  const out: UserPlaylist[] = [];
  for (const id of order) {
    if (seen.has(id)) continue;
    const pl = map.get(id);
    if (!pl) continue;
    seen.add(id);
    out.push(pl);
    if (out.length >= MAX_PLAYLISTS) break;
  }
  return out;
}

function mergeHistory(local: string[], remote: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...local, ...remote]) {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= MAX_HISTORY) break;
  }
  return out;
}

function mergeHighlights(
  local: Record<string, RecentSearchHighlight>,
  remote: Record<string, RecentSearchHighlight>,
): Record<string, RecentSearchHighlight> {
  const out: Record<string, RecentSearchHighlight> = {};
  const seen = new Set<string>();
  const entries = [...Object.entries(local || {}), ...Object.entries(remote || {})];
  for (const [rawKey, value] of entries) {
    if (!value || typeof value !== 'object') continue;
    if (rawKey === '__proto__' || rawKey === 'constructor' || rawKey === 'prototype') continue;
    const key = String(value.query || rawKey).trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out[key] = value;
    if (seen.size >= MAX_HIGHLIGHTS) break;
  }
  return out;
}

export function mergeLibraries(local: LibrarySnapshot, remote: LibrarySnapshot | null): LibrarySnapshot {
  const l = sanitizeLibrary(local);
  if (!remote) return l;
  const r = sanitizeLibrary(remote);
  return {
    likedSongs: mergeTracks(l.likedSongs, r.likedSongs, MAX_LIKED),
    playlists: mergePlaylists(l.playlists, r.playlists),
    recent: mergeTracks(l.recent, r.recent, MAX_RECENT),
    searchHistory: mergeHistory(l.searchHistory, r.searchHistory),
    searchHighlights: mergeHighlights(l.searchHighlights, r.searchHighlights),
  };
}

let started = false;

export function initLibrarySync() {
  if (started) return;
  started = true;

  let activeUserId: string | null = null;
  let needsReconcile = false;
  let applying = false;
  let pushing = false;
  let reconciling = false;
  let dirty = false;
  let debounceTimer: number | undefined;
  let retryTimer: number | undefined;

  const clearTimer = (id: number | undefined) => {
    if (id) window.clearTimeout(id);
  };
  const clearTimers = () => {
    clearTimer(debounceTimer);
    clearTimer(retryTimer);
    debounceTimer = undefined;
    retryTimer = undefined;
  };

  function schedule(delay = PUSH_DEBOUNCE_MS) {
    const userId = activeUserId;
    if (!userId) return;
    if (needsReconcile) {
      dirty = true;
      return;
    }
    clearTimer(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      debounceTimer = undefined;
      void push(userId);
    }, delay);
  }

  function scheduleReconcileRetry(userId: string) {
    clearTimer(retryTimer);
    retryTimer = window.setTimeout(() => {
      retryTimer = undefined;
      if (activeUserId === userId && needsReconcile) void reconcile(userId);
    }, RETRY_MS);
  }

  function schedulePushRetry(userId: string) {
    clearTimer(retryTimer);
    retryTimer = window.setTimeout(() => {
      retryTimer = undefined;
      if (activeUserId === userId) void push(userId);
    }, RETRY_MS);
  }

  async function push(userId: string) {
    if (activeUserId !== userId || needsReconcile) return;
    if (pushing || reconciling) {
      dirty = true;
      return;
    }
    pushing = true;
    try {
      await libraryApi.put(sanitizeLibrary(snapshot()));
      dirty = false;
    } catch (err) {
      if (activeUserId !== userId) return;
      if (err instanceof AuthApiError && (err.status === 401 || err.status === 403)) {
        useAuthStore.getState().expireSession();
        return;
      }
      schedulePushRetry(userId);
    } finally {
      pushing = false;
      if (activeUserId === userId && needsReconcile) {
        void reconcile(userId);
      } else if (dirty && activeUserId === userId) {
        dirty = false;
        schedule(100);
      }
    }
  }

  async function reconcile(userId: string) {
    if (activeUserId !== userId) return;
    if (reconciling || pushing) {
      dirty = true;
      return;
    }
    reconciling = true;
    try {
      const remote = await libraryApi.get();
      if (activeUserId !== userId) return;
      const local = snapshot();
      if (remote.library) {
        const merged = mergeLibraries(local, remote.library);
        applying = true;
        try {
          useLibraryStore.getState().applySyncedLibrary(merged);
        } finally {
          applying = false;
        }
        // Only write when needed; keeps logins fast when the device is already in sync.
        const remoteSanitized = sanitizeLibrary(remote.library);
        if (JSON.stringify(merged) !== JSON.stringify(remoteSanitized)) {
          await libraryApi.put(merged);
        }
      } else {
        // First sync for this account: seed the cloud with the local library.
        await libraryApi.put(sanitizeLibrary(local));
      }
      if (activeUserId !== userId) return;
      needsReconcile = false;
      if (dirty) {
        dirty = false;
        schedule(100);
      }
    } catch (err) {
      if (activeUserId !== userId) return;
      if (err instanceof AuthApiError && (err.status === 401 || err.status === 403)) {
        useAuthStore.getState().expireSession();
        return;
      }
      scheduleReconcileRetry(userId);
    } finally {
      reconciling = false;
      if (activeUserId && activeUserId !== userId && needsReconcile) {
        void reconcile(activeUserId);
      }
    }
  }

  function onAuthChange() {
    const userId = useAuthStore.getState().user?.id ?? null;
    if (userId === activeUserId) return;
    activeUserId = userId;
    clearTimers();
    needsReconcile = !!userId;
    dirty = false;
    if (userId) void reconcile(userId);
  }

  useAuthStore.subscribe(onAuthChange);
  useLibraryStore.subscribe((state, prev) => {
    if (
      state.likedSongs === prev.likedSongs &&
      state.playlists === prev.playlists &&
      state.recent === prev.recent &&
      state.searchHistory === prev.searchHistory &&
      state.searchHighlights === prev.searchHighlights
    ) {
      return;
    }
    if (applying) return;
    schedule();
  });

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      if (activeUserId && needsReconcile) void reconcile(activeUserId);
      else if (activeUserId && dirty) schedule(100);
    });
  }

  onAuthChange();
}
