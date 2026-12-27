import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ListChecks, ListMusic, Pencil, Play, Shuffle } from 'lucide-react';
import { Artwork } from '../components/Artwork';
import { SongList } from '../components/SongList';
import { SelectionBar } from '../components/SelectionBar';
import { PlaylistFormModal } from '../components/Modals';
import { EmptyState } from '../components/Skeleton';
import { artworkQueryForTrack } from '../lib/artwork';
import { useArtwork } from '../hooks/useArtwork';
import { usePalette } from '../hooks/usePalette';
import { useTrackSelection } from '../hooks/useTrackSelection';
import { cn, formatDurationLong, hashHue, pluralize } from '../lib/format';
import { rgbCss } from '../lib/color';
import { imgUrl } from '../lib/img';
import { navigateTo } from '../lib/nav';
import { confirmDeletePlaylist } from '../lib/confirm';
import { openMenu } from '../store/ui';
import { usePlayerStore } from '../store/player';
import { useLibraryStore } from '../store/library';

export function UserPlaylist() {
  const { id = '' } = useParams();
  const playlist = useLibraryStore((s) => s.playlists.find((p) => p.id === id));
  const [editOpen, setEditOpen] = useState(false);

  const first = playlist?.tracks[0];
  const query = useMemo(() => (first ? artworkQueryForTrack(first) : null), [first]);
  const { src: artUrl } = useArtwork(query, imgUrl(first?.thumbnail) || '', !!first);
  const palette = usePalette(artUrl, playlist?.name || '');
  const [r, g, b] = palette.base;
  const isThisContext = usePlayerStore((s) => s.isPlaying && s.context?.type === 'playlist' && s.context?.id === id);
  const selection = useTrackSelection(playlist?.tracks || []);

  if (!playlist) {
    return (
      <div className="px-4 pt-10">
        <EmptyState
          icon={<ListMusic className="h-7 w-7" />}
          title="Playlist not found"
          subtitle="This playlist may have been deleted or doesn’t exist on this device."
          action={
            <Link to="/library" className="btn-primary">
              Back to Library
            </Link>
          }
        />
      </div>
    );
  }

  const tracks = playlist.tracks;
  const totalSeconds = tracks.reduce((a, t) => a + (t.duration || 0), 0);
  const ctx = { type: 'playlist' as const, id: playlist.id, name: playlist.name };
  const st = usePlayerStore.getState();
  const hue = hashHue(playlist.name);

  const handlePlay = () => {
    if (!tracks.length) return;
    if (isThisContext) st.pause();
    else st.playQueue(tracks, 0, ctx);
  };
  const handleShuffle = () => {
    if (tracks.length) st.playShuffled(tracks, ctx);
  };
  const handleMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e.clientX, e.clientY, [
      { label: 'Play', onSelect: () => st.playQueue(tracks, 0, ctx), disabled: !tracks.length },
      { label: 'Shuffle', onSelect: handleShuffle, disabled: !tracks.length },
      { label: 'Add to Queue', onSelect: () => st.addManyToQueue(tracks, playlist.name), disabled: !tracks.length },
      { separator: true },
      { label: 'Edit Details', onSelect: () => setEditOpen(true) },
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
    <div className="page-enter relative min-h-full">
      <div
        className="ambient-bg pointer-events-none absolute inset-x-0 top-0 h-[700px]"
        style={{
          background: `linear-gradient(180deg, ${rgbCss([r, g, b], 0.4)} 0%, ${rgbCss([r, g, b], 0.12)} 40%, #1c1c1e 76%)`,
        }}
      />

      <div className="relative px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
        <header className="flex flex-col items-center gap-6 text-center sm:flex-row sm:items-end sm:gap-8 sm:text-left">
          {artUrl ? (
            <Artwork
              src={artUrl}
              alt={playlist.name}
              rounded="rounded-[8px]"
              eager
              className="aspect-square w-[190px] shrink-0 shadow-[0_8px_28px_rgba(0,0,0,0.45)] sm:w-[232px]"
            />
          ) : (
            <div
              className="grid aspect-square w-[190px] shrink-0 place-items-center overflow-hidden rounded-[8px] shadow-[0_8px_28px_rgba(0,0,0,0.45)] sm:w-[232px]"
              style={{ background: `linear-gradient(160deg, hsl(${hue} 8% 38%), hsl(${hue} 8% 22%))` }}
            >
              <ListMusic className="h-[34%] w-[34%] text-white/75" strokeWidth={1.4} />
            </div>
          )}

          <div className="min-w-0 flex-1 sm:pb-1">
            <p className="eyebrow !text-white/70">Playlist</p>
            <h1 className="mt-1.5 text-balance text-[28px] font-bold leading-[1.08] tracking-[-0.02em] text-white sm:text-[34px]">
              {playlist.name}
            </h1>
            {playlist.description && (
              <p className="mx-auto mt-2 max-w-[600px] whitespace-pre-line text-[13px] leading-relaxed text-white/60 sm:mx-0">{playlist.description}</p>
            )}
            <p className="mt-1 text-[13px] text-white/55">
              {[pluralize(tracks.length, 'song'), totalSeconds ? formatDurationLong(totalSeconds) : null, `Updated ${new Date(playlist.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <div className="mt-5 flex items-center justify-center gap-2 sm:justify-start">
              <button type="button" onClick={handlePlay} disabled={!tracks.length} className="btn-primary !h-9 !px-5 !text-[15px]">
                <Play className="h-[14px] w-[14px] fill-current" /> Play
              </button>
              <button
                type="button"
                onClick={handleShuffle}
                disabled={!tracks.length}
                aria-label="Shuffle"
                className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.1] text-white/85 transition-colors hover:bg-white/[0.16] hover:text-white"
              >
                <Shuffle className="h-[15px] w-[15px]" />
              </button>
              <button
                type="button"
                onClick={() => setEditOpen(true)}
                aria-label="Edit playlist"
                className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.1] text-white/85 transition-colors hover:bg-white/[0.16] hover:text-white"
              >
                <Pencil className="h-[15px] w-[15px]" />
              </button>
              <button
                type="button"
                onClick={selection.toggleActive}
                aria-pressed={selection.active}
                disabled={!tracks.length}
                className={cn(
                  'btn-ghost !h-9 !px-4 !text-[14px] disabled:pointer-events-none disabled:opacity-40',
                  selection.active && '!border-white !bg-white !text-black hover:!bg-white/90',
                )}
              >
                <ListChecks className="h-[15px] w-[15px]" /> {selection.active ? 'Done' : 'Select'}
              </button>
            </div>
          </div>
        </header>

        {tracks.length === 0 ? (
          <EmptyState
            icon={<ListMusic className="h-7 w-7" />}
            title="This playlist is empty"
            subtitle="Find songs you love and add them to this playlist from the ••• menu."
            action={
              <Link to="/search" className="btn-primary">
                Find Songs
              </Link>
            }
          />
        ) : (
          <section className="mt-8">
            <SongList
              tracks={tracks}
              context={ctx}
              showAlbum
              showIndex
              showHeader
              selectable={selection.active}
              selectedIds={selection.selected}
              onToggleSelect={selection.toggle}
              onRemove={(track) => {
                useLibraryStore.getState().removeFromPlaylist(playlist.id, track.id);
              }}
              removeLabel="Remove from Playlist"
            />
          </section>
        )}
      </div>

      <SelectionBar selection={selection} label={playlist.name} />

      <PlaylistFormModal
        open={editOpen}
        title="Edit Playlist"
        initialName={playlist.name}
        initialDescription={playlist.description}
        submitLabel="Save"
        onClose={() => setEditOpen(false)}
        onSubmit={(name, description) => {
          useLibraryStore.getState().updatePlaylist(playlist.id, { name, description });
        }}
      />
    </div>
  );
}
