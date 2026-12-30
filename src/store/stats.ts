import { create } from 'zustand';
import type { Track } from '../types';

/**
 * Local-only "Mosaic Rewrapped" listening stats. Never uploaded; resetting or
 * clearing browser storage removes it. Private Listening skips all recording.
 */

const LS_KEY = 'am-stats-v1';

export interface StatsTrackEntry {
  track: Track;
  seconds: number;
  plays: number;
  lastPlayedAt: number;
}

export interface StatsArtistEntry {
  name: string;
  seconds: number;
  plays: number;
}

export interface StatsBestPartEntry {
  track: Track;
  start: number;
  end: number;
  plays: number;
  lastPlayedAt: number;
}

interface PersistedStats {
  totalSeconds: number;
  tracks: Record<string, StatsTrackEntry>;
  artists: Record<string, StatsArtistEntry>;
  bestParts: Record<string, StatsBestPartEntry>;
  longestQueue: number;
  days: Record<string, number>;
  startedAt: number;
}

function todayKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function defaultStats(): PersistedStats {
  return {
    totalSeconds: 0,
    tracks: {},
    artists: {},
    bestParts: {},
    longestQueue: 0,
    days: {},
    startedAt: Date.now(),
  };
}

function load(): PersistedStats {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return defaultStats();
    const p = JSON.parse(raw) as Partial<PersistedStats> | null;
    if (!p || typeof p !== 'object') return defaultStats();
    const days: Record<string, number> = {};
    if (p.days && typeof p.days === 'object') {
      for (const [k, v] of Object.entries(p.days)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(Number(v)) && Number(v) > 0) {
          days[k] = Number(v);
        }
      }
    }
    return {
      totalSeconds: Math.max(0, Number(p.totalSeconds) || 0),
      tracks: p.tracks && typeof p.tracks === 'object' ? p.tracks : {},
      artists: p.artists && typeof p.artists === 'object' ? p.artists : {},
      bestParts: p.bestParts && typeof p.bestParts === 'object' ? p.bestParts : {},
      longestQueue: Math.max(0, Math.floor(Number(p.longestQueue) || 0)),
      days,
      startedAt: Number(p.startedAt) || Date.now(),
    };
  } catch {
    return defaultStats();
  }
}

let saveTimer: number | undefined;
function persistSoon(get: () => StatsState) {
  if (saveTimer) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = undefined;
    try {
      const s = get();
      const data: PersistedStats = {
        totalSeconds: s.totalSeconds,
        tracks: s.tracks,
        artists: s.artists,
        bestParts: s.bestParts,
        longestQueue: s.longestQueue,
        days: s.days,
        startedAt: s.startedAt,
      };
      localStorage.setItem(LS_KEY, JSON.stringify(data));
    } catch {
      /* storage unavailable / full */
    }
  }, 900);
}

function primaryArtist(track: Track): string {
  return (track.artists || []).find((a) => a?.name)?.name?.trim() || 'Unknown Artist';
}

function trimEntries<T extends { [key: string]: any }>(map: T, limit: number): T {
  const entries = Object.entries(map);
  if (entries.length <= limit) return map;
  entries.sort((a, b) => Number(b[1]?.seconds || b[1]?.plays || 0) - Number(a[1]?.seconds || a[1]?.plays || 0));
  return Object.fromEntries(entries.slice(0, limit)) as T;
}

interface StatsState extends PersistedStats {
  recordPlay: (track: Track) => void;
  recordListening: (track: Track, seconds: number) => void;
  recordBestPartPlay: (track: Track, start: number, end: number) => void;
  recordQueueLength: (length: number) => void;
  resetStats: () => void;
}

