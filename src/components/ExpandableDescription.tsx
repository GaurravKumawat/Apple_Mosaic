import { useState } from 'react';
import { cn } from '../lib/format';

export function ExpandableDescription({
  text,
  className,
  collapsedLines = 2,
  threshold = 170,
}: {
  text: string;
  className?: string;
  collapsedLines?: number;
  threshold?: number;
}) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const long = text.length > threshold || text.includes('\n');
  return (
    <div className={cn('text-[13.5px] leading-relaxed text-white/65', className)}>
      <p
        className={cn(!open && 'line-clamp-2', 'whitespace-pre-line')}
        style={!open && collapsedLines !== 2 ? { WebkitLineClamp: collapsedLines } : undefined}
      >
        {text}
      </p>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="mt-1.5 text-[11.5px] font-semibold uppercase tracking-[0.1em] text-white/55 transition-colors hover:text-white"
        >
          {open ? 'Less' : 'More'}
        </button>
      )}
    </div>
  );
}
