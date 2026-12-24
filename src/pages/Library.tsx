import { Link } from 'react-router-dom';
import { Clock, Download, Heart, ListMusic, Plus } from 'lucide-react';
import { SongGrid } from '../components/SongGrid';
import { SongList } from '../components/SongList';
import { SectionHeader } from '../components/SectionRenderer';
import { UserPlaylistCard, NewPlaylistCard } from '../components/UserPlaylistCard';
import { useLibraryStore } from '../store/library';
import { useDownloadsStore } from '../store/downloads';
import { useUIStore } from '../store/ui';
import { formatBytes, formatDurationLong, pluralize } from '../lib/format';

function CollectionCard({
  to,
  onClick,
  icon,
  label,
  sub,
  gradient,
}: {
  to?: string;
  onClick?: () => void;
  icon: React.ReactNode;
  label: string;
  sub: string;
  gradient: string;
}) {
  const inner = (
    <>
      <span className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-[6px] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] ring-1 ring-inset ring-white/10" style={{ background: gradient }}>
        {icon}
        <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/20 via-transparent to-white/10" />
      </span>
      <span className="mt-2 block truncate text-[15px] font-medium text-white">{label}</span>
      <span className="mt-[1px] block truncate text-[13px] text-white/55">{sub}</span>
    </>
  );
  const cls = 'group block text-left';
  if (to) {
    return (
      <Link to={to} className={cls}>
        {inner}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} className={cls}>
      {inner}
    </button>
  );
}

export function Library() {
  const liked = useLibraryStore((s) => s.likedSongs);
  const recent = useLibraryStore((s) => s.recent);
  const playlists = useLibraryStore((s) => s.playlists);
  const downloads = useDownloadsStore((s) => s.items);
  const setCreateOpen = useUIStore((s) => s.setCreatePlaylistOpen);

  const likedSeconds = liked.reduce((a, t) => a + (t.duration || 0), 0);
  const downloadBytes = downloads.reduce((a, d) => a + (d.size || 0), 0);

  return (
    <div className="page-enter px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
      <h1 className="am-page-title">Library</h1>

      <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        <CollectionCard
          to="/library/liked"
          icon={<Heart className="h-[38%] w-[38%] fill-white/95 text-white/95" />}
          label="Liked Songs"
          sub={liked.length ? `${pluralize(liked.length, 'song')}${likedSeconds ? ` · ${formatDurationLong(likedSeconds)}` : ''}` : 'Songs you love'}
          gradient="linear-gradient(180deg, #fb5f78 0%, #d61f3e 100%)"
        />
        <CollectionCard
          to="/library/recent"
          icon={<Clock className="h-[38%] w-[38%] text-white/95" strokeWidth={1.5} />}
          label="Recently Played"
          sub={recent.length ? `${recent.length} recent ${recent.length === 1 ? 'track' : 'tracks'}` : 'Nothing played yet'}
          gradient="linear-gradient(180deg, #626266 0%, #2c2c2e 100%)"
        />
        <CollectionCard
          to="/library/downloads"
          icon={<Download className="h-[38%] w-[38%] text-white/95" strokeWidth={1.6} />}
          label="Downloads"
          sub={downloads.length ? `${pluralize(downloads.length, 'song')} · ${formatBytes(downloadBytes)}` : 'Play offline, anywhere'}
          gradient="linear-gradient(180deg, #4aa3ff 0%, #0a5bd6 100%)"
        />
        <CollectionCard
          to="/playlists"
          icon={<ListMusic className="h-[38%] w-[38%] text-white/95" strokeWidth={1.5} />}
          label="Playlists"
          sub="Mixes, moods & charts"
          gradient="linear-gradient(180deg, #6e6e73 0%, #2c2c2e 100%)"
        />
        <CollectionCard
          onClick={() => setCreateOpen(true)}
          icon={<Plus className="h-[34%] w-[34%] text-white/80" strokeWidth={1.6} />}
          label="New Playlist"
          sub="Create something new"
          gradient="linear-gradient(180deg, #3a3a3c 0%, #2c2c2e 100%)"
        />
      </div>

      {recent.length > 0 && (
        <section className="mt-10">
          <div className="mb-3 flex items-end justify-between gap-4">
            <SectionHeader title="Recently Played" className="mb-0" />
            <Link to="/library/recent" className="shrink-0 text-[13px] text-white/50 transition-colors hover:text-white">
              Show All
            </Link>
          </div>
          <SongGrid tracks={recent.slice(0, 8)} context={{ type: 'library', name: 'Recently Played' }} />
        </section>
      )}

      <section className="mt-10">
        <div className="mb-3 flex items-end justify-between gap-4">
          <SectionHeader
            title="Your Playlists"
            subtitle={playlists.length ? `${pluralize(playlists.length, 'playlist')}` : 'Create a playlist to get started'}
            className="mb-0"
          />
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          <NewPlaylistCard />
          {playlists.map((p) => (
            <UserPlaylistCard key={p.id} playlist={p} />
          ))}
        </div>
      </section>

      {liked.length > 0 && (
        <section className="mt-10">
          <div className="mb-3 flex items-end justify-between gap-4">
            <SectionHeader title="Liked Songs" subtitle={pluralize(liked.length, 'song')} className="mb-0" />
            <Link to="/library/liked" className="shrink-0 text-[13px] text-white/50 transition-colors hover:text-white">
              Show All
            </Link>
          </div>
          <SongList
            tracks={liked.slice(0, 6)}
            queueTracks={liked}
            context={{ type: 'library', name: 'Liked Songs' }}
            showAlbum
            showIndex
          />
        </section>
      )}
    </div>
  );
}
