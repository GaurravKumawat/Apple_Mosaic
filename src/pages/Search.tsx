import { useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Clock, Search as SearchIcon, X } from 'lucide-react';
import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { SearchBox, highlightFromItem, searchKindLabel } from '../components/SearchBox';
import { Shelf } from '../components/Shelf';
import { MediaCard } from '../components/MediaCard';
import { MoodTile } from '../components/MoodTile';
import { SongList } from '../components/SongList';
import { Artwork } from '../components/Artwork';
import { Skeleton, ErrorState, EmptyState } from '../components/Skeleton';
import { useLibraryStore } from '../store/library';
import { useSettingsStore } from '../store/settings';
import { trackMediaLabel } from '../lib/format';
import { confirmClearSearch, confirmRemoveRecentSearch } from '../lib/confirm';
import type { RecentSearchHighlight } from '../types';

function RecentSearchCard({ query, highlight }: { query: string; highlight?: RecentSearchHighlight }) {
  const navigate = useNavigate();
  const title = highlight?.title || query;
  const subtitle = highlight
    ? highlight.kind === 'artist'
      ? 'Artist'
      : `${highlight.kind === 'song' ? trackMediaLabel(highlight) : searchKindLabel(highlight.kind)} · ${highlight.subtitle}`
    : 'Search';
  return (
    <div className="group relative">
      <button
        type="button"
        onClick={() => navigate(`/search?q=${encodeURIComponent(query)}`)}
        className="flex w-full items-center gap-4 rounded-[10px] bg-white/[0.055] p-3 pr-11 text-left ring-1 ring-inset ring-white/[0.05] transition-colors duration-150 hover:bg-white/[0.09]"
      >
        {highlight?.thumbnail ? (
          <Artwork
            src={highlight.thumbnail}
            alt={title}
            rounded={highlight.kind === 'artist' ? 'rounded-full' : 'rounded-[6px]'}
            className="h-[88px] w-[88px] shrink-0"
            eager
          />
        ) : (
          <span className="grid h-[88px] w-[88px] shrink-0 place-items-center rounded-[6px] bg-white/[0.07] text-white/40">
            <Clock className="h-7 w-7" strokeWidth={1.6} />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold leading-snug text-white">{title}</span>
          <span className="mt-1 block truncate text-[13px] leading-snug text-white/55">{subtitle}</span>
        </span>
      </button>
      <button
        type="button"
        aria-label={`Remove ${query} from recent searches`}
        onClick={() => {
          void confirmRemoveRecentSearch(query).then((ok) => {
            if (ok) useLibraryStore.getState().removeSearch(query);
          });
        }}
        className="absolute right-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full bg-white/[0.06] text-white/45 opacity-0 transition-all hover:bg-white/15 hover:text-white group-hover:opacity-100 focus-visible:opacity-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function SearchLanding() {
  const history = useLibraryStore((s) => s.searchHistory);
  const highlights = useLibraryStore((s) => s.searchHighlights);
  const cleanMode = useSettingsStore((s) => s.cleanMode);
  const hideVideos = useSettingsStore((s) => s.hideVideos);
  const { data } = useAsync(() => api.playlists(), [cleanMode]);
  const visibleHistory = hideVideos
    ? history.filter((h) => highlights[h.toLowerCase()]?.mediaType !== 'video')
    : history;

  return (
    <div className="page-enter px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
      {/* Centred search bar */}
      <div className="mx-auto w-full max-w-[620px]">
        <SearchBox variant="hero" autoFocus />
      </div>

      {data?.moods && data.moods.length > 0 && (
        <section className="mt-8 lg:mt-9">
          <h2 className="mb-3 text-[22px] font-bold tracking-[-0.015em] text-white">Browse Categories</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {data.moods.slice(0, 48).map((m) => (
              <MoodTile key={m.name + m.params} mood={m} className="!aspect-[10/7] !w-full !rounded-[10px]" />
            ))}
          </div>
        </section>
      )}

      {visibleHistory.length > 0 && (
        <section className="mt-9">
          <div className="mb-3 flex items-center justify-between gap-4">
            <h2 className="text-[22px] font-bold tracking-[-0.015em] text-white">Recently Searched</h2>
            <button
              type="button"
              onClick={() => {
                void confirmClearSearch().then((ok) => {
                  if (ok) useLibraryStore.getState().clearSearch();
                });
              }}
              className="text-[14px] font-medium text-[#0a84ff] transition-opacity hover:opacity-80"
            >
              Clear
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visibleHistory.slice(0, 6).map((h) => (
              <RecentSearchCard key={h} query={h} highlight={highlights[h.toLowerCase()]} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function Search() {
  const [params] = useSearchParams();
  const q = (params.get('q') || '').trim();
  const cleanMode = useSettingsStore((s) => s.cleanMode);
  const hideVideos = useSettingsStore((s) => s.hideVideos);
  const { data, loading, error, retry } = useAsync(
    (signal) => (q ? api.search(q, signal) : Promise.resolve(null)),
    [q, cleanMode, hideVideos],
  );

  // Remember the top result so "Recently Searched" shows a rich artwork card.
  useEffect(() => {
    if (data?.top) {
      useLibraryStore.getState().addSearch(q, highlightFromItem(data.top, q));
    }
  }, [data, q]);

  if (!q) return <SearchLanding />;

  const ctx = { type: 'search' as const, name: `Search: ${q}` };
  const videos = data?.videos || [];
  const hasResults = !!data && (data.songs.length > 0 || videos.length > 0 || data.albums.length > 0 || data.artists.length > 0 || data.playlists.length > 0);

  return (
    <div className="px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
      {/* Centred search bar */}
      <div className="mx-auto w-full max-w-[620px]">
        <SearchBox key={q} variant="hero" initialValue={q} />
      </div>

      {loading && (
        <div className="mt-8 space-y-1">
          <Skeleton className="mb-3 h-6 w-24" />
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex h-[52px] items-center gap-3">
              <Skeleton className="h-10 w-10 rounded-[3px]" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-2/5" />
                <Skeleton className="h-3 w-1/4" />
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && error && <ErrorState message={error} onRetry={retry} />}

      {!loading && !error && data && !hasResults && (
        <EmptyState
          icon={<SearchIcon className="h-7 w-7" />}
          title={`No results for “${q}”`}
          subtitle="Check the spelling or try searching for a different artist, song or album."
        />
      )}

      {!loading && !error && data && hasResults && (
        <div className="page-enter mt-8 space-y-10">
          {data.songs.length > 0 && (
            <section className="min-w-0">
              <h2 className="section-title mb-2">Songs</h2>
              <SongList tracks={data.songs.slice(0, 8)} context={ctx} showArtwork showIndex={false} />
            </section>
          )}

          {videos.length > 0 && (
            <section className="min-w-0">
              <h2 className="section-title mb-2">Videos</h2>
              <SongList tracks={videos.slice(0, 8)} context={ctx} showArtwork showIndex={false} />
            </section>
          )}

          {data.albums.length > 0 && (
            <Shelf title="Albums">
              {data.albums.map((a, i) => (
                <MediaCard key={`${a.id}-${i}`} card={a} />
              ))}
            </Shelf>
          )}

          {data.artists.length > 0 && (
            <Shelf title="Artists">
              {data.artists.map((a, i) => (
                <MediaCard key={`${a.id}-${i}`} card={a} />
              ))}
            </Shelf>
          )}

          {data.playlists.length > 0 && (
            <Shelf title="Playlists">
              {data.playlists.map((p, i) => (
                <MediaCard key={`${p.id}-${i}`} card={p} />
              ))}
            </Shelf>
          )}
        </div>
      )}
    </div>
  );
}
