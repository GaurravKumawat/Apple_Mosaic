import { Fragment, useEffect, useMemo, useRef } from 'react';
import { MicVocal, Music2, Quote } from 'lucide-react';
import type { LyricLine, LyricWord, Track } from '../types';
import { useLyrics } from '../hooks/useLyrics';
import { getPlaybackTime, usePlayerStore } from '../store/player';
import { cn } from '../lib/format';
import { Skeleton } from './Skeleton';

interface LyricsViewProps {
  track: Track | null;
  variant?: 'panel' | 'fullscreen';
  className?: string;
}

function activeLineIndex(times: number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

interface KaraokePart {
  core: string;
  trail: string;
  start: number;
  end: number;
}

/**
 * Word timings from Lastwave/LRC often omit spaces between tokens. Rebuild
 * each word's text from the spaced lyric line (also protects against cached
 * API responses created before server-side spacing alignment).
 */
function alignWordsToLine(words: LyricWord[], lineText: string): LyricWord[] | null {
  if (!words.length || !lineText) return null;
  const cleanText = lineText.replace(/\s+/g, ' ').trim();
  if (!cleanText) return null;
  const strip = (s: string) => s.replace(/\s+/g, '');
  const stripped = words.map((w) => strip(w.text));
  if (stripped.join('') !== strip(cleanText)) return null;

  const starts: number[] = [];
  let pos = 0;
  for (const token of stripped) {
    while (pos < cleanText.length && /\s/.test(cleanText[pos])) pos++;
    const start = pos;
    let matched = 0;
    while (pos < cleanText.length && matched < token.length) {
      const ch = cleanText[pos];
      if (/\s/.test(ch)) {
        pos++;
        continue;
      }
      if (ch !== token[matched]) return null;
      pos++;
      matched++;
    }
    if (matched !== token.length) return null;
    starts.push(start);
  }
  return words.map((word, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : cleanText.length;
    return { ...word, text: cleanText.slice(starts[i], end) };
  });
}

/**
 * Active lyric line rendered word-by-word: each word fills smoothly from dim to
 * bright across its own start→end window, driven by the live audio clock at
 * animation-frame rate (see `getPlaybackTime`).
 */
function KaraokeWords({
  line,
  words,
  playing,
  progress,
}: {
  line: LyricLine;
  words: LyricWord[];
  playing: boolean;
  progress: number;
}) {
  const refs = useRef<Array<HTMLSpanElement | null>>([]);

  const parts = useMemo<KaraokePart[]>(() => {
    return words.map((w, i) => {
      const core = w.text.replace(/\s+$/g, '');
      const trail = w.text.slice(core.length);
      const next = words[i + 1]?.time;
      let end = w.end;
      if (end == null || end <= w.time) {
        if (next != null && next > w.time) end = next;
        else if (line.end != null && line.end > w.time) end = line.end;
        else end = w.time + 0.55;
      }
      return { core, trail, start: w.time, end: Math.max(w.time + 0.08, end) };
    });
  }, [words, line.end]);

  useEffect(() => {
    const apply = () => {
      const t = playing ? getPlaybackTime() : progress;
      for (let i = 0; i < parts.length; i++) {
        const el = refs.current[i];
        if (!el) continue;
        const p = parts[i];
        const pct = Math.min(1, Math.max(0, (t - p.start) / (p.end - p.start)));
        el.style.setProperty('--fill', `${(pct * 100).toFixed(2)}%`);
      }
    };
    apply();
    if (!playing) return;
    let raf = 0;
    const loop = () => {
      apply();
      raf = window.requestAnimationFrame(loop);
    };
    raf = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(raf);
  }, [playing, progress, parts]);

  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {p.core && (
            <span
              ref={(el) => {
                refs.current[i] = el;
              }}
              className="karaoke-word"
            >
              <span className="karaoke-base">{p.core}</span>
              <span className="karaoke-fill" aria-hidden="true">
                {p.core}
              </span>
            </span>
          )}
          {p.trail}
        </Fragment>
      ))}
    </>
  );
}

