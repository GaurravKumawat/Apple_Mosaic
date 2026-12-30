import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pause, Play, Scissors, X } from 'lucide-react';
import type { Track } from '../types';
import { Artwork } from './Artwork';
import { artworkQueryForTrack } from '../lib/artwork';
import { resolveStream } from '../lib/api';
import {
  MIN_BEST_PART_SECONDS, formatTimestampInput, parseTimestamp, roundTenth,
} from '../lib/bestPart';
import { artistNames, clamp, cn, formatTime } from '../lib/format';
import { useBestPartStore, type BestPartEntry } from '../store/bestPart';
import { usePlayerStore } from '../store/player';
import { toast, useUIStore } from '../store/ui';

type DragKind = 'start' | 'end' | 'region' | 'playhead';
type Range = { start: number; end: number };

function initialRangeFor(saved: Pick<BestPartEntry, 'start' | 'end'> | undefined, duration: number): Range {
  if (saved) {
    let start = Math.max(0, roundTenth(saved.start));
    let end = Math.max(start + 0.5, roundTenth(saved.end));
    if (duration > 0) {
      const minLen = Math.min(MIN_BEST_PART_SECONDS, duration);
      start = clamp(start, 0, Math.max(0, duration - minLen));
      end = clamp(end, start + minLen, duration);
    }
    return { start, end };
  }
  return { start: 0, end: Math.max(0, duration) };
}

/** Deterministic pseudo-waveform bars so every song has a stable visual shape. */
function buildBars(seedText: string): number[] {
  let seed = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    seed ^= seedText.charCodeAt(i);
    seed = Math.imul(seed, 16777619) >>> 0;
  }
  const bars: number[] = [];
  for (let i = 0; i < 64; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = 0.3 + ((seed >>> 9) % 1000) / 1000 * 0.7;
    const envelope = 0.55 + 0.45 * Math.sin((i / 63) * Math.PI);
    bars.push(Math.max(0.16, Math.min(1, noise * envelope)));
  }
  return bars;
}

function WaveformBars({
  bars,
  className,
  style,
}: {
  bars: number[];
  className: string;
  style?: React.CSSProperties;
}) {
  return (
    <div className={cn('pointer-events-none absolute inset-0 flex items-center gap-[2px]', className)} style={style}>
      {bars.map((h, i) => (
        <span
          key={i}
          className="min-w-0 flex-1 rounded-full bg-current"
          style={{ height: `${Math.round(h * 100)}%` }}
        />
      ))}
    </div>
  );
}

/**
 * "Best Part" trim editor: drag the two handles (or the highlighted region) on
 * the waveform, or type exact Start / End timestamps. Saving stores the range
 * for the track; it never alters the original song.
 */
export function BestPartModal() {
  const track = useUIStore((s) => s.bestPartTrack);
  if (!track) return null;
  return createPortal(<BestPartEditor key={track.id} track={track} />, document.body);
}

