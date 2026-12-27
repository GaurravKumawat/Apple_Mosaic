import { Play, Plus } from 'lucide-react';
import type { UserPlaylist } from '../types';
import { Artwork } from './Artwork';
import { PlaylistGlyph } from './Sidebar';
import { artworkQueryForTrack } from '../lib/artwork';
import { cn } from '../lib/format';
import { openMenu, useUIStore } from '../store/ui';
import { useLibraryStore } from '../store/library';
import { usePlayerStore } from '../store/player';
import { navigateTo } from '../lib/nav';
import { confirmDeletePlaylist } from '../lib/confirm';

export function UserPlaylistCard({ playlist, fixed = false }: { playlist: UserPlaylist; fixed?: boolean; mono?: boolean }) {
  const first = playlist.tracks[0];

  const open = () => navigateTo(`/library/playlist/${playlist.id}`);
  const play = (shuffle = false) => {
    const st = usePlayerStore.getState();
    const ctx = { type: 'playlist' as const, id: playlist.id, name: playlist.name };
    if (!playlist.tracks.length) {
      return;
    }
    if (shuffle) st.playShuffled(playlist.tracks, ctx);
    else st.playQueue(playlist.tracks, 0, ctx);
  };
  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e.clientX, e.clientY, [
      { label: 'Play', onSelect: () => play(false), disabled: !playlist.tracks.length },
      { label: 'Shuffle', onSelect: () => play(true), disabled: !playlist.tracks.length },
      { separator: true },
      { label: 'Open Playlist', onSelect: open },
      { separator: true },
      {
        label: 'Delete Playlist',
        danger: true,
        onSelect: () => {
          void confirmDeletePlaylist(playlist.name).then((ok) => {
            if (!ok) return;
            useLibraryStore.getState().deletePlaylist(playlist.id);
            navigateTo('/library');
          });
        },
      },
    ]);
  };

  return (
    <div
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter') open();
      }}
      onContextMenu={menu}
      className={cn('group relative block cursor-pointer text-left', fixed && 'w-[178px] shrink-0')}
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-[6px] bg-white/[0.05]">
        {first ? (
          <Artwork
            src={first.thumbnail}
            query={artworkQueryForTrack(first)}
            alt={playlist.name}
            rounded="rounded-[6px]"
            className="h-full w-full"
            imgClassName="transition-transform duration-500 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <div className="grid h-full w-full place-items-center bg-gradient-to-br from-[#3a3a3c] to-[#2c2c2e]">
            <PlaylistGlyph name={playlist.name} className="h-[38%] w-[38%] rounded-[6px]" />
          </div>
        )}
        <button
          type="button"
          aria-label={`More options for ${playlist.name}`}
          onClick={menu}
          className="ios-glass absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full text-white/90 opacity-0 transition-all duration-150 hover:text-white active:scale-90 group-hover:opacity-100"
        >
          <span className="flex gap-[3px]">
            <i className="h-[3px] w-[3px] rounded-full bg-current" />
            <i className="h-[3px] w-[3px] rounded-full bg-current" />
            <i className="h-[3px] w-[3px] rounded-full bg-current" />
          </span>
        </button>
        <button
          type="button"
          aria-label={`Play ${playlist.name}`}
          onClick={(e) => {
            e.stopPropagation();
            play(false);
          }}
          className="absolute bottom-2 right-2 grid h-9 w-9 translate-y-1 place-items-center rounded-full bg-white/90 text-black opacity-0 shadow-[0_2px_12px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-all duration-200 hover:scale-105 hover:bg-white group-hover:translate-y-0 group-hover:opacity-100"
        >
          <Play className="ml-[1px] h-[14px] w-[14px] fill-current" />
        </button>
      </div>
      <p className="mt-2 truncate text-[15px] font-medium leading-snug text-white">{playlist.name}</p>
      <p className="mt-[1px] truncate text-[13px] leading-snug text-white/55">
        {playlist.tracks.length === 0 ? 'Empty playlist' : `${playlist.tracks.length} ${playlist.tracks.length === 1 ? 'song' : 'songs'}`}
      </p>
    </div>
  );
}

export function NewPlaylistCard({ fixed = false, onClick }: { fixed?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick || (() => useUIStore.getState().setCreatePlaylistOpen(true))}
      className={cn('group block text-left', fixed && 'w-[178px] shrink-0')}
    >
      <span className="grid aspect-square w-full place-items-center rounded-[6px] border border-white/[0.08] bg-white/[0.06] text-white/65 backdrop-blur-xl transition-colors group-hover:bg-white/[0.1] group-hover:text-white">
        <Plus className="h-7 w-7" strokeWidth={1.8} />
      </span>
      <span className="mt-2 block truncate text-[15px] font-medium text-white">New Playlist</span>
      <span className="mt-[1px] block truncate text-[13px] text-white/55">Create a playlist</span>
    </button>
  );
}
