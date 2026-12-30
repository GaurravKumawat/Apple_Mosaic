import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Artwork } from './Artwork';
import { LyricsView } from './LyricsView';
import {
  BestPartBadge, BottomToolbar, PanelTrackHeader, ProgressBlock, QueueScreen, TitleRow, Transport, type NowPlayingView,
} from './NowPlayingShared';
import { artworkQueryForTrack } from '../lib/artwork';
import {
  activePlayRange, clipProgressForTrack, playRangeBounds, trackTimeForClip,
} from '../lib/bestPart';
import { cn } from '../lib/format';
import { useArtwork } from '../hooks/useArtwork';
import { usePalette } from '../hooks/usePalette';
import { imgUrl } from '../lib/img';
import { updateMediaArtwork, useCurrentTrack, usePlayerStore } from '../store/player';
import { useUIStore } from '../store/ui';

interface DragState {
  startY: number;
  lastY: number;
  lastT: number;
  velocity: number;
  dy: number;
}

/**
 * Mobile Now Playing tray (iOS-style):
 *  - Now Playing: artwork, title/favourite/more row, scrubber, transport.
 *  - Lyrics / Up Next: fixed headers with only lyrics or queue rows scrolling.
 *  - A single bottom toolbar (Lyrics · Up Next) pinned in the same place on
 *    every view. No volume slider, no audio-options or sleep-timer tabs —
 *    sleep timer lives in the three-dot options tray.
 *  - Swipe down (grabber, artwork or empty area) to dismiss with a springy tray
 *    animation; opened by tapping or swiping the mini player pill up.
 */
