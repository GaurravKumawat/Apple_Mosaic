/** Shared helpers for the "Best Part" song-trimming feature. */

export const MIN_BEST_PART_SECONDS = 1;

/** Ephemeral playback boundary for "Play the Best Part". */
export interface BestPartPlayRange {
  trackId: string;
  /** Original-track start offset in seconds. */
  start: number;
  /** Original-track end offset in seconds. */
  end: number;
}

/** Returns the active range only when it belongs to the supplied track. */
export function activePlayRange(
  range: BestPartPlayRange | null | undefined,
  trackId: string | null | undefined,
): BestPartPlayRange | null {
  return range && trackId && range.trackId === trackId ? range : null;
}

/**
 * Clip-relative bounds for a range, clamped to the track length when known.
 * `start`/`end` stay in original-track seconds; `duration` is the clip length.
 */
export function playRangeBounds(
  range: BestPartPlayRange | null | undefined,
  trackDuration = 0,
): { start: number; end: number; duration: number } | null {
  if (!range) return null;
  const start = Math.max(0, Number.isFinite(range.start) ? range.start : 0);
  const rawEnd = Number.isFinite(range.end) ? range.end : start;
  const knownDuration = Number.isFinite(trackDuration) && trackDuration > 0 ? trackDuration : 0;
  const end = Math.max(start, knownDuration > 0 ? Math.min(rawEnd, knownDuration) : rawEnd);
  return { start, end, duration: Math.max(0, end - start) };
}

/** Length of the trimmed clip in seconds (0 when no range is active). */
export function playRangeDuration(
  range: BestPartPlayRange | null | undefined,
  trackDuration = 0,
): number {
  return playRangeBounds(range, trackDuration)?.duration ?? 0;
}

/** Convert original-track playback seconds into 0..clipDuration timeline seconds. */
export function clipProgressForTrack(
  progress: number,
  range: BestPartPlayRange | null | undefined,
  trackDuration = 0,
): number {
  const bounds = playRangeBounds(range, trackDuration);
  const p = Number.isFinite(progress) ? progress : 0;
  if (!bounds) return Math.max(0, p);
  return Math.max(0, Math.min(bounds.duration, p - bounds.start));
}

/** Convert a clip-relative timeline position back to original-track seconds. */
export function trackTimeForClip(
  clipProgress: number,
  range: BestPartPlayRange | null | undefined,
  trackDuration = 0,
): number {
  const bounds = playRangeBounds(range, trackDuration);
  const t = Number.isFinite(clipProgress) ? clipProgress : 0;
  if (!bounds) return Math.max(0, t);
  return bounds.start + Math.max(0, Math.min(bounds.duration, t));
}

export function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

export function roundMilli(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Parse a user-typed timestamp into seconds. Accepts plain seconds ("83.5"),
 * minutes:seconds ("1:23", "1:23.5") and hours:minutes:seconds ("1:02:03").
 */
export function parseTimestamp(raw: string): number | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const parts = text.split(':').map((part) => part.trim());
  if (parts.length > 3 || parts.some((part) => !part)) return null;
  let total = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const isLast = i === parts.length - 1;
    if (isLast) {
      if (!/^\d+(?:\.\d+)?$/.test(part)) return null;
      const value = Number(part);
      if (!Number.isFinite(value)) return null;
      if (parts.length > 1 && value >= 60) return null;
      total = total * 60 + value;
    } else {
      if (!/^\d+$/.test(part)) return null;
      const value = Number(part);
      if (!Number.isFinite(value)) return null;
      if (parts.length === 3 && i === 1 && value >= 60) return null;
      total = total * 60 + value;
    }
  }
  return Number.isFinite(total) && total >= 0 ? total : null;
}

/** Format seconds for the timestamp inputs: "m:ss" or "m:ss.d" (0.1s precision). */
export function formatTimestampInput(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const tenths = Math.round(safe * 10);
  const minutes = Math.floor(tenths / 600);
  const rem = tenths - minutes * 600;
  const whole = Math.floor(rem / 10);
  const frac = rem % 10;
  return `${minutes}:${String(whole).padStart(2, '0')}${frac ? `.${frac}` : ''}`;
}

/** Clamp-and-round a saved/edited range to a sane trim inside the song. */
export function normalizeBestPartRange(
  start: number,
  end: number,
  duration = 0,
): { start: number; end: number } | null {
  const s = Number(start);
  const e = Number(end);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0;
  let from = Math.max(0, roundMilli(s));
  let to = Math.max(0, roundMilli(e));
  if (dur > 0) {
    from = Math.min(from, dur);
    to = Math.min(to, dur);
  }
  if (!(to - from >= 0.5)) return null;
  return { start: from, end: to };
}
