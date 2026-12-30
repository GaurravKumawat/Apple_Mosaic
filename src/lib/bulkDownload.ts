import type { Track } from '../types';
import { useSettingsStore } from '../store/settings';
import { fetchTrackBlob } from '../store/downloads';
import { useBestPartStore, type BestPartEntry } from '../store/bestPart';
import { apiUrl } from './apiBase';

export interface BestPartRange {
  start: number;
  end: number;
}

const MAX_TRACKS = 150;

export interface BulkProgress {
  phase: 'preparing' | 'pacing' | 'zipping';
  /** Tracks already prepared (or counted as failed) out of `total`. */
  done: number;
  total: number;
  /** 1-based track currently being prepared / next up. */
  index: number;
  title?: string;
  waitMs?: number;
}

export interface BulkDownloadOptions {
  onProgress?: (progress: BulkProgress) => void;
  /** When true, selected tracks that have a saved Best Part also include a trimmed copy. */
  includeBestParts?: boolean;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function newJobId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function cleanMeta(track: Track, bestPart?: BestPartRange) {
  return {
    id: track.id,
    title: track.title || '',
    artists: (track.artists || []).slice(0, 6).map((a) => ({ name: a.name, id: a.id })),
    album: track.album ? { name: track.album.name, id: track.album.id } : undefined,
    duration: track.duration || 0,
    thumbnail: track.thumbnail || '',
    ...(bestPart ? { bestPart: { start: bestPart.start, end: bestPart.end } } : {}),
  };
}

function encodeTrackMeta(track: Track, bestPart?: BestPartRange): string {
  const clean = cleanMeta(track, bestPart);
  const bytes = new TextEncoder().encode(JSON.stringify(clean));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function payloadTracks(list: Track[], parts?: Record<string, BestPartRange>) {
  return list.map((t) => cleanMeta(t, parts?.[t.id]));
}

/** Browser-side fallback pacing if an individual prepare attempt fails before the server records it. */
let fallbackAttempts = 0;
function fallbackDelay(): number {
  fallbackAttempts += 1;
  if (fallbackAttempts % 5 === 0) return 30_000 + Math.round(Math.random() * 25_000);
  return 8_000 + Math.round(Math.random() * 12_000);
}

function submitBulkForm(
  tracks: Track[],
  name: string,
  quality: string,
  job: string,
  prepErrors: { id: string; error: string }[],
  parts?: Record<string, BestPartRange>,
) {
  let iframe = document.getElementById('am-bulk-dl-frame') as HTMLIFrameElement | null;
  if (!iframe) {
    iframe = document.createElement('iframe');
    iframe.id = 'am-bulk-dl-frame';
    iframe.name = 'am-bulk-dl-frame';
    iframe.title = 'Bulk download';
    iframe.style.display = 'none';
    document.body.appendChild(iframe);
  }

  const prev = document.getElementById('am-bulk-dl-form');
  if (prev) prev.remove();

  const form = document.createElement('form');
  form.id = 'am-bulk-dl-form';
  form.method = 'POST';
  form.action = apiUrl('/api/download/bulk');
  form.target = 'am-bulk-dl-frame';
  form.style.display = 'none';

  const add = (key: string, value: string) => {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = key;
    input.value = value;
    form.appendChild(input);
  };
  add('tracks', JSON.stringify(payloadTracks(tracks, parts)));
  add('name', name || 'Apple Music');
  add('quality', quality);
  add('job', job);
  add('prepErrors', JSON.stringify(prepErrors));

  document.body.appendChild(form);
  form.submit();
  window.setTimeout(() => form.remove(), 8000);
}

/**
 * Kick off a bulk library download.
 *
 * The browser fetches each selected track sequentially using the exact same
 * path as the working individual `.m4a` download (so it works even when the
 * datacenter backend cannot reach YouTube), uploads the audio to the server
 * one track at a time for tagging, waits the server-provided randomised
 * pacing gap, then submits a hidden form to stream the final ZIP archive.
 */
export async function startBulkDownload(
  tracks: Track[],
  name = 'Apple Music',
  opts: BulkDownloadOptions = {},
): Promise<boolean> {
  const list = tracks.filter((t) => t && t.id).slice(0, MAX_TRACKS);
  if (!list.length) return false;

  const job = newJobId();
  const quality = useSettingsStore.getState().quality;
  const prepErrors: { id: string; error: string }[] = [];
  fallbackAttempts = 0;

  // Only attach Best Part trims when the listener opted into them.
  const savedParts = opts.includeBestParts ? useBestPartStore.getState().parts : null;
  const parts: Record<string, BestPartRange> = {};
  if (savedParts) {
    for (const t of list) {
      const p = savedParts[t.id];
      if (p) parts[t.id] = { start: p.start, end: p.end };
    }
  }

  for (let i = 0; i < list.length; i++) {
    const track = list[i];
    opts.onProgress?.({ phase: 'preparing', done: i, total: list.length, index: i + 1, title: track.title });
    let nextDelayMs = 0;
    let failed = false;

    try {
      const { blob } = await fetchTrackBlob(track);
      if (!blob || blob.size < 20_000) throw new Error('Downloaded file was empty');
      const qs = new URLSearchParams({
        job,
        quality,
        meta: encodeTrackMeta(track, parts[track.id]),
      });
      const res = await fetch(apiUrl(`/api/download/bulk/prepare?${qs.toString()}`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: blob,
      });
      if (!res.ok) {
        let message = `Could not prepare this track (${res.status})`;
        try {
          const data = await res.json();
          if (data?.error) message = String(data.error);
        } catch {
          /* ignore non-JSON errors */
        }
        throw new Error(message);
      }
      const data = await res.json().catch(() => null);
      nextDelayMs = Number(data?.nextDelayMs) || 0;
    } catch (err) {
      failed = true;
      const message = err instanceof Error ? err.message : 'Could not download this track';
      prepErrors.push({ id: track.id, error: message.slice(0, 300) });
    }

    opts.onProgress?.({ phase: 'preparing', done: i + 1, total: list.length, index: i + 1, title: track.title });

    if (i < list.length - 1) {
      const waitMs = failed ? fallbackDelay() : nextDelayMs;
      if (waitMs > 0) {
        opts.onProgress?.({
          phase: 'pacing',
          done: i + 1,
          total: list.length,
          index: i + 2,
          title: list[i + 1].title,
          waitMs,
        });
        await delay(waitMs);
      }
    }
  }

  opts.onProgress?.({ phase: 'zipping', done: list.length, total: list.length, index: list.length });
  submitBulkForm(list, name, quality, job, prepErrors, parts);
  return true;
}

function zipFilenameFromResponse(res: Response, fallback: string): string {
  const header = res.headers.get('Content-Disposition') || '';
  const star = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through */
    }
  }
  const plain = header.match(/filename="([^"]+)"/i) || header.match(/filename=([^;]+)/i);
  if (plain?.[1]) return plain[1].trim();
  return fallback;
}

