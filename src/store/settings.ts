import { create } from 'zustand';

export type ThemeId = 'midnight' | 'oled' | 'ocean' | 'rose' | 'forest';
export type AccentId = 'red' | 'pink' | 'orange' | 'green' | 'blue' | 'purple';
export type AudioQuality = 'standard' | 'high' | 'lossless';
export type CleanMode = 'off' | 'light' | 'medium' | 'heavy';

export interface ThemeOption {
  id: ThemeId;
  name: string;
  description: string;
  /** Mini preview used by the Settings theme picker. */
  preview: string;
}

export const THEMES: ThemeOption[] = [
  { id: 'midnight', name: 'Midnight', description: 'Deep neutral dark with soft colour glows', preview: 'linear-gradient(135deg, #2b2d46 0%, #161618 55%, #3a1d2a 100%)' },
  { id: 'oled', name: 'OLED Black', description: 'True black for OLED displays', preview: 'linear-gradient(135deg, #1b1b1e 0%, #000000 58%, #1c1418 100%)' },
  { id: 'ocean', name: 'Ocean', description: 'Cool blue depths with cyan light', preview: 'linear-gradient(135deg, #123a5c 0%, #07131f 55%, #0b3a3a 100%)' },
  { id: 'rose', name: 'Rose', description: 'Warm pink, plum and amber', preview: 'linear-gradient(135deg, #54203a 0%, #1c0f16 55%, #3d1a2a 100%)' },
  { id: 'forest', name: 'Forest', description: 'Calm green night with cool highlights', preview: 'linear-gradient(135deg, #1c4433 0%, #0b1612 55%, #102a3a 100%)' },
];

export interface AccentOption {
  id: AccentId;
  name: string;
  hex: string;
  rgb: string;
  soft: string;
  softRgb: string;
  deep: string;
  deepRgb: string;
}

export const ACCENTS: AccentOption[] = [
  { id: 'red', name: 'Apple Red', hex: '#fa2d48', rgb: '250 45 72', soft: '#ff5c74', softRgb: '255 92 116', deep: '#d81b3c', deepRgb: '216 27 60' },
  { id: 'pink', name: 'Pink', hex: '#ff375f', rgb: '255 55 95', soft: '#ff6482', softRgb: '255 100 130', deep: '#d61f45', deepRgb: '214 31 69' },
  { id: 'orange', name: 'Orange', hex: '#ff9f0a', rgb: '255 159 10', soft: '#ffb340', softRgb: '255 179 64', deep: '#d97f00', deepRgb: '217 127 0' },
  { id: 'green', name: 'Green', hex: '#30d158', rgb: '48 209 88', soft: '#5be07c', softRgb: '91 224 124', deep: '#1fa842', deepRgb: '31 168 66' },
  { id: 'blue', name: 'Blue', hex: '#0a84ff', rgb: '10 132 255', soft: '#4aa3ff', softRgb: '74 163 255', deep: '#0060df', deepRgb: '0 96 223' },
  { id: 'purple', name: 'Purple', hex: '#bf5af2', rgb: '191 90 242', soft: '#cf7dff', softRgb: '207 125 255', deep: '#9333ea', deepRgb: '147 51 234' },
];

interface Persisted {
  theme: ThemeId;
  accent: AccentId;
  /** Automatically cache the whole app shell for offline use. */
  autoCacheSite: boolean;
  /** Cache every piece of artwork as it loads. */
  cacheArtwork: boolean;
  reduceMotion: boolean;
  /** Preferred audio quality for downloads (streaming uses the best available source). */
  quality: AudioQuality;
  /** Filter out fake channels, covers and random playlists from YouTube Music results. */
  cleanMode: CleanMode;
  /** Remove YouTube music videos from search, feeds, detail pages and autoplay. */
  hideVideos: boolean;
  /** Crossfade / Spatial Automix overlap length in seconds (0 = no overlap). */
  crossfadeSeconds: number;
}

const LS_KEY = 'am-settings-v1';

const DEFAULTS: Persisted = {
  theme: 'midnight',
  accent: 'red',
  autoCacheSite: true,
  cacheArtwork: true,
  reduceMotion: false,
  quality: 'high',
  cleanMode: 'off',
  hideVideos: false,
  crossfadeSeconds: 6,
};

