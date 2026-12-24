import { Link } from 'react-router-dom';
import { WifiOff } from 'lucide-react';
import { cn } from '../lib/format';
import { useOfflineStore } from '../store/offline';

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={cn('skeleton rounded-md', className)} style={style} />;
}

export function ShelfSkeleton({ cards = 6, circle = false }: { cards?: number; circle?: boolean }) {
  return (
    <div className="space-y-3">
      <Skeleton className="h-[24px] w-44" />
      <div className="flex gap-5 overflow-hidden">
        {Array.from({ length: cards }).map((_, i) => (
          <div key={i} className="w-[168px] shrink-0 space-y-2.5 sm:w-[188px]">
            <Skeleton className={cn('w-full', circle ? 'aspect-square rounded-full' : 'aspect-square rounded-[6px]')} />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function SongsSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      <Skeleton className="h-[24px] w-52" />
      <div className="grid grid-cols-1 gap-x-8 gap-y-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex h-16 items-center gap-3">
            <Skeleton className="h-12 w-12 rounded-[4px]" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3.5 w-2/5" />
              <Skeleton className="h-3 w-1/4" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function HeroSkeleton() {
  return (
    <div className="space-y-2.5">
      <Skeleton className="h-3 w-28" />
      <Skeleton className="h-4 w-56" />
      <div className="flex gap-5 overflow-hidden">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="aspect-[16/9] w-[82%] shrink-0 rounded-[8px] sm:w-[42%] lg:w-[calc((100%-40px)/3)]" />
        ))}
      </div>
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-10 px-4 pb-16 pt-4 sm:px-8 lg:pt-6">
      <Skeleton className="h-[36px] w-32" />
      <HeroSkeleton />
      <SongsSkeleton />
      <ShelfSkeleton cards={7} />
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const online = useOfflineStore((s) => s.online);
  if (!online) {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-6 text-center">
        <div className="grid h-14 w-14 place-items-center rounded-full bg-amber-400/15 text-amber-200">
          <WifiOff className="h-6 w-6" />
        </div>
        <div className="max-w-sm space-y-1.5">
          <h2 className="text-lg font-semibold text-white">You’re offline</h2>
          <p className="text-sm leading-relaxed text-secondary">
            Fresh recommendations need an internet connection. Your downloaded music, playlists and Liked Songs are still available.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Link to="/library/downloads" className="btn-primary">
            Open Downloads
          </Link>
          {onRetry && (
            <button onClick={onRetry} className="btn-ghost">
              Try Again
            </button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="grid h-14 w-14 place-items-center rounded-full bg-white/[0.06] text-2xl">⚠️</div>
      <div className="max-w-sm space-y-1.5">
        <h2 className="text-lg font-semibold text-white">Something went wrong</h2>
        <p className="text-sm text-secondary">{message}</p>
      </div>
      {onRetry && (
        <button onClick={onRetry} className="btn-ghost">
          Try Again
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  subtitle,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-[38vh] flex-col items-center justify-center gap-4 px-6 text-center">
      {icon && <div className="grid h-16 w-16 place-items-center rounded-full bg-white/[0.06] text-white/50">{icon}</div>}
      <div className="max-w-md space-y-1.5">
        <h2 className="text-xl font-semibold text-white">{title}</h2>
        {subtitle && <p className="text-sm leading-relaxed text-secondary">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
