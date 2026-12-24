import type { AlbumCard, ArtistCard, MoodTile as Mood, PlayContext, PlaylistCard, Section, Track } from '../types';
import { Shelf } from './Shelf';
import { MediaCard } from './MediaCard';
import { MoodTile } from './MoodTile';
import { SongGrid } from './SongGrid';
import { cn } from '../lib/format';

export function sectionToPlayContext(section: Section): PlayContext {
  return { type: 'queue', name: section.title || 'Queue' };
}

export function SectionHeader({
  title,
  subtitle,
  className,
  moreTo,
}: {
  title: string;
  subtitle?: string;
  className?: string;
  moreTo?: string;
}) {
  return (
    <div className={cn('mb-2.5 px-0.5', className)}>
      <h2 className="section-title">{title}</h2>
      {subtitle && <p className="mt-0.5 text-[13px] text-white/50">{subtitle}</p>}
      {moreTo && <span className="sr-only">{moreTo}</span>}
    </div>
  );
}

export function SongSection({ section, limit = 8 }: { section: Section; mono?: boolean; limit?: number }) {
  const tracks = (section.items as Track[]).filter((t) => t && t.id);
  if (!tracks.length) return null;
  const list = tracks.slice(0, limit);
  const ctx = sectionToPlayContext(section);
  return (
    <section>
      <SectionHeader title={section.title} subtitle={section.subtitle} />
      <SongGrid tracks={list} context={ctx} />
    </section>
  );
}

interface SectionBlockProps {
  section: Section;
  mono?: boolean;
  /** Hide header (e.g. when the page renders its own). */
  bare?: boolean;
  className?: string;
}

export function SectionBlock({ section, mono, bare, className }: SectionBlockProps) {
  const items = section.items || [];
  if (!items.length) return null;

  if (section.layout === 'songs' || (items.every((i: any) => i && i.kind === 'song') && items.length >= 1)) {
    return <SongSection section={section} mono={mono} />;
  }

  if (section.layout === 'moods') {
    return (
      <Shelf title={section.title} subtitle={section.subtitle} bare={bare} className={className}>
        {(items as Mood[]).map((m) => (
          <MoodTile key={m.name + m.params} mood={m} />
        ))}
      </Shelf>
    );
  }

  if (section.layout === 'circle') {
    return (
      <Shelf title={section.title} subtitle={section.subtitle} bare={bare} className={className}>
        {(items as ArtistCard[]).map((a, i) => (
          <MediaCard key={`${a.id}-${i}`} card={a} eager={i < 4} />
        ))}
      </Shelf>
    );
  }

  return (
    <Shelf title={section.title} subtitle={section.subtitle} bare={bare} className={className}>
      {(items as (AlbumCard | PlaylistCard)[]).map((c, i) => (
        <MediaCard key={`${c.kind}-${c.id}-${i}`} card={c} eager={i < 4} />
      ))}
    </Shelf>
  );
}
