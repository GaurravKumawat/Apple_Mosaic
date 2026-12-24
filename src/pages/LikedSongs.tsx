import { Link } from 'react-router-dom';
import { Heart, ListChecks, Play, Shuffle } from 'lucide-react';
import { SongList } from '../components/SongList';
import { SelectionBar } from '../components/SelectionBar';
import { EmptyState } from '../components/Skeleton';
import { useLibraryStore } from '../store/library';
import { usePlayerStore } from '../store/player';
import { useTrackSelection } from '../hooks/useTrackSelection';
import { cn, formatDurationLong, pluralize } from '../lib/format';

export function LikedSongs() {
  const tracks = useLibraryStore((s) => s.likedSongs);
  const selection = useTrackSelection(tracks);
  const totalSeconds = tracks.reduce((a, t) => a + (t.duration || 0), 0);
  const ctx = { type: 'library' as const, name: 'Liked Songs' };
  const st = usePlayerStore.getState();

  return (
    <div className="page-enter relative min-h-full">
      <div
        className="ambient-bg pointer-events-none absolute inset-x-0 top-0 h-[700px]"
        style={{
          background: 'linear-gradient(180deg, rgba(214, 31, 62, 0.4) 0%, rgba(214, 31, 62, 0.12) 40%, #1c1c1e 76%)',
        }}
      />

      <div className="relative px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
        <header className="flex flex-col items-center gap-6 text-center sm:flex-row sm:items-end sm:gap-8 sm:text-left">
          <div
            className="relative grid aspect-square w-[190px] shrink-0 place-items-center overflow-hidden rounded-[8px] shadow-[0_8px_28px_rgba(0,0,0,0.45)] sm:w-[232px]"
            style={{ background: 'linear-gradient(180deg, #fb5f78 0%, #d61f3e 100%)' }}
          >
            <Heart className="h-[38%] w-[38%] fill-white/95 text-white/95" />
          </div>
          <div className="min-w-0 flex-1 sm:pb-1">
            <p className="eyebrow !text-white/70">Playlist</p>
            <h1 className="mt-1.5 text-[30px] font-bold leading-[1.06] tracking-[-0.02em] text-white sm:text-[34px]">Liked Songs</h1>
            <p className="mt-1 text-[13px] text-white/55">
              {tracks.length
                ? `${pluralize(tracks.length, 'song')}${totalSeconds ? ` · ${formatDurationLong(totalSeconds)}` : ''}`
                : 'Every song you love, all in one place.'}
            </p>
            {tracks.length > 0 && (
              <div className="mt-5 flex items-center justify-center gap-2 sm:justify-start">
                <button type="button" onClick={() => st.playQueue(tracks, 0, ctx)} className="btn-primary !h-9 !px-5 !text-[15px]">
                  <Play className="h-[14px] w-[14px] fill-current" /> Play
                </button>
                <button
                  type="button"
                  onClick={() => st.playShuffled(tracks, ctx)}
                  aria-label="Shuffle"
                  className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.1] text-white/85 transition-colors hover:bg-white/[0.16] hover:text-white"
                >
                  <Shuffle className="h-[15px] w-[15px]" />
                </button>
                <button
                  type="button"
                  onClick={selection.toggleActive}
                  aria-pressed={selection.active}
                  className={cn(
                    'btn-ghost !h-9 !px-4 !text-[14px]',
                    selection.active && '!border-white !bg-white !text-black hover:!bg-white/90',
                  )}
                >
                  <ListChecks className="h-[15px] w-[15px]" /> {selection.active ? 'Done' : 'Select'}
                </button>
              </div>
            )}
          </div>
        </header>

        {tracks.length === 0 ? (
          <EmptyState
            icon={<Heart className="h-7 w-7" />}
            title="Songs you like will appear here"
            subtitle="Tap the heart on any song to save it to Liked Songs."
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
            />
          </section>
        )}
      </div>

      <SelectionBar selection={selection} label="Liked Songs" />
    </div>
  );
}
