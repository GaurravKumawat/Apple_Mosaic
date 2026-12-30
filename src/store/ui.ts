import { create } from 'zustand';
import type { ReactNode } from 'react';
import type { Track } from '../types';

export interface MenuItem {
  label?: string;
  icon?: ReactNode;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  checked?: boolean;
  hint?: string;
  /** Nested options shown in a flyout (context menu) or drill-in list (tray). */
  submenu?: MenuItem[];
}

export interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
}

export interface ToastItem {
  id: number;
  message: string;
  icon?: 'heart' | 'plus' | 'check' | 'info' | 'alert' | 'queue';
  leaving?: boolean;
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

export interface ConfirmDialogState extends ConfirmOptions {
  resolve: (confirmed: boolean) => void;
}

export interface BestPartDownloadResult {
  confirmed: boolean;
  includeBestParts: boolean;
}

export interface BestPartDownloadPrompt {
  id: number;
  /** How many tracks the user is downloading in total (1 for a single song). */
  trackCount: number;
  /** The subset of selected tracks that have a saved Best Part. */
  bestPartTracks: Track[];
  resolve: (result: BestPartDownloadResult) => void;
}

interface UIState {
  menu: MenuState | null;
  openMenu: (x: number, y: number, items: MenuItem[]) => void;
  closeMenu: () => void;

  toasts: ToastItem[];
  toast: (message: string, icon?: ToastItem['icon']) => void;
  dismissToast: (id: number) => void;

  /** Desktop right panel: 'none' | 'queue' | 'lyrics' */
  panel: 'none' | 'queue' | 'lyrics';
  setPanel: (p: 'none' | 'queue' | 'lyrics') => void;
  togglePanel: (p: 'queue' | 'lyrics') => void;

  /** Mobile full-screen player sheet */
  fullscreen: boolean;
  fullscreenView: 'now' | 'queue' | 'lyrics';
  setFullscreen: (open: boolean, view?: 'now' | 'queue' | 'lyrics') => void;
  /** 0..1 progress while the mobile mini-player is swiped up to reveal Now Playing. */
  nowPlayingPull: number;
  setNowPlayingPull: (progress: number) => void;

  /** Shared confirmation dialog (clear/delete/remove actions, account deletion). */
  confirmDialog: ConfirmDialogState | null;
  askConfirm: (options: ConfirmOptions) => Promise<boolean>;
  resolveConfirm: (confirmed: boolean) => void;

  /** Desktop landscape Now Playing overlay (PC). */
  nowPlayingOpen: boolean;
  setNowPlayingOpen: (open: boolean) => void;

  mobileNav: boolean;
  setMobileNav: (open: boolean) => void;

  addToPlaylistTrack: any | null;
  setAddToPlaylistTrack: (t: any | null) => void;

  /** Mobile bottom-sheet track actions tray. */
  trayTrack: any | null;
  setTrayTrack: (t: any | null) => void;

  /** Track open in the "Best Part" trim editor. */
  bestPartTrack: Track | null;
  openBestPart: (track: Track) => void;
  closeBestPart: () => void;

  /** Popup shown before download when any selected track has a saved Best Part. */
  downloadPrompt: BestPartDownloadPrompt | null;
  askBestPartDownload: (options: { trackCount: number; bestPartTracks: Track[] }) => Promise<BestPartDownloadResult>;
  resolveBestPartDownload: (result: BestPartDownloadResult) => void;

  createPlaylistOpen: boolean;
  setCreatePlaylistOpen: (open: boolean) => void;

  /** Settings sheet (appearance, offline caching, etc.). */
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;

  /** Local-only Mosaic Rewrapped listening stats sheet. */
  rewrappedOpen: boolean;
  setRewrappedOpen: (open: boolean) => void;

  /** Account sheet (sign in / create account / profile). */
  authOpen: boolean;
  authMode: 'signin' | 'signup';
  openAuth: (mode?: 'signin' | 'signup') => void;
  closeAuth: () => void;

