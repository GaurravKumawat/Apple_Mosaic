import type { AlbumCard, PlaylistCard, Track } from '../types';
import { webApiUrl } from './apiBase';

/**
 * Artwork resolver.
 *
 * YouTube Music thumbnails are low-resolution and often fan uploads. For every
 * song / album we ask the server (iTunes Search API) for the official Apple
 * Music cover and cross-fade to it once resolved. Results are cached in memory
 * and localStorage, and requests are throttled so long lists stay smooth.
 */

const LS_KEY = 'am-artwork-cache-v2';
const MAX_ENTRIES = 700;
const mem = new Map<string, string | null>();
let persistTimer: number | undefined;

function loadPersisted() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    const data = JSON.parse(raw) as Record<string, string | null>;
    // Only persist successful lookups so misses (e.g. temporary upstream limits) are retried.
    for (const [k, v] of Object.entries(data)) if (v) mem.set(k, v);
  } catch {
    /* ignore */
  }
}

function persist() {
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    try {
      const entries = [...mem.entries()].filter(([, v]) => !!v).slice(-MAX_ENTRIES);
      localStorage.setItem(LS_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      /* quota – ignore */
    }
  }, 800);
}

if (typeof window !== 'undefined') loadPersisted();

function norm(s: string | undefined | null): string {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export interface ArtQuery {
  title?: string;
  artist?: string;
  album?: string;
  kind?: 'song' | 'album' | 'artist';
}

export function artKey(q: ArtQuery): string {
  return `${q.kind || 'song'}|${norm(q.title)}|${norm(q.artist)}|${norm(q.album)}`;
}

export function getCachedArtwork(q: ArtQuery): string | null | undefined {
  return mem.get(artKey(q));
}

export function rememberArtwork(q: ArtQuery, url: string | null) {
  const key = artKey(q);
  mem.delete(key);
  mem.set(key, url);
  while (mem.size > MAX_ENTRIES) {
    const first = mem.keys().next().value;
    if (first === undefined) break;
    mem.delete(first);
  }
  persist();
}

export function artworkQueryForTrack(t: Pick<Track, 'title' | 'artists' | 'album'>): ArtQuery {
  const artist = t.artists?.[0]?.name || '';
  if (t.album?.name) {
    return { kind: 'album', title: t.album.name, album: t.album.name, artist };
  }
  return { kind: 'song', title: t.title, artist };
}

export function artworkQueryForCard(c: AlbumCard | PlaylistCard | { kind: 'artist'; name: string }): ArtQuery | null {
  if (c.kind === 'album') {
    const album = c as AlbumCard;
    return { kind: 'album', title: album.title, album: album.title, artist: album.artists?.[0]?.name || '' };
  }
  if (c.kind === 'artist') {
    return { kind: 'artist', title: (c as { name: string }).name };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Throttled request queue
// ---------------------------------------------------------------------------
const queue: Array<{ q: ArtQuery; resolve: (url: string | null) => void }> = [];
let active = 0;
const MAX_CONCURRENT = 6;
let lastStart = 0;

function pump() {
  while (active < MAX_CONCURRENT && queue.length) {
    const now = Date.now();
    const wait = Math.max(0, 40 - (now - lastStart));
    if (wait > 0) {
      window.setTimeout(pump, wait);
      return;
    }
    const job = queue.shift()!;
    active++;
    lastStart = Date.now();
    runJob(job.q)
      .then(job.resolve)
      .catch(() => job.resolve(null))
      .finally(() => {
        active--;
        pump();
      });
  }
}

async function fetchArtwork(q: ArtQuery): Promise<string | null> {
  const params = new URLSearchParams({
    title: q.title || '',
    artist: q.artist || '',
    album: q.album || '',
    kind: q.kind || 'song',
  });
  const res = await fetch(webApiUrl(`/api/artwork?${params.toString()}`));
  if (!res.ok) return null;
  const data = (await res.json()) as { url?: string | null };
  return data.url || null;
}

async function runJob(q: ArtQuery): Promise<string | null> {
  const key = artKey(q);
  if (mem.has(key)) return mem.get(key) ?? null;
  let url = await fetchArtwork(q);
  // Album lookup failed → retry as a song lookup using the album title.
  if (!url && q.kind === 'album' && q.title) {
    url = await fetchArtwork({ kind: 'song', title: q.title, album: q.album || q.title, artist: q.artist });
  }
  rememberArtwork(q, url);
  return url;
}

export function requestArtwork(q: ArtQuery): Promise<string | null> {
  const key = artKey(q);
  if (mem.has(key)) return Promise.resolve(mem.get(key) ?? null);
  // De-dupe identical in-flight queries.
  const existing = queue.find((j) => artKey(j.q) === key);
  if (existing) {
    return new Promise((resolve) => {
      const prev = existing.resolve;
      existing.resolve = (u) => {
        prev(u);
        resolve(u);
      };
    });
  }
  return new Promise((resolve) => {
    queue.push({ q, resolve });
    pump();
  });
}
