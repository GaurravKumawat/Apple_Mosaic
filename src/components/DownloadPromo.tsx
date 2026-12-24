import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import { BrandMark } from './Logo';
import { api } from '../lib/api';
import { usePlayerStore } from '../store/player';
import type { Track } from '../types';

/** Remembered across visits — the sheet is shown only once per browser. */
const PROMO_KEY = 'am-download-promo-v2';
/** Wait a little before interrupting the user with the announcement. */
const PROMO_DELAY_MS = 10_000;

function markSeen() {
  try {
    window.localStorage.setItem(PROMO_KEY, '1');
  } catch {
    /* storage unavailable — the sheet will simply show again next visit */
  }
}

/**
 * One-time "Download feature is now available" announcement, modelled on the
 * Apple Music promo sheet (collage hero, centred wordmark, bold headline and
 * blue Start Listening button), built around public/downloadpopup.png.
 *
 * - Appears 10 seconds after the site opens.
 * - Shown only once per browser (marked as seen as soon as it appears).
 * - Close (X / Esc / backdrop) dismisses it; Start Listening closes it, takes
 *   you to Home and begins playing if nothing is queued yet.
 */
export function DownloadPromo() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (window.localStorage.getItem(PROMO_KEY)) return;
    } catch {
      return;
    }
    const timer = window.setTimeout(() => {
      markSeen();
      setOpen(true);
    }, PROMO_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const dismiss = () => {
    markSeen();
    setOpen(false);
  };

  const startListening = () => {
    markSeen();
    setOpen(false);
    navigate('/');

    const player = usePlayerStore.getState();
    if (player.queue.length) {
      if (!player.isPlaying) player.toggle();
      return;
    }

    // Nothing queued yet — kick things off with today's trending songs.
    void api
      .home()
      .then((data) => {
        const st = usePlayerStore.getState();
        if (st.queue.length) return;
        const section = data.sections.find((s) => s.items?.some((i) => i && i.kind === 'song'));
        const tracks = (section?.items || []).filter((i): i is Track => !!i && i.kind === 'song' && !!i.id);
        if (tracks.length) {
          st.playQueue(tracks.slice(0, 25), 0, { type: 'queue', name: section?.title || 'Home' });
        }
      })
      .catch(() => {
        /* stay on Home quietly if the feed is unavailable */
      });
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        markSeen();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[118] flex items-center justify-center p-3 sm:p-5">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-md animate-fade-in" onClick={dismiss} />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="download-promo-title"
        className="promo-enter scroll-area relative max-h-[calc(100dvh-24px)] w-full max-w-[858px] overflow-y-auto rounded-[14px] bg-[#1d1d1f] text-center shadow-[0_32px_90px_rgba(0,0,0,0.7)] ring-1 ring-white/[0.08]"
      >
        {/* Collage hero — top section of public/downloadpopup.png */}
        <div className="relative aspect-[858/444] w-full overflow-hidden">
          <img
            src="/downloadpopup.png"
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none absolute left-0 top-0 w-full max-w-none select-none"
          />
          <button
            type="button"
            aria-label="Close"
            onClick={dismiss}
            className="absolute left-[25px] top-[28px] grid h-[42px] w-[42px] place-items-center rounded-full bg-[#3a3a3c]/95 text-white/80 transition-all duration-150 hover:bg-[#4a4a4d] hover:text-white active:scale-95 max-sm:left-[14px] max-sm:top-[14px] max-sm:h-[36px] max-sm:w-[36px]"
          >
            <X className="h-[19px] w-[19px] max-sm:h-[17px] max-sm:w-[17px]" strokeWidth={2} />
          </button>
        </div>

        <div className="px-5 pb-9 pt-[19px] sm:px-8 sm:pb-[46px] sm:pt-[20px]">
          <div className="flex justify-center">
            <BrandMark height={17} />
          </div>
          <h2
            id="download-promo-title"
            className="mx-auto mt-[17px] max-w-[680px] text-[27px] font-bold leading-[1.08] tracking-[-0.022em] text-[#f5f5f7] sm:text-[35px] lg:text-[40px]"
          >
            Download Feature is now available
          </h2>
          <p className="mx-auto mt-[18px] max-w-[640px] text-[14.5px] font-semibold leading-snug tracking-[-0.005em] text-[#f5f5f7]/95 sm:mt-[22px] sm:text-[19px]">
            Save songs for offline listening and download full-quality tracks to your device.
          </p>
          <p className="mx-auto mt-[12px] max-w-[600px] text-[12px] leading-relaxed text-[#86868b] sm:mt-[16px] sm:text-[14px]">
            Tap ••• on any song to save it for offline listening or download the .m4a file — works with or without internet.
          </p>
          <button
            type="button"
            onClick={startListening}
            className="mt-[18px] inline-flex h-[44px] w-full max-w-[301px] items-center justify-center rounded-[8px] bg-[#0091ff] px-6 text-[15.5px] font-semibold text-white transition-all duration-150 hover:bg-[#1a9dff] active:scale-[0.98] sm:mt-[13px] sm:h-[40px] sm:text-[16px]"
          >
            Start Listening
          </button>
        </div>
      </div>
    </div>
  );
}