/**
 * Single-track download for a song that has a saved Best Part: produces a ZIP
 * containing the full tagged song AND its trimmed Best Part copy. Reuses the
 * same browser-fetch → server-prepare → server-ZIP pipeline as bulk downloads.
 */
export async function startBestPartArchiveDownload(track: Track, bestPart: BestPartEntry): Promise<void> {
  if (!track?.id) throw new Error('No track selected');
  const job = newJobId();
  const quality = useSettingsStore.getState().quality;
  const range: BestPartRange = { start: bestPart.start, end: bestPart.end };

  const { blob } = await fetchTrackBlob(track);
  if (!blob || blob.size < 20_000) throw new Error('Downloaded file was empty');

  const qs = new URLSearchParams({
    job,
    quality,
    meta: encodeTrackMeta(track, range),
  });
  const prep = await fetch(apiUrl(`/api/download/bulk/prepare?${qs.toString()}`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: blob,
  });
  if (!prep.ok) {
    let message = `Could not prepare this track (${prep.status})`;
    try {
      const data = await prep.json();
      if (data?.error) message = String(data.error);
    } catch {
      /* ignore non-JSON errors */
    }
    throw new Error(message);
  }

  const artist = (track.artists || []).map((a) => a.name).filter(Boolean).join(', ');
  const label = [artist, track.title || ''].filter(Boolean).join(' - ').slice(0, 90) || 'Apple Music';
  const body = new URLSearchParams();
  body.set('tracks', JSON.stringify(payloadTracks([track], { [track.id]: range })));
  body.set('name', label);
  body.set('quality', quality);
  body.set('job', job);
  body.set('prepErrors', JSON.stringify([]));

  const res = await fetch(apiUrl('/api/download/bulk'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    let message = `Could not build the download (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) message = String(data.error);
    } catch {
      /* ignore non-JSON errors */
    }
    throw new Error(message);
  }
  const zip = await res.blob();
  if (!zip || zip.size < 100) throw new Error('Downloaded file was empty');
  const fallbackName = `${label.replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').trim()} (Best Part).zip`;
  const filename = zipFilenameFromResponse(res, fallbackName);
  const href = URL.createObjectURL(zip);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
}
