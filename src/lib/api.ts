import type {
  AlbumDetail, AlbumCard, ArtistCard, ArtistDetail, HomeData, LyricsResult, MoodData, NewData,
  PlaylistCard, PlaylistDetail, PlaylistsData, SearchResults, StreamInfo, SuggestResponse, Track,
} from '../types';
import { useOfflineStore } from '../store/offline';
import { useSettingsStore } from '../store/settings';
import { apiUrl, webApiUrl } from './apiBase';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(webApiUrl(`/api${path}`), { signal, headers: { Accept: 'application/json' } });
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    useOfflineStore.getState().markOffline();
    throw new ApiError('Network unavailable. Check your connection and try again.', 0);
  }
  useOfflineStore.getState().markOnline();
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(message, res.status);
  }
  return res.json() as Promise<T>;
}

const enc = encodeURIComponent;

/** Append the persisted Clean Mode to metadata requests so the server can filter. */
function cleanQuery(separator: '?' | '&' = '?'): string {
  const mode = useSettingsStore.getState().cleanMode;
  return mode && mode !== 'off' ? `${separator}clean=${mode}` : '';
}

export const api = {
  home: () => apiGet<HomeData>(`/home${cleanQuery()}`),
  newReleases: () => apiGet<NewData>(`/new${cleanQuery()}`),
  playlists: () => apiGet<PlaylistsData>(`/playlists${cleanQuery()}`),
  mood: (params: string, name: string) =>
    apiGet<MoodData>(`/mood?params=${enc(params)}&name=${enc(name)}${cleanQuery('&')}`),
  search: (q: string, signal?: AbortSignal) =>
    apiGet<SearchResults>(`/search?q=${enc(q)}${cleanQuery('&')}`, signal),
  suggest: (q: string, signal?: AbortSignal) =>
    apiGet<SuggestResponse>(`/suggest?q=${enc(q)}${cleanQuery('&')}`, signal),
  album: (id: string) => apiGet<AlbumDetail>(`/album/${enc(id)}`),
  playlist: (id: string) => apiGet<PlaylistDetail>(`/playlist/${enc(id)}`),
  artist: (id: string) => apiGet<ArtistDetail>(`/artist/${enc(id)}`),
  autoplay: async (id: string): Promise<Track[]> => {
    const res = await apiGet<{ tracks: Track[] }>(`/autoplay/${enc(id)}`);
    return Array.isArray(res?.tracks) ? res.tracks : [];
  },
  lyrics: (p: { title: string; artist: string; album?: string; duration?: number; id?: string }) =>
    apiGet<LyricsResult>(`/lyrics?title=${enc(p.title)}&artist=${enc(p.artist)}&album=${enc(p.album || '')}&duration=${p.duration || ''}&id=${enc(p.id || '')}`),
};

// ---------------------------------------------------------------------------
// Stream resolution (cached + de-duplicated on the client)
// ---------------------------------------------------------------------------
const STREAM_TTL = 15 * 60_000;
const streamCache = new Map<string, { at: number; info: StreamInfo }>();
const inflight = new Map<string, Promise<StreamInfo>>();

export async function resolveStream(videoId: string, force = false): Promise<StreamInfo> {
  const hit = streamCache.get(videoId);
  if (!force && hit && Date.now() - hit.at < STREAM_TTL) return hit.info;
  const pending = inflight.get(videoId);
  if (!force && pending) return pending;
  const p = apiGet<StreamInfo>(`/stream/${enc(videoId)}`)
    .then((info) => {
      // Backend-relative candidates (e.g. `/api/audio/:id`) must point at the
      // backend origin when the frontend and API are hosted separately.
      const candidates = (info.candidates || []).map((c) => ({
        ...c,
        url: c.url?.startsWith('/api/') ? apiUrl(c.url) : c.url,
      }));
      const resolved = { ...info, candidates };
      streamCache.set(videoId, { at: Date.now(), info: resolved });
      return resolved;
    })
    .finally(() => inflight.delete(videoId));
  inflight.set(videoId, p);
  return p;
}

export function prefetchStream(videoId: string) {
  if (!videoId || streamCache.has(videoId) || inflight.has(videoId)) return;
  resolveStream(videoId).catch(() => {});
}

export function clearStreamCache() {
  streamCache.clear();
}
