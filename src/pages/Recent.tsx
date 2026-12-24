import { Link } from 'react-router-dom';
import { ListChecks, Play, Shuffle } from 'lucide-react';
import { SongGrid } from '../components/SongGrid';
import { SongList } from '../components/SongList';
import { SelectionBar } from '../components/SelectionBar';
import { SectionHeader } from '../components/SectionRenderer';
import { EmptyState } from '../components/Skeleton';
import { useLibraryStore } from '../store/library';
import { usePlayerStore } from '../store/player';
import { useTrackSelection } from '../hooks/useTrackSelection';
import { cn, formatDurationLong, pluralize } from '../lib/format';

export function Recent() {
  const recent = useLibraryStore((s) => s.recent);
  const selection = useTrackSelection(recent);
  const totalSeconds = recent.reduce((a, t) => a + (t.duration || 0), 0);
  const ctx = { type: 'library' as const, name: 'Recently Played' };
  const st = usePlayerStore.getState();

  return (
    <div className="page-enter px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
      <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">Library</p>
          <h1 className="am-page-title mt-1">Recently Played</h1>
          <p className="mt-1 text-[13px] text-white/55">
            {recent.length
              ? `${pluralize(recent.length, 'track')}${totalSeconds ? ` · ${formatDurationLong(totalSeconds)}` : ''}`
              : 'Your listening history will show up here.'}
          </p>
        </div>
        {recent.length > 0 && (
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={() => st.playQueue(recent, 0, ctx)} className="btn-primary">
              <Play className="h-[13px] w-[13px] fill-current" /> Play
            </button>
            <button
              type="button"
              onClick={() => st.playShuffled(recent, ctx)}
              aria-label="Shuffle"
              className="grid h-8 w-8 place-items-center rounded-full bg-white/[0.1] text-white/85 transition-colors hover:bg-white/[0.16] hover:text-white"
            >
              <Shuffle className="h-[14px] w-[14px]" />
            </button>
            <button
              type="button"
              onClick={selection.toggleActive}
              aria-pressed={selection.active}
              className={cn('btn-ghost !h-8 !px-3.5 !text-[13.5px]', selection.active && '!border-white !bg-white !text-black hover:!bg-white/90')}
            >
              <ListChecks className="h-[14px] w-[14px]" /> {selection.active ? 'Done' : 'Select'}
            </button>
          </div>
        )}
      </header>

      {recent.length === 0 ? (
        <EmptyState
          icon={<span className="text-lg">🕘</span>}
          title="Nothing played yet"
          subtitle="Start listening and the songs you play will show up here."
          action={
            <Link to="/" className="btn-primary">
              Explore Music
            </Link>
          }
        />
      ) : selection.active ? (
        <section>
          <SongList
            tracks={recent}
            context={ctx}
            showAlbum
            showIndex
            showHeader
            selectable
            selectedIds={selection.selected}
            onToggleSelect={selection.toggle}
          />
        </section>
      ) : (
        <div className="space-y-10">
          <SongGrid tracks={recent.slice(0, 8)} context={ctx} />
          {recent.length > 8 && (
            <section>
              <SectionHeader title="Full History" />
              <SongList tracks={recent} context={ctx} showAlbum showIndex showHeader />
            </section>
          )}
        </div>
      )}

      <SelectionBar selection={selection} label="Recently Played" />
    </div>
  );
}
