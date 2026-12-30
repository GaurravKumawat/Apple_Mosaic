import { useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Infinity as InfinityIcon, ListMusic, Loader2, MessageSquareQuote, MoreHorizontal, Plus, Repeat, Repeat1,
  Shuffle, Star,
} from 'lucide-react';
import type { Track } from '../types';
import { Artwork } from './Artwork';
import { SeekBar } from './SeekBar';
import { artworkQueryForTrack } from '../lib/artwork';
import {
  activePlayRange, clipProgressForTrack, playRangeBounds, trackTimeForClip, type BestPartPlayRange,
} from '../lib/bestPart';
import { artistNames, cn, formatTime } from '../lib/format';
import { openTrackMenu } from '../lib/menus';
import { confirmClearQueue } from '../lib/confirm';
import { useQueueReorder, type QueueHandleProps } from '../hooks/useQueueReorder';
import { useLibraryStore } from '../store/library';
import { usePlayerStore } from '../store/player';
import { useUIStore } from '../store/ui';

export type NowPlayingView = 'now' | 'lyrics' | 'queue';
export type BottomTab = 'lyrics' | 'queue';

/* -------------------------------------------------------------------------- */
/* Icons                                                                      */
/* -------------------------------------------------------------------------- */

/** Two overlapping rings — Spatial / Automix control. */
export function SpatialIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={cn('h-5 w-5', className)} aria-hidden="true">
      <circle cx="8.1" cy="12" r="4.2" stroke="currentColor" strokeWidth="1.9" />
      <circle cx="15.9" cy="12" r="4.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

function PrevIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M11.2 5.3c.8-.6 1.9.1 1.9 1v11.4c0 .9-1.1 1.6-1.9 1L3 12.9c-.7-.5-.7-1.5 0-2z" />
      <path d="M22.1 5.3c.8-.6 1.9.1 1.9 1v11.4c0 .9-1.1 1.6-1.9 1l-8.2-5.8c-.7-.5-.7-1.5 0-2z" />
    </svg>
  );
}

function NextIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <g transform="translate(24 0) scale(-1 1)">
        <path d="M11.2 5.3c.8-.6 1.9.1 1.9 1v11.4c0 .9-1.1 1.6-1.9 1L3 12.9c-.7-.5-.7-1.5 0-2z" />
        <path d="M22.1 5.3c.8-.6 1.9.1 1.9 1v11.4c0 .9-1.1 1.6-1.9 1l-8.2-5.8c-.7-.5-.7-1.5 0-2z" />
      </g>
    </svg>
  );
}

function PauseIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <rect x="6.1" y="4.2" width="4.5" height="15.6" rx="1.7" />
      <rect x="13.4" y="4.2" width="4.5" height="15.6" rx="1.7" />
    </svg>
  );
}

function PlayIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M7.2 4.9c0-1.1 1.2-1.8 2.1-1.2l11 6.4c1 .6 1 2 0 2.6l-11 6.4c-.9.6-2.1-.1-2.1-1.2z" />
    </svg>
  );
}

function HandleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" className={cn('h-[18px] w-[18px]', className)} aria-hidden="true">
      <path d="M4.5 7.5h15M4.5 12h15M4.5 16.5h15" />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Building blocks                                                            */
/* -------------------------------------------------------------------------- */

