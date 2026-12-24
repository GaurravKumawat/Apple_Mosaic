import { createPortal } from 'react-dom';
import { AlertCircle, Check, Heart, Info, ListPlus, Plus } from 'lucide-react';
import { useUIStore, type ToastItem } from '../store/ui';
import { cn } from '../lib/format';

const icons: Record<NonNullable<ToastItem['icon']>, React.ReactNode> = {
  heart: <Heart className="h-4 w-4 fill-accent text-accent" />,
  plus: <Plus className="h-4 w-4 text-accent-soft" />,
  check: <Check className="h-4 w-4 text-emerald-400" />,
  info: <Info className="h-4 w-4 text-white/70" />,
  alert: <AlertCircle className="h-4 w-4 text-amber-400" />,
  queue: <ListPlus className="h-4 w-4 text-accent-soft" />,
};

export function Toasts() {
  const toasts = useUIStore((s) => s.toasts);
  if (!toasts.length) return null;
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-[168px] z-[130] flex flex-col items-center gap-2 px-4 lg:bottom-[112px]">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            'ios-pop pointer-events-auto flex max-w-[92vw] items-center gap-2.5 rounded-full px-4 py-2.5 text-[13.5px] font-medium text-white transition-all duration-300 ease-apple-out',
            t.leaving ? 'translate-y-2 scale-95 opacity-0' : 'animate-fade-up',
          )}
        >
          {t.icon && <span className="shrink-0">{icons[t.icon]}</span>}
          <span className="truncate">{t.message}</span>
        </div>
      ))}
    </div>,
    document.body,
  );
}
