import { cn } from '../lib/format';

/** Apple Music beamed-note glyph. */
export function MusicNote({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={cn('h-5 w-5', className)} aria-hidden="true">
      <path d="M21.6 2.55a1.05 1.05 0 0 0-.84-.2L9.4 4.67a1.1 1.1 0 0 0-.87 1.08v9.03a3.86 3.86 0 0 0-2.2-.5c-2 .2-3.53 1.82-3.36 3.75.17 1.9 1.86 3.3 3.86 3.1 1.98-.2 3.5-1.78 3.36-3.68V9.1l8.94-1.83v6.35a3.86 3.86 0 0 0-2.2-.5c-2 .2-3.53 1.82-3.36 3.75.17 1.9 1.86 3.3 3.86 3.1 1.98-.2 3.5-1.78 3.36-3.68V3.5c0-.38-.2-.73-.53-.95Z" />
    </svg>
  );
}

/** Classic Apple logo glyph (used in the player pill, promo modal, etc.). */
export function AppleGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={cn('h-4 w-4', className)} aria-hidden="true">
      <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
    </svg>
  );
}

export function BrandMark({
  className,
  compact = false,
  height,
}: {
  className?: string;
  compact?: boolean;
  /** Override the wordmark height in pixels (defaults to 23 / 19 compact). */
  height?: number;
}) {
  const h = height ?? (compact ? 19 : 23);
  return (
    <span
      role="img"
      aria-label="Apple Music"
      className={cn('inline-flex select-none items-center text-white', className)}
    >
      <span
        className="brand-wordmark"
        style={{ ['--brand-h' as string]: `${h}px` } as React.CSSProperties}
      />
    </span>
  );
}
