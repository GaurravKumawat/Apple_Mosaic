import { useCallback, useRef, useState } from 'react';
import { cn } from '../lib/format';

interface SeekBarProps {
  value: number;
  max: number;
  onSeek: (t: number) => void;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  accent?: boolean;
}

/** Apple-style slim scrubber with hover expansion, thumb reveal and drag support. */
export function SeekBar({ value, max, onSeek, className, size = 'sm', disabled, accent }: SeekBarProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [dragValue, setDragValue] = useState(0);
  const safeMax = max > 0 && Number.isFinite(max) ? max : 1;
  const shown = dragging ? dragValue : Math.max(0, Math.min(value, safeMax));
  const pct = Math.max(0, Math.min(100, (shown / safeMax) * 100));

  const timeFromEvent = useCallback(
    (clientX: number) => {
      const el = ref.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return ratio * safeMax;
    },
    [safeMax],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    setDragValue(timeFromEvent(e.clientX));
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || disabled) return;
    // Update the visual scrubber locally while dragging; issue one media seek
    // on release so mobile Safari isn't flooded with Range seek requests.
    setDragValue(timeFromEvent(e.clientX));
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const t = timeFromEvent(e.clientX);
    setDragValue(t);
    setDragging(false);
    onSeek(t);
  };
  const cancelDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    setDragging(false);
  };

  const height = size === 'sm' ? 'h-[4px] group-hover:h-[6px]' : size === 'md' ? 'h-[5px] group-hover:h-[7px]' : 'h-[6px] group-hover:h-[8px]';

  return (
    <div
      ref={ref}
      role="slider"
      aria-valuemin={0}
      aria-valuemax={Math.round(safeMax)}
      aria-valuenow={Math.round(shown)}
      aria-label="Seek"
      tabIndex={disabled ? -1 : 0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={cancelDrag}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          onSeek(Math.min(safeMax, value + 5));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onSeek(Math.max(0, value - 5));
        }
      }}
      className={cn(
        'group relative flex cursor-pointer touch-none select-none items-center py-2 outline-none',
        disabled && 'pointer-events-none opacity-50',
        className,
      )}
    >
      <div className={cn('relative w-full overflow-hidden rounded-full bg-white/[0.18] transition-all duration-200 ease-apple-out', height)}>
        <div
          className={cn('absolute inset-y-0 left-0 rounded-full', accent ? 'bg-accent' : 'bg-white/90')}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span
        className={cn(
          'pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_1px_6px_rgba(0,0,0,0.5)] transition-opacity duration-200',
          dragging ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
        )}
        style={{ left: `${pct}%` }}
      />
    </div>
  );
}
