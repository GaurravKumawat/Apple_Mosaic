import { useRef, useState } from 'react';
import { Loader2, Pause, Play, SkipForward } from 'lucide-react';
import { Artwork } from './Artwork';
import { artworkQueryForTrack } from '../lib/artwork';
import { activePlayRange, clipProgressForTrack, playRangeBounds } from '../lib/bestPart';
import { artistNames, cn } from '../lib/format';
import { updateMediaArtwork, useCurrentTrack, usePlayerStore } from '../store/player';
import { useUIStore } from '../store/ui';

interface DragState {
  startY: number;
  lastY: number;
  lastT: number;
  velocity: number;
  dy: number;
  moved: boolean;
}

/** Drag distance (px) that brings the Now Playing preview fully into view. */
const PULL_DISTANCE = 520;

/**
 * Mobile now-playing pill: a floating frosted-glass capsule above the page.
 * Tap or swipe UP to open the full Now Playing tray with a springy transition.
 */
export function MiniPlayer() {
  const track = useCurrentTrack();
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const progress = usePlayerStore((s) => s.progress);
  const duration = usePlayerStore((s) => s.duration);
  const playRange = usePlayerStore((s) => s.playRange);
  const fullscreen = useUIStore((s) => s.fullscreen);
  const setFullscreen = useUIStore((s) => s.setFullscreen);
  const trayTrack = useUIStore((s) => s.trayTrack);

  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<DragState | null>(null);

  if (!track) return null;

  const st = usePlayerStore.getState();
  const fullDuration = track.duration > 0 ? track.duration : duration || 0;
  const activeRange = activePlayRange(playRange, track.id);
  const rangeBounds = activeRange ? playRangeBounds(activeRange, fullDuration) : null;
  const max = rangeBounds ? rangeBounds.duration : fullDuration || 1;
  const shownProgress = rangeBounds ? clipProgressForTrack(progress, activeRange, fullDuration) : progress;
  const pct = Math.max(0, Math.min(100, (shownProgress / max) * 100));
  const busy = isLoading || isBuffering;

  const open = () => {
    useUIStore.getState().setNowPlayingPull(0);
    setFullscreen(true, 'now');
  };

  const suppressClick = () => {
    const suppress = (ev: MouseEvent) => {
      ev.stopPropagation();
      ev.preventDefault();
    };
    window.addEventListener('click', suppress, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener('click', suppress, { capture: true }), 80);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (fullscreen) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    dragRef.current = { startY: e.clientY, lastY: e.clientY, lastT: performance.now(), velocity: 0, dy: 0, moved: false };
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const now = performance.now();
    const dt = Math.max(1, now - d.lastT);
    d.velocity = (e.clientY - d.lastY) / dt;
    d.lastY = e.clientY;
    d.lastT = now;
    const raw = e.clientY - d.startY;
    // Follow upward drags; slightly resist downward movement.
    d.dy = raw < 0 ? raw : raw * 0.18;
    if (Math.abs(raw) > 6) d.moved = true;
    setDragY(d.dy);
    // Reveal the full Now Playing sheet from the bottom in step with the drag.
    useUIStore.getState().setNowPlayingPull(d.dy < 0 ? -d.dy / PULL_DISTANCE : 0);
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (!d) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    setDragY(0);
    // Swipe up (distance or fling) opens the tray.
    if (d.dy < -46 || (d.velocity < -0.45 && d.dy < -12)) {
      // Keep the current pull progress so the sheet continues from where it is.
      useUIStore.getState().setNowPlayingPull(Math.min(1, Math.max(0, -d.dy) / PULL_DISTANCE));
      setFullscreen(true, 'now');
    } else {
      useUIStore.getState().setNowPlayingPull(0);
      if (d.moved) suppressClick();
    }
  };
  const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    setDragY(0);
    useUIStore.getState().setNowPlayingPull(0);
    if (d?.moved) suppressClick();
  };

  const hidden = fullscreen;
  const translate = hidden ? 'calc(100% + 28px)' : `${dragY}px`;

  return (
    <div
      className={cn(
        'fixed inset-x-2.5 bottom-[max(var(--safe-bottom),10px)] z-40 select-none lg:hidden',
        hidden && 'pointer-events-none',
      )}
      style={{
        transform: `translateY(${translate})`,
        transition: dragging || hidden ? 'none' : 'transform 440ms cubic-bezier(0.22, 1.12, 0.36, 1)',
      }}
    >
      <div
        role="button"
        tabIndex={0}
        aria-label="Open player"
        onClick={() => {
          if (dragRef.current?.moved) return;
          open();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            open();
          }
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        className="ios-glass relative flex h-[62px] touch-none select-none cursor-pointer items-center gap-2.5 overflow-hidden rounded-full px-2.5 shadow-[0_16px_44px_rgba(0,0,0,0.5)]"
        style={{
          transform: dragging ? `scale(${1 + Math.min(0.025, Math.abs(Math.min(0, dragY)) / 2200)})` : undefined,
          transition: dragging ? 'none' : 'transform 380ms cubic-bezier(0.22, 1.12, 0.36, 1)',
        }}
      >
        {/* progress hairline */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-white/[0.1]">
          <div className="h-full rounded-full bg-white/90 transition-[width] duration-300 ease-linear" style={{ width: `${pct}%` }} />
        </div>

        <Artwork
          src={track.thumbnail}
          query={artworkQueryForTrack(track)}
          alt={track.title}
          rounded="rounded-[9px]"
          className="h-[44px] w-[44px] shrink-0 shadow-[0_4px_14px_rgba(0,0,0,0.45)]"
          onResolved={updateMediaArtwork}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-semibold leading-tight text-white">{track.title}</p>
          <p className="mt-[2px] truncate text-[12px] leading-tight text-white/55">{artistNames(track.artists)}</p>
        </div>
        <button
          type="button"
          aria-label={isPlaying ? 'Pause' : 'Play'}
          onClick={(e) => {
            e.stopPropagation();
            if (usePlayerStore.getState().error) st.retry();
            else st.toggle();
          }}
          className="grid h-10 w-10 shrink-0 place-items-center text-white transition-transform active:scale-90"
        >
          {busy ? (
            <Loader2 className="h-[22px] w-[22px] animate-spin" />
          ) : isPlaying ? (
            <Pause className="h-[22px] w-[22px] fill-current" />
          ) : (
            <Play className="ml-[1px] h-[22px] w-[22px] fill-current" />
          )}
        </button>
        <button
          type="button"
          aria-label="Next track"
          onClick={(e) => {
            e.stopPropagation();
            st.next();
          }}
          className="grid h-10 w-10 shrink-0 place-items-center text-white transition-transform active:scale-90"
        >
          <SkipForward className="h-[21px] w-[21px] fill-current" />
        </button>
        <button
          type="button"
          aria-label={`More options for ${track.title}`}
          aria-expanded={!!trayTrack}
          onClick={(e) => {
            e.stopPropagation();
            useUIStore.getState().setTrayTrack(track);
          }}
          className="ios-glass grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/85 transition-all active:scale-90"
        >
          <span className="flex gap-[3px]">
            <i className="h-[3.5px] w-[3.5px] rounded-full bg-current" />
            <i className="h-[3.5px] w-[3.5px] rounded-full bg-current" />
            <i className="h-[3.5px] w-[3.5px] rounded-full bg-current" />
          </span>
        </button>
      </div>
    </div>
  );
}