function load(): Persisted {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return { ...DEFAULTS };
    const data = JSON.parse(raw);
    return {
      theme: THEMES.some((t) => t.id === data.theme) ? data.theme : DEFAULTS.theme,
      accent: ACCENTS.some((a) => a.id === data.accent) ? data.accent : DEFAULTS.accent,
      autoCacheSite: typeof data.autoCacheSite === 'boolean' ? data.autoCacheSite : DEFAULTS.autoCacheSite,
      cacheArtwork: typeof data.cacheArtwork === 'boolean' ? data.cacheArtwork : DEFAULTS.cacheArtwork,
      reduceMotion: typeof data.reduceMotion === 'boolean' ? data.reduceMotion : DEFAULTS.reduceMotion,
      quality: data.quality === 'standard' || data.quality === 'high' || data.quality === 'lossless' ? data.quality : DEFAULTS.quality,
      cleanMode: data.cleanMode === 'light' || data.cleanMode === 'medium' || data.cleanMode === 'heavy' ? data.cleanMode : DEFAULTS.cleanMode,
      hideVideos: typeof data.hideVideos === 'boolean' ? data.hideVideos : DEFAULTS.hideVideos,
      crossfadeSeconds:
        typeof data.crossfadeSeconds === 'number' && Number.isFinite(data.crossfadeSeconds)
          ? Math.max(0, Math.min(12, Math.round(data.crossfadeSeconds * 2) / 2))
          : DEFAULTS.crossfadeSeconds,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/** Push the persisted appearance settings into CSS variables / data attributes. */
export function applySettings(s: Persisted) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.dataset.reduceMotion = s.reduceMotion ? 'true' : 'false';
  const a = ACCENTS.find((x) => x.id === s.accent) || ACCENTS[0];
  root.style.setProperty('--accent', a.hex);
  root.style.setProperty('--accent-rgb', a.rgb);
  root.style.setProperty('--accent-soft', a.soft);
  root.style.setProperty('--accent-soft-rgb', a.softRgb);
  root.style.setProperty('--accent-deep', a.deep);
  root.style.setProperty('--accent-deep-rgb', a.deepRgb);
}

interface SettingsState extends Persisted {
  setTheme: (theme: ThemeId) => void;
  setAccent: (accent: AccentId) => void;
  setAutoCacheSite: (on: boolean) => void;
  setCacheArtwork: (on: boolean) => void;
  setReduceMotion: (on: boolean) => void;
  setQuality: (quality: AudioQuality) => void;
  setCleanMode: (mode: CleanMode) => void;
  setHideVideos: (on: boolean) => void;
  setCrossfadeSeconds: (seconds: number) => void;
  resetSettings: () => void;
}

function pick(s: Persisted): Persisted {
  return {
    theme: s.theme,
    accent: s.accent,
    autoCacheSite: s.autoCacheSite,
    cacheArtwork: s.cacheArtwork,
    reduceMotion: s.reduceMotion,
    quality: s.quality,
    cleanMode: s.cleanMode,
    hideVideos: s.hideVideos,
    crossfadeSeconds: s.crossfadeSeconds,
  };
}

export const useSettingsStore = create<SettingsState>((set, get) => {
  const initial = load();
  applySettings(initial);

  const update = (patch: Partial<Persisted>) => {
    set(patch);
    const next = pick(get());
    applySettings(next);
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable — keep the in-memory settings */
    }
  };

  return {
    ...initial,
    setTheme: (theme) => update({ theme }),
    setAccent: (accent) => update({ accent }),
    setAutoCacheSite: (autoCacheSite) => update({ autoCacheSite }),
    setCacheArtwork: (cacheArtwork) => update({ cacheArtwork }),
    setReduceMotion: (reduceMotion) => update({ reduceMotion }),
    setQuality: (quality) => update({ quality }),
    setCleanMode: (cleanMode) => update({ cleanMode }),
    setHideVideos: (hideVideos) => update({ hideVideos }),
    setCrossfadeSeconds: (seconds) =>
      update({ crossfadeSeconds: Math.max(0, Math.min(12, Math.round((Number(seconds) || 0) * 2) / 2)) }),
    resetSettings: () => update({ ...DEFAULTS }),
  };
});
