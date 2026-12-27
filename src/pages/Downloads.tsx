import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Download, MoreHorizontal, Play, Shuffle, Trash2 } from 'lucide-react';
import { Artwork } from '../components/Artwork';
import { Equalizer } from '../components/Equalizer';
import { EmptyState } from '../components/Skeleton';
import { useDownloadsStore, type OfflineTrack } from '../store/downloads';
import { usePlayerStore } from '../store/player';
import { artistNames, cn, formatBytes, formatDurationLong, formatTime, pluralize } from '../lib/format';
import { openTrackMenu } from '../lib/menus';
import { confirmRemoveDownload } from '../lib/confirm';
import type { PlayContext, Track } from '../types';

function DownloadRow({
  item,
  index,
  tracks,
  context,
}: {
  item: OfflineTrack;
  index: number;
  tracks: Track[];
  context: PlayContext;
}) {
  const track = item.track;
  const isCurrent = usePlayerStore((s) => s.queue[s.index]?.id === track.id);
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  const play = () => {
    const st = usePlayerStore.getState();
    if (isCurrent) st.toggle();
    else st.playQueue(tracks, index, context);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={play}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          play();
        }
      }}
      onContextMenu={(e) => openTrackMenu(e, track)}
      className={cn(
        'group flex h-[52px] cursor-pointer items-center gap-3 border-b border-white/[0.06] px-2 text-left outline-none transition-colors duration-100',
        isCurrent ? 'bg-white/[0.04]' : 'hover:bg-white/[0.055] focus-visible:bg-white/[0.07]',
      )}
    >
      <div className="flex w-6 shrink-0 items-center justify-center text-[13px] tabular-nums text-white/45">
        {isCurrent ? (
          <Equalizer playing={isPlaying} height={13} className="text-accent" />
        ) : (
          <>
            <span className="group-hover:opacity-0">{index + 1}</span>
            <Play className="absolute h-[11px] w-[11px] fill-white text-white opacity-0 group-hover:opacity-100" />
          </>
        )}
      </div>

      <div className="relative h-10 w-10 shrink-0">
        <Artwork src={item.thumbUrl || track.thumbnail} alt={track.title} rounded="rounded-[3px]" className="h-full w-full" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className={cn('truncate text-[15px] leading-snug', isCurrent ? 'text-accent' : 'text-white')}>{track.title}</p>
          {track.explicit && (
            <span className="grid h-[14px] w-[14px] shrink-0 place-items-center rounded-[2px] bg-white/25 text-[8.5px] font-bold leading-none text-white/90" title="Explicit">
              E
            </span>
          )}
        </div>
        <p className="truncate text-[13px] leading-snug text-white/55">{artistNames(track.artists)}</p>
      </div>

      <div className="hidden min-w-0 flex-1 lg:block">
        {track.album?.name ? <span className="block truncate text-[13px] text-white/50">{track.album.name}</span> : null}
      </div>

      <span className="hidden w-16 shrink-0 text-right text-[12px] tabular-nums text-white/40 sm:block">{formatBytes(item.size)}</span>
      <span className="w-10 shrink-0 text-right text-[13px] tabular-nums text-white/50">
        {track.duration > 0 ? formatTime(track.duration) : '—'}
      </span>

      <button
        type="button"
        aria-label={`Remove download of ${track.title}`}
        title="Remove download"
        onClick={(e) => {
          e.stopPropagation();
          void confirmRemoveDownload(track.title).then((ok) => {
            if (ok) void useDownloadsStore.getState().removeDownload(track.id);
          });
        }}
        className="hidden h-7 w-7 shrink-0 place-items-center rounded-full text-white/40 hover:bg-white/10 hover:text-white min-[480px]:grid"
      >
        <Trash2 className="h-[15px] w-[15px]" />
      </button>
      <button
        type="button"
        aria-label={`More options for ${track.title}`}
        title="More options"
        onClick={(e) => openTrackMenu(e, track)}
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/55 hover:bg-white/10 hover:text-white"
      >
        <MoreHorizontal className="h-[17px] w-[17px]" />
      </button>
    </div>
  );
}

