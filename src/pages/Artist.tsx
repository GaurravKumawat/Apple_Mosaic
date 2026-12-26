import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { MoreHorizontal, Pause, Play, Shuffle } from 'lucide-react';
import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { useArtwork } from '../hooks/useArtwork';
import { usePalette } from '../hooks/usePalette';
import { Artwork } from '../components/Artwork';
import { SongGrid } from '../components/SongGrid';
import { SectionBlock } from '../components/SectionRenderer';
import { ExpandableDescription } from '../components/ExpandableDescription';
import { Skeleton, ErrorState } from '../components/Skeleton';
import { rgbCss } from '../lib/color';
import { imgUrl } from '../lib/img';
import { openMenu } from '../store/ui';
import { usePlayerStore } from '../store/player';
import { useSettingsStore } from '../store/settings';

export function Artist() {
  const { id = '' } = useParams();
  const hideVideos = useSettingsStore((s) => s.hideVideos);
  const { data, loading, error, retry } = useAsync(() => api.artist(id), [id, hideVideos]);
  const query = useMemo(() => (data ? { kind: 'artist' as const, title: data.name } : null), [data]);
  const { src: artUrl } = useArtwork(query, imgUrl(data?.thumbnail), !!data);
  const palette = usePalette(artUrl, data?.name || '');
  const [r, g, b] = palette.base;
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isThisContext = usePlayerStore((s) => s.isPlaying && s.context?.type === 'artist' && s.context?.id === id);

  if (loading) {
    return (
      <div className="px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
        <div className="flex flex-col items-center gap-7 sm:flex-row sm:items-end">
          <Skeleton className="aspect-square w-[170px] shrink-0 rounded-full sm:w-[200px]" />
          <div className="w-full flex-1 space-y-3">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-11 w-2/3 max-w-[440px]" />
            <Skeleton className="h-4 w-80 max-w-full" />
            <div className="flex gap-2 pt-2">
              <Skeleton className="h-9 w-24 rounded-full" />
              <Skeleton className="h-9 w-9 rounded-full" />
            </div>
          </div>
        </div>
        <div className="mt-10 grid grid-cols-1 gap-x-8 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="flex h-16 items-center gap-3">
              <Skeleton className="h-12 w-12 rounded-[4px]" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-2/5" />
                <Skeleton className="h-3 w-1/4" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) return <ErrorState message={error || 'Artist not found'} onRetry={retry} />;

  const ctx = { type: 'artist' as const, id: data.id, name: data.name };
  const st = usePlayerStore.getState();

  const handlePlay = () => {
    if (!data.topSongs.length) return;
    if (isThisContext) st.pause();
    else st.playQueue(data.topSongs, 0, ctx);
  };
  const handleShuffle = () => {
    if (data.topSongs.length) st.playShuffled(data.topSongs, ctx);
  };
  const handleMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e.clientX, e.clientY, [
      { label: 'Play Top Songs', onSelect: () => st.playQueue(data.topSongs, 0, ctx), disabled: !data.topSongs.length },
      { label: 'Shuffle Top Songs', onSelect: handleShuffle, disabled: !data.topSongs.length },
      { label: 'Add Top Songs to Queue', onSelect: () => st.addManyToQueue(data.topSongs, data.name), disabled: !data.topSongs.length },
      { separator: true },
      {
        label: 'Copy Artist Link',
        onSelect: async () => {
          try {
            await navigator.clipboard.writeText(window.location.href);
          } catch {
            /* ignore */
          }
        },
      },
    ]);
  };

  return (
    <div className="page-enter relative min-h-full">
      <div
        className="ambient-bg pointer-events-none absolute inset-x-0 top-0 h-[680px]"
        style={{
          background: `linear-gradient(180deg, ${rgbCss([r, g, b], 0.45)} 0%, ${rgbCss([r, g, b], 0.14)} 40%, #1c1c1e 76%)`,
        }}
      />

      <div className="relative px-4 pb-14 pt-6 sm:px-8 lg:pt-8">
        <header className="flex flex-col items-center gap-6 text-center sm:flex-row sm:items-end sm:gap-8 sm:text-left">
          <Artwork
            src={data.thumbnail}
            query={query}
            alt={data.name}
            rounded="rounded-full"
            eager
            className="aspect-square w-[168px] shrink-0 shadow-[0_8px_28px_rgba(0,0,0,0.45)] sm:w-[200px]"
          />
          <div className="min-w-0 flex-1 sm:pb-1">
            <p className="eyebrow !text-white/70">Artist</p>
            <h1 className="mt-1.5 text-balance text-[32px] font-bold leading-[1.05] tracking-[-0.02em] text-white sm:text-[40px]">
              {data.name}
            </h1>
            {(data.monthlyAudience || data.subscriberCount) && (
              <p className="mt-2 text-[13px] font-medium text-white/65">
                {[data.monthlyAudience, data.subscriberCount].filter(Boolean).join(' • ')}
              </p>
            )}
            {data.description && (
              <ExpandableDescription text={data.description} className="mx-auto mt-2 max-w-[620px] sm:mx-0" threshold={150} />
            )}
            <div className="mt-5 flex items-center justify-center gap-2 sm:justify-start">
              <button type="button" onClick={handlePlay} disabled={!data.topSongs.length} className="btn-primary !h-9 !px-5 !text-[15px]">
                {isThisContext && isPlaying ? <Pause className="h-[14px] w-[14px] fill-current" /> : <Play className="h-[14px] w-[14px] fill-current" />}
                {isThisContext && isPlaying ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                onClick={handleShuffle}
                disabled={!data.topSongs.length}
                aria-label="Shuffle"
                title="Shuffle"
                className="ios-glass grid h-9 w-9 place-items-center rounded-full text-white/85 transition-all duration-150 hover:text-white active:scale-95"
              >
                <Shuffle className="h-[15px] w-[15px]" />
              </button>
              <button
                type="button"
                onClick={handleMenu}
                aria-label="More options"
                className="ios-glass grid h-9 w-9 place-items-center rounded-full text-white/85 transition-all duration-150 hover:text-white active:scale-95"
              >
                <MoreHorizontal className="h-[17px] w-[17px]" />
              </button>
            </div>
          </div>
        </header>

        {data.topSongs.length > 0 && (
          <section className="mt-10">
            <h2 className="section-title mb-3">Top Songs</h2>
            <SongGrid tracks={data.topSongs.slice(0, 8)} context={ctx} />
          </section>
        )}

        {data.sections?.length > 0 && (
          <div className="mt-12 space-y-10">
            {data.sections.map((section, i) => (
              <SectionBlock key={`${section.title}-${i}`} section={section} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
