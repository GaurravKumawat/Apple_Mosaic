import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, Shuffle } from 'lucide-react';
import type { HeroCard, Track } from '../types';
import { imgUrl } from '../lib/img';
import { cn } from '../lib/format';
import { playAlbum, playPlaylist, playCard } from '../lib/play';
import { openCardMenu } from '../lib/menus';
import { navigateTo } from '../lib/nav';
import { usePlayerStore } from '../store/player';

interface HeroCarouselProps {
  items: HeroCard[];
  className?: string;
  interval?: number;
}

function heroTrack(h: HeroCard): Track {
  return {
    kind: 'song',
    id: h.id,
    title: h.title,
    artists: h.subtitle ? [{ name: h.subtitle }] : [],
    duration: 0,
    thumbnail: h.thumbnail,
  };
}

export function HeroCarousel({ items, className, interval = 8000 }: HeroCarouselProps) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = items.length;
  const touch = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (index >= count) setIndex(0);
  }, [count, index]);

  const go = useCallback(
    (dir: number) => {
      if (count < 2) return;
      setIndex((i) => (i + dir + count) % count);
    },
    [count],
  );

  useEffect(() => {
    if (count < 2 || paused) return;
    const t = window.setInterval(() => setIndex((i) => (i + 1) % count), interval);
    return () => window.clearInterval(t);
  }, [count, paused, interval]);

  if (!count) return null;

  const active = items[Math.min(index, count - 1)];

  const handlePlay = () => {
    if (active.kind === 'song') {
      usePlayerStore.getState().playTrack(heroTrack(active), { type: 'single', name: active.title });
    } else if (active.kind === 'album') {
      void playAlbum(active.id, active.title, false);
    } else if (active.kind === 'playlist') {
      void playPlaylist(active.id, active.title, false);
    } else {
      navigateTo(`/artist/${active.id}`);
    }
  };
  const handleShuffle = () => {
    if (active.kind === 'album') void playAlbum(active.id, active.title, true);
    else if (active.kind === 'playlist') void playPlaylist(active.id, active.title, true);
    else void playCard(heroTrack(active));
  };
  const handleMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const fakeCard =
      active.kind === 'album'
        ? { kind: 'album' as const, id: active.id, title: active.title, artists: active.subtitle ? [{ name: active.subtitle }] : [], thumbnail: active.thumbnail }
        : active.kind === 'playlist'
          ? { kind: 'playlist' as const, id: active.id, title: active.title, author: active.subtitle, thumbnail: active.thumbnail }
          : { kind: 'artist' as const, id: active.id, name: active.title, thumbnail: active.thumbnail };
    openCardMenu(e, fakeCard, { onPlay: handlePlay, onShuffle: handleShuffle });
  };

  return (
    <div
      className={cn(
        'group/hero relative isolate h-[340px] overflow-hidden rounded-[10px] bg-[#2c2c2e] sm:h-[400px] lg:h-[430px]',
        className,
      )}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={(e) => {
        touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        setPaused(true);
      }}
      onTouchEnd={(e) => {
        const t = touch.current;
        touch.current = null;
        setPaused(false);
        if (!t) return;
        const dx = e.changedTouches[0].clientX - t.x;
        const dy = e.changedTouches[0].clientY - t.y;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) go(dx < 0 ? 1 : -1);
      }}
    >
      {items.map((hero, i) => (
        <div
          key={`${hero.kind}-${hero.id}-${i}`}
          aria-hidden={i !== index}
          className={cn(
            'absolute inset-0 transition-opacity duration-700 ease-out',
            i === index ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
          )}
        >
          <img
            src={imgUrl(hero.image || hero.thumbnail)}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 h-full w-full scale-[1.02] object-cover"
            draggable={false}
            loading={i < 2 ? 'eager' : 'lazy'}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-r from-black/55 via-black/10 to-transparent" />

          <div className="relative flex h-full items-end">
            <div className="w-full px-6 pb-14 sm:px-9 sm:pb-16 lg:px-12">
              <span className="ios-glass inline-flex items-center rounded-full px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-white/85">
                {hero.eyebrow || 'FEATURED'}
              </span>
              <h1 className="text-shadow-soft mt-2 line-clamp-2 max-w-[820px] text-[27px] font-bold leading-[1.08] tracking-[-0.025em] text-white sm:text-[34px] lg:text-[40px]">
                {hero.title}
              </h1>
              <p className="text-shadow-soft mt-1.5 line-clamp-1 text-[15px] text-white/85 sm:text-[17px]">{hero.subtitle}</p>
              {hero.description && (
                <p className="text-shadow-soft mt-1.5 hidden max-w-[560px] line-clamp-2 text-[13.5px] leading-relaxed text-white/65 sm:block">
                  {hero.description}
                </p>
              )}
              <div className="mt-4 flex items-center gap-2">
                <button type="button" onClick={handlePlay} className="btn-primary !bg-white/90 shadow-[0_6px_22px_rgba(0,0,0,0.35)] backdrop-blur-xl hover:!bg-white">
                  <Play className="h-[13px] w-[13px] fill-current" />
                  Play
                </button>
                <button
                  type="button"
                  onClick={handleShuffle}
                  aria-label="Shuffle"
                  className="ios-glass grid h-8 w-8 place-items-center rounded-full text-white transition-all duration-150 hover:text-white active:scale-90"
                >
                  <Shuffle className="h-[14px] w-[14px]" />
                </button>
                <button
                  type="button"
                  onClick={handleMenu}
                  aria-label="More options"
                  className="ios-glass grid h-8 w-8 place-items-center rounded-full text-white transition-all duration-150 hover:text-white active:scale-90"
                >
                  <span className="flex gap-[3px]">
                    <i className="h-[3px] w-[3px] rounded-full bg-current" />
                    <i className="h-[3px] w-[3px] rounded-full bg-current" />
                    <i className="h-[3px] w-[3px] rounded-full bg-current" />
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ))}

      {count > 1 && (
        <>
          <button
            type="button"
            aria-label="Previous featured"
            onClick={() => go(-1)}
            className="ios-glass absolute left-3 top-1/2 z-10 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-white/90 opacity-0 transition-all duration-150 hover:text-white group-hover/hero:opacity-100 active:scale-90 max-md:hidden"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            aria-label="Next featured"
            onClick={() => go(1)}
            className="ios-glass absolute right-3 top-1/2 z-10 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-white/90 opacity-0 transition-all duration-150 hover:text-white group-hover/hero:opacity-100 active:scale-90 max-md:hidden"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
          <div className="ios-glass absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-[7px] rounded-full px-2.5 py-1.5">
            {items.map((h, i) => (
              <button
                key={`${h.id}-dot-${i}`}
                type="button"
                aria-label={`Go to featured ${i + 1}`}
                onClick={() => setIndex(i)}
                className={cn(
                  'h-[6px] w-[6px] rounded-full transition-colors duration-300',
                  i === index ? 'bg-white' : 'bg-white/40 hover:bg-white/65',
                )}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
