import { Play } from 'lucide-react';
import type { HeroCard, Track } from '../types';
import { imgUrl } from '../lib/img';
import { navigateTo } from '../lib/nav';
import { usePlayerStore } from '../store/player';

function openHero(hero: HeroCard) {
  if (hero.kind === 'album') navigateTo(`/album/${hero.id}`);
  else if (hero.kind === 'playlist') navigateTo(`/playlist/${hero.id}`);
  else if (hero.kind === 'artist') navigateTo(`/artist/${hero.id}`);
  else {
    const track: Track = {
      kind: 'song',
      id: hero.id,
      title: hero.title,
      artists: hero.subtitle ? [{ name: hero.subtitle }] : [],
      duration: 0,
      thumbnail: hero.thumbnail,
    };
    usePlayerStore.getState().playTrack(track, { type: 'single', name: hero.title });
  }
}

/** Apple Music "New" page editorial row: text above a wide image tile. */
export function EditorialRow({ items }: { items: HeroCard[] }) {
  const list = items.slice(0, 6);
  if (!list.length) return null;

  return (
    <div className="no-scrollbar -mx-1 flex snap-x snap-mandatory gap-5 overflow-x-auto px-1 pb-1">
      {list.map((hero) => (
        <button
          key={`${hero.kind}-${hero.id}`}
          type="button"
          onClick={() => openHero(hero)}
          className="group w-[82%] shrink-0 snap-start text-left sm:w-[calc((100%-40px)/2.4)] lg:w-[calc((100%-40px)/3)]"
        >
          <p className="truncate text-[11px] font-semibold uppercase tracking-[0.06em] text-secondary">
            {hero.eyebrow || 'FEATURED'}
          </p>
          <p className="mt-1 line-clamp-2 text-[17px] font-semibold leading-snug tracking-[-0.01em] text-white">{hero.title}</p>
          <p className="mt-0.5 truncate text-[15px] text-secondary">{hero.subtitle}</p>

          <div className="relative mt-2.5 aspect-[16/9] w-full overflow-hidden rounded-[10px] bg-[#2c2c2e]">
            <img
              src={imgUrl(hero.image || hero.thumbnail)}
              alt=""
              loading="lazy"
              draggable={false}
              className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.025]"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
            {hero.description && (
              <p className="absolute bottom-3 left-3 right-16 line-clamp-2 text-[12.5px] font-semibold leading-snug text-white drop-shadow">
                {hero.description}
              </p>
            )}
            <span className="absolute bottom-2.5 right-2.5 h-[52px] w-[52px] overflow-hidden rounded-[4px] shadow-[0_6px_18px_rgba(0,0,0,0.45)] ring-1 ring-white/25">
              <img src={imgUrl(hero.thumbnail)} alt="" loading="lazy" className="h-full w-full object-cover" />
            </span>
            <span className="absolute inset-0 grid place-items-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
              <span className="ios-glass grid h-11 w-11 place-items-center rounded-full text-white shadow-[0_8px_28px_rgba(0,0,0,0.4)]">
                <Play className="ml-[1px] h-[16px] w-[16px] fill-current" />
              </span>
            </span>
          </div>
        </button>
      ))}
    </div>
  );
}
