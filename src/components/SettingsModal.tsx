import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  Check, CheckCircle2, Download, FileText, HardDrive, Image as ImageIcon, Info, ListMusic, Loader2, Music2, Palette,
  RefreshCw, ShieldCheck, SlidersHorizontal, Sparkles, Trash2, Upload, WifiOff, X, type LucideIcon,
} from 'lucide-react';
import {
  ACCENTS, THEMES, useSettingsStore, type AccentId, type CleanMode, type ThemeId,
} from '../store/settings';
import { useOfflineStore } from '../store/offline';
import { useDownloadsStore } from '../store/downloads';
import { useUIStore } from '../store/ui';
import { useLibraryStore } from '../store/library';
import { useBestPartStore } from '../store/bestPart';
import {
  buildBestPartsCsv, buildLikedSongsCsv, buildPlaylistsCsv, downloadCsv, importSiteCsv,
} from '../lib/csvExport';
import {
  IMAGE_CACHE_EVENT, clearImageCache, getImageCacheStats, type ImageCacheStats,
} from '../lib/imageCache';
import { cn, formatBytes, pluralize } from '../lib/format';
import { confirmClearArtworkCache, confirmClearSiteCache, confirmResetSettings } from '../lib/confirm';

type TabId = 'appearance' | 'playback' | 'content' | 'offline' | 'data' | 'about';

const TABS: { id: TabId; label: string; icon: LucideIcon }[] = [
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'playback', label: 'Playback', icon: SlidersHorizontal },
  { id: 'content', label: 'Content', icon: Sparkles },
  { id: 'offline', label: 'Offline & Storage', icon: HardDrive },
  { id: 'data', label: 'Data', icon: FileText },
  { id: 'about', label: 'About', icon: Info },
];

function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 sm:py-3">
      <div className="min-w-0">
        <p className="text-[13.5px] font-medium text-white sm:text-[14px]">{label}</p>
        {description && <p className="mt-0.5 text-[12px] leading-relaxed text-secondary sm:text-[12.5px]">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative h-[30px] w-[50px] shrink-0 rounded-full p-0 transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-40',
          checked ? 'bg-[#30d158]' : 'bg-white/[0.18]',
        )}
      >
        <span
          className={cn(
            'absolute left-[3px] top-[3px] h-6 w-6 rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.35)] transition-transform duration-200 ease-apple-out',
            checked ? 'translate-x-[20px]' : 'translate-x-0',
          )}
        />
      </button>
    </div>
  );
}

function SectionCard({ title, children, className }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-[14px] border border-white/[0.08] bg-white/[0.045] p-3.5 sm:p-4', className)}>
      {title && <h3 className="mb-1 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-white/45 sm:text-[12px]">{title}</h3>}
      {children}
    </section>
  );
}