export function FullscreenPlayer() {
  const fullscreen = useUIStore((s) => s.fullscreen);
  const view = useUIStore((s) => s.fullscreenView) as NowPlayingView;
  const setFullscreen = useUIStore((s) => s.setFullscreen);
  const track = useCurrentTrack();

  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const progress = usePlayerStore((s) => s.progress);
  const duration = usePlayerStore((s) => s.duration);
  const playRange = usePlayerStore((s) => s.playRange);
  const error = usePlayerStore((s) => s.error);

  const [entered, setEntered] = useState(false);
  const [closing, setClosing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [previewMounted, setPreviewMounted] = useState(false);
  const dragRef = useRef<DragState | null>(null);
  const pull = useUIStore((s) => s.nowPlayingPull);

  const query = useMemo(() => (track ? artworkQueryForTrack(track) : null), [track]);
  const { src: artUrl } = useArtwork(query, imgUrl(track?.thumbnail) || '', fullscreen);
  const palette = usePalette(artUrl, track?.title || '');

  // Keep the preview mounted briefly while a cancelled swipe slides back down.
  useEffect(() => {
    if (fullscreen) {
      setPreviewMounted(false);
      return;
    }
    if (pull > 0) {
      setPreviewMounted(true);
      return;
    }
    if (!previewMounted) return;
    const t = window.setTimeout(() => setPreviewMounted(false), 320);
    return () => window.clearTimeout(t);
  }, [fullscreen, pull, previewMounted]);

  // Enter animation (double rAF so the off-screen start style is painted first).
  useEffect(() => {
    if (!fullscreen) {
      setEntered(false);
      setClosing(false);
      setDragging(false);
      setDragY(0);
      dragRef.current = null;
      useUIStore.getState().setNowPlayingPull(0);
      return;
    }
    setClosing(false);
    setDragging(false);
    setDragY(0);
    dragRef.current = null;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        useUIStore.getState().setNowPlayingPull(0);
        setEntered(true);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [fullscreen]);

  const close = useCallback(() => {
    if (closing) return;
    setDragging(false);
    setClosing(true);
    window.setTimeout(() => {
      useUIStore.getState().setFullscreen(false, 'now');
    }, 300);
  }, [closing]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const ui = useUIStore.getState();
      if (ui.trayTrack || ui.menu || ui.confirmDialog) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen, close]);

  const onDragStart = (e: React.PointerEvent<HTMLElement>) => {
    if (closing) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragRef.current = { startY: e.clientY, lastY: e.clientY, lastT: performance.now(), velocity: 0, dy: 0 };
    setDragging(true);
    setDragY(0);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  const onDragMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const now = performance.now();
    const dt = Math.max(1, now - d.lastT);
    d.velocity = (e.clientY - d.lastY) / dt;
    d.lastY = e.clientY;
    d.lastT = now;
    const raw = e.clientY - d.startY;
    d.dy = raw > 0 ? raw : raw * 0.12;
    setDragY(d.dy);
  };
  const onDragEnd = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (!d) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const threshold = Math.min(130, window.innerHeight * 0.14);
    if (d.dy > threshold || (d.velocity > 0.55 && d.dy > 16)) close();
    else setDragY(0);
  };
  const dragHandlers = {
    onPointerDown: onDragStart,
    onPointerMove: onDragMove,
    onPointerUp: onDragEnd,
    onPointerCancel: onDragEnd,
  };

  const previewing = !fullscreen && (previewMounted || pull > 0);
  if (!track || (!fullscreen && !previewing)) return null;

  const st = usePlayerStore.getState();
  const fullDuration = track.duration > 0 ? track.duration : duration || 0;
  const activeRange = activePlayRange(playRange, track.id);
  const rangeBounds = activeRange ? playRangeBounds(activeRange, fullDuration) : null;
  // While a Best Part is active the fullscreen player presents the trimmed clip
  // as its own track: 0:00 → clip length, never the original song's timeline.
  const max = rangeBounds ? rangeBounds.duration : fullDuration;
  const shownProgress = rangeBounds ? clipProgressForTrack(progress, activeRange, fullDuration) : progress;
  const seekFromTimeline = (t: number) => {
    const player = usePlayerStore.getState();
    if (activeRange) {
      player.seek(trackTimeForClip(t, activeRange, fullDuration), { keepRange: true, exact: true });
    } else {
      player.seek(t);
    }
  };
  const busy = isLoading || isBuffering;
  const [pr, pg, pb] = palette.base;
  const [dr, dg, db] = palette.dark;
  const preview = Math.max(0, Math.min(1, pull));
  const sheetStyle: React.CSSProperties = {
    transform: closing
      ? 'translateY(100%)'
      : fullscreen && entered
        ? `translateY(${dragY}px)`
        : `translateY(${(1 - preview) * 100}%)`,
    transition:
      fullscreen && dragging
        ? 'none'
        : closing
          ? 'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)'
          : fullscreen
            ? 'transform 560ms cubic-bezier(0.22, 1.1, 0.36, 1)'
            : preview > 0
              ? 'none'
              : 'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)',
    willChange: 'transform',
  };

  const activeTab = view === 'lyrics' ? 'lyrics' : view === 'queue' ? 'queue' : null;

  return createPortal(
    <div
      className={cn(
        'fixed inset-0 z-[80] select-none overflow-hidden bg-[#141416] text-white shadow-[0_-24px_80px_rgba(0,0,0,0.55)] lg:hidden',
        !fullscreen && 'pointer-events-none',
      )}
      style={sheetStyle}
      role="dialog"
      aria-modal="true"
      aria-label="Now Playing"
    >
      {/* Ambient artwork backdrop */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {artUrl && (
          <img
            key={artUrl}
            src={artUrl}
            alt=""
            aria-hidden="true"
            draggable={false}
            className={cn(
              'absolute inset-0 h-full w-full object-cover opacity-80 blur-[64px] saturate-[1.35] transition-transform duration-[1200ms] ease-apple-out',
              isPlaying ? 'scale-[1.52]' : 'scale-[1.4]',
            )}
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background: `linear-gradient(180deg, rgba(${dr},${dg},${db},0.28) 0%, rgba(${dr},${dg},${db},0.55) 44%, rgba(15,15,17,0.94) 100%)`,
          }}
        />
        <div
          className="absolute inset-0 opacity-70"
          style={{ background: `radial-gradient(95% 55% at 50% 12%, rgba(${pr},${pg},${pb},0.55), transparent 72%)` }}
        />
      </div>

      <div className="relative z-10 flex h-full flex-col">
        {/* Grabber / drag handle (swipe down to close) */}
        <div
          {...dragHandlers}
          className="pt-safe flex min-h-[40px] shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
        >
          <span className="h-[5px] w-[42px] rounded-full bg-white/40" />
        </div>

        {view === 'now' && (
          <div
            {...dragHandlers}
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest('button,[role="slider"],a,input')) return;
              onDragStart(e);
            }}
            className="flex min-h-0 flex-1 touch-none flex-col px-6 pb-1"
          >
            <div className="flex min-h-0 flex-1 items-center justify-center py-2">
              <Artwork
                src={track.thumbnail}
                query={query}
                alt={track.title}
                rounded="rounded-[14px]"
                eager
                className={cn(
                  'aspect-square w-[min(78vw,390px,42vh)] shadow-[0_26px_70px_rgba(0,0,0,0.55)] transition-transform duration-700 ease-apple-out',
                  isPlaying ? 'scale-100' : 'scale-[0.94]',
                )}
                onResolved={updateMediaArtwork}
              />
            </div>

            <TitleRow track={track} />
            {error && <p className="mt-1.5 text-[12px] text-amber-300/90">{error}</p>}

            <ProgressBlock
              className="mt-4"
              progress={shownProgress}
              duration={max}
              onSeek={seekFromTimeline}
              badge={
                activeRange ? (
                  <BestPartBadge
                    range={rangeBounds ? { trackId: track.id, start: rangeBounds.start, end: rangeBounds.end } : activeRange}
                    onClick={() => usePlayerStore.getState().exitBestPart()}
                  />
                ) : undefined
              }
            />

            <Transport
              className="mt-4"
              isPlaying={isPlaying}
              busy={busy}
              error={error}
              onPrev={() => st.prev()}
              onToggle={() => (error ? st.retry() : st.toggle())}
              onNext={() => st.next()}
              size="lg"
            />
          </div>
        )}

        {view === 'lyrics' && (
          <div className="flex min-h-0 flex-1 flex-col px-5 pt-1">
            <PanelTrackHeader
              track={track}
              onMore={(e) => {
                e.preventDefault();
                useUIStore.getState().setTrayTrack(track);
              }}
            />
            <LyricsView track={track} variant="fullscreen" className="mt-1 min-h-0 flex-1" />
          </div>
        )}

        {view === 'queue' && <QueueScreen track={track} className="min-h-0 flex-1" />}

        {/* One toolbar, pinned in the same spot across Now Playing, Lyrics and Up Next. */}
        <BottomToolbar
          active={activeTab}
          onSelect={(tab) => setFullscreen(true, view === tab ? 'now' : tab)}
          className="shrink-0 px-6 pb-[max(var(--safe-bottom),12px)] pt-2"
        />
      </div>
    </div>,
    document.body,
  );
}
