import { ListMusic, Loader2, Pause, Play, Quote, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react';
import { Artwork } from './Artwork';
import { AppleGlyph } from './Logo';
import { artworkQueryForTrack } from '../lib/artwork';
import { activePlayRange, clipProgressForTrack, playRangeBounds } from '../lib/bestPart';
import { artistNames, cn } from '../lib/format';
import { openTrackMenu } from '../lib/menus';
import { updateMediaArtwork, useCurrentTrack, usePlayerStore } from '../store/player';
import { useDownloadsStore } from '../store/downloads';
import { useUIStore } from '../store/ui';

/** Apple Music web player bar (desktop): a fully-rounded frosted-glass pill. */
export function PlayerDock() {
  const track = useCurrentTrack();
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const progress = usePlayerStore((s) => s.progress);
  const duration = usePlayerStore((s) => s.duration);
  const playRange = usePlayerStore((s) => s.playRange);
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeat = usePlayerStore((s) => s.repeat);
  const error = usePlayerStore((s) => s.error);
  const panel = useUIStore((s) => s.panel);
  const togglePanel = useUIStore((s) => s.togglePanel);
  const downloaded = useDownloadsStore((s) => (track ? s.items.some((i) => i.id === track.id) : false));

  const st = usePlayerStore.getState();
  const fullDuration = track ? (track.duration > 0 ? track.duration : duration || 0) : duration || 0;
  const activeRange = activePlayRange(playRange, track?.id);
  const rangeBounds = activeRange ? playRangeBounds(activeRange, fullDuration) : null;
  const max = rangeBounds ? rangeBounds.duration : fullDuration || 1;
  const shownProgress = rangeBounds ? clipProgressForTrack(progress, activeRange, fullDuration) : progress;
  const pct = Math.max(0, Math.min(100, (shownProgress / max) * 100));
  const busy = isLoading || isBuffering;
  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const volPct = Math.round((muted ? 0 : volume) * 100);

  const subtitle = track
    ? [artistNames(track.artists), track.album?.name].filter(Boolean).join(' — ')
    : '';

  return (
    <div
      className={cn(
        'pointer-events-none fixed bottom-[18px] left-[252px] right-0 z-40 hidden justify-center px-5 lg:flex',
      )}
    >
      <div className="ios-glass pointer-events-auto flex h-[64px] w-full max-w-[760px] items-center justify-between gap-2 rounded-full px-3 shadow-[0_16px_50px_rgba(0,0,0,0.5)]">
        {/* Transport */}
        <div className="flex shrink-0 items-center gap-0.5 pl-1.5">
          <button
            type="button"
            aria-label={shuffle ? 'Shuffle on' : 'Shuffle off'}
            title="Shuffle"
            onClick={() => st.toggleShuffle()}
            className={cn(
              'relative grid h-8 w-8 place-items-center rounded-full transition-all duration-150 hover:bg-white/[0.08] active:scale-90',
              shuffle ? 'text-accent' : 'text-white/90',
            )}
          >
            <Shuffle className="h-[16px] w-[16px]" strokeWidth={2} />
            {shuffle && <span className="absolute bottom-[3px] h-[3px] w-[3px] rounded-full bg-accent" />}
          </button>
          <button
            type="button"
            aria-label="Previous"
            title="Previous"
            onClick={() => st.prev()}
            className="grid h-8 w-8 place-items-center rounded-full text-white/90 transition-all duration-150 hover:bg-white/[0.08] active:scale-90"
          >
            <SkipBack className="h-[19px] w-[19px] fill-current" />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? 'Pause' : 'Play'}
            title={isPlaying ? 'Pause' : 'Play'}
            onClick={() => (error ? st.retry() : st.toggle())}
            className="grid h-9 w-9 place-items-center rounded-full text-white transition-all duration-150 hover:bg-white/[0.08] active:scale-90"
          >
            {busy ? (
              <Loader2 className="h-[21px] w-[21px] animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-[22px] w-[22px] fill-current" />
            ) : (
              <Play className="ml-[2px] h-[22px] w-[22px] fill-current" />
            )}
          </button>
          <button
            type="button"
            aria-label="Next"
            title="Next"
            onClick={() => st.next()}
            className="grid h-8 w-8 place-items-center rounded-full text-white/90 transition-all duration-150 hover:bg-white/[0.08] active:scale-90"
          >
            <SkipForward className="h-[19px] w-[19px] fill-current" />
          </button>
          <button
            type="button"
            aria-label={repeat === 'one' ? 'Repeat one' : repeat === 'all' ? 'Repeat all' : 'Repeat off'}
            title="Repeat"
            onClick={() => st.cycleRepeat()}
            className={cn(
              'relative grid h-8 w-8 place-items-center rounded-full transition-all duration-150 hover:bg-white/[0.08] active:scale-90',
              repeat !== 'off' ? 'text-accent' : 'text-white/90',
            )}
          >
            {repeat === 'one' ? <Repeat1 className="h-[16px] w-[16px]" strokeWidth={2} /> : <Repeat className="h-[16px] w-[16px]" strokeWidth={2} />}
            {repeat !== 'off' && <span className="absolute bottom-[3px] h-[3px] w-[3px] rounded-full bg-accent" />}
          </button>
        </div>

        {/* Center: now playing or Apple logo */}
        <div className="flex min-w-0 flex-1 items-center justify-center px-1">
          {track ? (
            <div className="flex min-w-0 max-w-[360px] flex-1 items-center gap-2">
              <button
                type="button"
                aria-label="Open Now Playing"
                title="Open Now Playing"
                onClick={() => useUIStore.getState().setNowPlayingOpen(true)}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-full py-1 pl-0.5 pr-1 text-left transition-colors hover:bg-white/[0.06]"
              >
                <Artwork
                  src={track.thumbnail}
                  query={artworkQueryForTrack(track)}
                  alt={track.title}
                  rounded="rounded-[4px]"
                  className="h-10 w-10 shrink-0"
                  onResolved={updateMediaArtwork}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[13.5px] font-semibold leading-[1.15] text-white">{track.title}</span>
                    {downloaded && (
                      <span className="shrink-0 rounded-[4px] border border-white/25 px-1.5 py-[1px] text-[9px] font-semibold uppercase leading-[1.3] tracking-[0.06em] text-white/80">
                        Offline
                      </span>
                    )}
                  </span>
                  <span className={cn('mt-[1px] block truncate text-[12px] leading-[1.2]', error ? 'text-amber-300/90' : 'text-white/55')}>
                    {error || subtitle}
                  </span>
                  <span className="mt-[6px] block h-[2px] w-full overflow-hidden rounded-full bg-white/20">
                    <span
                      className="block h-full rounded-full bg-white transition-[width] duration-300 ease-linear"
                      style={{ width: `${pct}%` }}
                    />
                  </span>
                </span>
              </button>
              <button
                type="button"
                aria-label="More options"
                onClick={(e) => openTrackMenu(e, track)}
                className="ios-glass grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/80 transition-all duration-150 hover:text-white active:scale-90"
              >
                <span className="flex gap-[3px]">
                  <i className="h-[3px] w-[3px] rounded-full bg-current" />
                  <i className="h-[3px] w-[3px] rounded-full bg-current" />
                  <i className="h-[3px] w-[3px] rounded-full bg-current" />
                </span>
              </button>
            </div>
          ) : (
            <div className="flex w-full items-center justify-center px-8" aria-label="Nothing playing">
              <AppleGlyph className="h-[18px] w-[18px] text-white/85" />
            </div>
          )}
        </div>

        {/* Right controls */}
        <div className="flex shrink-0 items-center gap-0.5 pr-1.5">
          <button
            type="button"
            aria-label="Lyrics"
            title="Lyrics"
            onClick={() => togglePanel('lyrics')}
            className={cn(
              'grid h-8 w-8 place-items-center rounded-full transition-all duration-150 hover:bg-white/[0.08] active:scale-90',
              panel === 'lyrics' ? 'bg-white/[0.14] text-white' : 'text-white/90',
            )}
          >
            <Quote className="h-[16px] w-[16px]" strokeWidth={2} />
          </button>
          <button
            type="button"
            aria-label="Up Next"
            title="Up Next"
            onClick={() => togglePanel('queue')}
            className={cn(
              'grid h-8 w-8 place-items-center rounded-full transition-all duration-150 hover:bg-white/[0.08] active:scale-90',
              panel === 'queue' ? 'bg-white/[0.14] text-white' : 'text-white/90',
            )}
          >
            <ListMusic className="h-[18px] w-[18px]" strokeWidth={2} />
          </button>

          {/* Volume: slider slides out to the left when hovering the speaker icon */}
          <div className="group/vol relative flex items-center">
            <div className="vol-pop absolute right-full top-1/2 z-20 -translate-y-1/2 pr-2">
              <div className="ios-pop flex items-center rounded-full px-3.5 py-2.5">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={volPct}
                  onChange={(e) => st.setVolume(Number(e.target.value) / 100)}
                  aria-label="Volume"
                  className="range-apple"
                  style={{ ['--pct' as any]: `${volPct}%`, width: 96 }}
                />
              </div>
            </div>
            <button
              type="button"
              aria-label={muted ? 'Unmute' : 'Mute'}
              title="Volume"
              onClick={() => st.toggleMute()}
              className="grid h-8 w-8 place-items-center rounded-full text-white/90 transition-all duration-150 hover:bg-white/[0.08] active:scale-90"
            >
              <VolumeIcon className="h-[18px] w-[18px]" strokeWidth={2} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
