import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { Track } from '../types';
import { Artwork } from './Artwork';
import { artworkQueryForTrack } from '../lib/artwork';
import { artistNames, cn } from '../lib/format';
import { trackMenuItems } from '../lib/menus';
import { useDownloadsStore } from '../store/downloads';
import { useLibraryStore } from '../store/library';
import { usePlayerStore } from '../store/player';
import { useUIStore, type MenuItem } from '../store/ui';

/**
 * Track action tray: a dark-tinted iOS-style frosted sheet with a fixed height
 * whose option list scrolls internally. On phones it rises from the bottom; on
 * desktop (full-screen Now Playing) it docks bottom-right at a fixed size.
 */
export function TrackTray() {
  const track = useUIStore((s) => s.trayTrack) as Track | null;
  if (!track) return null;
  return createPortal(<Tray key={track.id} track={track} />, document.body);
}

function Tray({ track }: { track: Track }) {
  const setTrayTrack = useUIStore((s) => s.setTrayTrack);
  // Subscribe so labels (liked / downloaded / sleep timer state) stay in sync while open.
  useLibraryStore((s) => s.likedSongs);
  useDownloadsStore((s) => s.items);
  useDownloadsStore((s) => s.status);
  usePlayerStore((s) => s.sleepMode);
  usePlayerStore((s) => s.sleepRemaining);

  const [entered, setEntered] = useState(false);
  const [closing, setClosing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [subIndex, setSubIndex] = useState<number | null>(null);
  const drag = useRef<{ startY: number; lastY: number; lastT: number; velocity: number } | null>(null);

  const close = useCallback(() => {
    setClosing((c) => {
      if (c) return c;
      window.setTimeout(() => setTrayTrack(null), 300);
      return true;
    });
  }, [setTrayTrack]);

  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    const scroller = document.getElementById('main-scroll');
    const prev = scroller?.style.overflow;
    if (scroller) scroller.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      if (scroller) scroller.style.overflow = prev || '';
    };
  }, [close]);

  const items = trackMenuItems(track);
  const subItem = subIndex !== null ? items[subIndex] : null;
  const subItems = subItem?.submenu;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    drag.current = { startY: e.clientY, lastY: e.clientY, lastT: performance.now(), velocity: 0 };
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const now = performance.now();
    d.velocity = (e.clientY - d.lastY) / Math.max(1, now - d.lastT);
    d.lastY = e.clientY;
    d.lastT = now;
    setDragY(Math.max(0, e.clientY - d.startY));
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (!d) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const dy = Math.max(0, d.lastY - d.startY);
    if (dy > 84 || d.velocity > 0.55) close();
    else setDragY(0);
  };

  const transform = closing || !entered ? 'translateY(100%)' : `translateY(${dragY}px)`;

  const selectItem = (item: MenuItem) => {
    if (item.disabled) return;
    close();
    item.onSelect?.();
  };

  return (
    <div className="fixed inset-0 z-[105]" role="presentation">
      <button
        type="button"
        aria-label="Close options"
        onClick={close}
        className="absolute inset-0 h-full w-full cursor-default bg-black/55 backdrop-blur-sm"
        style={{
          opacity: entered && !closing ? Math.max(0.25, 1 - dragY / 520) : 0,
          transition: dragging ? 'none' : 'opacity 300ms ease',
        }}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Options for ${track.title}`}
        // Fixed-height frosted tray: the option list scrolls inside, so the
        // sheet never grows past a comfortable size on an iPhone 13 mini.
        className="ios-sheet absolute inset-x-0 bottom-0 flex h-[min(470px,calc(100dvh-10px))] flex-col overflow-hidden rounded-t-[24px] sm:inset-x-auto sm:bottom-5 sm:right-5 sm:h-[540px] sm:max-h-[calc(100dvh-40px)] sm:w-[384px] sm:rounded-[24px]"
        style={{
          transform,
          transition: dragging ? 'none' : 'transform 340ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {/* Grabber + drag zone */}
        <div
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="shrink-0 cursor-grab touch-none active:cursor-grabbing"
        >
          <div className="flex justify-center pb-1.5 pt-2.5">
            <span className="h-[5px] w-9 rounded-full bg-white/25" />
          </div>
          <div className="flex items-center gap-3 px-4 pb-3 pt-1">
            <Artwork
              src={track.thumbnail}
              query={artworkQueryForTrack(track)}
              alt={track.title}
              rounded="rounded-[5px]"
              className="h-11 w-11 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold leading-snug text-white">{track.title}</p>
              <p className="truncate text-[12.5px] leading-snug text-white/55">{artistNames(track.artists)}</p>
            </div>
            <button
              type="button"
              aria-label="Close options"
              onClick={close}
              className="ios-tint grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/75 transition-colors hover:text-white active:scale-90"
            >
              <X className="h-[16px] w-[16px]" />
            </button>
          </div>
        </div>

        <div className="scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] sm:pb-3">
          {subItems ? (
            <>
              <button
                type="button"
                onClick={() => setSubIndex(null)}
                className="flex h-10 w-full items-center gap-1.5 rounded-[10px] px-2.5 text-left text-[14px] font-semibold text-white transition-colors hover:bg-white/[0.06] active:bg-white/[0.09]"
              >
                <ChevronLeft className="h-[18px] w-[18px] text-white/60" strokeWidth={2.2} />
                <span className="flex-1 truncate">{subItem?.label || 'Back'}</span>
              </button>
              {subItems.map((item, i) => {
                if (item.separator) return <div key={`sub-sep-${i}`} className="my-1.5 h-px bg-white/[0.09]" />;
                return (
                  <button
                    key={`${item.label}-${i}`}
                    type="button"
                    disabled={item.disabled}
                    aria-pressed={item.checked}
                    onClick={() => selectItem(item)}
                    className={cn(
                      'flex min-h-[48px] w-full items-center gap-3 rounded-[11px] px-3.5 text-left text-[15px] transition-colors duration-100 hover:bg-white/[0.055] active:bg-white/[0.1]',
                      item.danger ? 'text-[#ff6b7f]' : 'text-white/92',
                      item.disabled && 'opacity-40',
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.hint && <span className="shrink-0 text-[11px] tabular-nums text-white/35">{item.hint}</span>}
                    {item.checked && <Check className="h-[18px] w-[18px] shrink-0 text-white" strokeWidth={2.4} />}
                  </button>
                );
              })}
            </>
          ) : (
            items.map((item, i) => {
              if (item.separator) return <div key={`sep-${i}`} className="my-1.5 h-px bg-white/[0.09]" />;
              const hasSub = !!item.submenu?.length;
              return (
                <button
                  key={`${item.label}-${i}`}
                  type="button"
                  disabled={item.disabled}
                  onClick={() => {
                    if (item.disabled) return;
                    if (hasSub) {
                      setSubIndex(i);
                      return;
                    }
                    selectItem(item);
                  }}
                  className={cn(
                    'flex min-h-[48px] w-full items-center gap-3.5 rounded-[11px] px-3.5 text-left text-[15px] transition-colors duration-100 hover:bg-white/[0.055] active:bg-white/[0.1]',
                    item.danger ? 'text-[#ff6b7f]' : 'text-white/92',
                    item.disabled && 'opacity-40',
                  )}
                >
                  {item.icon && (
                    <span className={cn('shrink-0 text-white/60 [&_svg]:h-[20px] [&_svg]:w-[20px]', item.danger && 'text-[#ff6b7f]')}>
                      {item.icon}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.hint && <span className="shrink-0 text-[11px] tabular-nums text-white/40">{item.hint}</span>}
                  {item.checked && <Check className="h-[18px] w-[18px] shrink-0 text-white" strokeWidth={2.4} />}
                  {hasSub && <ChevronRight className="h-[18px] w-[18px] shrink-0 text-white/35" strokeWidth={2.2} />}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
