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

export interface BestPartEntry {
  /** Start offset in seconds. */
  start: number;
  /** End offset in seconds. */
  end: number;
  updatedAt: number;
}

type BestPartMap = Record<string, BestPartEntry>;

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

interface BestPartState {
  parts: BestPartMap;
  /** Save (or replace) the Best Part for a track. Returns false for invalid ranges. */
  setPart: (trackId: string, start: number, end: number) => boolean;
  removePart: (trackId: string) => void;
}

export const useBestPartStore = create<BestPartState>((set, get) => ({
  parts: load(),

  setPart: (trackId, start, end) => {
    const id = String(trackId || '').trim();
    const range = normalizeBestPartRange(start, end, 0);
    if (!id || !range) return false;
    const parts: BestPartMap = {
      ...get().parts,
      [id]: { start: range.start, end: range.end, updatedAt: Date.now() },
    };
    persist(parts);
    set({ parts });
    return true;
  },

  removePart: (trackId) => {
    const id = String(trackId || '').trim();
    if (!id) return;
    const current = get().parts;
    if (!current[id]) return;
    const parts: BestPartMap = { ...current };
    delete parts[id];
    persist(parts);
    set({ parts });
  },
}));

export function getBestPart(trackId: string | undefined | null): BestPartEntry | null {
  if (!trackId) return null;
  return useBestPartStore.getState().parts[trackId] || null;
}
