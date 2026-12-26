import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { useSettingsStore } from '../store/settings';
import { HeroCarousel } from '../components/HeroCarousel';
import { SectionBlock } from '../components/SectionRenderer';
import { PageSkeleton, ErrorState } from '../components/Skeleton';

export function Home() {
  const cleanMode = useSettingsStore((s) => s.cleanMode);
  const hideVideos = useSettingsStore((s) => s.hideVideos);
  const { data, loading, error, retry } = useAsync((signal) => api.home(), [cleanMode, hideVideos]);

  if (loading) return <PageSkeleton />;
  if (error || !data) return <ErrorState message={error || 'Unable to load Home'} onRetry={retry} />;

  return (
    <div className="px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
      {data.hero?.length > 0 && <HeroCarousel items={data.hero} className="mb-9" />}
      <div className="space-y-10">
        {data.sections.map((section, i) => (
          <SectionBlock key={`${section.title}-${i}`} section={section} />
        ))}
      </div>
    </div>
  );
}
