import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

export interface QueueDragState {
  /** Position of the dragged row inside the list passed to the hook. */
  pos: number;
  /** Current vertical pointer offset (includes any auto-scroll). */
  dy: number;
  /** Position the row would land on if released now. */
  target: number;
  /** Measured height of one row (used to shift the rows in between). */
  rowHeight: number;
}

export interface QueueHandleProps {
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: (e: ReactPointerEvent<HTMLButtonElement>) => void;
}

interface ActiveDrag extends QueueDragState {
  startY: number;
  startScroll: number;
}

interface QueueReorderOptions {
  /** Return false for rows that shouldn't be draggable (e.g. the current track). */
  canDrag?: (pos: number) => boolean;
  /** Clamp the drop position (e.g. keep items after the current track). */
  clampTarget?: (fromPos: number, targetPos: number) => number;
  /** Scroll container used for edge auto-scroll while dragging. */
  scrollerRef?: RefObject<HTMLElement | null>;
  /** Animate the rows between origin and target out of the way. Default true. */
  shiftOthers?: boolean;
}

/**
 * Pointer-based reorder helper for queue lists. Works with mouse, touch and
 * pen (attach the returned handle props to a dedicated drag handle), and only
 * commits the move on pointer-up so the store isn't thrashed during the drag.
 */
export function useQueueReorder<T>(
  items: T[],
  onMove: (fromPos: number, toPos: number) => void,
  options: QueueReorderOptions = {},
) {
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const dragRef = useRef<ActiveDrag | null>(null);
  const [drag, setDrag] = useState<QueueDragState | null>(null);

  const begin = (pos: number, e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (optionsRef.current.canDrag && !optionsRef.current.canDrag(pos)) return;
    e.preventDefault();
    e.stopPropagation();
    const row = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-qrow]');
    const rowHeight = Math.max(1, row?.getBoundingClientRect().height || 60);
    const scroller = optionsRef.current.scrollerRef?.current ?? null;
    const active: ActiveDrag = {
      pos,
      dy: 0,
      target: pos,
      rowHeight,
      startY: e.clientY,
      startScroll: scroller?.scrollTop ?? 0,
    };
    dragRef.current = active;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    setDrag({ pos, dy: 0, target: pos, rowHeight });
  };

  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d) return;
    e.preventDefault();
    const scroller = optionsRef.current.scrollerRef?.current ?? null;
    if (scroller) {
      const rect = scroller.getBoundingClientRect();
      const edge = 48;
      if (e.clientY > rect.bottom - edge) scroller.scrollTop += 12;
      else if (e.clientY < rect.top + edge) scroller.scrollTop -= 12;
    }
    const scrollDelta = scroller ? scroller.scrollTop - d.startScroll : 0;
    const dy = e.clientY - d.startY + scrollDelta;
    const maxPos = Math.max(0, itemsRef.current.length - 1);
    let target = d.pos + Math.round(dy / d.rowHeight);
    if (optionsRef.current.clampTarget) target = optionsRef.current.clampTarget(d.pos, target);
    target = Math.max(0, Math.min(maxPos, target));
    d.dy = dy;
    d.target = target;
    setDrag({ pos: d.pos, dy, target, rowHeight: d.rowHeight });
  };

  const finish = (e: ReactPointerEvent<HTMLElement>, commit: boolean) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    setDrag(null);
    if (!commit || d.target === d.pos) return;
    if (d.target < 0 || d.target >= itemsRef.current.length) return;
    onMoveRef.current(d.pos, d.target);
  };

  const handleProps = (pos: number): QueueHandleProps => ({
    onPointerDown: (e) => begin(pos, e),
    onPointerMove: (e) => move(e),
    onPointerUp: (e) => finish(e, true),
    onPointerCancel: (e) => finish(e, false),
  });

  const rowStyle = (pos: number): CSSProperties | undefined => {
    if (!drag) return undefined;
    if (pos === drag.pos) {
      return {
        transform: `translate3d(0, ${drag.dy}px, 0)`,
        transition: 'none',
        zIndex: 30,
        position: 'relative',
      };
    }
    if (optionsRef.current.shiftOthers === false) return undefined;
    const step = drag.rowHeight;
    const transition = 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)';
    if (drag.pos < drag.target && pos > drag.pos && pos <= drag.target) {
      return { transform: `translate3d(0, ${-step}px, 0)`, transition, position: 'relative' };
    }
    if (drag.pos > drag.target && pos < drag.pos && pos >= drag.target) {
      return { transform: `translate3d(0, ${step}px, 0)`, transition, position: 'relative' };
    }
    return { transform: 'translate3d(0, 0, 0)', transition };
  };

  return {
    drag,
    handleProps,
    rowStyle,
    isDragging: (pos: number) => drag?.pos === pos,
  };
}
