import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Music2, Volume1, Volume2, VolumeX, X } from 'lucide-react';
import { Artwork } from './Artwork';
import { LyricsView } from './LyricsView';
import {
  BestPartBadge, BottomToolbar, PillControls, ProgressBlock, TrackActionButtons, Transport, UpNextList,
} from './NowPlayingShared';
import { artworkQueryForTrack } from '../lib/artwork';
import {
  activePlayRange, clipProgressForTrack, playRangeBounds, trackTimeForClip,
} from '../lib/bestPart';
import { confirmClearQueue } from '../lib/confirm';
import { artistNames, cn } from '../lib/format';
import { useArtwork } from '../hooks/useArtwork';
import { usePalette } from '../hooks/usePalette';
import { imgUrl } from '../lib/img';
import { updateMediaArtwork, useCurrentTrack, usePlayerStore } from '../store/player';
import { useUIStore } from '../store/ui';
import type { Track } from '../types';

type DesktopPane = 'lyrics' | 'queue';

/**
 * Desktop (PC) Now Playing: a true full-viewport overlay split into three
 * frosted partitions — artwork/context, transport (with volume scrubber and
 * bottom tabs) and a Lyrics / Up Next pane whose rows are the only thing that
 * scrolls. The three-dot button opens the same fixed-size options tray as on
 * mobile (docked bottom-right).
 */
export function DesktopNowPlaying() {
  const open = useUIStore((s) => s.nowPlayingOpen);
  const setOpen = useUIStore((s) => s.setNowPlayingOpen);
  const track = useCurrentTrack();

  useEffect(() => {
    if (open && !track) setOpen(false);
  }, [open, track, setOpen]);

  if (!open || !track) return null;
  return createPortal(<DesktopPanel track={track} onClose={() => setOpen(false)} />, document.body);
}

