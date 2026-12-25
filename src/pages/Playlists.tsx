import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { Shelf } from '../components/Shelf';
import { MediaCard } from '../components/MediaCard';
import { MoodTile } from '../components/MoodTile';
import { UserPlaylistCard, NewPlaylistCard } from '../components/UserPlaylistCard';
import { PageSkeleton, ErrorState } from '../components/Skeleton';
import { useLibraryStore } from '../store/library';
import { useSettingsStore } from '../store/settings';
import { useUIStore } from '../store/ui';
import { cn } from '../lib/format';

/** Playlists tab (replaces Radio): mixes, charts and moods. */
export function Playlists() {
  const cleanMode = useSettingsStore((s) => s.cleanMode);
  const { data, loading, error, retry } = useAsync(() => api.playlists(), [cleanMode]);
  const playlists = useLibraryStore((s) => s.playlists);
  const setCreateOpen = useUIStore((s) => s.setCreatePlaylistOpen);
  const [topic, setTopic] = useState<string>('All');

  const topics = useMemo(() => {
    const set = new Set<string>();
    for (const m of data?.mixes || []) if (m.topic) set.add(m.topic);
    return ['All', ...Array.from(set)];
  }, [data]);

  if (loading) return <PageSkeleton />;
  if (error || !data) return <ErrorState message={error || 'Unable to load Playlists'} onRetry={retry} />;

  const mixes = topic === 'All' ? data.mixes : data.mixes.filter((m) => m.topic === topic);

  return (
    <div className="px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="am-page-title">Playlists</h1>
        <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary !h-8">
          <Plus className="h-[14px] w-[14px]" strokeWidth={2.4} /> New Playlist
        </button>
      </div>

      <div className="mt-8 space-y-10">
        <section>
          <h2 className="section-title mb-3">Your Playlists</h2>
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
            <NewPlaylistCard />
            {playlists.map((p) => (
              <UserPlaylistCard key={p.id} playlist={p} />
            ))}
          </div>
        </section>

        <section>
          <h2 className="section-title mb-2.5">Made for You</h2>
          <div className="no-scrollbar -mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1">
            {topics.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTopic(t)}
                className={cn(
                  'h-8 shrink-0 rounded-full px-4 text-[13px] font-medium transition-colors active:scale-95',
                  topic === t ? 'bg-white text-black' : 'bg-white/[0.08] text-white/80 hover:bg-white/[0.14] hover:text-white',
                )}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
            {mixes.map((p, i) => (
              <MediaCard key={`${p.id}-${i}`} card={p} fixed={false} />
            ))}
          </div>
        </section>

        {data.charts?.length > 0 && (
          <Shelf title="Charts">
            {data.charts.map((c, i) => (
              <MediaCard key={`${c.id}-${i}`} card={c} />
            ))}
          </Shelf>
        )}

        {data.moods?.length > 0 && (
          <Shelf title="Moods & Genres">
            {data.moods.map((m) => (
              <MoodTile key={m.name + m.params} mood={m} />
            ))}
          </Shelf>
        )}

        {data.fresh?.length > 0 && (
          <Shelf title="Fresh Albums">
            {data.fresh.map((a, i) => (
              <MediaCard key={`${a.id}-${i}`} card={a} />
            ))}
          </Shelf>
        )}
      </div>
    </div>
  );
}
