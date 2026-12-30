import { create } from 'zustand';
import type { RecentSearchHighlight, Track, UserPlaylist } from '../types';
import { uid } from '../lib/format';

const LS_KEY = 'am-library-v1';
const MAX_RECENT = 40;
const MAX_LIKED = 800;

export interface LibrarySnapshot {
  likedSongs: Track[];
  playlists: UserPlaylist[];
  recent: Track[];
  searchHistory: string[];
  /** Rich artwork cards for recent queries (keyed by lowercase query). */
  searchHighlights: Record<string, RecentSearchHighlight>;
}

type Persisted = LibrarySnapshot;

function load(): Persisted {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) throw new Error('empty');
    const data = JSON.parse(raw);
    return {
      likedSongs: Array.isArray(data.likedSongs) ? data.likedSongs : [],
      playlists: Array.isArray(data.playlists) ? data.playlists : [],
      recent: Array.isArray(data.recent) ? data.recent : [],
      searchHistory: Array.isArray(data.searchHistory) ? data.searchHistory : [],
      searchHighlights: data.searchHighlights && typeof data.searchHighlights === 'object' ? data.searchHighlights : {},
    };
  } catch {
    return { likedSongs: [], playlists: [], recent: [], searchHistory: [], searchHighlights: {} };
  }
}

let saveTimer: number | undefined;
function scheduleSave(get: () => LibraryState) {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    const { likedSongs, playlists, recent, searchHistory, searchHighlights } = get();
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ likedSongs, playlists, recent, searchHistory, searchHighlights }));
    } catch {
      /* storage full – keep going */
    }
  }, 250);
}

interface LibraryState extends Persisted {
  hydrated: boolean;
  isLiked: (id: string) => boolean;
  toggleLike: (track: Track) => boolean;
  addRecent: (track: Track) => void;
  addSearch: (q: string, highlight?: RecentSearchHighlight) => void;
  removeSearch: (q: string) => void;
  clearSearch: () => void;

  createPlaylist: (name: string, description?: string, tracks?: Track[]) => UserPlaylist;
  updatePlaylist: (id: string, patch: Partial<Pick<UserPlaylist, 'name' | 'description'>>) => void;
  deletePlaylist: (id: string) => void;
  addToPlaylist: (id: string, track: Track) => boolean;
  removeFromPlaylist: (id: string, trackId: string) => void;
  addManyToPlaylist: (id: string, tracks: Track[]) => number;
  /** Replace the local library with a merged server snapshot (account sync). */
  applySyncedLibrary: (snapshot: LibrarySnapshot) => void;
  /** Merge CSV-imported liked songs/playlists without deleting existing data. */
  importCsvData: (
    liked: Track[],
    playlists: UserPlaylist[],
  ) => { likedAdded: number; playlistsAdded: number; playlistsUpdated: number };
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  ...load(),
  hydrated: true,

  isLiked: (id) => get().likedSongs.some((t) => t.id === id),

  toggleLike: (track) => {
    const liked = get().isLiked(track.id);
    set((s) => ({
      likedSongs: liked
        ? s.likedSongs.filter((t) => t.id !== track.id)
        : [{ ...track }, ...s.likedSongs].slice(0, MAX_LIKED),
    }));
    scheduleSave(get);
    return !liked;
  },

  addRecent: (track) => {
    set((s) => ({ recent: [track, ...s.recent.filter((t) => t.id !== track.id)].slice(0, MAX_RECENT) }));
    scheduleSave(get);
  },

  addSearch: (q, highlight) => {
    const query = q.trim();
    if (!query) return;
    const key = query.toLowerCase();
    set((s) => ({
      searchHistory: [query, ...s.searchHistory.filter((x) => x.toLowerCase() !== key)].slice(0, 12),
      searchHighlights: highlight ? { ...s.searchHighlights, [key]: highlight } : s.searchHighlights,
    }));
    scheduleSave(get);
  },
  removeSearch: (q) => {
    const key = q.toLowerCase();
    set((s) => {
      const searchHighlights = { ...s.searchHighlights };
      delete searchHighlights[key];
      return { searchHistory: s.searchHistory.filter((x) => x !== q), searchHighlights };
    });
    scheduleSave(get);
  },
  clearSearch: () => {
    set({ searchHistory: [], searchHighlights: {} });
    scheduleSave(get);
  },

