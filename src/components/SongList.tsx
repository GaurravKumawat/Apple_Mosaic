import { Check, Play } from 'lucide-react';
import type { PlayContext, Track } from '../types';
import { Artwork } from './Artwork';
import { Equalizer } from './Equalizer';
import { artworkQueryForTrack } from '../lib/artwork';
import { cn, artistNames, formatTime, isVideoTrack } from '../lib/format';
import { openTrackMenu } from '../lib/menus';
import { usePlayerStore } from '../store/player';
import { navigateTo } from '../lib/nav';

interface SongListProps {
  tracks: Track[];
  context: PlayContext;
  showAlbum?: boolean;
  showArtwork?: boolean;
  showIndex?: boolean;
  showHeader?: boolean;
  numberOffset?: number;
  onRemove?: (track: Track, index: number) => void;
  removeLabel?: string;
  hideGoTo?: boolean;
  className?: string;
  dense?: boolean;
  startIndex?: number;
  /** When this list renders only a slice, pass the full queue for playback. */
  queueTracks?: Track[];
  queueOffset?: number;
  /** Multi-select mode (bulk download). */
  selectable?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (track: Track, index: number) => void;
}

/** Apple Music track list with hairline separators, hover play and menu. */
export function SongList({
  tracks,
  context,
  showAlbum = false,
  showArtwork = false,
  showIndex = true,
  showHeader = false,
  numberOffset = 0,
  onRemove,
  removeLabel,
  hideGoTo,
  className,
  dense = false,
  startIndex = 0,
  queueTracks,
  queueOffset = 0,
  selectable = false,
  selectedIds,
  onToggleSelect,
}: SongListProps) {
  if (!tracks.length) return null;
  return (
    <div className={cn('w-full', className)}>
      {showHeader && (
        <div className="flex h-8 items-center gap-4 border-b border-white/[0.08] px-2 text-[11px] font-medium uppercase tracking-[0.04em] text-white/40">
          <span className="w-6 text-center">#</span>
          {showArtwork && <span className="w-10" />}
          <span className="min-w-0 flex-1">Title</span>
          {showAlbum && <span className="hidden min-w-0 flex-1 lg:block">Album</span>}
          <span className="w-10 text-right">Time</span>
          <span className="w-8" />
        </div>
      )}
      <div className={cn(!showHeader && 'border-t border-white/[0.08]')}>
        {tracks.map((track, i) => (
          <SongRow
            key={`${track.id}-${i}`}
            track={track}
            index={i}
            queueIndex={queueOffset + i}
            displayNumber={numberOffset + i + 1}
            tracks={queueTracks || tracks}
            context={context}
            showAlbum={showAlbum}
            showArtwork={showArtwork}
            showIndex={showIndex}
            dense={dense}
            onRemove={onRemove ? () => onRemove(track, i) : undefined}
            removeLabel={removeLabel}
            hideGoTo={hideGoTo}
            queueStartIndex={startIndex}
            selectable={selectable}
            selected={selectable && !!selectedIds?.has(track.id)}
            onToggleSelect={onToggleSelect}
          />
        ))}
      </div>
    </div>
  );
}

interface SongRowProps {
  track: Track;
  index: number;
  queueIndex?: number;
  displayNumber: number;
  tracks: Track[];
  context: PlayContext;
  showAlbum?: boolean;
  showArtwork?: boolean;
  showIndex?: boolean;
  dense?: boolean;
  onRemove?: () => void;
  removeLabel?: string;
  hideGoTo?: boolean;
  queueStartIndex?: number;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (track: Track, index: number) => void;
}