/** Black-tinted frosted circular icon button (flat: no border / highlight). */
export function RoundGlassButton({
  children,
  label,
  active,
  onClick,
  className,
}: {
  children: ReactNode;
  label: string;
  active?: boolean;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'ios-glass grid h-[40px] w-[40px] shrink-0 place-items-center rounded-full text-white/90 transition-all duration-150 hover:text-white active:scale-90',
        active && 'text-white',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function TrackActionButtons({
  track,
  onMore,
}: {
  track: Track;
  onMore?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const liked = useLibraryStore((s) => s.likedSongs.some((t) => t.id === track.id));
  const handleMore = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (onMore) return onMore(e);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      useUIStore.getState().setTrayTrack(track);
    } else {
      openTrackMenu(e, track);
    }
  };
  return (
    <div className="flex shrink-0 items-center gap-2.5">
      <RoundGlassButton
        label={liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
        active={liked}
        onClick={() => useLibraryStore.getState().toggleLike(track)}
      >
        <Star className={cn('h-[19px] w-[19px]', liked && 'fill-current')} strokeWidth={1.8} />
      </RoundGlassButton>
      <RoundGlassButton label="More options" onClick={handleMore}>
        <MoreHorizontal className="h-[22px] w-[22px]" strokeWidth={2} />
      </RoundGlassButton>
    </div>
  );
}

/** Title / artist + favourite + more row used on the Now Playing screens. */
export function TitleRow({
  track,
  size = 'md',
  onMore,
}: {
  track: Track;
  size?: 'md' | 'lg';
  onMore?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="min-w-0 flex-1">
        <h1
          className={cn(
            'truncate font-bold text-white',
            size === 'lg' ? 'text-[25px] leading-[1.15] tracking-[-0.02em]' : 'text-[20px] leading-[1.2] tracking-[-0.015em]',
          )}
        >
          {track.title}
        </h1>
        <p className={cn('mt-[3px] truncate text-white/60', size === 'lg' ? 'text-[17px]' : 'text-[15.5px]')}>
          {artistNames(track.artists)}
        </p>
      </div>
      <TrackActionButtons track={track} onMore={onMore} />
    </div>
  );
}

/** Compact artwork + title row used atop the Queue, Lyrics and Audio screens. */
export function PanelTrackHeader({
  track,
  onMore,
}: {
  track: Track;
  onMore?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3.5">
      <Artwork
        src={track.thumbnail}
        query={artworkQueryForTrack(track)}
        alt={track.title}
        rounded="rounded-[10px]"
        className="h-[54px] w-[54px] shrink-0 shadow-[0_4px_14px_rgba(0,0,0,0.35)]"
        eager
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[18px] font-bold leading-tight tracking-[-0.015em] text-white">{track.title}</p>
        <p className="mt-[3px] truncate text-[14.5px] leading-snug text-white/60">{artistNames(track.artists)}</p>
      </div>
      <TrackActionButtons track={track} onMore={onMore} />
    </div>
  );
}

/** The four mode pills: Shuffle · Repeat · Autoplay (∞) · Spatial Automix. */
export function PillControls({ className }: { className?: string }) {
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeat = usePlayerStore((s) => s.repeat);
  const autoplay = usePlayerStore((s) => s.autoplay);
  const spatialMix = usePlayerStore((s) => s.spatialMix);
  const st = usePlayerStore.getState();

  const pill = (active: boolean) =>
    cn(
      'flex h-[44px] flex-1 items-center justify-center rounded-full transition-all duration-200 active:scale-[0.96]',
      active ? 'bg-white text-[#111113]' : 'ios-glass text-white/80 hover:text-white',
    );

  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <button type="button" aria-label={shuffle ? 'Shuffle on' : 'Shuffle off'} aria-pressed={shuffle} onClick={() => st.toggleShuffle()} className={pill(shuffle)}>
        <Shuffle className="h-[20px] w-[20px]" strokeWidth={2.1} />
      </button>
      <button
        type="button"
        aria-label={repeat === 'one' ? 'Repeat one' : repeat === 'all' ? 'Repeat all' : 'Repeat off'}
        aria-pressed={repeat !== 'off'}
        onClick={() => st.cycleRepeat()}
        className={pill(repeat !== 'off')}
      >
        {repeat === 'one' ? <Repeat1 className="h-[20px] w-[20px]" strokeWidth={2.1} /> : <Repeat className="h-[20px] w-[20px]" strokeWidth={2.1} />}
      </button>
      <button
        type="button"
        aria-label={autoplay ? 'Autoplay on' : 'Autoplay off'}
        aria-pressed={autoplay}
        onClick={() => st.toggleAutoplay()}
        className={pill(autoplay)}
      >
        <InfinityIcon className="h-[22px] w-[22px]" strokeWidth={2.2} />
      </button>
      <button
        type="button"
        aria-label={spatialMix ? 'Spatial Automix on' : 'Spatial Automix off'}
        title={spatialMix ? 'Crossfade on' : 'Crossfade off'}
        aria-pressed={spatialMix}
        onClick={() => st.toggleSpatialMix()}
        className={pill(spatialMix)}
      >
        <SpatialIcon className="h-[20px] w-[20px]" />
      </button>
    </div>
  );
}

export function ProgressBlock({
  progress,
  duration,
  onSeek,
  badge,
  className,
}: {
  progress: number;
  duration: number;
  onSeek: (t: number) => void;
  /** Small status tag rendered under the scrubber, between the time labels. */
  badge?: ReactNode;
  className?: string;
}) {
  const max = duration > 0 ? duration : 1;
  const remaining = Math.max(0, duration - progress);
  return (
    <div className={className}>
      <SeekBar value={progress} max={max} onSeek={onSeek} size="md" className="py-1.5" />
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-[12.5px] tabular-nums text-white/55">
        <span>{formatTime(progress)}</span>
        <span className="flex justify-center">{badge}</span>
        <span className="text-right">-{formatTime(remaining)}</span>
      </div>
    </div>
  );
}

/**
 * Apple Music–style metadata tag shown under the scrubber while the trimmed
 * Best Part is playing. Tapping it turns the trim off and resumes the full song.
 */
export function BestPartBadge({
  range,
  onClick,
  className,
}: {
  range?: BestPartPlayRange | null;
  onClick: () => void;
  className?: string;
}) {
  const hint = range
    ? `Best Part ${formatTime(range.start)}–${formatTime(range.end)}. Tap to turn off Best Part and play the full song.`
    : 'Best Part. Tap to turn off Best Part and play the full song.';
  return (
    <button
      type="button"
      aria-label="Turn off Best Part and play the full song"
      title={hint}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cn(
        'inline-flex max-w-full animate-fade-in items-center rounded-[4px] border border-white/20 bg-white/[0.08] px-1.5 py-[2px] text-[10px] font-semibold uppercase leading-[1.35] tracking-[0.08em] text-white/55 backdrop-blur-md transition-all duration-200 hover:border-white/30 hover:bg-white/[0.14] hover:text-white/85 active:scale-95',
        className,
      )}
    >
      Best Part
    </button>
  );
}