export function LyricsView({ track, variant = 'panel', className }: LyricsViewProps) {
  const { loading, data, error } = useLyrics(track, true);
  const progress = usePlayerStore((s) => s.progress);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const seek = usePlayerStore((s) => s.seek);
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const lines = data?.synced && data.lines ? data.lines : null;
  const times = useMemo(() => (lines ? lines.map((l) => l.time) : []), [lines]);
  const active = lines && lines.length ? activeLineIndex(times, progress + 0.25) : -1;

  // Keep the active line centered in the scroll area.
  useEffect(() => {
    if (!lines || active < 0) return;
    const scroller = scrollRef.current;
    const el = lineRefs.current[active];
    if (!scroller || !el) return;
    const top = el.offsetTop - scroller.clientHeight * 0.42 + el.clientHeight / 2;
    scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, [active, lines]);

  // Reset scroll when the track changes.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [track?.id]);

  const big = variant === 'fullscreen';

  if (!track) {
    return (
      <div className={cn('flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-white/40', className)}>
        <MicVocal className="h-8 w-8 opacity-60" />
        <p className="text-sm">Play a song to see its lyrics.</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className={cn('space-y-5 px-6 py-10', className)}>
        {[72, 88, 60, 92, 70, 84, 56].map((w, i) => (
          <Skeleton key={i} className="h-6 rounded-lg" style={{ width: `${w}%` } as React.CSSProperties} />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className={cn('flex h-full flex-col items-center justify-center gap-3 px-8 text-center', className)}>
        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-white/[0.06]">
          <MicVocal className="h-6 w-6 text-white/45" />
        </div>
        <p className="text-[15px] font-semibold text-white/85">Lyrics unavailable</p>
        <p className="max-w-[260px] text-[13px] leading-relaxed text-secondary">We couldn’t load the lyrics right now. Please try again in a moment.</p>
      </div>
    );
  }

  if (data?.instrumental) {
    return (
      <div className={cn('flex h-full flex-col items-center justify-center gap-3 px-8 text-center', className)}>
        <div className="grid h-16 w-16 place-items-center rounded-2xl bg-white/[0.06]">
          <Music2 className="h-7 w-7 text-white/50" />
        </div>
        <p className={cn('font-bold text-white', big ? 'text-2xl' : 'text-lg')}>Instrumental</p>
        <p className="max-w-[260px] text-[13px] leading-relaxed text-secondary">This track doesn’t have lyrics. Just sit back and enjoy the music.</p>
      </div>
    );
  }

  if (!data || !data.found || (!lines && !data.plain)) {
    return (
      <div className={cn('flex h-full flex-col items-center justify-center gap-3 px-8 text-center', className)}>
        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-white/[0.06]">
          <Quote className="h-6 w-6 text-white/45" />
        </div>
        <p className={cn('font-semibold text-white/85', big ? 'text-xl' : 'text-[15px]')}>Lyrics not available</p>
        <p className="max-w-[260px] text-[13px] leading-relaxed text-secondary">We don’t have the lyrics for “{track.title}” yet.</p>
      </div>
    );
  }

  if (lines) {
    return (
      <div className={cn('relative flex h-full min-h-0 flex-col', className)}>
        <div
          ref={scrollRef}
          className="scroll-area relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
          style={{ maskImage: 'linear-gradient(to bottom, transparent 0, #000 9%, #000 88%, transparent 100%)', WebkitMaskImage: 'linear-gradient(to bottom, transparent 0, #000 9%, #000 88%, transparent 100%)' }}
        >
          <div
            ref={innerRef}
            className={cn('relative flex flex-col', big ? 'px-7 pb-[46vh] pt-[34vh] sm:px-10' : 'px-6 pb-[42vh] pt-[30vh] xl:px-7')}
          >
            {lines.map((line, i) => {
              const isActive = i === active;
              const isPast = i < active;
              const alignedWords = line.words && line.words.length ? alignWordsToLine(line.words, line.text) : null;
              const hasWords = !!alignedWords;
              return (
                <button
                  key={`${line.time}-${i}`}
                  ref={(el) => {
                    lineRefs.current[i] = el;
                  }}
                  type="button"
                  onClick={() => seek(Math.max(0, line.time - 0.1))}
                  className={cn(
                    'lyrics-line origin-left text-left font-bold tracking-[-0.02em] transition-all duration-500 ease-apple-out hover:!text-white/80 hover:blur-0',
                    line.bg
                      ? big
                        ? 'py-2 text-[21px] leading-[1.28] sm:text-[25px]'
                        : 'py-1.5 text-[17px] leading-[1.3] xl:text-[18px]'
                      : big
                        ? 'py-2.5 text-[27px] leading-[1.24] sm:text-[32px]'
                        : 'py-2 text-[21px] leading-[1.3] xl:text-[22px]',
                    isActive
                      ? cn('scale-100 text-white blur-0', line.bg ? 'opacity-80' : 'opacity-100')
                      : isPast
                        ? cn('scale-[0.985] text-white blur-[0.6px]', line.bg ? 'opacity-20' : 'opacity-30')
                        : cn('scale-[0.985] text-white blur-[0.4px]', line.bg ? 'opacity-30' : 'opacity-45'),
                  )}
                >
                  {isActive && hasWords ? (
                    <KaraokeWords line={line} words={alignedWords!} playing={isPlaying} progress={progress} />
                  ) : (
                    line.text || '♪'
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // Plain (unsynced) lyrics
  return (
    <div className={cn('flex h-full min-h-0 flex-col', className)}>
      <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-6 pb-12 pt-6 xl:px-7">
        <p
          className={cn(
            'whitespace-pre-line font-semibold leading-[1.6] tracking-[-0.01em] text-white/80',
            big ? 'text-[20px] sm:text-[23px]' : 'text-[17px]',
          )}
        >
          {data.plain}
        </p>
      </div>
    </div>
  );
}
