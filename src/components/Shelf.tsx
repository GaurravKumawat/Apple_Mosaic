import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '../lib/format';

interface ShelfProps {
  title: string;
  subtitle?: string;
  moreTo?: string;
  children: React.ReactNode;
  className?: string;
  /** Hide the title row (used when a parent renders its own header). */
  bare?: boolean;
}

/** Apple Music horizontal shelf with paging arrows. */
export function Shelf({ title, subtitle, moreTo, children, className, bare = false }: ShelfProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 8);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  }, []);

  useEffect(() => {
    update();
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [update, children]);

  const scrollBy = (dir: number) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(320, el.clientWidth * 0.8), behavior: 'smooth' });
  };

  return (
    <section className={cn('group/shelf relative', className)}>
      {!bare && (
        <div className="mb-2.5 px-0.5">
          <div className="flex items-center gap-1">
            <h2 className="section-title truncate">{title}</h2>
            {moreTo && (
              <Link to={moreTo} aria-label={`Show all ${title}`} className="mt-0.5 text-white/45 transition-colors hover:text-white">
                <ChevronRight className="h-[19px] w-[19px]" strokeWidth={2.4} />
              </Link>
            )}
          </div>
          {subtitle && <p className="mt-0.5 truncate text-[13px] text-white/50">{subtitle}</p>}
        </div>
      )}

      <div className="relative">
        <div ref={ref} onScroll={update} className="no-scrollbar -mx-1 flex gap-5 overflow-x-auto scroll-smooth px-1 pb-1">
          {children}
        </div>

        <button
          type="button"
          aria-label="Scroll left"
          disabled={!canLeft}
          onClick={() => scrollBy(-1)}
          className={cn(
            'ios-glass absolute left-1 top-[calc(50%-34px)] z-10 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-white/90 transition-opacity duration-150 hover:text-white active:scale-90',
            canLeft ? 'opacity-0 group-hover/shelf:opacity-100' : 'pointer-events-none opacity-0',
          )}
        >
          <ChevronLeft className="h-[18px] w-[18px]" />
        </button>
        <button
          type="button"
          aria-label="Scroll right"
          disabled={!canRight}
          onClick={() => scrollBy(1)}
          className={cn(
            'ios-glass absolute right-1 top-[calc(50%-34px)] z-10 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-white/90 transition-opacity duration-150 hover:text-white active:scale-90',
            canRight ? 'opacity-0 group-hover/shelf:opacity-100' : 'pointer-events-none opacity-0',
          )}
        >
          <ChevronRight className="h-[18px] w-[18px]" />
        </button>
      </div>
    </section>
  );
}