export function Transport({
  isPlaying,
  busy,
  error,
  onPrev,
  onToggle,
  onNext,
  size = 'lg',
  className,
}: {
  isPlaying: boolean;
  busy: boolean;
  error: string | null;
  onPrev: () => void;
  onToggle: () => void;
  onNext: () => void;
  size?: 'sm' | 'lg';
  className?: string;
}) {
  const big = size === 'lg';
  return (
    <div className={cn('flex items-center justify-center', big ? 'gap-12 sm:gap-16' : 'gap-10', className)}>
      <button
        type="button"
        aria-label="Previous"
        onClick={onPrev}
        className="grid h-14 w-14 place-items-center rounded-full text-white transition-transform duration-150 active:scale-90"
      >
        <PrevIcon className={big ? 'h-[34px] w-[36px]' : 'h-[24px] w-[26px]'} />
      </button>
      <button
        type="button"
        aria-label={isPlaying ? 'Pause' : 'Play'}
        onClick={onToggle}
        className="grid h-16 w-16 place-items-center rounded-full text-white transition-transform duration-150 active:scale-90"
      >
        {busy ? (
          <Loader2 className={cn('animate-spin', big ? 'h-10 w-10' : 'h-7 w-7')} />
        ) : isPlaying ? (
          <PauseIcon className={big ? 'h-[50px] w-[50px]' : 'h-[34px] w-[34px]'} />
        ) : (
          <PlayIcon className={cn(big ? 'h-[50px] w-[50px]' : 'h-[34px] w-[34px]', 'translate-x-[2px]')} />
        )}
      </button>
      <button
        type="button"
        aria-label="Next"
        onClick={onNext}
        className="grid h-14 w-14 place-items-center rounded-full text-white transition-transform duration-150 active:scale-90"
      >
        <NextIcon className={big ? 'h-[34px] w-[36px]' : 'h-[24px] w-[26px]'} />
      </button>
    </div>
  );
}

