import type { ArtistRef, Track } from '../types';

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function formatTime(seconds: number | undefined | null): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds % 60);
  const m = Math.floor(seconds / 60) % 60;
  const h = Math.floor(seconds / 3600);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDurationLong(totalSeconds: number): string {
  if (!totalSeconds) return '';
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.round((totalSeconds % 3600) / 60);
  if (h > 0) return `${h} hour${h === 1 ? '' : 's'}${m ? `, ${m} minute${m === 1 ? '' : 's'}` : ''}`;
  return `${m} minute${m === 1 ? '' : 's'}`;
}

export function artistNames(artists: ArtistRef[] | undefined, max = 3): string {
  if (!artists || !artists.length) return 'Unknown Artist';
  const names = artists.slice(0, max).map((a) => a.name);
  return names.join(', ') + (artists.length > max ? ` +${artists.length - max}` : '');
}

export function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Good Night';
  if (h < 12) return 'Good Morning';
  if (h < 18) return 'Good Afternoon';
  return 'Good Evening';
}

export function formatBytes(bytes: number | undefined | null): string {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

export function pluralize(n: number, word: string, plural?: string): string {
  return `${n.toLocaleString()} ${n === 1 ? word : plural || word + 's'}`;
}

export function shuffleArray<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Deterministic hue from a string (for generated playlist covers / fallbacks). */
export function hashHue(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
  return h;
}

export function trackArtistLine(track: Track): string {
  return artistNames(track.artists);
}

/** Split a list of tracks by "Various Artists" detection. */
export function isCompilation(tracks: Track[]): boolean {
  const names = new Set<string>();
  for (const t of tracks) {
    const n = t.artists?.[0]?.name;
    if (n) names.add(n);
    if (names.size > 3) return true;
  }
  return false;
}

export function trackKey(track: Track): string {
  return track.id;
}

export function isVideoTrack(track: Pick<Track, 'mediaType'> | null | undefined): boolean {
  return track?.mediaType === 'video';
}

export function trackMediaLabel(track: Pick<Track, 'mediaType'> | null | undefined): 'Song' | 'Video' {
  return isVideoTrack(track) ? 'Video' : 'Song';
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function scrollParentToTop(id = 'main-scroll', smooth = false) {
  const el = document.getElementById(id);
  if (el) el.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
}
