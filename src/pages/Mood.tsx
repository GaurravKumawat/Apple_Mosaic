import { useSearchParams } from 'react-router-dom';
import { Play, Shuffle } from 'lucide-react';
import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { MediaCard } from '../components/MediaCard';
import { Skeleton, ErrorState, EmptyState } from '../components/Skeleton';
import { playCard } from '../lib/play';
import { pluralize } from '../lib/format';
import { useSettingsStore } from '../store/settings';

export function Mood() {
  const [params] = useSearchParams();
  const moodParams = params.get('params') || '';
  const name = params.get('name') || 'Mood';
  const cleanMode = useSettingsStore((s) => s.cleanMode);
  const { data, loading, error, retry } = useAsync((signal) => api.mood(moodParams, name), [moodParams, name, cleanMode]);

  if (!moodParams) return <ErrorState message="No mood selected." />;

  if (loading) {
    return (
      <div className="px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
        <div className="mb-9 space-y-3">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-10 w-72 max-w-[70vw]" />
          <Skeleton className="h-4 w-60" />
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="space-y-2.5">
              <Skeleton className="aspect-square w-full rounded-[6px]" />
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="h-3 w-3/5" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) return <ErrorState message={error || 'Unable to load this mood'} onRetry={retry} />;

  const first = data.playlists[0];

  return (
    <div className="page-enter px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
      <header className="mb-9">
        <p className="eyebrow">Mood &amp; Genre</p>
        <h1 className="am-page-title mt-1.5 text-balance">{data.name}</h1>
        <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-secondary">
          {pluralize(data.total || data.playlists.length, 'playlist')} handpicked for this mood — press play and let it run.
        </p>
        {first && (
          <div className="mt-5 flex items-center gap-2">
            <button type="button" onClick={() => void playCard(first)} className="btn-primary h-9 px-5 text-[15px]">
              <Play className="h-[14px] w-[14px] fill-current" /> Play
            </button>
            <button
              type="button"
              onClick={() => void playCard(first, true)}
              aria-label="Shuffle"
              className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.1] text-white/85 transition-colors hover:bg-white/[0.16] hover:text-white"
            >
              <Shuffle className="h-[15px] w-[15px]" />
            </button>
          </div>
        )}
      </header>

      {data.playlists.length === 0 ? (
        <EmptyState title="Nothing here yet" subtitle="This mood doesn’t have any playlists right now." />
      ) : (
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 sm:gap-x-5 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {data.playlists.map((p, i) => (
            <MediaCard key={`${p.id}-${i}`} card={p} fixed={false} eager={i < 6} />
          ))}
        </div>
      )}
    </div>
  );
}