export function SongRow({
  track,
  index,
  queueIndex,
  displayNumber,
  tracks,
  context,
  showAlbum,
  showArtwork,
  showIndex = true,
  dense,
  onRemove,
  removeLabel,
  hideGoTo,
  queueStartIndex = 0,
  selectable = false,
  selected = false,
  onToggleSelect,
}: SongRowProps) {
  const isCurrent = usePlayerStore((s) => s.queue[s.index]?.id === track.id);
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  const play = () => {
    const st = usePlayerStore.getState();
    if (isCurrent) st.toggle();
    else st.playQueue(tracks, queueIndex ?? index, context);
  };

  const activate = () => {
    if (selectable) {
      onToggleSelect?.(track, index);
      return;
    }
    play();
  };

  const menu = (e: React.MouseEvent) => {
    openTrackMenu(e, track, { onRemove, removeLabel, hideGoTo });
  };

  return (
    <div
      role="row"
      tabIndex={0}
      aria-selected={selectable ? selected : undefined}
      onClick={activate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || (selectable && e.key === ' ')) {
          e.preventDefault();
          activate();
        }
      }}
      onContextMenu={(e) => openTrackMenu(e, track, { onRemove, removeLabel, hideGoTo })}
      className={cn(
        'group flex cursor-pointer items-center gap-4 border-b border-white/[0.06] px-2 text-left outline-none transition-colors duration-100',
        dense ? 'h-[46px]' : 'h-[52px]',
        selectable && 'select-none',
        selected
          ? 'bg-accent/[0.12] hover:bg-accent/[0.16] focus-visible:bg-accent/[0.18]'
          : isCurrent
            ? 'bg-white/[0.04] hover:bg-white/[0.055] focus-visible:bg-white/[0.07]'
            : 'hover:bg-white/[0.055] focus-visible:bg-white/[0.07]',
      )}
    >
      {selectable ? (
        <div className="flex w-6 shrink-0 items-center justify-center">
          <span
            aria-hidden="true"
            className={cn(
              'grid h-[20px] w-[20px] place-items-center rounded-full border transition-all duration-150',
              selected ? 'border-accent bg-accent text-white shadow-[0_2px_8px_rgb(var(--accent-rgb)/0.35)]' : 'border-white/35 bg-white/[0.04] text-transparent group-hover:border-white/60',
            )}
          >
            <Check className="h-[13px] w-[13px]" strokeWidth={3} />
          </span>
        </div>
      ) : (
        showIndex && (
          <div className="flex w-6 shrink-0 items-center justify-center text-[13px] tabular-nums text-white/45">
            {isCurrent ? (
              <Equalizer playing={isPlaying} height={13} className="text-accent" />
            ) : (
              <>
                <span className="group-hover:opacity-0">{displayNumber}</span>
                <Play className="absolute h-[11px] w-[11px] fill-white text-white opacity-0 group-hover:opacity-100" />
              </>
            )}
          </div>
        )
      )}

      {showArtwork && (
        <div className="relative h-10 w-10 shrink-0">
          <Artwork
            src={track.thumbnail}
            query={artworkQueryForTrack(track)}
            alt={track.title}
            rounded="rounded-[3px]"
            className="h-full w-full"
          />
          {!selectable && (
            <div className="absolute inset-0 grid place-items-center rounded-[3px] bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
              <Play className="ml-[1px] h-[13px] w-[13px] fill-white text-white" />
            </div>
          )}
        </div>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className={cn('truncate text-[15px] leading-snug', isCurrent ? 'text-accent' : 'text-white')}>{track.title}</p>
          {track.explicit && (
            <span
              className="grid h-[14px] w-[14px] shrink-0 place-items-center rounded-[2px] bg-white/25 text-[8.5px] font-bold leading-none text-white/90"
              title="Explicit"
            >
              E
            </span>
          )}
          {isVideoTrack(track) && (
            <span
              className="shrink-0 rounded-[3px] bg-white/15 px-1 py-[2px] text-[9px] font-semibold uppercase leading-none tracking-[0.04em] text-white/75"
              title={track.videoType === 'OMV' ? 'Official music video' : 'Music video'}
            >
              Video
            </span>
          )}
        </div>
        {showArtwork && (
          <p className="mt-[1px] truncate text-[13px] leading-snug text-white/55">
            {(track.artists || []).length > 0 ? (
              (track.artists || []).map((a, idx) => (
                <span key={`${a.name}-${idx}`}>
                  {idx > 0 && ', '}
                  <span
                    role={a.id ? 'link' : undefined}
                    tabIndex={-1}
                    onClick={(e) => {
                      if (!a.id) return;
                      e.stopPropagation();
                      navigateTo(`/artist/${a.id}`);
                    }}
                    className={cn('transition-colors', a.id && 'hover:text-white hover:underline')}
                  >
                    {a.name}
                  </span>
                </span>
              ))
            ) : (
              'Unknown Artist'
            )}
          </p>
        )}
      </div>

      {showAlbum && (
        <div className="hidden min-w-0 flex-1 lg:block">
          {track.album?.name ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (track.album?.id) navigateTo(`/album/${track.album.id}`);
              }}
              className="block max-w-full truncate text-left text-[13px] text-white/55 transition-colors hover:text-white hover:underline"
            >
              {track.album.name}
            </button>
          ) : (
            <span className="text-[13px] text-white/25">—</span>
          )}
        </div>
      )}

      <span className="w-10 shrink-0 text-right text-[13px] tabular-nums text-white/50">
        {track.duration > 0 ? formatTime(track.duration) : '—'}
      </span>

      {!selectable && (
        <button
          type="button"
          aria-label={`More options for ${track.title}`}
          onClick={menu}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/55 opacity-0 transition-all hover:bg-white/10 hover:text-white focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-60"
        >
          <span className="flex gap-[3px]">
            <i className="h-[3px] w-[3px] rounded-full bg-current" />
            <i className="h-[3px] w-[3px] rounded-full bg-current" />
            <i className="h-[3px] w-[3px] rounded-full bg-current" />
          </span>
        </button>
      )}
    </div>
  );
}