function DesktopPanel({ track, onClose }: { track: Track; onClose: () => void }) {
  const [pane, setPane] = useState<DesktopPane>('queue');
  const [entered, setEntered] = useState(false);

  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const progress = usePlayerStore((s) => s.progress);
  const duration = usePlayerStore((s) => s.duration);
  const playRange = usePlayerStore((s) => s.playRange);
  const error = usePlayerStore((s) => s.error);
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);
  const context = usePlayerStore((s) => s.context);
  const queue = usePlayerStore((s) => s.queue);
  const index = usePlayerStore((s) => s.index);
  const st = usePlayerStore.getState();

  const query = useMemo(() => artworkQueryForTrack(track), [track]);
  const { src: artUrl } = useArtwork(query, imgUrl(track.thumbnail) || '', true);
  const palette = usePalette(artUrl, track.title);

  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const ui = useUIStore.getState();
      if (ui.trayTrack || ui.menu || ui.confirmDialog) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const fullDuration = track.duration > 0 ? track.duration : duration || 0;
  const activeRange = activePlayRange(playRange, track.id);
  const rangeBounds = activeRange ? playRangeBounds(activeRange, fullDuration) : null;
  const max = rangeBounds ? rangeBounds.duration : fullDuration;
  const shownProgress = rangeBounds ? clipProgressForTrack(progress, activeRange, fullDuration) : progress;
  const seekFromTimeline = (t: number) => {
    const player = usePlayerStore.getState();
    if (activeRange) {
      player.seek(trackTimeForClip(t, activeRange, fullDuration), { keepRange: true, exact: true });
    } else {
      player.seek(t);
    }
  };
  const busy = isLoading || isBuffering;
  const [pr, pg, pb] = palette.base;
  const [dr, dg, db] = palette.dark;
  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const volPct = Math.round((muted ? 0 : volume) * 100);

  const openTray = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    useUIStore.getState().setTrayTrack(track);
  };

  const contextType = context?.type ? context.type.charAt(0).toUpperCase() + context.type.slice(1) : 'Queue';

  return (
    <div
      className="fixed inset-0 z-[85] hidden select-none overflow-hidden bg-[#0b0b0d] text-white lg:flex lg:flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Now Playing"
      style={{ opacity: entered ? 1 : 0, transition: 'opacity 300ms ease' }}
    >
      {/* Ambient artwork backdrop */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {artUrl && (
          <img
            key={artUrl}
            src={artUrl}
            alt=""
            aria-hidden="true"
            draggable={false}
            className={cn(
              'absolute inset-0 h-full w-full object-cover opacity-60 blur-[90px] saturate-[1.35] transition-transform duration-[1400ms] ease-apple-out',
              isPlaying ? 'scale-[1.4]' : 'scale-[1.28]',
            )}
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background: `linear-gradient(118deg, rgba(${dr},${dg},${db},0.78) 0%, rgba(10,10,12,0.9) 50%, rgba(${dr},${dg},${db},0.72) 100%)`,
          }}
        />
        <div
          className="absolute inset-0 opacity-70"
          style={{ background: `radial-gradient(60% 80% at 14% 16%, rgba(${pr},${pg},${pb},0.5), transparent 72%)` }}
        />
      </div>

      {/* Top bar partition */}
      <header className="relative z-10 flex h-[60px] shrink-0 items-center justify-between px-6 xl:px-8">
        <div className="flex items-center gap-2.5 text-white/65">
          <Music2 className="h-[17px] w-[17px]" strokeWidth={2} />
          <span className="text-[12px] font-semibold uppercase tracking-[0.16em]">Now Playing</span>
        </div>
        <button
          type="button"
          aria-label="Close Now Playing"
          onClick={onClose}
          className="ios-glass grid h-10 w-10 place-items-center rounded-full text-white/80 transition-all duration-150 hover:text-white active:scale-90"
        >
          <X className="h-[18px] w-[18px]" />
        </button>
      </header>

      <div className="relative z-10 grid min-h-0 flex-1 grid-cols-[minmax(0,0.86fr)_minmax(0,1.04fr)_minmax(0,1fr)] gap-5 px-5 pb-5 xl:gap-6 xl:px-7 xl:pb-7">
        {/* Left partition: artwork + playing-from context */}
        <section className="ios-glass flex min-h-0 flex-col rounded-[26px] p-5 xl:p-6">
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <Artwork
              src={track.thumbnail}
              query={query}
              alt={track.title}
              rounded="rounded-[18px]"
              eager
              className={cn(
                'aspect-square w-full max-w-[min(100%,400px)] shadow-[0_28px_70px_rgba(0,0,0,0.6)] transition-transform duration-700 ease-apple-out',
                isPlaying ? 'scale-100' : 'scale-[0.96]',
              )}
              onResolved={updateMediaArtwork}
            />
          </div>
          <div className="mt-5 shrink-0 rounded-[16px] bg-black/30 px-4 py-3">
            <p className="eyebrow !text-white/45">Playing from</p>
            <p className="mt-1 truncate text-[14.5px] font-semibold text-white/90">{context?.name || 'Your Library'}</p>
            <p className="mt-0.5 text-[12px] text-white/45">
              {contextType}
              {queue.length > 0 ? ` · ${queue.length} songs` : ''}
            </p>
          </div>
        </section>

        {/* Center partition: track info, transport, modes, volume and tabs */}
        <section className="ios-glass flex min-h-0 flex-col rounded-[26px] px-6 py-6 xl:px-8 xl:py-7">
          <div className="flex min-h-0 flex-1 flex-col justify-center">
            <p className="eyebrow !text-white/45">Now Playing</p>
            <h1 className="mt-2 line-clamp-2 text-[28px] font-bold leading-[1.12] tracking-[-0.025em] text-white xl:text-[34px]">
              {track.title}
            </h1>
            <p className="mt-1.5 truncate text-[17px] text-white/60 xl:text-[18px]">{artistNames(track.artists)}</p>
            {error && <p className="mt-2 text-[12.5px] text-amber-300/90">{error}</p>}

            <ProgressBlock
              className="mt-7"
              progress={shownProgress}
              duration={max}
              onSeek={seekFromTimeline}
              badge={
                activeRange ? (
                  <BestPartBadge
                    range={rangeBounds ? { trackId: track.id, start: rangeBounds.start, end: rangeBounds.end } : activeRange}
                    onClick={() => usePlayerStore.getState().exitBestPart()}
                  />
                ) : undefined
              }
            />
            <Transport
              className="mt-5"
              isPlaying={isPlaying}
              busy={busy}
              error={error}
              onPrev={() => st.prev()}
              onToggle={() => (error ? st.retry() : st.toggle())}
              onNext={() => st.next()}
              size="lg"
            />
            <PillControls className="mt-6" />
          </div>

          <div className="mt-5 shrink-0 space-y-4">
            {/* Volume scrubber */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label={muted ? 'Unmute' : 'Mute'}
                title={muted ? 'Unmute' : 'Mute'}
                onClick={() => st.toggleMute()}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/75 transition-colors hover:bg-white/[0.08] hover:text-white active:scale-90"
              >
                <VolumeIcon className="h-[18px] w-[18px]" strokeWidth={2} />
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={volPct}
                onChange={(e) => st.setVolume(Number(e.target.value) / 100)}
                aria-label="Volume"
                className="range-apple always min-w-0 flex-1"
                style={{ ['--pct' as any]: `${volPct}%` }}
              />
              <span className="w-9 shrink-0 text-right text-[12px] tabular-nums text-white/45">{volPct}%</span>
            </div>

            <div className="h-px bg-white/[0.07]" />

            <BottomToolbar active={pane} onSelect={(tab) => setPane(tab)} className="justify-between px-2" />
          </div>
        </section>

        {/* Right partition: Lyrics or Up Next */}
        <section className="ios-glass flex min-h-0 flex-col overflow-hidden rounded-[26px]">
          <div className="shrink-0 px-5 pt-5 xl:px-6 xl:pt-6">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 pt-1">
                <p className="eyebrow !text-white/45">{pane === 'queue' ? 'Up Next' : 'Lyrics'}</p>
                <p className="mt-1 truncate text-[18px] font-bold tracking-[-0.015em] text-white">
                  {pane === 'queue' ? context?.name || 'Queue' : track.title}
                </p>
                <p className="mt-0.5 truncate text-[12.5px] text-white/45">
                  {pane === 'queue' ? `${queue.length} songs · drag the handle to reorder` : artistNames(track.artists)}
                </p>
              </div>
              <TrackActionButtons track={track} onMore={openTray} />
            </div>
            <div className="mt-3 flex h-8 items-center justify-between gap-2 border-b border-white/[0.07]">
              <p className="truncate text-[12px] font-medium text-white/40">
                {pane === 'queue' ? 'Drag to reorder · Autoplay plays after queue' : 'Word-by-word synced lyrics'}
              </p>
              {pane === 'queue' && (
                <button
                  type="button"
                  onClick={() => {
                    void confirmClearQueue().then((ok) => {
                      if (ok) usePlayerStore.getState().clearUpcoming();
                    });
                  }}
                  disabled={queue.length <= index + 1}
                  className="shrink-0 rounded px-2 py-1 text-[12.5px] font-medium text-white/55 transition-colors hover:bg-white/[0.07] hover:text-white disabled:pointer-events-none disabled:opacity-30"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {pane === 'lyrics' ? (
            <LyricsView track={track} variant="panel" className="mt-1 min-h-0 flex-1" />
          ) : (
            <UpNextList variant="desktop" showQueueHeading={false} className="mt-2" />
          )}
        </section>
      </div>
    </div>
  );
}