function BestPartEditor({ track }: { track: Track }) {
  const closeBestPart = useUIStore((s) => s.closeBestPart);
  const saved = useBestPartStore((s) => s.parts[track.id]);

  const onCurrentTrack = usePlayerStore((s) => (s.queue[s.index]?.id || '') === track.id);
  const playerDuration = usePlayerStore((s) => (s.queue[s.index]?.id === track.id ? s.duration : 0));
  const playerProgress = usePlayerStore((s) => (s.queue[s.index]?.id === track.id ? s.progress : 0));
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playRange = usePlayerStore((s) => s.playRange);

  const [probedDuration, setProbedDuration] = useState(0);
  const maxDuration = roundTenth(
    Math.max(track.duration > 0 ? track.duration : 0, playerDuration > 0 ? playerDuration : 0, probedDuration),
  );

  const initial = useMemo(() => initialRangeFor(saved, maxDuration), []);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [startText, setStartText] = useState(() => formatTimestampInput(initial.start));
  const [endText, setEndText] = useState(() => formatTimestampInput(initial.end));
  const [dragKind, setDragKind] = useState<DragKind | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const rangeRef = useRef<Range>(initial);
  rangeRef.current = { start, end };
  const maxDurationRef = useRef(maxDuration);
  maxDurationRef.current = maxDuration;
  const touchedRef = useRef(!!saved);
  const previewingRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const cancelRef = useRef<() => void>(() => {});
  const panelRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const bars = useMemo(() => buildBars(track.id || track.title || 'best-part'), [track.id, track.title]);

  // Keep the end of an untouched default selection in sync once the length is known.
  useEffect(() => {
    if (maxDuration <= 0) return;
    if (!touchedRef.current) {
      const next = { start: 0, end: maxDuration };
      rangeRef.current = next;
      setStart(0);
      setEnd(maxDuration);
      setStartText(formatTimestampInput(0));
      setEndText(formatTimestampInput(maxDuration));
      return;
    }
    const cur = rangeRef.current;
    if (cur.end > maxDuration + 0.001 || cur.start > maxDuration + 0.001) {
      const fixed = initialRangeFor(cur, maxDuration);
      rangeRef.current = fixed;
      setStart(fixed.start);
      setEnd(fixed.end);
      setStartText(formatTimestampInput(fixed.start));
      setEndText(formatTimestampInput(fixed.end));
    }
  }, [maxDuration]);

  // Last-resort duration lookup when neither metadata nor the live player knows it.
  useEffect(() => {
    if (maxDuration > 0) return;
    let cancelled = false;
    let audioEl: HTMLAudioElement | null = null;
    let timer = 0;
    void (async () => {
      try {
        const info = await resolveStream(track.id);
        const url = (info.candidates || []).find((c) => c?.url)?.url;
        if (!url || cancelled) return;
        const el = new Audio();
        audioEl = el;
        el.preload = 'metadata';
        el.crossOrigin = 'anonymous';
        timer = window.setTimeout(() => {
          try {
            el.removeAttribute('src');
            el.load();
          } catch {
            /* ignore */
          }
        }, 12_000);
        el.onloadedmetadata = () => {
          window.clearTimeout(timer);
          if (cancelled) return;
          const d = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
          if (d > 0) setProbedDuration(roundTenth(d));
          try {
            el.removeAttribute('src');
            el.load();
          } catch {
            /* ignore */
          }
        };
        el.onerror = () => window.clearTimeout(timer);
        el.src = url;
      } catch {
        /* leave the controls disabled */
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (audioEl) {
        try {
          audioEl.removeAttribute('src');
          audioEl.load();
        } catch {
          /* ignore */
        }
      }
    };
  }, [maxDuration, track.id]);

  const syncPreviewRange = (next: Range) => {
    if (!previewingRef.current) return;
    const st = usePlayerStore.getState();
    const cur = st.queue[st.index];
    if (!cur || cur.id !== track.id) return;
    st.setPlayRange({ trackId: track.id, start: next.start, end: next.end });
    const outside = st.progress < next.start - 0.05 || st.progress > next.end - 0.05;
    if (outside) {
      st.seek(next.start, { keepRange: true });
      if (!st.isPlaying) st.play();
    }
  };

  const applyRange = (
    nextStart: number,
    nextEnd: number,
    sync: { startText?: boolean; endText?: boolean } = {},
  ): Range | null => {
    const d = maxDurationRef.current;
    if (!(d > 0)) return null;
    const minLen = Math.min(MIN_BEST_PART_SECONDS, d);
    let s = clamp(roundTenth(nextStart), 0, d);
    let e = clamp(roundTenth(nextEnd), 0, d);
    if (e - s < minLen - 1e-9) {
      // Fallback guard (callers normally clamp already): extend toward the song end.
      e = Math.min(d, s + minLen);
      if (e - s < minLen - 1e-9) {
        s = Math.max(0, d - minLen);
        e = d;
      }
    }
    const next = { start: roundTenth(s), end: roundTenth(e) };
    rangeRef.current = next;
    setStart(next.start);
    setEnd(next.end);
    if (sync.startText !== false) setStartText(formatTimestampInput(next.start));
    if (sync.endText !== false) setEndText(formatTimestampInput(next.end));
    syncPreviewRange(next);
    return next;
  };

  // --- Exact timestamp inputs ------------------------------------------------
  const changeStartText = (value: string) => {
    setStartText(value);
    const d = maxDurationRef.current;
    if (!(d > 0)) return;
    const parsed = parseTimestamp(value);
    if (parsed == null) return;
    const cur = rangeRef.current;
    const minLen = Math.min(MIN_BEST_PART_SECONDS, d);
    const next = roundTenth(parsed);
    if (next < 0 || next > cur.end - minLen + 1e-9) return;
    if (next === cur.start) return;
    touchedRef.current = true;
    applyRange(next, cur.end, { startText: false, endText: false });
  };

  const commitStartText = () => {
    const d = maxDurationRef.current;
    if (!(d > 0)) return;
    const cur = rangeRef.current;
    const minLen = Math.min(MIN_BEST_PART_SECONDS, d);
    const parsed = parseTimestamp(startText);
    const raw = parsed == null ? cur.start : parsed;
    const next = clamp(roundTenth(raw), 0, Math.max(0, cur.end - minLen));
    applyRange(next, cur.end, { startText: true, endText: false });
  };

  const changeEndText = (value: string) => {
    setEndText(value);
    const d = maxDurationRef.current;
    if (!(d > 0)) return;
    const parsed = parseTimestamp(value);
    if (parsed == null) return;
    const cur = rangeRef.current;
    const minLen = Math.min(MIN_BEST_PART_SECONDS, d);
    const next = roundTenth(parsed);
    if (next > d + 1e-9 || next < cur.start + minLen - 1e-9) return;
    if (next === cur.end) return;
    touchedRef.current = true;
    applyRange(cur.start, next, { startText: false, endText: false });
  };

  const commitEndText = () => {
    const d = maxDurationRef.current;
    if (!(d > 0)) return;
    const cur = rangeRef.current;
    const minLen = Math.min(MIN_BEST_PART_SECONDS, d);
    const parsed = parseTimestamp(endText);
    const raw = parsed == null ? cur.end : parsed;
    const next = clamp(roundTenth(raw), Math.min(d, cur.start + minLen), d);
    applyRange(cur.start, next, { startText: false, endText: true });
  };

  // --- Drag handles / highlighted region -------------------------------------
  const beginDrag = (kind: DragKind) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const d = maxDurationRef.current;
    const bar = barRef.current;
    if (!(d > 0) || !bar) return;
    e.preventDefault();
    e.stopPropagation();
    dragCleanupRef.current?.();
    const rect = bar.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const minLen = Math.min(MIN_BEST_PART_SECONDS, d);
    const orig = rangeRef.current;
    let offset = 0;
    if (kind === 'start') offset = e.clientX - (rect.left + (orig.start / d) * width);
    else if (kind === 'end') offset = e.clientX - (rect.left + (orig.end / d) * width);
    const grab = { kind, startX: e.clientX, origStart: orig.start, origEnd: orig.end, offset };
    touchedRef.current = true;
    setDragKind(kind);

    const onMove = (ev: PointerEvent) => {
      if (grab.kind === 'region') {
        const len = grab.origEnd - grab.origStart;
        const delta = ((ev.clientX - grab.startX) / width) * d;
        const ns = clamp(grab.origStart + delta, 0, Math.max(0, d - len));
        applyRange(ns, ns + len, { startText: true, endText: true });
      } else {
        const t = ((ev.clientX - grab.offset - rect.left) / width) * d;
        if (grab.kind === 'start') {
          const ns = clamp(t, 0, Math.max(0, grab.origEnd - minLen));
          applyRange(ns, grab.origEnd, { startText: true, endText: false });
        } else {
          const ne = clamp(t, Math.min(d, grab.origStart + minLen), d);
          applyRange(grab.origStart, ne, { startText: false, endText: true });
        }
      }
    };
    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      if (dragCleanupRef.current === finish) dragCleanupRef.current = null;
      setDragKind(null);
    };
    dragCleanupRef.current = finish;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  // --- Draggable preview playhead (scrubbing) --------------------------------
  const seekPlayheadTo = (rawTime: number) => {
    const d = maxDurationRef.current;
    if (!(d > 0)) return;
    const r = rangeRef.current;
    // If the playhead is dragged past the selected end, let it audition to the
    // end of the song; if before the start, let it play into the selection.
    // Otherwise keep the clip inside the chosen selection.
    const tentative = clamp(rawTime, 0, d);
    const pastEnd = tentative > r.end - 0.02;
    const clipStart = Math.min(tentative, r.start);
    const clipEnd = pastEnd ? d : Math.max(r.end, clipStart + 0.5);
    const at = clamp(tentative, 0, Math.max(0, Math.min(clipEnd - 0.12, d - 0.05)));
    const st = usePlayerStore.getState();
    const cur = st.queue[st.index];
    const isCurrent = !!cur && cur.id === track.id;
    if (!previewingRef.current || !isCurrent) {
      previewingRef.current = true;
      setPreviewing(true);
    }
    if (!isCurrent) {
      st.playBestPart(track, { start: clipStart, end: clipEnd, from: at });
      return;
    }
    st.setPlayRange({ trackId: track.id, start: clipStart, end: clipEnd });
    st.seek(at, { keepRange: true });
    if (!st.isPlaying) st.play();
  };

  const beginPlayheadDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const d = maxDurationRef.current;
    const bar = barRef.current;
    if (!(d > 0) || !bar) return;
    e.preventDefault();
    e.stopPropagation();
    dragCleanupRef.current?.();
    const rect = bar.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const timeAt = (clientX: number) => clamp(((clientX - rect.left) / width) * d, 0, d);
    setDragKind('playhead');
    // Start immediately so a simple tap on the waveform auditions from there.
    seekPlayheadTo(timeAt(e.clientX));

    let raf = 0;
    let pendingT: number | null = null;
    let lastAppliedAt = 0;
    const flush = () => {
      raf = 0;
      if (pendingT == null) return;
      const wait = 45 - (performance.now() - lastAppliedAt);
      if (wait > 0) {
        raf = requestAnimationFrame(flush);
        return;
      }
      const t = pendingT;
      pendingT = null;
      lastAppliedAt = performance.now();
      seekPlayheadTo(t);
    };
    const onMove = (ev: PointerEvent) => {
      pendingT = timeAt(ev.clientX);
      if (!raf) raf = requestAnimationFrame(flush);
    };
    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (pendingT != null) {
        const t = pendingT;
        pendingT = null;
        seekPlayheadTo(t);
      }
      if (dragCleanupRef.current === finish) dragCleanupRef.current = null;
      setDragKind(null);
    };
    dragCleanupRef.current = finish;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  const onPlayheadKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const d = maxDurationRef.current;
    if (!(d > 0)) return;
    const step = e.shiftKey ? 5 : 0.5;
    const st = usePlayerStore.getState();
    const current = st.queue[st.index];
    const live = !!current && current.id === track.id && (previewingRef.current || st.isPlaying || st.progress > 0);
    const base = live ? st.progress : rangeRef.current.start;
    const cur = clamp(base, 0, d);
    let next: number | null = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = cur - step;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = cur + step;
    else if (e.key === 'PageDown') next = cur - 5;
    else if (e.key === 'PageUp') next = cur + 5;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = d;
    if (next == null) return;
    e.preventDefault();
    e.stopPropagation();
    seekPlayheadTo(next);
  };

  // --- Keyboard nudging on the handles ---------------------------------------
  const nudgeHandle = (kind: 'start' | 'end', delta: number, absolute?: number) => {
    const d = maxDurationRef.current;
    if (!(d > 0)) return;
    const cur = rangeRef.current;
    const minLen = Math.min(MIN_BEST_PART_SECONDS, d);
    touchedRef.current = true;
    if (kind === 'start') {
      const raw = absolute != null ? absolute : cur.start + delta;
      applyRange(clamp(raw, 0, Math.max(0, cur.end - minLen)), cur.end, { startText: true, endText: false });
    } else {
      const raw = absolute != null ? absolute : cur.end + delta;
      applyRange(cur.start, clamp(raw, Math.min(d, cur.start + minLen), d), { startText: false, endText: true });
    }
  };

  const onHandleKeyDown = (kind: 'start' | 'end') => (e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.shiftKey ? 5 : 0.5;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      nudgeHandle(kind, -step);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      nudgeHandle(kind, step);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      nudgeHandle(kind, -5);
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      nudgeHandle(kind, 5);
    } else if (e.key === 'Home') {
      e.preventDefault();
      nudgeHandle(kind, 0, 0);
    } else if (e.key === 'End') {
      e.preventDefault();
      nudgeHandle(kind, 0, maxDurationRef.current);
    }
  };

  // --- Preview playback -------------------------------------------------------
  const togglePreview = () => {
    const r = rangeRef.current;
    const d = maxDurationRef.current;
    if (!(d > 0) || !(r.end > r.start + 0.05)) return;
    const st = usePlayerStore.getState();
    const cur = st.queue[st.index];
    if (previewingRef.current && cur && cur.id === track.id) {
      if (st.isPlaying) {
        st.pause();
        return;
      }
      if (st.playRange && st.playRange.trackId === track.id) {
        const outside = st.progress < r.start - 0.05 || st.progress >= r.end - 0.05;
        if (outside) {
          st.setPlayRange({ trackId: track.id, start: r.start, end: r.end });
          st.seek(r.start, { keepRange: true });
        }
        st.play();
        return;
      }
    }
    st.playBestPart(track, { start: r.start, end: r.end });
    previewingRef.current = true;
    setPreviewing(true);
  };

  // If the queue moves on (or the range is cleared) preview mode ends.
  useEffect(() => {
    if (!previewingRef.current) return;
    const rangeMatches = !!playRange && playRange.trackId === track.id;
    if (!onCurrentTrack || !rangeMatches) {
      previewingRef.current = false;
      setPreviewing(false);
    }
  }, [onCurrentTrack, playRange, track.id]);

  // --- Close / save -----------------------------------------------------------
  const cancel = () => {
    dragCleanupRef.current?.();
    if (previewingRef.current) {
      const st = usePlayerStore.getState();
      if (st.playRange && st.playRange.trackId === track.id) st.setPlayRange(null);
      previewingRef.current = false;
    }
    closeBestPart();
  };
  cancelRef.current = cancel;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      cancelRef.current();
    };
    window.addEventListener('keydown', onKey);
    const focusTimer = window.setTimeout(() => panelRef.current?.focus(), 40);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(focusTimer);
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const save = () => {
    const d = maxDurationRef.current;
    const r = rangeRef.current;
    if (!(d > 0)) {
      toast('Track length is still loading', 'info');
      return;
    }
    const minLen = Math.min(MIN_BEST_PART_SECONDS, d);
    if (!(r.end - r.start >= minLen - 1e-6)) {
      toast('Choose a longer Best Part', 'alert');
      return;
    }
    const ok = useBestPartStore.getState().setPart(track.id, roundTenth(r.start), roundTenth(r.end));
    if (!ok) {
      toast('Couldn’t save this Best Part', 'alert');
      return;
    }
    toast('Best Part saved', 'check');
    if (previewingRef.current) {
      const st = usePlayerStore.getState();
      if (st.queue[st.index]?.id === track.id) {
        st.setPlayRange({ trackId: track.id, start: r.start, end: r.end });
        // If the playhead was auditioning outside the selection, snap it back
        // to the start of the saved Best Part.
        if (st.progress < r.start - 0.05 || st.progress >= r.end - 0.05) {
          st.seek(r.start, { keepRange: true });
        }
      }
    }
    closeBestPart();
  };

  const ready = maxDuration > 0;
  const startPct = ready ? clamp((start / maxDuration) * 100, 0, 100) : 0;
  const endPct = ready ? clamp((end / maxDuration) * 100, 0, 100) : 0;
  const selectedWidthPct = Math.max(0, endPct - startPct);
  const selectionLength = Math.max(0, end - start);
  const showPlayhead = ready;
  const playheadLive = onCurrentTrack && (previewing || isPlaying || playerProgress > 0);
  const playheadTime = playheadLive ? playerProgress : start;
  const playheadPct = ready ? clamp((playheadTime / maxDuration) * 100, 0, 100) : 0;
  const previewActive = previewing && onCurrentTrack;

  return (
    <div
      className="fixed inset-0 z-[140] flex items-end justify-center p-3 pb-[calc(var(--safe-bottom)+12px)] sm:items-center sm:p-6 sm:pb-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="best-part-title"
    >
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-xl animate-fade-in"
        onClick={cancel}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className="glass-pop relative w-full max-w-[460px] rounded-[22px] !bg-[#17171a]/95 p-5 shadow-[0_24px_80px_rgba(0,0,0,0.65)] outline-none animate-scale-in"
      >
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/85">
            <Scissors className="h-[18px] w-[18px]" strokeWidth={1.9} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="best-part-title" className="text-[18px] font-bold tracking-[-0.015em] text-white">
              Best Part
            </h2>
            <p className="mt-0.5 truncate text-[12.5px] leading-snug text-white/50">
              Trim this song to the part you love
            </p>
          </div>
          <button
            type="button"
            aria-label="Close Best Part editor"
            onClick={cancel}
            className="ios-tint grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/75 transition-colors hover:text-white active:scale-90"
          >
            <X className="h-[16px] w-[16px]" />
          </button>
        </div>

        <div className="mt-4 flex min-w-0 items-center gap-3">
          <Artwork
            src={track.thumbnail}
            query={artworkQueryForTrack(track)}
            alt={track.title}
            rounded="rounded-[8px]"
            className="h-10 w-10 shrink-0"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14.5px] font-semibold leading-snug text-white">{track.title}</p>
            <p className="truncate text-[12.5px] leading-snug text-white/55">{artistNames(track.artists)}</p>
          </div>
          <span className="shrink-0 text-[12px] tabular-nums text-white/45">{formatTime(maxDuration || track.duration)}</span>
        </div>

        <div className="mt-4 flex items-center justify-between text-[12px] tabular-nums text-white/50">
          <span className="font-medium text-white/70">Selected section</span>
          <span>
            {ready ? `${formatTime(selectionLength)} · ${formatTime(start)} – ${formatTime(end)}` : 'Loading track length…'}
          </span>
        </div>

        {/* Waveform trim bar: drag the handles, the selected region, or the red playhead. */}
        <div
          ref={barRef}
          onPointerDown={beginPlayheadDrag}
          className="relative mt-6 h-[68px] touch-none select-none"
        >
          <div className="absolute inset-0 overflow-hidden rounded-[14px] bg-black/45">
            <WaveformBars bars={bars} className="gap-[2px] px-0 py-2.5 text-white/20" />
            <WaveformBars
              bars={bars}
              className="px-0 py-2.5 text-white/90"
              style={{ clipPath: `inset(0 ${Math.max(0, 100 - endPct)}% 0 ${startPct}%)` }}
            />
            <div
              className="pointer-events-none absolute inset-y-0 bg-white/[0.07]"
              style={{ left: `${startPct}%`, width: `${selectedWidthPct}%` }}
            />
          </div>

          {ready && (
            <>
              {/* Draggable selection region */}
              <div
                role="presentation"
                aria-hidden="true"
                onPointerDown={beginDrag('region')}
                className={cn(
                  'absolute inset-y-0 z-10 touch-none rounded-[3px]',
                  dragKind === 'region' ? 'cursor-grabbing' : 'cursor-grab',
                )}
                style={{ left: `${startPct}%`, width: `${selectedWidthPct}%` }}
              />

              {/* Start handle */}
              <div
                role="slider"
                tabIndex={0}
                aria-label="Best Part start"
                aria-valuemin={0}
                aria-valuemax={Math.round(maxDuration * 10) / 10}
                aria-valuenow={Math.round(start * 10) / 10}
                aria-valuetext={formatTimestampInput(start)}
                onPointerDown={beginDrag('start')}
                onKeyDown={onHandleKeyDown('start')}
                className={cn(
                  'absolute inset-y-0 z-40 flex w-8 -translate-x-1/2 touch-none cursor-ew-resize items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/80',
                  dragKind === 'start' && 'scale-[1.04]',
                )}
                style={{ left: `${startPct}%` }}
              >
                <span className="pointer-events-none flex h-full w-[12px] items-center justify-center rounded-full bg-white shadow-[0_2px_12px_rgba(0,0,0,0.6)] ring-1 ring-black/20">
                  <span className="h-[18px] w-[2px] rounded-full bg-black/25" />
                </span>
              </div>

              {/* End handle */}
              <div
                role="slider"
                tabIndex={0}
                aria-label="Best Part end"
                aria-valuemin={0}
                aria-valuemax={Math.round(maxDuration * 10) / 10}
                aria-valuenow={Math.round(end * 10) / 10}
                aria-valuetext={formatTimestampInput(end)}
                onPointerDown={beginDrag('end')}
                onKeyDown={onHandleKeyDown('end')}
                className={cn(
                  'absolute inset-y-0 z-40 flex w-8 -translate-x-1/2 touch-none cursor-ew-resize items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/80',
                  dragKind === 'end' && 'scale-[1.04]',
                )}
                style={{ left: `${endPct}%` }}
              >
                <span className="pointer-events-none flex h-full w-[12px] items-center justify-center rounded-full bg-white shadow-[0_2px_12px_rgba(0,0,0,0.6)] ring-1 ring-black/20">
                  <span className="h-[18px] w-[2px] rounded-full bg-black/25" />
                </span>
              </div>

              {showPlayhead && (
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Preview playhead"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(maxDuration * 10) / 10}
                  aria-valuenow={Math.round(playheadTime * 10) / 10}
                  aria-valuetext={formatTimestampInput(playheadTime)}
                  onKeyDown={onPlayheadKeyDown}
                  className="group pointer-events-none absolute inset-y-0 z-30 w-0 outline-none"
                  style={{ left: `${playheadPct}%` }}
                >
                  <span className="pointer-events-none absolute inset-y-0 left-0 w-[2px] -translate-x-1/2 rounded-full bg-accent shadow-[0_0_10px_rgba(250,45,72,0.8)]" />
                  <span
                    aria-hidden="true"
                    onPointerDown={beginPlayheadDrag}
                    className={cn(
                      'pointer-events-auto absolute inset-y-0 left-0 w-3 -translate-x-1/2 touch-none cursor-ew-resize',
                      dragKind === 'playhead' && 'cursor-grabbing',
                    )}
                  />
                  <span
                    aria-hidden="true"
                    onPointerDown={beginPlayheadDrag}
                    className={cn(
                      'pointer-events-auto absolute -top-[22px] left-0 flex h-5 w-9 -translate-x-1/2 touch-none cursor-ew-resize items-center justify-center',
                      dragKind === 'playhead' && 'cursor-grabbing',
                    )}
                  >
                    <span className="grid h-[14px] w-[14px] place-items-center rounded-full border border-white/80 bg-accent shadow-[0_2px_8px_rgba(250,45,72,0.65)] ring-1 ring-black/25 transition-transform group-focus-visible:scale-110 group-focus-visible:ring-2 group-focus-visible:ring-white/80 group-active:scale-110">
                      <span className="h-[4px] w-[4px] rounded-full bg-white/90" />
                    </span>
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Exact timestamps */}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1.5 block text-[11.5px] font-semibold uppercase tracking-[0.08em] text-white/45">
              Start
            </span>
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              aria-label="Start time"
              value={startText}
              disabled={!ready}
              onChange={(e) => changeStartText(e.target.value)}
              onBlur={commitStartText}
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              className="h-11 w-full rounded-[12px] bg-white/[0.06] px-3 text-center text-[16px] font-semibold tabular-nums text-white outline-none ring-1 ring-white/10 transition-shadow focus:ring-white/40 disabled:opacity-40"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[11.5px] font-semibold uppercase tracking-[0.08em] text-white/45">
              End
            </span>
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              aria-label="End time"
              value={endText}
              disabled={!ready}
              onChange={(e) => changeEndText(e.target.value)}
              onBlur={commitEndText}
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              className="h-11 w-full rounded-[12px] bg-white/[0.06] px-3 text-center text-[16px] font-semibold tabular-nums text-white outline-none ring-1 ring-white/10 transition-shadow focus:ring-white/40 disabled:opacity-40"
            />
          </label>
        </div>
        <p className="mt-2 text-[11.5px] leading-snug text-white/40">
          Drag the red playhead to audition anywhere, move the handles, or type exact times (m:ss). The original song is never changed.
        </p>

        <div className="mt-5 flex items-center gap-2">
          <button
            type="button"
            onClick={togglePreview}
            disabled={!ready}
            aria-label={previewActive && isPlaying ? 'Pause preview' : 'Preview Best Part'}
            className="btn-ghost h-10 shrink-0 gap-1.5 px-3.5 text-[13.5px] disabled:pointer-events-none disabled:opacity-40"
          >
            {previewActive && isPlaying ? (
              <Pause className="h-[14px] w-[14px] fill-current" />
            ) : (
              <Play className="h-[14px] w-[14px] fill-current" />
            )}
            <span>{previewActive && isPlaying ? 'Pause' : 'Preview'}</span>
          </button>
          <div className="min-w-0 flex-1" />
          <button
            type="button"
            onClick={cancel}
            className="h-10 shrink-0 rounded-full border border-white/[0.12] bg-white/[0.05] px-4 text-[14px] font-medium text-white/85 transition-colors hover:bg-white/[0.1] hover:text-white active:scale-[0.99]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={!ready}
            className="btn-primary h-10 shrink-0 px-5 text-[14px] disabled:pointer-events-none disabled:opacity-40"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
