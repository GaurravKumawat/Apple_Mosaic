import type { MoodTile as Mood } from '../types';
import { cn, hashHue } from '../lib/format';
import { navigateTo } from '../lib/nav';

export function moodGradient(mood: Mood): string {
  if (mood.color) {
    const c = mood.color;
    return `linear-gradient(160deg, ${c} 0%, color-mix(in srgb, ${c} 60%, #111113) 100%)`;
  }
  const h = hashHue(mood.name);
  return `linear-gradient(160deg, hsl(${h} 46% 42%) 0%, hsl(${(h + 30) % 360} 40% 22%) 100%)`;
}

export function MoodTile({ mood, className, mono }: { mood: Mood; className?: string; mono?: boolean }) {
  const open = () => navigateTo(`/mood?params=${encodeURIComponent(mood.params)}&name=${encodeURIComponent(mood.name)}`);
  return (
    <button
      type="button"
      onClick={open}
      className={cn(
        'group relative aspect-square w-[158px] shrink-0 snap-start overflow-hidden rounded-[8px] p-3 text-left ring-1 ring-inset ring-white/[0.08] transition-transform duration-200 active:scale-[0.98] sm:w-[172px]',
        className,
      )}
      style={{ background: mono ? 'linear-gradient(160deg, #3a3a3c 0%, #1c1c1e 100%)' : moodGradient(mood) }}
    >
      <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-white/[0.14]" />
      <span className="absolute bottom-2.5 left-3 right-3 text-[16px] font-bold leading-tight tracking-[-0.01em] text-white drop-shadow-[0_1px_8px_rgba(0,0,0,0.35)]">
        {mood.name}
      </span>
    </button>
  );
}
