import { create } from 'zustand';
import { normalizeBestPartRange } from '../lib/bestPart';

/**
 * Saved "Best Part" trims (one per song, stored on this device).
 *
 * The full song is never modified: a Best Part is just a start/end timestamp
 * used by the player ("Play the Best Part") and by the download flows when
 * the listener opts into including trimmed versions.
 */

const LS_KEY = 'am-best-parts-v1';
const HABITS_KEY = 'am-best-part-habits-v1';
/** Consecutive/same-range Best Part plays before the song auto-starts trimmed. */
export const AUTO_BEST_PART_PLAYS = 3;

export interface BestPartEntry {
  /** Start offset in seconds. */
  start: number;
  /** End offset in seconds. */
  end: number;
  updatedAt: number;
}

export interface BestPartHabit {
  start: number;
  end: number;
  count: number;
  auto: boolean;
  updatedAt: number;
}

type BestPartMap = Record<string, BestPartEntry>;
type HabitMap = Record<string, BestPartHabit>;

interface PersistedBestParts {
  parts: BestPartMap;
}

function load(): BestPartMap {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedBestParts> | null;
    const source = parsed && typeof parsed.parts === 'object' && parsed.parts ? parsed.parts : {};
    const out: BestPartMap = {};
    for (const [id, entry] of Object.entries(source as Record<string, unknown>)) {
      if (!id || !entry || typeof entry !== 'object') continue;
      const e = entry as Partial<BestPartEntry>;
      const range = normalizeBestPartRange(Number(e.start), Number(e.end), 0);
      if (!range) continue;
      out[id] = {
        start: range.start,
        end: range.end,
        updatedAt: Number(e.updatedAt) || 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function persist(parts: BestPartMap) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ parts } satisfies PersistedBestParts));
  } catch {
    /* storage unavailable / full — keep the in-memory copy */
  }
}

