import { Fragment, useEffect, useRef } from 'react';
import { GripVertical, Infinity as InfinityIcon, ListMusic, Quote, Trash2, X } from 'lucide-react';
import { Artwork } from './Artwork';
import { Equalizer } from './Equalizer';
import { LyricsView } from './LyricsView';
import { artworkQueryForTrack } from '../lib/artwork';
import { artistNames, cn, formatDurationLong, formatTime } from '../lib/format';
import { openTrackMenu } from '../lib/menus';
import { confirmClearQueue, confirmRemoveFromQueue } from '../lib/confirm';
import { useQueueReorder } from '../hooks/useQueueReorder';
import { useCurrentTrack, usePlayerStore } from '../store/player';
import { useUIStore } from '../store/ui';

/**
 * Desktop Lyrics / Up Next panel. It slides in as an overlay above the page
 * content (the main window never shrinks). Header and footer stay fixed while
 * only the song rows scroll, and rows can be dragged by their handle to
 * reorder (within the user queue or within the AutoPlay tail).
 */
export function RightPanel() {
  const panel = useUIStore((s) => s.panel);
  const setPanel = useUIStore((s) => s.setPanel);
  const togglePanel = useUIStore((s) => s.togglePanel);
  const track = useCurrentTrack();
  const queue = usePlayerStore((s) => s.queue);
  const index = usePlayerStore((s) => s.index);
  const autoStart = usePlayerStore((s) => s.autoStart);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const context = usePlayerStore((s) => s.context);
  const listRef = useRef<HTMLDivElement>(null);

  const boundary = autoStart >= 0 ? autoStart : queue.length;
  const minAuto = Math.max(autoStart, index + 1);

  const canDragPos = (pos: number) => {
    if (pos === index) return false;
    if (pos > index && pos < boundary) return boundary - 1 > index;
    if (autoStart >= 0 && pos >= minAuto) return queue.length - minAuto > 1;
    return false;
  };
  const clampTarget = (from: number, to: number) => {
    if (from < boundary) return Math.max(index + 1, Math.min(boundary - 1, to));
    return Math.max(minAuto, Math.min(queue.length - 1, to));
  };

  const reorder = useQueueReorder(
    queue,
    (from, to) => usePlayerStore.getState().moveInQueue(from, to),
    { scrollerRef: listRef, canDrag: canDragPos, clampTarget },
  );

  useEffect(() => {
    if (panel !== 'queue') return;
    const el = listRef.current?.querySelector('[data-current="true"]');
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [index, panel]);

  if (panel === 'none') return null;

  const st = usePlayerStore.getState();
  const totalSec = queue.reduce((a, t) => a + (t.duration || 0), 0);

  return (
    <>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => setPanel('none')}
        className="fixed inset-0 z-[68] hidden cursor-default bg-black/30 animate-fade-in lg:block"
      />
      <aside
        className="ios-panel panel-enter fixed bottom-0 right-0 top-0 z-[70] hidden w-[360px] flex-col overflow-hidden lg:flex"
        aria-label={panel === 'queue' ? 'Up Next' : 'Lyrics'}
      >
        <div className="flex h-[52px] shrink-0 items-center justify-between pl-5 pr-3">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-white">
            {panel === 'queue' ? 'Up Next' : 'Lyrics'}
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={panel === 'queue' ? 'Show lyrics' : 'Show up next'}
              title={panel === 'queue' ? 'Lyrics' : 'Up Next'}
              onClick={() => togglePanel(panel === 'queue' ? 'lyrics' : 'queue')}
              className="ios-glass grid h-8 w-8 place-items-center rounded-full text-white/70 transition-all duration-150 hover:text-white active:scale-90"
            >
              {panel === 'queue' ? <Quote className="h-[15px] w-[15px]" /> : <ListMusic className="h-[16px] w-[16px]" />}
            </button>
            <button
              type="button"
              aria-label="Close panel"
              onClick={() => setPanel('none')}
              className="ios-glass grid h-8 w-8 place-items-center rounded-full text-white/70 transition-all duration-150 hover:text-white active:scale-90"
            >
              <X className="h-[17px] w-[17px]" />
            </button>
          </div>
        </div>

        {panel === 'lyrics' ? (
          <LyricsView track={track} variant="panel" className="min-h-0 flex-1" />
        ) : !track ? (
          <div className="flex flex-1 items-center justify-center px-8 pb-16 text-center">
            <p className="text-[13px] text-white/45">No upcoming songs.</p>
          </div>
        ) : (
          <>
            <div className="flex shrink-0 items-center justify-between gap-2 px-5 pb-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-[0.05em] text-white/40">
                  Playing from {context?.type === 'album' ? 'album' : context?.type || 'queue'}
                </p>
                <p className="truncate text-[13px] font-medium text-white/85">{context?.name || 'Queue'}</p>
              </div>
              <span className="shrink-0 text-[11.5px] tabular-nums text-white/40">{queue.length} songs</span>
            </div>

            <div ref={listRef} className="scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-2">
              {queue.map((t, i) => {
                const current = i === index;
                const canDrag = canDragPos(i);
                return (
                  <Fragment key={`${t.id}-${i}`}>
                    {autoStart >= 0 && i === autoStart && (
                      <div className="flex items-center gap-1.5 px-2 pb-1 pt-3 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-white/40">
                        <InfinityIcon className="h-3.5 w-3.5" /> AutoPlay · similar music
                      </div>
                    )}
                    <div
                      data-qrow
                      data-current={current ? 'true' : undefined}
                      style={reorder.rowStyle(i)}
                      onClick={() => {
                        if (current) {
                          if (!isPlaying) st.toggle();
                        } else {
                          st.jumpTo(i);
                        }
                      }}
                      onContextMenu={(e) =>
                        openTrackMenu(e, t, { onRemove: () => st.removeFromQueue(i), removeLabel: 'Remove from Queue' })
                      }
                      className={cn(
                        'group flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors duration-100',
                        current ? 'bg-white/[0.07]' : 'hover:bg-white/[0.055]',
                        reorder.isDragging(i) && 'bg-white/[0.1] shadow-[0_12px_28px_rgba(0,0,0,0.45)]',
                      )}
                    >
                      <span className="flex w-5 shrink-0 items-center justify-center text-[12px] tabular-nums text-white/35">
                        {current ? <Equalizer playing={isPlaying} height={13} className="text-accent" /> : i + 1}
                      </span>
                      <Artwork
                        src={t.thumbnail}
                        query={artworkQueryForTrack(t)}
                        alt={t.title}
                        rounded="rounded-[4px]"
                        className="h-10 w-10 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className={cn('truncate text-[13px] font-medium leading-snug', current ? 'text-accent' : 'text-white/95')}>
                          {t.title}
                        </p>
                        <p className="truncate text-[12px] leading-snug text-white/50">{artistNames(t.artists)}</p>
                      </div>
                      <span className="shrink-0 text-[11.5px] tabular-nums text-white/35 group-hover:hidden">
                        {t.duration > 0 ? formatTime(t.duration) : ''}
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove ${t.title} from queue`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void confirmRemoveFromQueue(t.title).then((ok) => {
                            if (ok) usePlayerStore.getState().removeFromQueue(i);
                          });
                        }}
                        className="hidden h-7 w-6 shrink-0 place-items-center rounded-full text-white/40 hover:bg-white/10 hover:text-white group-hover:grid"
                      >
                        <X className="h-4 w-4" />
                      </button>
                      {canDrag ? (
                        <button
                          type="button"
                          aria-label={`Reorder ${t.title}`}
                          title="Drag to reorder"
                          {...reorder.handleProps(i)}
                          onClick={(e) => e.stopPropagation()}
                          className="-mr-1 grid h-9 w-6 shrink-0 touch-none select-none cursor-grab place-items-center rounded-lg text-white/35 transition-colors hover:text-white/75 active:cursor-grabbing"
                        >
                          <GripVertical className="h-4 w-4" />
                        </button>
                      ) : (
                        <span className="h-9 w-6 shrink-0" aria-hidden="true" />
                      )}
                    </div>
                  </Fragment>
                );
              })}
            </div>

            <div className="flex shrink-0 items-center justify-between border-t border-white/[0.08] px-5 py-3">
              <span className="text-[11.5px] text-white/40">
                {queue.length} songs{totalSec ? ` · ${formatDurationLong(totalSec)}` : ''}
              </span>
              <button
                type="button"
                onClick={() => {
                  void confirmClearQueue().then((ok) => {
                    if (ok) usePlayerStore.getState().clearUpcoming();
                  });
                }}
                disabled={index >= queue.length - 1}
                className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[12px] font-medium text-white/55 transition-colors hover:bg-white/[0.07] hover:text-white disabled:pointer-events-none disabled:opacity-30"
              >
                <Trash2 className="h-3.5 w-3.5" /> Clear
              </button>
            </div>
          </>
        )}
      </aside>
    </>
  );
}
