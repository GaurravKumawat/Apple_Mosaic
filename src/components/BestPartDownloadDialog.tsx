import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Scissors } from 'lucide-react';
import { formatTime, cn } from '../lib/format';
import { useBestPartStore } from '../store/bestPart';
import { useUIStore, type BestPartDownloadPrompt } from '../store/ui';

/**
 * Popup shown before a single or bulk download whenever at least one selected
 * track has a saved Best Part. The "Incl. best part songs" toggle (on by
 * default) adds the trimmed Best Part .m4a files alongside the full songs in
 * the ZIP; turning it off downloads the normal full songs only.
 */
export function BestPartDownloadDialog() {
  const prompt = useUIStore((s) => s.downloadPrompt);
  if (!prompt) return null;
  return createPortal(<BestPartDownloadPromptDialog key={prompt.id} prompt={prompt} />, document.body);
}

function BestPartDownloadPromptDialog({ prompt }: { prompt: BestPartDownloadPrompt }) {
  const resolve = useUIStore((s) => s.resolveBestPartDownload);
  const [include, setInclude] = useState(true);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const parts = useBestPartStore((s) => s.parts);

  const single = prompt.trackCount <= 1 && prompt.bestPartTracks.length === 1;
  const onlyTrack = prompt.bestPartTracks[0];
  const onlyBestPart = single ? parts[onlyTrack.id] : null;
  const count = prompt.bestPartTracks.length;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      resolve({ confirmed: false, includeBestParts: false });
    };
    window.addEventListener('keydown', onKey);
    const timer = window.setTimeout(() => confirmRef.current?.focus(), 80);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(timer);
    };
  }, [resolve]);

  const cancel = () => resolve({ confirmed: false, includeBestParts: false });
  const confirm = () => resolve({ confirmed: true, includeBestParts: include });

  const title = single ? 'Include the Best Part?' : 'Include Best Parts?';
  const message = single
    ? `“${onlyTrack.title}” has a saved Best Part${onlyBestPart ? ` (${formatTime(onlyBestPart.start)}–${formatTime(onlyBestPart.end)})` : ''}.`
    : `${count} of ${prompt.trackCount} selected songs ${count === 1 ? 'has' : 'have'} a saved Best Part.`;
  const detail = single
    ? include
      ? 'Downloads a ZIP with the full song and its trimmed Best Part .m4a.'
      : 'Downloads only the full song as a single .m4a file.'
    : include
      ? 'Each Best Part is added to the ZIP as an extra trimmed .m4a alongside its full song.'
      : 'Only the full songs are included in the ZIP.';
  const confirmLabel = single ? (include ? 'Download ZIP' : 'Download .m4a') : include ? 'Download ZIP' : 'Download';

  return (
    <div
      className="fixed inset-0 z-[150] flex items-end justify-center p-3 pb-[calc(var(--safe-bottom)+12px)] sm:items-center sm:p-6 sm:pb-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bp-download-title"
    >
      <div className="absolute inset-0 bg-black/70 backdrop-blur-xl animate-fade-in" onClick={cancel} aria-hidden="true" />
      <div className="glass-pop relative w-full max-w-[400px] rounded-[20px] !bg-[#17171a]/95 p-5 shadow-[0_24px_80px_rgba(0,0,0,0.65)] animate-scale-in">
        <div className="flex items-start gap-3.5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/85">
            <Scissors className="h-[18px] w-[18px]" strokeWidth={1.9} />
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <h2 id="bp-download-title" className="text-[17px] font-bold tracking-[-0.015em] text-white">
              {title}
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-white/60">{message}</p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={include}
          aria-label="Incl. best part songs"
          onClick={() => setInclude((v) => !v)}
          className="mt-4 flex w-full items-center gap-3 rounded-[14px] bg-white/[0.06] px-3.5 py-3 text-left transition-colors hover:bg-white/[0.09] active:bg-white/[0.11]"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[14.5px] font-semibold leading-snug text-white">Incl. best part songs</span>
            <span className="mt-0.5 block text-[12.5px] leading-snug text-white/55">{detail}</span>
          </span>
          <span
            aria-hidden="true"
            className={cn(
              'relative h-[28px] w-[48px] shrink-0 rounded-full transition-colors duration-200',
              include ? 'bg-[#30d158]' : 'bg-white/20',
            )}
          >
            <span
              className={cn(
                'absolute top-[2px] h-[24px] w-[24px] rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.35)] transition-transform duration-200',
                include ? 'translate-x-[22px]' : 'translate-x-[2px]',
              )}
            />
          </span>
        </button>

        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={cancel}
            className="h-10 flex-1 rounded-full border border-white/[0.12] bg-white/[0.05] px-4 text-[14px] font-medium text-white/85 transition-colors hover:bg-white/[0.1] hover:text-white active:scale-[0.99]"
          >
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={confirm}
            className="h-10 flex-1 rounded-full bg-white px-4 text-[14px] font-semibold text-black transition-all hover:bg-white/90 active:scale-[0.99]"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
