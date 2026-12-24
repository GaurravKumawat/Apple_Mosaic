import { Play } from 'lucide-react';
import type { AlbumCard, ArtistCard, PlaylistCard } from '../types';
import { Artwork } from './Artwork';
import { artworkQueryForCard } from '../lib/artwork';
import { artistNames, cn } from '../lib/format';
import { openCard, playCard } from '../lib/play';
import { openCardMenu } from '../lib/menus';
import { navigateTo } from '../lib/nav';

type Card = AlbumCard | PlaylistCard | ArtistCard;

interface MediaCardProps {
  card: Card;
  /** Fixed width when used inside a horizontal shelf; omit for responsive grids. */
  fixed?: boolean;
  className?: string;
  onPlay?: () => void;
  onShuffle?: () => void;
  mono?: boolean;
  eager?: boolean;
  rank?: number;
}

export function MediaCard({ card, fixed = true, className, onPlay, onShuffle, eager, rank }: MediaCardProps) {
  const isArtist = card.kind === 'artist';
  const title = isArtist ? card.name : card.title;
  const subtitle = isArtist
    ? card.subtitle || 'Artist'
    : card.kind === 'album'
      ? artistNames(card.artists)
      : card.author || card.subtitle || 'Playlist';
  const artQuery = card.kind === 'playlist' ? null : artworkQueryForCard(card);

  const handlePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (onPlay) onPlay();
    else void playCard(card);
  };

  const menu = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    openCardMenu(e, card, {
      onPlay: onPlay || (() => void playCard(card)),
      onShuffle: onShuffle || (() => void playCard(card, true)),
    });
  };

  const handleOpen = () => {
    if (isArtist) navigateTo(`/artist/${card.id}`);
    else openCard(card);
  };

  return (
    <div
      role="link"
      tabIndex={0}
      onClick={handleOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') handleOpen();
      }}
      onContextMenu={menu}
      className={cn('group relative block cursor-pointer text-left outline-none', fixed && 'w-[178px] shrink-0', className)}
    >
      <div
        className={cn(
          'relative aspect-square w-full overflow-hidden bg-white/[0.05]',
          isArtist ? 'rounded-full' : 'rounded-[6px]',
        )}
      >
        <Artwork
          src={card.thumbnail}
          query={artQuery}
          alt={title}
          rounded={isArtist ? 'rounded-full' : 'rounded-[6px]'}
          className="h-full w-full"
          imgClassName="transition-transform duration-500 ease-out group-hover:scale-[1.03]"
          eager={eager}
        />

        {typeof rank === 'number' && (
          <span className="pointer-events-none absolute bottom-0.5 left-2.5 text-[52px] font-bold leading-none tracking-[-0.05em] text-white drop-shadow-[0_3px_12px_rgba(0,0,0,0.55)]">
            {rank}
          </span>
        )}

        <button
          type="button"
          aria-label={`More options for ${title}`}
          onClick={menu}
          className="ios-glass absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full text-white/90 opacity-0 transition-all duration-150 hover:text-white active:scale-90 group-hover:opacity-100 max-lg:opacity-0"
        >
          <span className="flex gap-[3px]">
            <i className="h-[3px] w-[3px] rounded-full bg-current" />
            <i className="h-[3px] w-[3px] rounded-full bg-current" />
            <i className="h-[3px] w-[3px] rounded-full bg-current" />
          </span>
        </button>

        <button
          type="button"
          aria-label={`Play ${title}`}
          onClick={handlePlay}
          className="absolute bottom-2 right-2 grid h-9 w-9 translate-y-1 place-items-center rounded-full bg-white/90 text-black opacity-0 shadow-[0_2px_12px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-all duration-200 hover:scale-105 hover:bg-white group-hover:translate-y-0 group-hover:opacity-100 focus-visible:translate-y-0 focus-visible:opacity-100"
        >
          <Play className="ml-[1px] h-[14px] w-[14px] fill-current" />
        </button>
      </div>

      <p className="mt-2 truncate text-[15px] font-medium leading-snug text-white">{title}</p>
      <p className="mt-[1px] truncate text-[13px] leading-snug text-white/55">{subtitle}</p>
    </div>
  );
}
