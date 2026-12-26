import { Play } from 'lucide-react';
import type { PlayContext, Track } from '../types';
import { Artwork } from './Artwork';
import { Equalizer } from './Equalizer';
import { artworkQueryForTrack } from '../lib/artwork';
import { cn, artistNames, isVideoTrack } from '../lib/format';
import { openTrackMenu } from '../lib/menus';
import { usePlayerStore } from '../store/player';

interface SongGridProps {
  tracks: Track[];
  context: PlayContext;
  className?: string;
  limit?: number;
}

/** Apple Music "Best New Songs" style grid of compact song rows. */
export function SongGrid({ tracks, context, className, limit }: SongGridProps) {
  const list = limit ? tracks.slice(0, limit) : tracks;
  return (
    <div className={cn('grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4', className)}>
      {list.map((track, i) => (
        <SongCard key={`${track.id}-${i}`} track={track} tracks={list} index={i} context={context} />
      ))}
    </div>
  );
}

export function SongCard({
  track,
  tracks,
  index,
  context,
}: {
  track: Track;
  tracks: Track[];
  index: number;
  context: PlayContext;
}) {
  const currentId = usePlayerStore((s) => s.queue[s.index]?.id);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isCurrent = currentId === track.id;

  const play = () => {
    const st = usePlayerStore.getState();
    if (isCurrent) st.toggle();
    else st.playQueue(tracks, index, context);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={play}
      onKeyDown={(e) => {
        if (e.key === 'Enter') play();
      }}
      onContextMenu={(e) => openTrackMenu(e, track)}
      className={cn(
        'group -mx-2 flex h-[64px] cursor-pointer items-center gap-3 rounded-md px-2 text-left outline-none transition-colors duration-100',
        isCurrent ? 'bg-white/[0.05]' : 'hover:bg-white/[0.055] focus-visible:bg-white/[0.07]',
      )}
    >
      <div className="relative h-12 w-12 shrink-0">
        <Artwork
          src={track.thumbnail}
          query={artworkQueryForTrack(track)}
          alt={track.title}
          rounded="rounded-[4px]"
          className="h-full w-full"
        />
        <div
          className={cn(
            'absolute inset-0 grid place-items-center rounded-[4px] bg-black/45 transition-opacity',
            isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
          )}
        >
          {isCurrent ? (
            <Equalizer playing={isPlaying} height={14} className="text-white" />
          ) : (
            <Play className="ml-[1px] h-[15px] w-[15px] fill-white text-white" />
          )}
        </div>
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <p className={cn('min-w-0 truncate text-[15px] font-medium leading-snug', isCurrent ? 'text-accent' : 'text-white')}>
            {track.title}
          </p>
          {isVideoTrack(track) && (
            <span
              className="shrink-0 rounded-[3px] bg-white/15 px-1 py-[2px] text-[9px] font-semibold uppercase leading-none tracking-[0.04em] text-white/75"
              title={track.videoType === 'OMV' ? 'Official music video' : 'Music video'}
            >
              Video
            </span>
          )}
        </div>
        <p className="mt-[1px] truncate text-[13px] leading-snug text-white/55">{artistNames(track.artists)}</p>
      </div>

      <button
        type="button"
        aria-label={`More options for ${track.title}`}
        onClick={(e) => {
          e.stopPropagation();
          openTrackMenu(e, track);
        }}
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/55 opacity-0 transition-all hover:bg-white/10 hover:text-white focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-60"
      >
        <span className="flex gap-[3px]">
          <i className="h-[3px] w-[3px] rounded-full bg-current" />
          <i className="h-[3px] w-[3px] rounded-full bg-current" />
          <i className="h-[3px] w-[3px] rounded-full bg-current" />
        </span>
      </button>
    </div>
  );
}