export function Downloads() {
  const items = useDownloadsStore((s) => s.items);
  const hydrated = useDownloadsStore((s) => s.hydrated);
  const tracks = useMemo(() => items.map((i) => i.track), [items]);
  const totalBytes = items.reduce((a, i) => a + (i.size || 0), 0);
  const totalSeconds = tracks.reduce((a, t) => a + (t.duration || 0), 0);
  const ctx: PlayContext = { type: 'library', name: 'Downloads' };
  const st = usePlayerStore.getState();

  return (
    <div className="page-enter relative min-h-full">
      <div
        className="ambient-bg pointer-events-none absolute inset-x-0 top-0 h-[700px]"
        style={{
          background: 'linear-gradient(180deg, rgba(10, 91, 214, 0.42) 0%, rgba(10, 91, 214, 0.12) 40%, #1c1c1e 76%)',
        }}
      />

      <div className="relative px-4 pb-14 pt-4 sm:px-8 lg:pt-6">
        <header className="flex flex-col items-center gap-6 text-center sm:flex-row sm:items-end sm:gap-8 sm:text-left">
          <div
            className="relative grid aspect-square w-[190px] shrink-0 place-items-center overflow-hidden rounded-[8px] shadow-[0_8px_28px_rgba(0,0,0,0.45)] sm:w-[232px]"
            style={{ background: 'linear-gradient(180deg, #4aa3ff 0%, #0a5bd6 100%)' }}
          >
            <Download className="h-[36%] w-[36%] text-white/95" strokeWidth={1.6} />
          </div>
          <div className="min-w-0 flex-1 sm:pb-1">
            <p className="eyebrow !text-white/70">Offline</p>
            <h1 className="mt-1.5 text-[30px] font-bold leading-[1.06] tracking-[-0.02em] text-white sm:text-[34px]">Downloads</h1>
            <p className="mt-1 text-[13px] text-white/55">
              {items.length
                ? [pluralize(items.length, 'song'), totalBytes ? formatBytes(totalBytes) : '', totalSeconds ? formatDurationLong(totalSeconds) : '']
                    .filter(Boolean)
                    .join(' · ')
                : 'Songs saved on this device, ready to play with or without internet.'}
            </p>
            {items.length > 0 && (
              <div className="mt-5 flex items-center justify-center gap-2 sm:justify-start">
                <button type="button" onClick={() => st.playQueue(tracks, 0, ctx)} className="btn-primary !h-9 !px-5 !text-[15px]">
                  <Play className="h-[14px] w-[14px] fill-current" /> Play
                </button>
                <button
                  type="button"
                  onClick={() => st.playShuffled(tracks, ctx)}
                  aria-label="Shuffle"
                  className="ios-glass grid h-9 w-9 place-items-center rounded-full text-white/85 transition-all duration-150 hover:text-white active:scale-95"
                >
                  <Shuffle className="h-[15px] w-[15px]" />
                </button>
              </div>
            )}
          </div>
        </header>

        {!hydrated ? null : items.length === 0 ? (
          <EmptyState
            icon={<Download className="h-7 w-7" />}
            title="No downloads yet"
            subtitle="Open the ••• menu on any song and choose “Save for Offline” to store it in this browser, or “Download .m4a File” to save the full audio file."
            action={
              <Link to="/" className="btn-primary">
                Browse Music
              </Link>
            }
          />
        ) : (
          <section className="mt-8">
            <div className="flex h-8 items-center gap-3 border-b border-white/[0.08] px-2 text-[11px] font-medium uppercase tracking-[0.04em] text-white/40">
              <span className="w-6 text-center">#</span>
              <span className="w-10" />
              <span className="min-w-0 flex-1">Title</span>
              <span className="hidden min-w-0 flex-1 lg:block">Album</span>
              <span className="hidden w-16 text-right sm:block">Size</span>
              <span className="w-10 text-right">Time</span>
              <span className="w-7" />
              <span className="w-7" />
            </div>
            <div>
              {items.map((item, i) => (
                <DownloadRow key={item.id} item={item} index={i} tracks={tracks} context={ctx} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
