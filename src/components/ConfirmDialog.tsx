import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { useUIStore } from '../store/ui';
import { cn } from '../lib/format';

/** Global confirmation popup for clear/delete/remove actions. */
export function ConfirmDialog() {
  const request = useUIStore((s) => s.confirmDialog);
  const resolveConfirm = useUIStore((s) => s.resolveConfirm);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!request) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        resolveConfirm(false);
      }
    };
    window.addEventListener('keydown', onKey);
    const t = window.setTimeout(() => cancelRef.current?.focus(), 60);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(t);
    };
  }, [request, resolveConfirm]);

  if (!request) return null;
  const destructive = request.destructive ?? true;

  return createPortal(
    <div
      className="fixed inset-0 z-[150] flex items-end justify-center p-3 pb-[calc(var(--safe-bottom)+12px)] sm:items-center sm:p-6 sm:pb-6"
      role="dialog"
      aria-modal="true"
      aria-label={request.title}
    >
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-xl animate-fade-in"
        onClick={() => resolveConfirm(false)}
      />
      <div className="glass-pop relative w-full max-w-[380px] rounded-[18px] p-5 !bg-[#17171a]/95 shadow-[0_24px_80px_rgba(0,0,0,0.65)] animate-scale-in">
        <div className="flex items-start gap-3.5">
          <span
            className={cn(
              'grid h-10 w-10 shrink-0 place-items-center rounded-full',
              destructive ? 'bg-red-500/[0.15] text-[#ff6b7f]' : 'bg-white/[0.08] text-white/80',
            )}
          >
            {destructive ? <Trash2 className="h-[18px] w-[18px]" /> : <AlertTriangle className="h-[18px] w-[18px]" />}
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <h2 className="text-[17px] font-bold tracking-[-0.015em] text-white">{request.title}</h2>
            {request.message && (
              <p className="mt-1.5 text-[13px] leading-relaxed text-white/60">{request.message}</p>
            )}
          </div>
        </div>
        <div className="mt-5 flex items-center gap-2.5">
          <button
            ref={cancelRef}
            type="button"
            onClick={() => resolveConfirm(false)}
            className="h-10 flex-1 rounded-full border border-white/[0.12] bg-white/[0.05] px-4 text-[14px] font-medium text-white/85 transition-colors hover:bg-white/[0.1] hover:text-white active:scale-[0.99]"
          >
            {request.cancelLabel || 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => resolveConfirm(true)}
            className={cn(
              'h-10 flex-1 rounded-full px-4 text-[14px] font-semibold transition-all active:scale-[0.99]',
              destructive ? 'bg-[#ff453a] text-white hover:bg-[#ff5c52]' : 'bg-white text-black hover:bg-white/90',
            )}
          >
            {request.confirmLabel || 'Confirm'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