/** Bottom toolbar: Lyrics · Up Next. Rendered identically in every fullscreen view. */
export function BottomToolbar({
  active,
  onSelect,
  className,
}: {
  active: BottomTab | null;
  onSelect: (tab: BottomTab) => void;
  className?: string;
}) {
  const btn = (isActive: boolean) =>
    cn(
      'grid h-11 w-11 place-items-center rounded-[14px] transition-all duration-200 active:scale-90',
      isActive ? 'bg-white/[0.16] text-white' : 'text-white/70 hover:bg-white/[0.08] hover:text-white',
    );
  return (
    <div className={cn('flex items-center justify-center gap-14', className)}>
      <button
        type="button"
        aria-label="Lyrics"
        aria-pressed={active === 'lyrics'}
        onClick={() => onSelect('lyrics')}
        className={btn(active === 'lyrics')}
      >
        <MessageSquareQuote className="h-[23px] w-[23px]" strokeWidth={1.8} />
      </button>
      <button
        type="button"
        aria-label="Queue"
        aria-pressed={active === 'queue'}
        onClick={() => onSelect('queue')}
        className={btn(active === 'queue')}
      >
        <ListMusic className="h-[24px] w-[24px]" strokeWidth={1.8} />
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Queue / Autoplay list                                                      */
/* -------------------------------------------------------------------------- */

function QueueRow({
  track,
  active,
  dragging,
  onPlay,
  onMore,
  handleProps,
  rowStyle,
}: {
  track: Track;
  active?: boolean;
  dragging?: boolean;
  onPlay?: () => void;
  onMore?: (e: React.MouseEvent) => void;
  handleProps?: QueueHandleProps;
  rowStyle?: React.CSSProperties;
}) {
  return (
    <div
      data-qrow
      role="button"
      tabIndex={0}
      onClick={onPlay}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onPlay?.();
      }}
      onContextMenu={onMore}
      style={rowStyle}
      className={cn(
        'group flex w-full cursor-pointer items-center gap-3 rounded-[10px] px-1 py-[7px] text-left outline-none transition-colors duration-100 hover:bg-white/[0.06] active:bg-white/[0.09]',
        active && 'bg-white/[0.07]',
        dragging && 'bg-white/[0.1] shadow-[0_12px_28px_rgba(0,0,0,0.45)]',
      )}
    >
      <Artwork
        src={track.thumbnail}
        query={artworkQueryForTrack(track)}
        alt={track.title}
        rounded="rounded-[7px]"
        className="h-[48px] w-[48px] shrink-0"
      />
      <div className="min-w-0 flex-1">
        <p className={cn('truncate text-[17px] font-semibold leading-tight tracking-[-0.01em]', active ? 'text-white' : 'text-white/95')}>
          {track.title}
        </p>
        <p className="mt-[3px] truncate text-[14.5px] leading-tight text-white/55">{artistNames(track.artists)}</p>
      </div>
      {handleProps ? (
        <button
          type="button"
          aria-label={`Reorder ${track.title}`}
          title="Drag to reorder"
          {...handleProps}
          onClick={(e) => e.stopPropagation()}
          className="-mr-1 grid h-11 w-8 shrink-0 touch-none select-none place-items-center rounded-lg text-white/35 transition-colors hover:text-white/75 active:cursor-grabbing cursor-grab"
        >
          <HandleIcon />
        </button>
      ) : null}
    </div>
  );
}

type AutoQueueItem = { track: Track; index: number };
type QueueReorder = ReturnType<typeof useQueueReorder<AutoQueueItem>>;

function AutoplayRows({
  items,
  autoplay,
  autoLoading,
  onPlay,
  onMore,
  onEnable,
  reorder,
}: {
  items: AutoQueueItem[];
  autoplay: boolean;
  autoLoading: boolean;
  onPlay: (index: number) => void;
  onMore: (track: Track, index: number, e: React.MouseEvent) => void;
  onEnable: () => void;
  reorder: QueueReorder;
}) {
  if (items.length) {
    return (
      <div>
        {items.map(({ track, index }, pos) => (
          <QueueRow
            key={`${track.id}-${index}`}
            track={track}
            dragging={reorder.isDragging(pos)}
            rowStyle={reorder.rowStyle(pos)}
            handleProps={items.length > 1 ? reorder.handleProps(pos) : undefined}
            onPlay={() => onPlay(index)}
            onMore={(e) => onMore(track, index, e)}
          />
        ))}
      </div>
    );
  }
  if (autoLoading) {
    return (
      <div className="flex items-center gap-2 px-1 py-3 text-[13.5px] text-white/55">
        <Loader2 className="h-4 w-4 animate-spin" /> Finding similar music…
      </div>
    );
  }
  if (!autoplay) {
    return (
      <button
        type="button"
        onClick={onEnable}
        className="mt-1 flex w-full items-center gap-3 rounded-[12px] bg-white/[0.07] px-3.5 py-3 text-left text-[14px] text-white/75 transition-colors hover:bg-white/[0.11] active:bg-white/[0.14]"
      >
        <InfinityIcon className="h-[19px] w-[19px] shrink-0" />
        Autoplay is off. Tap to keep similar music playing.
      </button>
    );
  }
  return <p className="px-1 py-3 text-[13.5px] text-white/45">No similar music suggestions right now.</p>;
}

