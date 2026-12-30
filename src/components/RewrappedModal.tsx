import { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Clock3, Flame, ListMusic, Play, RotateCcw, ShieldCheck, Sparkles, Trophy, X } from 'lucide-react';
import type { Track } from '../types';
import { useStatsStore, getRewrappedSummary } from '../store/stats';
import { useUIStore, confirmAction, toast } from '../store/ui';
import { usePlayerStore } from '../store/player';
import { artistNames, formatTime } from '../lib/format';

function listeningTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** Local-only listening recap: minutes, streak, top artists and Best Parts. */
export function RewrappedModal() {
  const open = useUIStore((s) => s.rewrappedOpen);
  const setOpen = useUIStore((s) => s.setRewrappedOpen);
  const statsVersion = useStatsStore((s) => s.totalSeconds + Object.keys(s.tracks).length + Object.keys(s.bestParts).length + s.longestQueue);
  const summary = useMemo(() => getRewrappedSummary(), [statsVersion]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (useUIStore.getState().confirmDialog) return;
      setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const topArtistSeconds = summary.topArtists[0]?.seconds || 0;
  const reset = async () => {
    const ok = await confirmAction({
      title: 'Reset Mosaic Rewrapped?',
      message: 'This clears your local listening stats, top artists and most-replayed Best Parts on this device. It can’t be undone.',
      confirmLabel: 'Reset stats',
      destructive: true,
    });
    if (!ok) return;
    useStatsStore.getState().resetStats();
    toast('Mosaic Rewrapped stats reset', 'check');
  };

  const playBestPart = (track: Track, start: number, end: number) => {
    usePlayerStore.getState().playBestPart(track, { start, end });
    setOpen(false);
  };

  return createPortal(
    <div className="fixed inset-0 z-[125] flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Mosaic Rewrapped">
      <div className="absolute inset-0 bg-black/65 backdrop-blur-xl animate-fade-in" onClick={() => setOpen(false)} />
      <div className="glass-pop relative flex max-h-[92dvh] w-full max-w-[700px] flex-col overflow-hidden rounded-t-[22px] !bg-[#141416]/95 pb-[var(--safe-bottom)] animate-fade-in sm:rounded-[22px] sm:pb-0 sm:animate-scale-in">
        <div className="relative shrink-0 overflow-hidden px-5 pb-5 pt-5 sm:px-7 sm:pb-6 sm:pt-6">
          <div className="pointer-events-none absolute inset-0 opacity-80" style={{ background: 'radial-gradient(120% 120% at 0% 0%, rgba(250,45,72,0.35), transparent 58%), radial-gradient(100% 100% at 100% 0%, rgba(191,90,242,0.28), transparent 60%)' }} />
          <div className="relative flex items-start justify-between gap-4">
            <div>
              <p className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-white/55">
                <Sparkles className="h-[14px] w-[14px]" /> Mosaic Rewrapped
              </p>
              <h2 className="mt-1.5 text-[25px] font-bold leading-tight tracking-[-0.025em] text-white sm:text-[30px]">
                Your listening, always ready.
              </h2>
              <p className="mt-1.5 inline-flex items-center gap-1.5 text-[12.5px] text-white/55">
                <ShieldCheck className="h-[14px] w-[14px] text-emerald-300/90" /> Local only · nothing leaves this device
              </p>
            </div>
            <button
              type="button"
              aria-label="Close Mosaic Rewrapped"
              onClick={() => setOpen(false)}
              className="ios-glass grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/75 transition-all hover:text-white active:scale-90"
            >
              <X className="h-[16px] w-[16px]" />
            </button>
          </div>

          <div className="relative mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <HeroStat icon={<Clock3 className="h-[16px] w-[16px]" />} label="Listened" value={listeningTime(summary.totalSeconds)} />
            <HeroStat icon={<Play className="h-[16px] w-[16px]" />} label="Song plays" value={String(summary.totalPlays)} />
            <HeroStat icon={<Flame className="h-[16px] w-[16px]" />} label="Streak" value={`${summary.currentStreak} ${summary.currentStreak === 1 ? 'day' : 'days'}`} hint={`Best ${summary.longestStreak}`} />
            <HeroStat icon={<ListMusic className="h-[16px] w-[16px]" />} label="Longest queue" value={String(summary.longestQueue)} hint={`${summary.activeDays} active ${summary.activeDays === 1 ? 'day' : 'days'}`} />
          </div>
        </div>

        <div className="scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 pt-4 sm:px-7">
          <div className="grid gap-4 sm:grid-cols-2">
            <section className="rounded-[16px] border border-white/[0.08] bg-white/[0.045] p-4">
              <h3 className="flex items-center gap-2 text-[14px] font-semibold text-white">
                <Trophy className="h-[16px] w-[16px] text-amber-300" /> Top artists
              </h3>
              {summary.topArtists.length ? (
                <div className="mt-3 space-y-3">
                  {summary.topArtists.map((a, i) => (
                    <div key={a.name}>
                      <div className="flex items-baseline justify-between gap-3 text-[13px]">
                        <span className="min-w-0 truncate font-medium text-white">
                          <span className="mr-1.5 text-white/35">{i + 1}</span>{a.name}
                        </span>
                        <span className="shrink-0 tabular-nums text-[11.5px] text-white/45">{listeningTime(a.seconds)}</span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
                        <div className="h-full rounded-full bg-gradient-to-r from-accent to-[#bf5af2]" style={{ width: `${Math.max(4, Math.round((a.seconds / Math.max(1, topArtistSeconds)) * 100))}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-[12.5px] leading-relaxed text-white/45">Play a few songs and your top artists will build up here.</p>
              )}
            </section>

            <section className="rounded-[16px] border border-white/[0.08] bg-white/[0.045] p-4">
              <h3 className="flex items-center gap-2 text-[14px] font-semibold text-white">
                <Sparkles className="h-[16px] w-[16px] text-accent-soft" /> Most-replayed Best Parts
              </h3>
              {summary.topBestParts.length ? (
                <div className="mt-2.5 space-y-1">
                  {summary.topBestParts.map((bp) => (
                    <button
                      key={`${bp.track.id}-${bp.start}-${bp.end}`}
                      type="button"
                      onClick={() => playBestPart(bp.track, bp.start, bp.end)}
                      className="flex w-full items-center gap-2.5 rounded-[10px] px-1.5 py-2 text-left transition-colors hover:bg-white/[0.07] active:bg-white/[0.1]"
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/20 text-accent-soft">
                        <Play className="h-[13px] w-[13px] fill-current" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-white">{bp.track.title}</span>
                        <span className="block truncate text-[11.5px] text-white/45">
                          {artistNames(bp.track.artists)} · {formatTime(bp.start)}–{formatTime(bp.end)}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-white/[0.08] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white/70">
                        {bp.plays}×
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-[12.5px] leading-relaxed text-white/45">Best Parts you play will show up here — tap one to replay it.</p>
              )}
            </section>
          </div>

          {summary.topTracks.length > 0 && (
            <section className="mt-4 rounded-[16px] border border-white/[0.08] bg-white/[0.045] p-4">
              <h3 className="text-[14px] font-semibold text-white">Most played songs</h3>
              <div className="mt-2.5 divide-y divide-white/[0.06]">
                {summary.topTracks.map((t, i) => (
                  <div key={t.track.id} className="flex items-center gap-3 py-2 text-[13px]">
                    <span className="w-5 shrink-0 text-center text-[12px] font-semibold text-white/35">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-white">{t.track.title}</span>
                      <span className="block truncate text-[11.5px] text-white/45">{artistNames(t.track.artists)}</span>
                    </span>
                    <span className="shrink-0 text-right tabular-nums text-[11.5px] text-white/45">
                      {listeningTime(t.seconds)}
                      <span className="block text-[10.5px] text-white/30">{t.plays} {t.plays === 1 ? 'play' : 'plays'}</span>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="mt-4 flex items-center justify-between gap-3">
            <p className="text-[11.5px] leading-relaxed text-white/35">
              Private Listening sessions and handoff sync do not affect these stats.
            </p>
            <button
              type="button"
              onClick={() => void reset()}
              className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/[0.1] px-3 py-1.5 text-[11.5px] font-medium text-white/55 transition-colors hover:bg-white/[0.07] hover:text-white"
            >
              <RotateCcw className="h-[12px] w-[12px]" /> Reset stats
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function HeroStat({
  icon,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-[14px] border border-white/[0.09] bg-black/25 px-3.5 py-3 backdrop-blur-md">
      <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-white/45">
        {icon} {label}
      </p>
      <p className="mt-1.5 truncate text-[20px] font-bold tracking-[-0.02em] text-white">{value}</p>
      {hint && <p className="mt-0.5 truncate text-[10.5px] text-white/35">{hint}</p>}
    </div>
  );
}
