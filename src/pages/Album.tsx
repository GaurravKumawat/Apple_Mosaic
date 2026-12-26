import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { Download, MoreHorizontal, Pause, Play, Quote, Share2, Shuffle } from 'lucide-react';
import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { useArtwork } from '../hooks/useArtwork';
import { usePalette } from '../hooks/usePalette';
import { Artwork } from '../components/Artwork';
import { SongList } from '../components/SongList';
import { SectionBlock } from '../components/SectionRenderer';
import { ExpandableDescription } from '../components/ExpandableDescription';
import { Skeleton, ErrorState } from '../components/Skeleton';
import { artistNames, formatDurationLong, pluralize } from '../lib/format';
import { rgbCss } from '../lib/color';
import { imgUrl } from '../lib/img';
import { openMenu, useUIStore } from '../store/ui';
import { usePlayerStore } from '../store/player';
import { useLibraryStore } from '../store/library';
import { useSettingsStore } from '../store/settings';
import { navigateTo } from '../lib/nav';

export function Album() {
  const { id = '' } = useParams();
  const hideVideos = useSettingsStore((s) => s.hideVideos);
  const { data, loading, error, retry } = useAsync(() => api.album(id), [id, hideVideos]);
  const togglePanel = useUIStore((s) => s.togglePanel);

  const query = useMemo(
    () =>
      data
        ? { kind: 'album' as const, title: data.title, album: data.title, artist: data.artists?.[0]?.name || '' }
        : null,
    [data],
  );
  const { src: artUrl, resolved } = useArtwork(query, imgUrl(data?.thumbnail) || '', !!data);
  const palette = usePalette(resolved || imgUrl(data?.thumbnail), data?.title || '');
  const [r, g, b] = palette.base;

  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isThisContext = usePlayerStore((s) => s.isPlaying && s.context?.type === 'album' && s.context?.id === id);

  if (loading) {
    return (
      <div className="px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
        <div className="flex flex-col items-center gap-7 sm:flex-row sm:items-end sm:gap-8">
          <Skeleton className="aspect-square w-[200px] shrink-0 rounded-[8px] sm:w-[232px]" />
          <div className="w-full flex-1 space-y-3">
            <Skeleton className="h-3 w-14" />
            <Skeleton className="h-10 w-3/4 max-w-[520px]" />
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-3 w-56" />
            <div className="flex gap-2 pt-2">
              <Skeleton className="h-9 w-24 rounded-full" />
              <Skeleton className="h-9 w-9 rounded-full" />
            </div>
          </div>
        </div>
        <div className="mt-9 space-y-0">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="flex h-[52px] items-center gap-4 border-b border-white/[0.06] px-2">
              <Skeleton className="h-3 w-5" />
              <Skeleton className="h-3.5 w-1/3" />
              <div className="flex-1" />
              <Skeleton className="h-3 w-8" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return <ErrorState message={error || 'Album not found'} onRetry={retry} />;
  }

  const ctx = { type: 'album' as const, id: data.id, name: data.title };
  const st = usePlayerStore.getState();

  const handlePlay = () => {
    if (isThisContext) st.pause();
    else if (data.tracks.length) st.playQueue(data.tracks, 0, ctx);
  };
  const handleShuffle = () => {
    if (data.tracks.length) st.playShuffled(data.tracks, ctx);
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      /* ignore */
    }
  };
  const handleMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e.clientX, e.clientY, [
      { label: 'Play', onSelect: () => st.playQueue(data.tracks, 0, ctx) },
      { label: 'Shuffle', onSelect: handleShuffle },
      { label: 'Add to Queue', onSelect: () => st.addManyToQueue(data.tracks, data.title) },
      { separator: true },
      {
        label: 'Save Album to Library',
        onSelect: () => {
          useLibraryStore.getState().createPlaylist(data.title, `${data.type} by ${artistNames(data.artists)}`, data.tracks);
        },
      },
      { separator: true },
      { label: 'Copy Album Link', onSelect: copyLink },
    ]);
  };

  return (
    <div className="page-enter relative min-h-full">
      <div
        className="ambient-bg pointer-events-none absolute inset-x-0 top-0 h-[720px]"
        style={{
          background: `linear-gradient(180deg, ${rgbCss([r, g, b], 0.52)} 0%, ${rgbCss([r, g, b], 0.18)} 38%, #1c1c1e 74%)`,
        }}
      />

      <div className="relative px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
        <div className="absolute right-4 top-4 hidden items-center gap-2 sm:right-8 sm:top-6 lg:flex">
          <button
            type="button"
            aria-label="Lyrics"
            title="Lyrics"
            onClick={() => togglePanel('lyrics')}
            className="icon-btn ios-glass h-8 w-8 text-white/85 hover:text-white"
          >
            <Quote className="h-[16px] w-[16px]" />
          </button>
          <button
            type="button"
            aria-label="Copy album link"
            title="Copy album link"
            onClick={copyLink}
            className="icon-btn ios-glass h-8 w-8 text-white/85 hover:text-white"
          >
            <Share2 className="h-[16px] w-[16px]" />
          </button>
          <button
            type="button"
            aria-label="More options"
            onClick={handleMenu}
            className="icon-btn ios-glass h-8 w-8 text-white/85 hover:text-white"
          >
            <MoreHorizontal className="h-[17px] w-[17px]" />
          </button>
        </div>

        <header className="flex flex-col items-center gap-6 text-center sm:flex-row sm:items-end sm:gap-8 sm:text-left">
          <Artwork
            src={data.thumbnail}
            query={query}
            alt={data.title}
            rounded="rounded-[8px]"
            eager
            className="aspect-square w-[190px] shrink-0 shadow-[0_8px_28px_rgba(0,0,0,0.45)] sm:w-[232px]"
            onResolved={() => {}}
          />
          <div className="min-w-0 flex-1 sm:pb-1">
            <p className="eyebrow !text-white/70">{data.type || 'Album'}</p>
            <h1 className="mt-1.5 text-balance text-[28px] font-bold leading-[1.08] tracking-[-0.02em] text-white sm:text-[34px]">
              {data.title}
            </h1>
            <p className="mt-1 text-[19px] text-white/85 sm:text-[22px]">
              {(data.artists || []).map((a, i) => (
                <span key={`${a.name}-${i}`}>
                  {i > 0 && ', '}
                  {a.id ? (
                    <button type="button" onClick={() => navigateTo(`/artist/${a.id}`)} className="transition-colors hover:text-white hover:underline">
                      {a.name}
                    </button>
                  ) : (
                    a.name
                  )}
                </span>
              ))}
            </p>
            <p className="mt-1 text-[13px] text-white/55">
              {[data.year, pluralize(data.tracks.length, 'song'), formatDurationLong(data.totalSeconds)].filter(Boolean).join(' · ')}
            </p>
            {data.description && (
              <ExpandableDescription text={data.description} className="mx-auto mt-3 max-w-[620px] sm:mx-0" />
            )}
            <div className="mt-5 flex items-center justify-center gap-2 sm:justify-start">
              <button
                type="button"
                onClick={handlePlay}
                disabled={!data.tracks.length}
                className="btn-primary !h-9 !px-5 !text-[15px]"
              >
                {isThisContext && isPlaying ? <Pause className="h-[14px] w-[14px] fill-current" /> : <Play className="h-[14px] w-[14px] fill-current" />}
                {isThisContext && isPlaying ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                onClick={handleShuffle}
                disabled={!data.tracks.length}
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
                className="ios-glass grid h-9 w-9 place-items-center rounded-full text-white/85 transition-all duration-150 hover:text-white active:scale-95 sm:hidden"
              >
                <MoreHorizontal className="h-[17px] w-[17px]" />
              </button>
            </div>
          </div>
        </header>

        <section className="mt-8">
          <SongList tracks={data.tracks} context={ctx} showAlbum={false} showIndex showHeader numberOffset={0} />
          {data.tracks.length === 0 && <p className="px-2 py-8 text-center text-[13px] text-white/40">No tracks available for this album.</p>}
        </section>

        {data.related?.length > 0 && (
          <div className="mt-12 space-y-10">
            {data.related.map((section, i) => (
              <SectionBlock key={`${section.title}-${i}`} section={section} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
