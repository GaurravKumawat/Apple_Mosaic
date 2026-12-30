import { create } from 'zustand';

/**
 * Session-scoped Private Listening ("incognito") mode.
 *
 * Stored in sessionStorage so it survives a reload in the same tab but resets
 * when the browser/tab closes, like private browsing. While enabled, playback
 * avoids Recently Played, Rewrapped listening stats, Best Part habit counting,
 * handoff sync and local player-state persistence.
 */

const SESSION_KEY = 'am-private-listening-v1';

function load(): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function save(on: boolean) {
  try {
    if (on) sessionStorage.setItem(SESSION_KEY, '1');
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* session storage unavailable */
  }
}

interface PrivacyState {
  privateListening: boolean;
  setPrivateListening: (on: boolean) => void;
  togglePrivateListening: () => boolean;
}

export const usePrivacyStore = create<PrivacyState>((set, get) => ({
  privateListening: load(),
  setPrivateListening: (on) => {
    const next = !!on;
    save(next);
    set({ privateListening: next });
  },
  togglePrivateListening: () => {
    const next = !get().privateListening;
    get().setPrivateListening(next);
    return next;
  },
}));

export function isPrivateListening(): boolean {
  return usePrivacyStore.getState().privateListening;
}