export const useStatsStore = create<StatsState>((set, get) => ({
  ...load(),

  recordPlay: (track) => {
    if (!track?.id) return;
    const artist = primaryArtist(track);
    set((s) => ({
      tracks: {
        ...s.tracks,
        [track.id]: {
          track: { ...track },
          seconds: s.tracks[track.id]?.seconds || 0,
          plays: (s.tracks[track.id]?.plays || 0) + 1,
          lastPlayedAt: Date.now(),
        },
      },
      artists: {
        ...s.artists,
        [artist]: {
          name: artist,
          seconds: s.artists[artist]?.seconds || 0,
          plays: (s.artists[artist]?.plays || 0) + 1,
        },
      },
    }));
    persistSoon(get);
  },

  recordListening: (track, seconds) => {
    if (!track?.id || !(seconds > 0)) return;
    const add = Math.min(30, seconds);
    const artist = primaryArtist(track);
    const day = todayKey();
    set((s) => ({
      totalSeconds: s.totalSeconds + add,
      tracks: {
        ...s.tracks,
        [track.id]: {
          track: { ...track },
          seconds: (s.tracks[track.id]?.seconds || 0) + add,
          plays: s.tracks[track.id]?.plays || 0,
          lastPlayedAt: s.tracks[track.id]?.lastPlayedAt || Date.now(),
        },
      },
      artists: {
        ...s.artists,
        [artist]: {
          name: artist,
          seconds: (s.artists[artist]?.seconds || 0) + add,
          plays: s.artists[artist]?.plays || 0,
        },
      },
      days: { ...s.days, [day]: (s.days[day] || 0) + add },
    }));
    persistSoon(get);
  },

  recordBestPartPlay: (track, start, end) => {
    if (!track?.id || !Number.isFinite(start) || !Number.isFinite(end) || !(end > start)) return;
    const key = `${track.id}|${Math.round(start * 10) / 10}|${Math.round(end * 10) / 10}`;
    set((s) => ({
      bestParts: {
        ...s.bestParts,
        [key]: {
          track: { ...track },
          start,
          end,
          plays: (s.bestParts[key]?.plays || 0) + 1,
          lastPlayedAt: Date.now(),
        },
      },
    }));
    persistSoon(get);
  },

  recordQueueLength: (length) => {
    const n = Math.max(0, Math.floor(Number(length) || 0));
    if (!(n > get().longestQueue)) return;
    set({ longestQueue: n });
    persistSoon(get);
  },

  resetStats: () => {
    set({ ...defaultStats() });
    persistSoon(get);
  },
}));

/** Keep the persistent maps bounded so localStorage stays small. */
useStatsStore.subscribe((s, prev) => {
  if (s.tracks !== prev.tracks && Object.keys(s.tracks).length > 300) {
    useStatsStore.setState({ tracks: trimEntries(s.tracks, 250) });
  }
  if (s.artists !== prev.artists && Object.keys(s.artists).length > 200) {
    useStatsStore.setState({ artists: trimEntries(s.artists, 150) });
  }
  if (s.bestParts !== prev.bestParts && Object.keys(s.bestParts).length > 200) {
    useStatsStore.setState({ bestParts: trimEntries(s.bestParts, 150) });
  }
});

export interface RewrappedSummary {
  totalSeconds: number;
  totalPlays: number;
  topArtists: { name: string; seconds: number; plays: number }[];
  topTracks: StatsTrackEntry[];
  topBestParts: StatsBestPartEntry[];
  longestQueue: number;
  currentStreak: number;
  longestStreak: number;
  activeDays: number;
  todaySeconds: number;
}

export function streakFor(days: Record<string, number>, includeToday = true): number {
  const cursor = new Date();
  if (!includeToday) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  for (let guard = 0; guard < 3660; guard++) {
    const key = todayKey(cursor);
    if (!(Number(days[key]) > 0)) break;
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function longestStreakFor(days: Record<string, number>): number {
  const keys = Object.keys(days)
    .filter((k) => Number(days[k]) > 0)
    .sort();
  let best = 0;
  let run = 0;
  let prevTime: number | null = null;
  for (const key of keys) {
    const [y, m, d] = key.split('-').map(Number);
    const time = new Date(y, m - 1, d).getTime();
    if (prevTime != null && Math.round((time - prevTime) / 86400000) === 1) run++;
    else run = 1;
    if (run > best) best = run;
    prevTime = time;
  }
  return best;
}

export function getRewrappedSummary(): RewrappedSummary {
  const s = useStatsStore.getState();
  const tracks = Object.values(s.tracks)
    .filter((t) => t && t.track)
    .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays);
  const artists = Object.values(s.artists)
    .filter((a) => a && a.name)
    .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays);
  const bestParts = Object.values(s.bestParts)
    .filter((b) => b && b.track)
    .sort((a, b) => b.plays - a.plays || (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0));
  const activeDays = Object.values(s.days).filter((v) => Number(v) > 0).length;
  const currentStreak = streakFor(s.days, true) || streakFor(s.days, false);
  return {
    totalSeconds: s.totalSeconds,
    totalPlays: Object.values(s.tracks).reduce((sum, t) => sum + (t.plays || 0), 0),
    topArtists: artists.slice(0, 5),
    topTracks: tracks.slice(0, 5),
    topBestParts: bestParts.slice(0, 5),
    longestQueue: s.longestQueue,
    currentStreak,
    longestStreak: Math.max(currentStreak, longestStreakFor(s.days)),
    activeDays,
    todaySeconds: s.days[todayKey()] || 0,
  };
}