function AppearanceTab() {
  const theme = useSettingsStore((s) => s.theme);
  const accent = useSettingsStore((s) => s.accent);
  const reduceMotion = useSettingsStore((s) => s.reduceMotion);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const setAccent = useSettingsStore((s) => s.setAccent);
  const setReduceMotion = useSettingsStore((s) => s.setReduceMotion);
  const resetSettings = useSettingsStore((s) => s.resetSettings);

  return (
    <div className="space-y-4 sm:space-y-5">
      <div>
        <h2 className="text-[18px] font-bold tracking-[-0.015em] text-white sm:text-[20px]">Appearance</h2>
        <p className="mt-0.5 text-[12.5px] text-secondary sm:text-[13px]">Personalise how Apple Music looks on this device.</p>
      </div>

      <SectionCard title="Theme">
        <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:mt-3 sm:grid-cols-3 sm:gap-3">
          {THEMES.map((t) => {
            const active = theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTheme(t.id as ThemeId)}
                aria-pressed={active}
                className={cn(
                  'group relative overflow-hidden rounded-[12px] border p-1.5 text-left transition-all duration-150',
                  active
                    ? 'border-accent bg-white/[0.08] shadow-[0_0_0_1px_rgb(var(--accent-rgb)/0.55)]'
                    : 'border-white/[0.09] bg-white/[0.03] hover:border-white/[0.2] hover:bg-white/[0.06]',
                )}
              >
                <span className="block h-[52px] w-full rounded-[8px] ring-1 ring-inset ring-white/10 sm:h-[62px]" style={{ background: t.preview }}>
                  <span className="flex h-full items-end gap-1 p-2">
                    <span className="h-1.5 w-8 rounded-full bg-white/70" />
                    <span className="h-1.5 w-4 rounded-full bg-white/30" />
                  </span>
                </span>
                <span className="mt-1.5 flex items-center justify-between gap-2 px-1 pb-0.5 sm:mt-2 sm:pb-1">
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] font-semibold text-white sm:text-[13.5px]">{t.name}</span>
                    <span className="mt-[1px] block truncate text-[10.5px] text-white/45 sm:text-[11.5px]">{t.description}</span>
                  </span>
                  {active && (
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent text-white">
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </SectionCard>

      <SectionCard title="Accent colour">
        <div className="mt-2.5 flex flex-wrap items-center gap-2.5 sm:mt-3 sm:gap-3">
          {ACCENTS.map((a) => {
            const active = accent === a.id;
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => setAccent(a.id as AccentId)}
                aria-label={a.name}
                aria-pressed={active}
                title={a.name}
                className={cn(
                  'grid h-8 w-8 place-items-center rounded-full transition-transform duration-150 hover:scale-105 active:scale-95 sm:h-9 sm:w-9',
                  active ? 'ring-2 ring-white ring-offset-2 ring-offset-[#1c1c1e]' : 'ring-1 ring-white/15',
                )}
                style={{ background: a.hex }}
              >
                {active && <Check className="h-4 w-4 text-white drop-shadow" strokeWidth={3} />}
              </button>
            );
          })}
          <span className="ml-1 text-[13px] text-secondary">{ACCENTS.find((a) => a.id === accent)?.name}</span>
        </div>
      </SectionCard>

      <SectionCard>
        <Toggle
          checked={reduceMotion}
          onChange={setReduceMotion}
          label="Reduce motion"
          description="Minimise animations and transitions across the app."
        />
        <div className="border-t border-white/[0.07] pt-3">
          <button
            type="button"
            onClick={() => {
              void confirmResetSettings().then((ok) => {
                if (ok) resetSettings();
              });
            }}
            className="btn-ghost h-8 px-3.5 text-[12.5px]"
          >
            Reset to defaults
          </button>
        </div>
      </SectionCard>
    </div>
  );
}

const CROSSFADE_PRESETS = [
  { label: 'Off', value: 0 },
  { label: 'Quick · 3s', value: 3 },
  { label: 'Smart · 6s', value: 6 },
  { label: 'Long · 10s', value: 10 },
];

function PlaybackTab() {
  const crossfadeSeconds = useSettingsStore((s) => s.crossfadeSeconds);
  const setCrossfadeSeconds = useSettingsStore((s) => s.setCrossfadeSeconds);
  const pct = Math.round((crossfadeSeconds / 12) * 100);

  return (
    <div className="space-y-4 sm:space-y-5">
      <div>
        <h2 className="text-[18px] font-bold tracking-[-0.015em] text-white sm:text-[20px]">Playback</h2>
        <p className="mt-0.5 text-[12.5px] text-secondary sm:text-[13px]">Tune how songs blend into each other with Spatial Automix.</p>
      </div>

      <SectionCard title="Crossfade Studio">
        <div className="mt-2 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13.5px] font-medium text-white sm:text-[14px]">Crossfade length</p>
            <p className="mt-0.5 text-[12px] leading-relaxed text-secondary sm:text-[12.5px]">
              How long the outgoing song overlaps and fades into the next one. Best Part clips automatically use a shorter blend so the trim stays clear.
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-white/[0.09] px-2.5 py-1 text-[12px] font-semibold tabular-nums text-white">
            {crossfadeSeconds <= 0 ? 'Off' : `${crossfadeSeconds}s`}
          </span>
        </div>

        <div className="mt-4">
          <input
            type="range"
            min={0}
            max={12}
            step={0.5}
            value={crossfadeSeconds}
            aria-label="Crossfade length"
            onChange={(e) => setCrossfadeSeconds(Number(e.target.value))}
            className="range-apple always w-full"
            style={{ ['--pct' as any]: `${pct}%` }}
          />
          <div className="mt-1 flex justify-between text-[10.5px] tabular-nums text-white/35">
            <span>Off</span><span>3s</span><span>6s</span><span>9s</span><span>12s</span>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {CROSSFADE_PRESETS.map((preset) => {
            const active = Math.abs(crossfadeSeconds - preset.value) < 0.01;
            return (
              <button
                key={preset.label}
                type="button"
                aria-pressed={active}
                onClick={() => setCrossfadeSeconds(preset.value)}
                className={cn(
                  'h-8 rounded-full px-3.5 text-[12.5px] font-medium transition-colors active:scale-[0.98]',
                  active ? 'bg-white text-black' : 'bg-white/[0.07] text-white/70 hover:bg-white/[0.12] hover:text-white',
                )}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex items-start gap-2 rounded-[10px] border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 text-[12px] leading-relaxed text-white/55">
          <ShieldCheck className="mt-[1px] h-[14px] w-[14px] shrink-0 text-emerald-300/90" />
          <span>
            {crossfadeSeconds <= 0
              ? 'Overlap crossfades are off. Songs still change normally at the end (or Best Part trim end).'
              : 'The Spatial Automix pill in Now Playing / Queue stays the on/off switch for the blend. Set it to Off for hard cuts.'}
          </span>
        </div>
      </SectionCard>
    </div>
  );
}

function DataTab() {
  const likedCount = useLibraryStore((s) => s.likedSongs.length);
  const playlistCount = useLibraryStore((s) => s.playlists.length);
  const bestPartCount = useBestPartStore((s) => Object.keys(s.parts).length);
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const stamp = new Date().toISOString().slice(0, 10);
  const onImportFile = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const text = await file.text();
      const result = importSiteCsv(text);
      setStatus({ ok: true, text: result.message });
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : 'Couldn’t import this CSV file.' });
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div>
        <h2 className="text-[18px] font-bold tracking-[-0.015em] text-white sm:text-[20px]">Data &amp; Backup</h2>
        <p className="mt-0.5 text-[12.5px] text-secondary sm:text-[13px]">
          Export your Apple Mosaic data as CSV backups, or restore CSV files created by this site.
        </p>
      </div>

      <SectionCard title="Export CSV">
        <div className="mt-2 space-y-2">
          <ExportRow
            icon={<Music2 className="h-[17px] w-[17px]" />}
            title="Liked Songs CSV"
            detail={`${pluralize(likedCount, 'liked song')} · full metadata + covers`}
            onClick={() => downloadCsv(`apple-mosaic-liked-songs-${stamp}.csv`, buildLikedSongsCsv())}
          />
          <ExportRow
            icon={<ListMusic className="h-[17px] w-[17px]" />}
            title="Playlists CSV"
            detail={`${pluralize(playlistCount, 'playlist')} · names, descriptions and tracks`}
            onClick={() => downloadCsv(`apple-mosaic-playlists-${stamp}.csv`, buildPlaylistsCsv())}
          />
          <ExportRow
            icon={<Sparkles className="h-[17px] w-[17px]" />}
            title="Best Parts CSV"
            detail={`${pluralize(bestPartCount, 'saved Best Part')} · start, end and track info`}
            onClick={() => downloadCsv(`apple-mosaic-best-parts-${stamp}.csv`, buildBestPartsCsv())}
          />
        </div>
      </SectionCard>

      <SectionCard title="Import CSV">
        <p className="mt-1 text-[12.5px] leading-relaxed text-secondary">
          Only CSV files generated by Apple Mosaic’s Export CSV buttons are accepted. Files from other apps, spreadsheets or hand-edited headers are rejected without changing your library.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className="btn-primary h-9 px-4 text-[13px] disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-[14px] w-[14px] animate-spin" /> : <Upload className="h-[14px] w-[14px]" />}
            {busy ? 'Importing…' : 'Import Apple Mosaic CSV'}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            aria-label="Import Apple Mosaic CSV"
            className="hidden"
            onChange={(e) => void onImportFile(e.target.files?.[0])}
          />
          <span className="text-[11.5px] text-white/35">Imports merge with your existing data.</span>
        </div>
        {status && (
          <div
            role={status.ok ? 'status' : 'alert'}
            className={cn(
              'mt-3 rounded-[10px] border px-3 py-2.5 text-[12.5px] leading-relaxed',
              status.ok
                ? 'border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-200'
                : 'border-red-400/20 bg-red-500/10 text-red-200',
            )}
          >
            {status.text}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

function ExportRow({
  icon,
  title,
  detail,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-[11px] border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 text-left transition-colors hover:border-white/[0.15] hover:bg-white/[0.07] active:scale-[0.995]"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-white/[0.08] text-white/80">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold text-white">{title}</span>
        <span className="mt-0.5 block truncate text-[11.5px] text-white/45">{detail}</span>
      </span>
      <Download className="h-[16px] w-[16px] shrink-0 text-white/55" />
    </button>
  );
}

const CLEAN_OPTIONS: {
  id: CleanMode;
  name: string;
  description: string;
  detail: string;
  recommended?: boolean;
}[] = [
  {
    id: 'off',
    name: 'Off',
    description: 'Show all artists and playlists, with a 1M total play/view floor.',
    detail: 'No artist, channel or playlist filtering. Tracks under 1M total plays/views are hidden.',
  },
  {
    id: 'light',
    name: 'Light',
    description: 'Hide @handle channels, no-audience profiles and tracks under 1.5M plays/views.',
    detail: 'Keeps genuine smaller artists and YouTube Music’s own playlists; hides random user playlists.',
  },
  {
    id: 'medium',
    name: 'Medium',
    recommended: true,
    description: 'Only artists with 50K+ monthly audience or subscribers, and tracks with 2M+ plays/views.',
    detail: 'Removes random covers, tracks under 2M plays/views, duplicate channels and user playlists. YouTube Music playlists stay.',
  },
  {
    id: 'heavy',
    name: 'Heavy',
    description: 'Only artists with 100K+ monthly audience or subscribers, and tracks with 3M+ plays/views.',
    detail: 'Strictest filter — keeps established artists, official playlists and tracks with 3M+ plays/views.',
  },
];

function ContentTab() {
  const cleanMode = useSettingsStore((s) => s.cleanMode);
  const setCleanMode = useSettingsStore((s) => s.setCleanMode);
  const hideVideos = useSettingsStore((s) => s.hideVideos);
  const setHideVideos = useSettingsStore((s) => s.setHideVideos);
  const active = CLEAN_OPTIONS.find((o) => o.id === cleanMode) || CLEAN_OPTIONS[0];

  return (
    <div className="space-y-4 sm:space-y-5">
      <div>
        <h2 className="text-[18px] font-bold tracking-[-0.015em] text-white sm:text-[20px]">Content</h2>
        <p className="mt-0.5 text-[12.5px] text-secondary sm:text-[13px]">Clean up YouTube Music results, keep real artists and choose whether music videos appear.</p>
      </div>

      <SectionCard title="Clean Mode">
        <p className="mt-1 text-[12.5px] leading-relaxed text-secondary sm:text-[13px]">
          Clean Mode hides YouTube user channels, fake covers, duplicate uploads and random user playlists. Search, suggestions and playlists across Home, New and Playlists are filtered; YouTube Music’s own playlists stay. When YouTube Music provides a play or view count (actual lifetime total, not monthly audience), tracks under 1M (Off), 1.5M (Light), 2M (Medium) or 3M (Heavy) are hidden too. Your library and downloads are untouched.
        </p>
        <div role="radiogroup" aria-label="Clean Mode" className="mt-3 grid gap-2.5 sm:mt-3.5 sm:grid-cols-2">
          {CLEAN_OPTIONS.map((opt) => {
            const selected = cleanMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setCleanMode(opt.id)}
                className={cn(
                  'relative flex items-start gap-3 rounded-[12px] border p-3 text-left transition-all duration-150',
                  selected
                    ? 'border-accent bg-white/[0.08] shadow-[0_0_0_1px_rgb(var(--accent-rgb)/0.55)]'
                    : 'border-white/[0.09] bg-white/[0.03] hover:border-white/[0.2] hover:bg-white/[0.06]',
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border transition-colors',
                    selected ? 'border-accent bg-accent text-white' : 'border-white/25',
                  )}
                >
                  {selected && <Check className="h-2.5 w-2.5" strokeWidth={3.4} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[13.5px] font-semibold text-white sm:text-[14px]">{opt.name}</span>
                    {opt.recommended && (
                      <span className="rounded-full bg-white/[0.12] px-1.5 py-[1px] text-[10px] font-semibold uppercase tracking-[0.05em] text-white/85">
                        Recommended
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-relaxed text-white/75">{opt.description}</span>
                  <span className="mt-1 block text-[11.5px] leading-relaxed text-white/45">{opt.detail}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex items-start gap-2 rounded-[10px] border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 text-[12px] leading-relaxed text-white/55">
          <ShieldCheck className="mt-[1px] h-[14px] w-[14px] shrink-0 text-emerald-300/90" />
          <span>
            Currently active: <span className="font-medium text-white/85">{active.name}</span> — {active.description}
          </span>
        </div>
      </SectionCard>

      <SectionCard title="Music videos">
        <Toggle
          checked={hideVideos}
          onChange={setHideVideos}
          label="Remove videos"
          description="Hide music videos from search, suggestions, Home, New, artist pages, playlist tracks and autoplay. Your library and downloads are untouched."
        />
        <div className="mt-1 flex items-start gap-2 rounded-[10px] border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 text-[12px] leading-relaxed text-white/55">
          <ShieldCheck className="mt-[1px] h-[14px] w-[14px] shrink-0 text-emerald-300/90" />
          <span>
            {hideVideos ? (
              <>Videos are removed from browsing and search. Your library, downloads and audio playback are untouched.</>
            ) : (
              <>
                Music videos appear in their own Videos section and carry a{' '}
                <span className="rounded-[3px] bg-white/15 px-1 py-[2px] text-[10px] font-semibold uppercase leading-none tracking-[0.04em] text-white/75">
                  Video
                </span>{' '}
                badge.
              </>
            )}
          </span>
        </div>
      </SectionCard>
    </div>
  );
}

function OfflineTab() {
  const online = useOfflineStore((s) => s.online);
  const status = useOfflineStore((s) => s.siteStatus);
  const cached = useOfflineStore((s) => s.cachedCount);
  const total = useOfflineStore((s) => s.totalCount);
  const swSupported = useOfflineStore((s) => s.swSupported);
  const cacheSite = useOfflineStore((s) => s.cacheSite);
  const clearSiteCache = useOfflineStore((s) => s.clearSiteCache);
  const refreshSiteStatus = useOfflineStore((s) => s.refreshSiteStatus);

  const autoCacheSite = useSettingsStore((s) => s.autoCacheSite);
  const cacheArtwork = useSettingsStore((s) => s.cacheArtwork);
  const setAutoCacheSite = useSettingsStore((s) => s.setAutoCacheSite);
  const setCacheArtwork = useSettingsStore((s) => s.setCacheArtwork);

  const downloads = useDownloadsStore((s) => s.items);
  const downloadBytes = downloads.reduce((a, d) => a + (d.size || 0), 0);

  const [imgStats, setImgStats] = useState<ImageCacheStats>({ count: 0, bytes: 0 });
  const [clearing, setClearing] = useState(false);

  const refreshImages = useCallback(() => {
    void getImageCacheStats().then(setImgStats);
  }, []);

  useEffect(() => {
    void refreshSiteStatus();
    refreshImages();
    window.addEventListener(IMAGE_CACHE_EVENT, refreshImages);
    return () => window.removeEventListener(IMAGE_CACHE_EVENT, refreshImages);
  }, [refreshImages, refreshSiteStatus]);

  const caching = status === 'caching';
  const ready = status === 'ready';
  const unsupported = status === 'unsupported' || !swSupported;
  const pct = total > 0 ? Math.min(100, Math.round((Math.min(cached, total) / total) * 100)) : 0;

  let title = 'Not cached yet';
  let subtitle = 'Cache the app shell so this site opens without internet.';
  if (!online) {
    title = 'You’re offline';
    subtitle = 'Reconnect to update the cached site files. Downloaded songs still play offline.';
  } else if (caching) {
    title = 'Caching the site for offline use…';
    subtitle = `${cached} of ${total || '…'} app files cached. Keep this tab open for a moment.`;
  } else if (ready) {
    title = 'Site cached for offline use';
    subtitle = `${cached} of ${total} app files are saved. The app opens without internet and your downloads play offline.`;
  } else if (status === 'partial') {
    title = 'Offline cache is incomplete';
    subtitle = `${cached} of ${total} app files are cached. Finish caching while you’re online.`;
  } else if (status === 'error') {
    title = 'Offline caching didn’t finish';
    subtitle = 'Try again while online. Your browser may be blocking site storage or service workers.';
  } else if (unsupported) {
    title = 'Offline site caching isn’t supported here';
    subtitle = 'This browser can’t serve the site shell offline, but downloaded music is still saved and playable.';
  }

  const onClearSite = async () => {
    if (caching) return;
    const ok = await confirmClearSiteCache();
    if (!ok) return;
    await clearSiteCache();
  };

  const onClearImages = async () => {
    if (clearing) return;
    const ok = await confirmClearArtworkCache();
    if (!ok) return;
    setClearing(true);
    try {
      await clearImageCache();
      refreshImages();
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div>
        <h2 className="text-[18px] font-bold tracking-[-0.015em] text-white sm:text-[20px]">Offline &amp; Storage</h2>
        <p className="mt-0.5 text-[12.5px] text-secondary sm:text-[13px]">Manage offline site caching, artwork cache and downloaded music.</p>
      </div>

      <SectionCard>
        <div className="flex items-start gap-3.5">
          <span
            className={cn(
              'grid h-10 w-10 shrink-0 place-items-center rounded-full',
              !online
                ? 'bg-amber-400/15 text-amber-200'
                : ready
                  ? 'bg-emerald-400/15 text-emerald-300'
                  : 'bg-white/[0.08] text-white/75',
            )}
          >
            {!online ? (
              <WifiOff className="h-[18px] w-[18px]" />
            ) : caching ? (
              <Loader2 className="h-[18px] w-[18px] animate-spin" />
            ) : ready ? (
              <CheckCircle2 className="h-[18px] w-[18px]" />
            ) : (
              <Download className="h-[18px] w-[18px]" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-semibold text-white">{title}</h3>
              {ready && online && (
                <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-emerald-300">
                  Offline ready
                </span>
              )}
              {!online && (
                <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-amber-200">
                  Offline
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-secondary">{subtitle}</p>

            {!unsupported && (
              <>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
                  <div
                    className={cn(
                      'h-full rounded-full transition-[width] duration-300',
                      ready ? 'bg-emerald-400' : 'bg-accent',
                    )}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void cacheSite()}
                    disabled={caching || !online}
                    className={cn(
                      ready ? 'btn-ghost' : 'btn-primary',
                      'h-8 whitespace-nowrap px-4 text-[13px] disabled:cursor-not-allowed disabled:opacity-40',
                    )}
                  >
                    {caching ? (
                      <Loader2 className="h-[14px] w-[14px] animate-spin" />
                    ) : ready ? (
                      <RefreshCw className="h-[14px] w-[14px]" />
                    ) : (
                      <Download className="h-[14px] w-[14px]" />
                    )}
                    {caching
                      ? 'Caching…'
                      : ready
                        ? 'Refresh Cache'
                        : status === 'partial'
                          ? 'Finish Caching'
                          : 'Cache Site'}
                  </button>
                  {!caching && (ready || cached > 0) && (
                    <button
                      type="button"
                      onClick={() => void onClearSite()}
                      className="btn-ghost h-8 whitespace-nowrap px-3.5 text-[13px] text-white/75"
                    >
                      <Trash2 className="h-[13px] w-[13px]" />
                      Clear Site Cache
                    </button>
                  )}
                  <span className="text-[12px] tabular-nums text-white/40">
                    {!online ? 'Connect to cache' : total > 0 ? `${cached}/${total} files` : 'App shell'}
                  </span>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="mt-3 divide-y divide-white/[0.07] border-t border-white/[0.07]">
          <Toggle
            checked={autoCacheSite}
            onChange={setAutoCacheSite}
            label="Auto-cache the whole site"
            description="Automatically save the app shell in the background whenever you’re online, so it always opens offline."
          />
        </div>
      </SectionCard>

      <SectionCard>
        <div className="flex items-start gap-3.5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/75">
            <ImageIcon className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-semibold text-white">Artwork cache</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-secondary">
              {imgStats.count > 0
                ? `${pluralize(imgStats.count, 'image')} cached${imgStats.bytes ? ` · about ${formatBytes(imgStats.bytes)}` : ''}. Covers load instantly and stay available offline.`
                : 'Every cover image is saved as it loads, so artwork appears instantly instead of downloading again while you browse.'}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void onClearImages()}
                disabled={clearing || imgStats.count === 0}
                className="btn-ghost h-8 whitespace-nowrap px-3.5 text-[13px] text-white/75 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {clearing ? <Loader2 className="h-[13px] w-[13px] animate-spin" /> : <Trash2 className="h-[13px] w-[13px]" />}
                Clear Artwork Cache
              </button>
              <span className="text-[12px] tabular-nums text-white/40">
                {imgStats.count > 0 ? `${pluralize(imgStats.count, 'image')} · ${formatBytes(imgStats.bytes)}` : 'Empty'}
              </span>
            </div>
          </div>
        </div>
        <div className="mt-3 divide-y divide-white/[0.07] border-t border-white/[0.07]">
          <Toggle
            checked={cacheArtwork}
            onChange={setCacheArtwork}
            label="Cache artwork as it loads"
            description="Store album covers, playlist art and thumbnails in a persistent on-device cache."
          />
        </div>
      </SectionCard>

      <SectionCard>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/75">
              <Music2 className="h-[18px] w-[18px]" />
            </span>
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold text-white">Downloaded music</h3>
              <p className="mt-1 text-[13px] leading-relaxed text-secondary">
                {downloads.length
                  ? `${pluralize(downloads.length, 'song')}${downloadBytes ? ` · ${formatBytes(downloadBytes)}` : ''} saved in this browser for fully offline playback.`
                  : 'Songs you save for offline listening are stored separately in this browser.'}
              </p>
            </div>
          </div>
          <Link
            to="/library/downloads"
            onClick={() => useUIStore.getState().setSettingsOpen(false)}
            className="btn-ghost h-8 shrink-0 self-start whitespace-nowrap px-4 text-[13px] sm:self-center"
          >
            View Downloads
          </Link>
        </div>
      </SectionCard>
    </div>
  );
}

function AboutTab() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <div>
        <h2 className="text-[18px] font-bold tracking-[-0.015em] text-white sm:text-[20px]">About</h2>
        <p className="mt-0.5 text-[12.5px] text-secondary sm:text-[13px]">Apple Music Web — a frosted-glass music player for the browser.</p>
      </div>

      <SectionCard>
        <div className="flex items-center gap-4">
          <img
            src="/Apple%20Music.png"
            alt="Apple Music"
            draggable={false}
            className="h-14 w-14 shrink-0 rounded-[12px] shadow-[0_8px_24px_rgba(0,0,0,0.45)] ring-1 ring-white/10 sm:h-16 sm:w-16 sm:rounded-[14px]"
          />
          <div className="min-w-0">
            <p className="text-[17px] font-bold tracking-[-0.01em] text-white">Apple Music Web</p>
            <p className="mt-0.5 text-[13px] text-secondary">Version 1.0.0 · Web Player</p>
          </div>
        </div>
        <ul className="mt-3.5 grid gap-1.5 text-[12.5px] text-white/75 sm:mt-4 sm:gap-2 sm:text-[13px] sm:grid-cols-2">
          {[
            'Millions of songs, albums, artists and playlists',
            'Word-by-word synced lyrics and Up Next queue',
            'Save songs for offline playback',
            'Download full .m4a files',
            'Frosted glass player with themes',
            'Installable app with offline site shell',
          ].map((f) => (
            <li key={f} className="flex items-start gap-2">
              <ShieldCheck className="mt-[1px] h-[15px] w-[15px] shrink-0 text-emerald-300/90" />
              <span>{f}</span>
            </li>
          ))}
        </ul>
      </SectionCard>
    </div>
  );
}

export function SettingsModal() {
  const open = useUIStore((s) => s.settingsOpen);
  const setOpen = useUIStore((s) => s.setSettingsOpen);
  const [tab, setTab] = useState<TabId>('appearance');

  const close = useCallback(() => setOpen(false), [setOpen]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (useUIStore.getState().confirmDialog) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  const tabs = useMemo(() => TABS, []);
  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-stretch justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Settings">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-xl animate-fade-in" onClick={close} />
      <div className="glass-pop relative flex h-[100dvh] w-full max-w-[780px] flex-col overflow-hidden rounded-none pt-[var(--safe-top)] animate-fade-in sm:h-auto sm:max-h-[82vh] sm:rounded-[20px] sm:pt-0 sm:animate-scale-in">
        <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-4 py-2.5 sm:px-6 sm:py-4">
          <div className="flex items-center gap-2.5">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-white/[0.08] text-white/85 sm:h-8 sm:w-8">
              <Palette className="h-[15px] w-[15px] sm:h-[16px] sm:w-[16px]" />
            </span>
            <h1 className="text-[17px] font-bold tracking-[-0.015em] text-white sm:text-[19px]">Settings</h1>
          </div>
          <button
            type="button"
            aria-label="Close settings"
            onClick={close}
            className="ios-glass grid h-8 w-8 place-items-center rounded-full text-white/75 transition-all duration-150 hover:text-white active:scale-90"
          >
            <X className="h-[16px] w-[16px]" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <nav className="no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto border-b border-white/[0.08] px-2.5 py-1.5 sm:w-[196px] sm:flex-col sm:items-stretch sm:justify-start sm:border-b-0 sm:border-r sm:px-3 sm:py-4">
            {tabs.map(({ id, label, icon: Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={cn(
                    'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[12.5px] transition-colors sm:h-9 sm:gap-2.5 sm:px-3 sm:text-[14px]',
                    active
                      ? 'bg-white/[0.1] font-medium text-white'
                      : 'text-white/70 hover:bg-white/[0.05] hover:text-white',
                  )}
                >
                  <Icon className="h-[15px] w-[15px] shrink-0 sm:h-[17px] sm:w-[17px]" strokeWidth={active ? 2.1 : 1.8} />
                  <span className="whitespace-nowrap">{label}</span>
                </button>
              );
            })}
          </nav>

          <div className="scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(var(--safe-bottom)+16px)] pt-3.5 sm:p-6">
            {tab === 'appearance' && <AppearanceTab />}
            {tab === 'playback' && <PlaybackTab />}
            {tab === 'content' && <ContentTab />}
            {tab === 'offline' && <OfflineTab />}
            {tab === 'data' && <DataTab />}
            {tab === 'about' && <AboutTab />}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
