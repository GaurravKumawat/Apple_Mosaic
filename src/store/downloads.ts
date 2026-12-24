import { create } from 'zustand';
import type { Track } from '../types';
import { toast } from './ui';
import { imgUrl } from '../lib/img';
import { apiUrl } from '../lib/apiBase';
import { useOfflineStore } from './offline';
import { useSettingsStore } from './settings';

/**
 * Offline downloads.
 *
 * Audio files (full m4a tracks fetched from the server's download endpoint) and
 * their metadata/artwork thumbnails are stored as Blobs in IndexedDB so they
 * survive reloads and work with no network at all. Object URLs are kept in
 * module-level maps so the player can resolve an offline source synchronously.
 */

export interface OfflineTrack {
  id: string;
  track: Track;
  size: number;
  savedAt: number;
  source?: string;
  thumbUrl?: string;
}

interface DownloadRecord {
  id: string;
  track: Track;
  blob: Blob;
  thumb?: Blob | null;
  size: number;
  savedAt: number;
  source?: string;
}

type DownloadStatus = 'downloading' | 'error';

interface DownloadsState {
  items: OfflineTrack[];
  hydrated: boolean;
  status: Record<string, DownloadStatus>;
  hydrate: () => Promise<void>;
  saveTrack: (track: Track) => Promise<void>;
  downloadFile: (track: Track) => void;
  removeDownload: (id: string) => Promise<void>;
}

const DB_NAME = 'am-offline';
const DB_VERSION = 1;
const STORE = 'tracks';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Offline storage is not available in this browser'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open offline storage'));
    req.onblocked = () => reject(new Error('Offline storage is blocked'));
  });
  return dbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Offline storage error'));
    tx.onabort = () => reject(tx.error || new Error('Offline storage aborted'));
  });
}

async function dbPut(record: DownloadRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).put(record);
  await txDone(tx);
}

async function dbDelete(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).delete(id);
  await txDone(tx);
}

async function dbAll(): Promise<DownloadRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve((req.result || []) as DownloadRecord[]);
    req.onerror = () => reject(req.error || new Error('Could not read offline storage'));
  });
}

const blobUrls = new Map<string, string>();
const thumbUrls = new Map<string, string>();

/** Synchronous lookup used by the audio engine: play the local Blob when available. */
export function getOfflineBlobUrl(id: string): string | null {
  return blobUrls.get(id) || null;
}

function downloadUrl(track: Track): string {
  const params = new URLSearchParams({
    title: track.title || '',
    artist: (track.artists || [])
      .map((a) => a.name)
      .filter(Boolean)
      .join(', '),
    quality: useSettingsStore.getState().quality,
  });
  return apiUrl(`/api/download/${encodeURIComponent(track.id)}?${params.toString()}`);
}

async function fetchThumbBlob(track: Track): Promise<Blob | null> {
  if (!track.thumbnail) return null;
  const src = imgUrl(track.thumbnail);
  if (!src) return null;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(src, { signal: ctrl.signal, mode: 'cors' });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || '';
    if (!/^image\//i.test(type)) return null;
    const blob = await res.blob();
    return blob.size > 200 ? blob : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

let hydratePromise: Promise<void> | null = null;

export const useDownloadsStore = create<DownloadsState>((set, get) => ({
  items: [],
  hydrated: false,
  status: {},

  hydrate: () => {
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      try {
        const records = await dbAll();
        records.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
        const items: OfflineTrack[] = [];
        for (const rec of records) {
          if (!rec?.id || !rec.track || !(rec.blob instanceof Blob)) continue;
          if (!blobUrls.has(rec.id)) blobUrls.set(rec.id, URL.createObjectURL(rec.blob));
          let thumbUrl: string | undefined;
          if (rec.thumb instanceof Blob && rec.thumb.size > 0) {
            if (!thumbUrls.has(rec.id)) thumbUrls.set(rec.id, URL.createObjectURL(rec.thumb));
            thumbUrl = thumbUrls.get(rec.id);
          }
          items.push({
            id: rec.id,
            track: rec.track,
            size: rec.size || rec.blob.size,
            savedAt: rec.savedAt || 0,
            source: rec.source,
            thumbUrl,
          });
        }
        set({ items, hydrated: true });
      } catch {
        set({ items: [], hydrated: true });
      }
    })();
    return hydratePromise;
  },

  saveTrack: async (track) => {
    if (!track?.id) return;
    const current = get();
    if (current.status[track.id] === 'downloading' || current.items.some((i) => i.id === track.id)) return;
    set({ status: { ...current.status, [track.id]: 'downloading' } });
    try {
      if (useOfflineStore.getState().online === false || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        throw new Error('You’re offline — connect to the internet to save music');
      }
      const res = await fetch(downloadUrl(track));
      if (!res.ok) {
        let message = `Download failed (${res.status})`;
        try {
          const data = await res.json();
          if (data?.error) message = data.error;
        } catch {
          /* ignore */
        }
        throw new Error(message);
      }
      const blob = await res.blob();
      if (blob.size < 20_000) throw new Error('Downloaded file was empty');
      const source = res.headers.get('X-Download-Source') || undefined;
      const thumb = await fetchThumbBlob(track);
      const savedAt = Date.now();
      const cleanTrack: Track = { ...track, thumbnail: track.thumbnail || '' };
      const record: DownloadRecord = {
        id: track.id,
        track: cleanTrack,
        blob,
        thumb,
        size: blob.size,
        savedAt,
        source,
      };
      await dbPut(record);

      // Replace any stale object URL from a previous session/removal.
      blobUrls.set(track.id, URL.createObjectURL(blob));
      let thumbUrl: string | undefined;
      if (thumb) {
        thumbUrls.set(track.id, URL.createObjectURL(thumb));
        thumbUrl = thumbUrls.get(track.id);
      }
      const status = { ...get().status };
      delete status[track.id];
      set({
        items: [
          { id: track.id, track: cleanTrack, size: record.size, savedAt, source, thumbUrl },
          ...get().items.filter((i) => i.id !== track.id),
        ],
        status,
      });
    } catch (err: any) {
      set({ status: { ...get().status, [track.id]: 'error' } });
      const message = String(err?.message || '');
      toast(message ? `Couldn’t save “${track.title}” — ${message}` : `Couldn’t save “${track.title}”`, 'alert');
    }
  },

  downloadFile: (track) => {
    if (!track?.id) return;
    const a = document.createElement('a');
    a.href = downloadUrl(track);
    a.download = `${track.title || 'track'}.m4a`;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  },

  removeDownload: async (id) => {
    try {
      await dbDelete(id);
    } catch {
      /* still remove from memory */
    }
    const tu = thumbUrls.get(id);
    if (tu) {
      URL.revokeObjectURL(tu);
      thumbUrls.delete(id);
    }
    // Note: blob URLs are intentionally not revoked immediately — the track may
    // still be loaded in the audio element. They are freed when the page closes
    // or replaced on a future save.
    blobUrls.delete(id);
    const status = { ...get().status };
    delete status[id];
    set({ items: get().items.filter((i) => i.id !== id), status });
  },
}));
