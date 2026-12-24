import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { Check, ChevronRight } from 'lucide-react';
import { useUIStore, type MenuItem } from '../store/ui';
import { cn } from '../lib/format';

/**
 * Global dark-tinted frosted context menu (used by every three-dot button and
 * right-click target on desktop). Supports one level of submenu flyouts
 * (e.g. Sleep Timer). Strictly flat: no bright glass borders / inner highlights.
 */
export function ContextMenu() {
  const menu = useUIStore((s) => s.menu);
  const closeMenu = useUIStore((s) => s.closeMenu);
  const ref = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [sub, setSub] = useState<{ index: number; left: number; top: number } | null>(null);
  const location = useLocation();

  // Close on navigation.
  useEffect(() => {
    closeMenu();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search]);

  // Reset / re-clamp when a new menu opens.
  useLayoutEffect(() => {
    setSub(null);
    if (!menu || !ref.current) {
      setPos(null);
      return;
    }
    const rect = ref.current.getBoundingClientRect();
    const pad = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let x = menu.x;
    let y = menu.y;
    // Flip to the left / upward when there isn't enough room.
    if (x + rect.width + pad > vw) x = Math.max(pad, menu.x - rect.width);
    if (y + rect.height + pad > vh) y = Math.max(pad, vh - rect.height - pad);
    setPos({ x: Math.max(pad, x), y: Math.max(pad, y) });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const inside = (target: EventTarget | null) => {
      const node = target as Node | null;
      if (!node) return false;
      return !!(ref.current?.contains(node) || subRef.current?.contains(node));
    };
    const onDown = (e: PointerEvent) => {
      if (!inside(e.target)) closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    const onScroll = (e: Event) => {
      if (inside(e.target)) return;
      closeMenu();
    };
    const onResize = () => closeMenu();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [menu, closeMenu]);

  if (!menu) return null;

  const openSub = (index: number, el: HTMLElement) => {
    const item = el.getBoundingClientRect();
    const root = ref.current?.getBoundingClientRect();
    if (!root) return;
    const submenu = menu.items[index]?.submenu;
    if (!submenu?.length) return;
    const width = 212;
    let left = root.right + 6;
    if (left + width > window.innerWidth - 10) left = Math.max(10, root.left - width - 6);
    const estimatedHeight = Math.min(submenu.length, 9) * 36 + 18;
    const top = Math.max(10, Math.min(item.top - 6, window.innerHeight - estimatedHeight - 10));
    setSub((cur) => (cur && cur.index === index && cur.left === left && cur.top === top ? cur : { index, left, top }));
  };

  const renderItem = (item: MenuItem, i: number, nested: boolean) => {
    if (item.separator) return <div key={`sep-${i}`} className="my-1 h-px bg-white/[0.08]" />;
    const hasSub = !nested && !!item.submenu?.length;
    const activeSub = hasSub && sub?.index === i;
    return (
      <button
        key={`${item.label}-${i}`}
        role="menuitem"
        disabled={item.disabled}
        onMouseEnter={(e) => {
          if (nested) return;
          if (hasSub) openSub(i, e.currentTarget);
          else if (sub) setSub(null);
        }}
        onClick={(e) => {
          if (item.disabled) return;
          if (hasSub) {
            if (activeSub) setSub(null);
            else openSub(i, e.currentTarget);
            return;
          }
          closeMenu();
          item.onSelect?.();
        }}
        className={cn(
          'group flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-[7px] text-left text-[13px] font-normal transition-colors duration-100',
          item.danger ? 'text-[#ff6b7f] hover:bg-accent hover:text-white' : 'text-white/90 hover:bg-white/[0.09] hover:text-white',
          activeSub && 'bg-white/[0.09] text-white',
          item.disabled && 'pointer-events-none opacity-40',
        )}
      >
        {item.icon && (
          <span className={cn('shrink-0 text-white/60 transition-colors group-hover:text-white', item.danger && 'text-[#ff6b7f] group-hover:text-white')}>
            {item.icon}
          </span>
        )}
        <span className="flex-1 truncate">{item.label}</span>
        {item.hint && <span className="max-w-[100px] shrink-0 truncate text-[11px] tabular-nums text-white/40">{item.hint}</span>}
        {item.checked && <Check className="h-4 w-4 shrink-0 text-white" strokeWidth={2.4} />}
        {hasSub && <ChevronRight className="h-4 w-4 shrink-0 text-white/40" />}
      </button>
    );
  };

  const submenu = sub ? menu.items[sub.index]?.submenu : null;

  return createPortal(
    <>
      <div
        ref={ref}
        role="menu"
        className="ios-pop scroll-area fixed z-[120] max-h-[calc(100dvh-20px)] min-w-[224px] max-w-[300px] origin-top-left overflow-y-auto overscroll-contain rounded-[12px] p-1.5 animate-menu-in"
        style={{
          left: pos?.x ?? menu.x,
          top: pos?.y ?? menu.y,
          visibility: pos ? 'visible' : 'hidden',
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {menu.items.map((item, i) => renderItem(item, i, false))}
      </div>
      {sub && submenu && (
        <div
          ref={subRef}
          role="menu"
          aria-label={menu.items[sub.index]?.label}
          className="ios-pop scroll-area fixed z-[121] max-h-[calc(100dvh-20px)] w-[212px] origin-top-left overflow-y-auto overscroll-contain rounded-[12px] p-1.5 animate-menu-in"
          style={{ left: sub.left, top: sub.top }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {submenu.map((item, i) => renderItem(item, i, true))}
        </div>
      )}
    </>,
    document.body,
  );
}