  hydrated: boolean;
  setHydrated: () => void;
}

export const useUIStore = create<UIState>((set, get) => ({
  menu: null,
  openMenu: (x, y, items) => set({ menu: { x, y, items } }),
  closeMenu: () => set({ menu: null }),

  toasts: [],
  toast: (message, icon) => {
    const id = Date.now() + Math.random();
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, icon }] }));
    window.setTimeout(() => {
      set((s) => ({ toasts: s.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
      window.setTimeout(() => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
      }, 320);
    }, 2600);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  panel: 'none',
  setPanel: (p) => set({ panel: p }),
  togglePanel: (p) => set((s) => ({ panel: s.panel === p ? 'none' : p })),

  fullscreen: false,
  fullscreenView: 'now',
  setFullscreen: (open, view = 'now') => set({ fullscreen: open, fullscreenView: view }),
  nowPlayingPull: 0,
  setNowPlayingPull: (progress) => set({ nowPlayingPull: Math.max(0, Math.min(1, progress)) }),

  confirmDialog: null,
  askConfirm: (options) =>
    new Promise<boolean>((resolve) => {
      const previous = get().confirmDialog;
      if (previous) previous.resolve(false);
      set({ confirmDialog: { ...options, resolve } });
    }),
  resolveConfirm: (confirmed) => {
    const current = get().confirmDialog;
    if (!current) return;
    set({ confirmDialog: null });
    current.resolve(confirmed);
  },

  nowPlayingOpen: false,
  setNowPlayingOpen: (open) => set({ nowPlayingOpen: open }),

  mobileNav: false,
  setMobileNav: (open) => set({ mobileNav: open }),

  addToPlaylistTrack: null,
  setAddToPlaylistTrack: (t) => set({ addToPlaylistTrack: t }),

  trayTrack: null,
  setTrayTrack: (t) => set({ trayTrack: t }),

  bestPartTrack: null,
  openBestPart: (track) => {
    if (!track || !track.id) return;
    set({ bestPartTrack: track, trayTrack: null, menu: null });
  },
  closeBestPart: () => set({ bestPartTrack: null }),

  downloadPrompt: null,
  askBestPartDownload: (options) =>
    new Promise<BestPartDownloadResult>((resolve) => {
      const previous = get().downloadPrompt;
      if (previous) previous.resolve({ confirmed: false, includeBestParts: false });
      set({
        downloadPrompt: {
          id: Date.now() + Math.random(),
          trackCount: Math.max(1, Number(options.trackCount) || 1),
          bestPartTracks: Array.isArray(options.bestPartTracks) ? options.bestPartTracks : [],
          resolve,
        },
      });
    }),
  resolveBestPartDownload: (result) => {
    const current = get().downloadPrompt;
    if (!current) return;
    set({ downloadPrompt: null });
    current.resolve(result);
  },

  createPlaylistOpen: false,
  setCreatePlaylistOpen: (open) => set({ createPlaylistOpen: open }),

  settingsOpen: false,
  setSettingsOpen: (open) => set({ settingsOpen: open, ...(open ? { authOpen: false, rewrappedOpen: false } : {}) }),

  rewrappedOpen: false,
  setRewrappedOpen: (open) => set({ rewrappedOpen: open, ...(open ? { authOpen: false, settingsOpen: false } : {}) }),

  authOpen: false,
  authMode: 'signin',
  openAuth: (mode = 'signin') => set({ authOpen: true, authMode: mode, settingsOpen: false, rewrappedOpen: false }),
  closeAuth: () => set({ authOpen: false }),

  hydrated: false,
  setHydrated: () => set({ hydrated: true }),
}));

/** Convenience helpers */
export const toast = (message: string, icon?: ToastItem['icon']) => useUIStore.getState().toast(message, icon);
export const confirmAction = (options: ConfirmOptions): Promise<boolean> =>
  useUIStore.getState().askConfirm(options);
export const openMenu = (x: number, y: number, items: MenuItem[]) => useUIStore.getState().openMenu(x, y, items);
export const closeMenu = () => getMenuClose();
function getMenuClose() {
  useUIStore.getState().closeMenu();
}

export function menuFromEvent(e: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void }, items: MenuItem[]) {
  e.preventDefault?.();
  e.stopPropagation?.();
  openMenu(e.clientX, e.clientY, items);
}