/**
 * Scrollable Up Next / AutoPlay rows. Only the rows scroll — headers, the
 * mode pills and transport stay fixed around it. Queue rows can be dragged by
 * their handle (pointer events: mouse, touch and pen).
 */
export function UpNextList({
  variant = 'mobile',
  showQueueHeading = true,
  className,
}: {
  variant?: 'mobile' | 'desktop';
  showQueueHeading?: boolean;
  className?: string;
}) {
  const navigate = useNavigate();
  const queue = usePlayerStore((s) => s.queue);
  const index = usePlayerStore((s) => s.index);
  const autoStart = usePlayerStore((s) => s.autoStart);
  const autoplay = usePlayerStore((s) => s.autoplay);
  const autoLoading = usePlayerStore((s) => s.autoLoading);
  const st = usePlayerStore.getState();
  const scrollRef = useRef<HTMLDivElement>(null);

  const boundary = autoStart >= 0 ? autoStart : queue.length;
  const upNext = queue.slice(index + 1, Math.max(index + 1, boundary)).map((t, k) => ({ track: t, index: index + 1 + k }));
  const autoFrom = autoStart >= 0 ? Math.max(autoStart, index + 1) : queue.length;
  const autoTracks = autoStart >= 0 ? queue.slice(autoFrom).map((t, k) => ({ track: t, index: autoFrom + k })) : [];
  const showQueueSection = upNext.length > 0;

  const reorder = useQueueReorder(
    upNext,
    (from, to) => usePlayerStore.getState().moveInQueue(index + 1 + from, index + 1 + to),
    { scrollerRef: scrollRef },
  );
  const autoReorder = useQueueReorder(
    autoTracks,
    (from, to) => usePlayerStore.getState().moveInQueue(autoFrom + from, autoFrom + to),
    { scrollerRef: scrollRef, canDrag: () => autoTracks.length > 1 },
  );

  const addSongs = () => {
    if (variant === 'mobile') useUIStore.getState().setFullscreen(false, 'now');
    else useUIStore.getState().setNowPlayingOpen(false);
    navigate('/search');
  };
  const onAutoMore = (t: Track, qi: number, e: React.MouseEvent) => {
    openTrackMenu(e, t, { onRemove: () => usePlayerStore.getState().removeFromQueue(qi), removeLabel: 'Remove from Queue' });
  };

  return (
    <div
      ref={scrollRef}
      className={cn(
        'scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain',
        variant === 'mobile' ? 'px-5' : 'px-2',
        className,
      )}
    >
      <div className="pb-2">
        {showQueueSection ? (
          <>
            {showQueueHeading && (
              <div className="flex items-center justify-between gap-3 px-0.5 pb-1">
                <h2 className="text-[20px] font-bold tracking-[-0.015em] text-white">Queue</h2>
                <button
                  type="button"
                  onClick={() => {
                    void confirmClearQueue().then((ok) => {
                      if (ok) usePlayerStore.getState().clearUpcoming();
                    });
                  }}
                  className="text-[15px] font-medium text-white/60 transition-colors hover:text-white active:text-white"
                >
                  Clear
                </button>
              </div>
            )}
            {upNext.map(({ track: t, index: qi }, pos) => (
              <QueueRow
                key={`${t.id}-${qi}`}
                track={t}
                dragging={reorder.isDragging(pos)}
                rowStyle={reorder.rowStyle(pos)}
                handleProps={reorder.handleProps(pos)}
                onPlay={() => st.jumpTo(qi)}
                onMore={(e) => openTrackMenu(e, t, { onRemove: () => st.removeFromQueue(qi), removeLabel: 'Remove from Queue' })}
              />
            ))}
            <button
              type="button"
              onClick={addSongs}
              className="flex w-full items-center gap-3 rounded-[10px] px-1 py-[7px] text-left transition-colors hover:bg-white/[0.06] active:bg-white/[0.09]"
            >
              <span className="ios-tint grid h-[48px] w-[48px] shrink-0 place-items-center rounded-[7px] text-white/90">
                <Plus className="h-[24px] w-[24px]" strokeWidth={2} />
              </span>
              <span className="text-[17px] font-medium text-white/95">Add Songs to Queue</span>
            </button>

            <div className="mt-4 px-0.5">
              <div className="flex items-center gap-1.5 text-[15.5px] font-semibold text-white">
                <InfinityIcon className="h-[18px] w-[18px]" strokeWidth={2.2} />
                AutoPlay
              </div>
              <p className="mt-0.5 text-[13px] text-white/50">Similar music will keep playing · drag the handle to reorder</p>
            </div>
            <AutoplayRows
              items={autoTracks}
              autoplay={autoplay}
              autoLoading={autoLoading}
              onPlay={(i) => st.jumpTo(i)}
              onMore={onAutoMore}
              onEnable={() => st.toggleAutoplay()}
              reorder={autoReorder}
            />
          </>
        ) : (
          <>
            <div className="px-0.5 pb-1">
              <h2 className="text-[20px] font-bold tracking-[-0.015em] text-white">Continue Playing</h2>
              <p className="mt-0.5 text-[14.5px] text-white/55">AutoPlaying similar music · drag the handle to reorder</p>
            </div>
            <AutoplayRows
              items={autoTracks}
              autoplay={autoplay}
              autoLoading={autoLoading}
              onPlay={(i) => st.jumpTo(i)}
              onMore={onAutoMore}
              onEnable={() => st.toggleAutoplay()}
              reorder={autoReorder}
            />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Mobile Up Next screen: track header and mode pills stay pinned at the top,
 * only the queue rows scroll, and the transport stays pinned at the bottom.
 */
export function QueueScreen({ track, className }: { track: Track; className?: string }) {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const progress = usePlayerStore((s) => s.progress);
  const duration = usePlayerStore((s) => s.duration);
  const playRange = usePlayerStore((s) => s.playRange);
  const spatialMix = usePlayerStore((s) => s.spatialMix);
  const isCrossfading = usePlayerStore((s) => s.isCrossfading);
  const error = usePlayerStore((s) => s.error);
  const st = usePlayerStore.getState();

  const fullDuration = track.duration > 0 ? track.duration : duration || 0;
  const activeRange = activePlayRange(playRange, track.id);
  const rangeBounds = activeRange ? playRangeBounds(activeRange, fullDuration) : null;
  // Match the Now Playing scrubber: while a Best Part is active the mini
  // scrubber shows the trimmed clip timeline, not the full song's length.
  const max = rangeBounds ? rangeBounds.duration : fullDuration;
  const shownProgress = rangeBounds ? clipProgressForTrack(progress, activeRange, fullDuration) : progress;
  const remaining = Math.max(0, max - shownProgress);
  const seekFromTimeline = (t: number) => {
    if (activeRange) st.seek(trackTimeForClip(t, activeRange, fullDuration), { keepRange: true, exact: true });
    else st.seek(t);
  };
  const busy = isLoading || isBuffering;

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', className)}>
      <div className="shrink-0 px-5 pt-1">
        <PanelTrackHeader
          track={track}
          onMore={(e) => {
            e.preventDefault();
            useUIStore.getState().setTrayTrack(track);
          }}
        />
        <PillControls className="mt-3.5" />
      </div>

      <UpNextList variant="mobile" className="mt-4" />

      {/* Mini now-playing bar + transport */}
      <div className="shrink-0 px-5 pt-1">
        <SeekBar value={shownProgress} max={max} onSeek={seekFromTimeline} size="sm" className="py-1" />
        <div className="grid grid-cols-3 items-center text-[12px] tabular-nums text-white/50">
          <span>{formatTime(shownProgress)}</span>
          <span className="flex flex-col items-center gap-[2px]">
            {activeRange && (
              <BestPartBadge
                range={rangeBounds ? { trackId: track.id, start: rangeBounds.start, end: rangeBounds.end } : activeRange}
                onClick={() => st.exitBestPart()}
              />
            )}
            <span className="text-center text-[12px] font-medium text-white/70">
              {isCrossfading ? 'Crossfading…' : spatialMix ? 'Mixing' : 'Playing'}
            </span>
          </span>
          <span className="text-right">-{formatTime(remaining)}</span>
        </div>
        <Transport
          className="mt-1"
          size="sm"
          isPlaying={isPlaying}
          busy={busy}
          error={error}
          onPrev={() => st.prev()}
          onToggle={() => (error ? st.retry() : st.toggle())}
          onNext={() => st.next()}
        />
      </div>
    </div>
  );
}
