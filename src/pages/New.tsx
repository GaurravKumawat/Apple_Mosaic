import { ChevronRight } from 'lucide-react';
import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { useSettingsStore } from '../store/settings';
import { EditorialRow } from '../components/EditorialRow';
import { SectionBlock } from '../components/SectionRenderer';
import { SongGrid } from '../components/SongGrid';
import { Shelf } from '../components/Shelf';
import { MediaCard } from '../components/MediaCard';
import { MoodTile } from '../components/MoodTile';
import { PageSkeleton, ErrorState } from '../components/Skeleton';

export function New() {
  const cleanMode = useSettingsStore((s) => s.cleanMode);
  const hideVideos = useSettingsStore((s) => s.hideVideos);
  const { data, loading, error, retry } = useAsync(() => api.newReleases(), [cleanMode, hideVideos]);

  if (loading) return <PageSkeleton />;
  if (error || !data) return <ErrorState message={error || 'Unable to load New'} onRetry={retry} />;

  const context = { type: 'queue' as const, name: 'Best New Songs' };

  return (
    <div className="px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
      <h1 className="am-page-title mb-5">New</h1>

      {data.hero?.length > 0 && (
        <section className="mb-10">
          <EditorialRow items={data.hero} />
        </section>
      )}

      <div className="space-y-11">
        {/* Best New Songs */}
        {data.bestNewSongs?.length > 0 && (
          <section>
            <div className="mb-3 flex items-center gap-1 px-0.5">
              <h2 className="section-title">Best New Songs</h2>
              <ChevronRight className="mt-0.5 h-[19px] w-[19px] text-white/45" strokeWidth={2.4} />
            </div>
            <SongGrid tracks={data.bestNewSongs} context={context} limit={16} />
          </section>
        )}

        {/* New This Week */}
        {data.newThisWeek?.length > 0 && (
          <Shelf title="New This Week">
            {data.newThisWeek.map((a, i) => (
              <MediaCard key={`${a.id}-${i}`} card={a} eager={i < 4} />
            ))}
          </Shelf>
        )}

        {/* Fresh Mixes */}
        {data.freshMixes?.length > 0 && (
          <Shelf title="Fresh Mixes">
            {data.freshMixes.map((p, i) => (
              <MediaCard key={`${p.id}-${i}`} card={p} />
            ))}
          </Shelf>
        )}

        {/* Additional sections (videos, artists to watch…) */}
        {data.sections?.map((section, i) => (
          <SectionBlock key={`${section.title}-${i}`} section={section} />
        ))}

        {/* Moods */}
        {data.moods?.length > 0 && (
          <Shelf title="Moods & Genres">
            {data.moods.map((m) => (
              <MoodTile key={m.name + m.params} mood={m} />
            ))}
          </Shelf>
        )}
      </div>
    </div>
  );
}