function loadHabits(): HabitMap {
  try {
    const raw = localStorage.getItem(HABITS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { habits?: unknown } | null;
    const source = parsed && typeof parsed.habits === 'object' && parsed.habits ? parsed.habits : {};
    const out: HabitMap = {};
    for (const [id, entry] of Object.entries(source as Record<string, unknown>)) {
      if (!id || !entry || typeof entry !== 'object') continue;
      const e = entry as Partial<BestPartHabit>;
      const range = normalizeBestPartRange(Number(e.start), Number(e.end), 0);
      if (!range) continue;
      const count = Math.max(0, Math.min(999, Math.floor(Number(e.count) || 0)));
      out[id] = {
        start: range.start,
        end: range.end,
        count,
        auto: !!e.auto && count >= AUTO_BEST_PART_PLAYS,
        updatedAt: Number(e.updatedAt) || 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function persistHabits(habits: HabitMap) {
  try {
    localStorage.setItem(HABITS_KEY, JSON.stringify({ habits }));
  } catch {
    /* storage unavailable / full — keep the in-memory copy */
  }
}

function sameRange(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return Math.abs(a.start - b.start) < 0.05 && Math.abs(a.end - b.end) < 0.05;
}

interface BestPartState {
  parts: BestPartMap;
  habits: HabitMap;
  /** Save (or replace) the Best Part for a track. Returns false for invalid ranges. */
  setPart: (trackId: string, start: number, end: number) => boolean;
  removePart: (trackId: string) => void;
  /**
   * Count a Best Part playback for the same saved range. Once the same clip is
   * played AUTO_BEST_PART_PLAYS times, normal playback of the song starts from
   * this Best Part automatically. Changing the saved range resets the count.
   */
  recordPlay: (trackId: string, start: number, end: number) => { count: number; auto: boolean; justEnabled: boolean };
  disableAuto: (trackId: string) => void;
  /** Merge site-exported CSV Best Parts (keeps existing parts not in the file). */
  importParts: (entries: Array<{ trackId: string; start: number; end: number; updatedAt?: number }>) => {
    added: number;
    updated: number;
  };
}

export const useBestPartStore = create<BestPartState>((set, get) => ({
  parts: load(),
  habits: loadHabits(),

  setPart: (trackId, start, end) => {
    const id = String(trackId || '').trim();
    const range = normalizeBestPartRange(start, end, 0);
    if (!id || !range) return false;
    const parts: BestPartMap = {
      ...get().parts,
      [id]: { start: range.start, end: range.end, updatedAt: Date.now() },
    };
    persist(parts);
    let habits = get().habits;
    const existingHabit = habits[id];
    if (existingHabit && !sameRange(existingHabit, range)) {
      const nextHabits = { ...habits };
      delete nextHabits[id];
      habits = nextHabits;
      persistHabits(habits);
    }
    set({ parts, habits });
    return true;
  },

  removePart: (trackId) => {
    const id = String(trackId || '').trim();
    if (!id) return;
    const current = get().parts;
    const currentHabits = get().habits;
    if (!current[id] && !currentHabits[id]) return;
    const parts: BestPartMap = { ...current };
    delete parts[id];
    const habits: HabitMap = { ...currentHabits };
    delete habits[id];
    persist(parts);
    persistHabits(habits);
    set({ parts, habits });
  },

  recordPlay: (trackId, start, end) => {
    const id = String(trackId || '').trim();
    const range = normalizeBestPartRange(start, end, 0);
    if (!id || !range) return { count: 0, auto: false, justEnabled: false };
    const habits = get().habits;
    const prev = habits[id];
    const same = !!prev && sameRange(prev, range);
    const wasAuto = !!prev?.auto && same;
    const count = same ? Math.min(999, (prev?.count || 0) + 1) : 1;
    const auto = wasAuto || count >= AUTO_BEST_PART_PLAYS;
    const nextHabits: HabitMap = {
      ...habits,
      [id]: { start: range.start, end: range.end, count, auto, updatedAt: Date.now() },
    };
    persistHabits(nextHabits);
    set({ habits: nextHabits });
    return { count, auto, justEnabled: auto && !wasAuto };
  },

  disableAuto: (trackId) => {
    const id = String(trackId || '').trim();
    if (!id) return;
    const habits = get().habits;
    const prev = habits[id];
    if (!prev) return;
    const nextHabits: HabitMap = {
      ...habits,
      [id]: { ...prev, auto: false, count: Math.min(prev.count, AUTO_BEST_PART_PLAYS - 1), updatedAt: Date.now() },
    };
    persistHabits(nextHabits);
    set({ habits: nextHabits });
  },

  importParts: (entries) => {
    const parts: BestPartMap = { ...get().parts };
    let habits: HabitMap = { ...get().habits };
    let added = 0;
    let updated = 0;
    for (const entry of entries) {
      const id = String(entry?.trackId || '').trim();
      const range = normalizeBestPartRange(Number(entry?.start), Number(entry?.end), 0);
      if (!id || !range) continue;
      const existing = parts[id];
      const updatedAt = Number(entry.updatedAt) || Date.now();
      if (!existing) added++;
      else if (!sameRange(existing, range)) updated++;
      if (existing && !sameRange(existing, range) && habits[id]) {
        const nextHabits = { ...habits };
        delete nextHabits[id];
        habits = nextHabits;
      }
      if (!existing || updatedAt >= existing.updatedAt || !sameRange(existing, range)) {
        parts[id] = { start: range.start, end: range.end, updatedAt };
      }
    }
    persist(parts);
    persistHabits(habits);
    set({ parts, habits });
    return { added, updated };
  },
}));

export function getBestPart(trackId: string | undefined | null): BestPartEntry | null {
  if (!trackId) return null;
  return useBestPartStore.getState().parts[trackId] || null;
}

/** Saved Best Part range when this song should now auto-start trimmed. */
export function getAutoBestPart(trackId: string | undefined | null): { start: number; end: number } | null {
  if (!trackId) return null;
  const st = useBestPartStore.getState();
  const part = st.parts[trackId];
  const habit = st.habits[trackId];
  if (!part || !habit || !habit.auto || !sameRange(part, habit)) return null;
  return { start: part.start, end: part.end };
}
