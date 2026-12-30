import { useEffect, useState } from 'react';
import { CheckCheck, Download, Loader2, X } from 'lucide-react';
import { startBulkDownload, type BulkProgress } from '../lib/bulkDownload';
import { toast, useUIStore } from '../store/ui';
import { useBestPartStore } from '../store/bestPart';
import type { TrackSelection } from '../hooks/useTrackSelection';

/**
 * Floating action pill shown while selecting songs in a library list.
 * Triggers a single ZIP download of tagged .m4a files (cover art + lyrics embedded).
 */
export function SelectionBar({ selection, label = 'Apple Music' }: { selection: TrackSelection; label?: string }) {
  const { active, selectedTracks, count, allSelected, submitting, setSubmitting, selectAll, finish } = selection;
  const [progress, setProgress] = useState<BulkProgress | null>(null);
  const [pacingEnd, setPacingEnd] = useState(0);
  const [pacingLeft, setPacingLeft] = useState(0);

  useEffect(() => {
    if (!pacingEnd) return;
    const tick = () => setPacingLeft(Math.max(0, pacingEnd - Date.now()));
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [pacingEnd]);

  if (!active) return null;

  const submit = () => {
    if (!count || submitting) return;
    setSubmitting(true);
    setProgress({ phase: 'preparing', done: 0, total: count, index: 1 });
    setPacingEnd(0);
    void (async () => {
      try {
        // If any selected track has a saved Best Part, let the listener choose
        // whether the trimmed Best Parts should be included in the ZIP.
        const savedParts = useBestPartStore.getState().parts;
        const withBestPart = selectedTracks.filter((t) => !!savedParts[t.id]);
        let includeBestParts = false;
        if (withBestPart.length) {
          const choice = await useUIStore.getState().askBestPartDownload({
            trackCount: selectedTracks.length,
            bestPartTracks: withBestPart,
          });
          if (!choice.confirmed) {
            setSubmitting(false);
            setProgress(null);
            return;
          }
          includeBestParts = choice.includeBestParts;
        }
        const ok = await startBulkDownload(selectedTracks, label, {
          includeBestParts,
          onProgress: (p) => {
            setProgress(p);
            if (p.phase === 'pacing' && p.waitMs) {
              setPacingEnd(Date.now() + p.waitMs);
              setPacingLeft(p.waitMs);
            } else {
              setPacingEnd(0);
            }
          },
        });
        if (!ok) {
          setSubmitting(false);
          setProgress(null);
          setPacingEnd(0);
          return;
        }
        setPacingEnd(0);
        // The browser download manager takes over from here; leave selection mode shortly after.
        window.setTimeout(() => finish(), 1500);
      } catch (err) {
        setSubmitting(false);
        setProgress(null);
        setPacingEnd(0);
        const message = err instanceof Error ? err.message : '';
        toast(message ? `Couldn't start bulk download — ${message}` : `Couldn't start bulk download`, 'alert');
      }
    })();
  };

  let buttonLabel = `Download .m4a${count ? ` (${count})` : ''}`;
  if (submitting) {
    if (progress?.phase === 'pacing' && pacingLeft > 0) {
      const secs = Math.max(0, Math.ceil(pacingLeft / 1000));
      buttonLabel = `Next in ${secs}s · ${Math.min(progress.index, progress.total)}/${progress.total}`;
    } else if (progress?.phase === 'zipping') {
      buttonLabel = 'Starting ZIP…';
    } else if (progress?.phase === 'preparing') {
      buttonLabel = `Preparing ${Math.min(progress.index, progress.total)}/${progress.total}…`;
    } else {
      buttonLabel = 'Preparing…';
    }
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--safe-bottom)+84px)] z-[60] flex justify-center px-3 lg:bottom-[96px]">
      <div
        role="toolbar"
        aria-label="Bulk download actions"
        className="ios-glass pointer-events-auto flex max-w-full items-center gap-1 rounded-full px-2 py-2 shadow-[0_18px_50px_rgba(0,0,0,0.55)] sm:gap-1.5 sm:px-2.5"
      >
        <button
          type="button"
          aria-label="Exit selection"
          onClick={finish}
          disabled={submitting}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/70 transition-colors hover:bg-white/[0.1] hover:text-white active:scale-90 disabled:pointer-events-none disabled:opacity-40"
        >
          <X className="h-[18px] w-[18px]" />
        </button>
        <span className="whitespace-nowrap px-1 text-[13px] font-medium text-white/85 sm:text-[14px]">
          <span className="tabular-nums">{count}</span> selected
        </span>
        <span className="h-5 w-px bg-white/[0.14]" />
        <button
          type="button"
          onClick={selectAll}
          disabled={submitting}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium text-white/80 transition-colors hover:bg-white/[0.1] hover:text-white active:scale-95 disabled:pointer-events-none disabled:opacity-40 sm:px-3"
        >
          <CheckCheck className="h-[15px] w-[15px]" />
          <span className="hidden sm:inline">{allSelected ? 'Deselect All' : 'Select All'}</span>
          <span className="sm:hidden">{allSelected ? 'None' : 'All'}</span>
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={count === 0 || submitting}
          title="Downloads tagged .m4a files (cover art + lyrics embedded) as a ZIP"
          className="btn-primary h-9 shrink-0 gap-1.5 whitespace-nowrap px-3.5 text-[13px] disabled:pointer-events-none disabled:opacity-40 sm:px-4 sm:text-[13.5px]"
        >
          {submitting ? <Loader2 className="h-[15px] w-[15px] animate-spin" /> : <Download className="h-[15px] w-[15px]" />}
          <span className="tabular-nums">{buttonLabel}</span>
        </button>
      </div>
    </div>
  );
}
