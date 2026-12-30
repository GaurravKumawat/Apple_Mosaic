import { create } from 'zustand';
import type { PlaybackHandoff } from '../types';

export interface HandoffPromptData {
  key: string;
  deviceId: string;
  deviceName: string;
  state: PlaybackHandoff;
  updatedAt: number;
}

const DISMISS_KEY = 'am-handoff-dismissed-v1';

function loadDismissed(): Record<string, number> {
  try {
    const raw = sessionStorage.getItem(DISMISS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveDismissed(map: Record<string, number>) {
  try {
    sessionStorage.setItem(DISMISS_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

interface HandoffState {
  prompt: HandoffPromptData | null;
  /** null = unknown (not configured / not checked), true = playback table reachable. */
  available: boolean | null;
  syncing: boolean;
  lastSyncedAt: number;
  dismissed: Record<string, number>;
  offer: (data: HandoffPromptData) => void;
  dismiss: (key?: string) => void;
  setAvailable: (available: boolean) => void;
  setSyncing: (syncing: boolean) => void;
  markSynced: () => void;
}

export const useHandoffStore = create<HandoffState>((set, get) => ({
  prompt: null,
  available: null,
  syncing: false,
  lastSyncedAt: 0,
  dismissed: loadDismissed(),

  offer: (data) => {
    if (!data?.key || get().dismissed[data.key]) return;
    set({ prompt: data });
  },

  dismiss: (key) => {
    const target = key || get().prompt?.key;
    if (!target) {
      set({ prompt: null });
      return;
    }
    const dismissed = { ...get().dismissed, [target]: Date.now() };
    // Keep only recent dismissal keys.
    const entries = Object.entries(dismissed).filter(([, at]) => Date.now() - at < 7 * 86400000);
    saveDismissed(Object.fromEntries(entries));
    set({ prompt: null, dismissed: Object.fromEntries(entries) });
  },

  setAvailable: (available) => set({ available }),
  setSyncing: (syncing) => set({ syncing }),
  markSynced: () => set({ lastSyncedAt: Date.now() }),
}));