  createPlaylist: (name, description = '', tracks = []) => {
    const now = Date.now();
    const pl: UserPlaylist = {
      id: uid('pl'),
      name: name.trim() || 'New Playlist',
      description: description.trim(),
      tracks: tracks.map((t) => ({ ...t })),
      createdAt: now,
      updatedAt: now,
    };
    set((s) => ({ playlists: [pl, ...s.playlists] }));
    scheduleSave(get);
    return pl;
  },

  updatePlaylist: (id, patch) => {
    set((s) => ({
      playlists: s.playlists.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p)),
    }));
    scheduleSave(get);
  },

  deletePlaylist: (id) => {
    set((s) => ({ playlists: s.playlists.filter((p) => p.id !== id) }));
    scheduleSave(get);
  },

  addToPlaylist: (id, track) => {
    const pl = get().playlists.find((p) => p.id === id);
    if (!pl) return false;
    if (pl.tracks.some((t) => t.id === track.id)) {
      return false;
    }
    set((s) => ({
      playlists: s.playlists.map((p) =>
        p.id === id ? { ...p, tracks: [...p.tracks, { ...track }], updatedAt: Date.now() } : p,
      ),
    }));
    scheduleSave(get);
    return true;
  },

  addManyToPlaylist: (id, tracks) => {
    const pl = get().playlists.find((p) => p.id === id);
    if (!pl) return 0;
    const existing = new Set(pl.tracks.map((t) => t.id));
    const fresh = tracks.filter((t) => t.id && !existing.has(t.id));
    if (!fresh.length) return 0;
    set((s) => ({
      playlists: s.playlists.map((p) =>
        p.id === id ? { ...p, tracks: [...p.tracks, ...fresh.map((t) => ({ ...t }))], updatedAt: Date.now() } : p,
      ),
    }));
    scheduleSave(get);
    return fresh.length;
  },

  removeFromPlaylist: (id, trackId) => {
    set((s) => ({
      playlists: s.playlists.map((p) =>
        p.id === id ? { ...p, tracks: p.tracks.filter((t) => t.id !== trackId), updatedAt: Date.now() } : p,
      ),
    }));
    scheduleSave(get);
  },

  applySyncedLibrary: (snapshot) => {
    set({
      likedSongs: snapshot.likedSongs,
      playlists: snapshot.playlists,
      recent: snapshot.recent,
      searchHistory: snapshot.searchHistory,
      searchHighlights: snapshot.searchHighlights,
    });
    scheduleSave(get);
  },

  importCsvData: (liked, playlists) => {
    let likedAdded = 0;
    const existingLiked = get().likedSongs;
    const likedIds = new Set(existingLiked.map((t) => t.id));
    const freshLiked: Track[] = [];
    for (const t of liked) {
      if (!t?.id || likedIds.has(t.id)) continue;
      likedIds.add(t.id);
      freshLiked.push({ ...t });
      likedAdded++;
    }
    const nextLiked = [...existingLiked, ...freshLiked].slice(0, MAX_LIKED);

    let playlistsAdded = 0;
    let playlistsUpdated = 0;
    const map = new Map(get().playlists.map((p) => [p.id, p]));
    for (const incoming of playlists) {
      if (!incoming?.id) continue;
      const existing = map.get(incoming.id);
      if (!existing) {
        map.set(incoming.id, { ...incoming, tracks: incoming.tracks.map((t) => ({ ...t })) });
        playlistsAdded++;
        continue;
      }
      // Merge tracks without dropping local additions; newer metadata wins.
      const seen = new Set(existing.tracks.map((t) => t.id));
      const mergedTracks = [...existing.tracks];
      for (const t of incoming.tracks) {
        if (!t?.id || seen.has(t.id)) continue;
        seen.add(t.id);
        mergedTracks.push({ ...t });
      }
      const newer = (incoming.updatedAt || 0) >= (existing.updatedAt || 0) ? incoming : existing;
      map.set(incoming.id, {
        ...existing,
        name: newer.name || existing.name,
        description: newer.description ?? existing.description,
        tracks: mergedTracks,
        updatedAt: Math.max(existing.updatedAt || 0, incoming.updatedAt || 0),
      });
      playlistsUpdated++;
    }
    const existingOrder = get().playlists.map((p) => p.id);
    const nextPlaylists = [
      ...existingOrder.map((id) => map.get(id)).filter(Boolean) as UserPlaylist[],
      ...[...map.values()].filter((p) => !existingOrder.includes(p.id)),
    ];
    set({ likedSongs: nextLiked, playlists: nextPlaylists });
    scheduleSave(get);
    return { likedAdded, playlistsAdded, playlistsUpdated };
  },
}));

export const likedTracks = () => useLibraryStore.getState().likedSongs;
