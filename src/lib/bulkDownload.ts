import type { Track } from '../types';
import { useSettingsStore } from '../store/settings';
import { fetchTrackBlob } from '../store/downloads';
import { apiUrl } from './apiBase';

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
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function newJobId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function encodeTrackMeta(track: Track): string {
  const clean = {
    id: track.id,
    title: track.title || '',
    artists: (track.artists || []).slice(0, 6).map((a) => ({ name: a.name, id: a.id })),
    album: track.album ? { name: track.album.name, id: track.album.id } : undefined,
    duration: track.duration || 0,
    thumbnail: track.thumbnail || '',
  };
  const bytes = new TextEncoder().encode(JSON.stringify(clean));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function payloadTracks(list: Track[]) {
  return list.map((t) => ({
    id: t.id,
    title: t.title || '',
    artists: (t.artists || []).slice(0, 6).map((a) => ({ name: a.name, id: a.id })),
    album: t.album ? { name: t.album.name, id: t.album.id } : undefined,
    duration: t.duration || 0,
    thumbnail: t.thumbnail || '',
  }));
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
  add('tracks', JSON.stringify(payloadTracks(tracks)));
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
        meta: encodeTrackMeta(track),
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
  submitBulkForm(list, name, quality, job, prepErrors);
  return true;
}
