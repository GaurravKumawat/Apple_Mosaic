import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { LyricsResult, Track } from '../types';

const cache = new Map<string, LyricsResult>();
const inflight = new Map<string, Promise<LyricsResult>>();

export interface LyricsState {
  loading: boolean;
  data: LyricsResult | null;
  error: boolean;
}

function fetchLyrics(track: Track): Promise<LyricsResult> {
  const hit = cache.get(track.id);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(track.id);
  if (pending) return pending;
  const p = api
    .lyrics({
      title: track.title,
      artist: (track.artists || []).map((a) => a.name).join(', '),
      album: track.album?.name || '',
      duration: track.duration || undefined,
      id: track.id,
    })
    .then((res) => {
      cache.set(track.id, res);
      inflight.delete(track.id);
      return res;
    })
    .catch((e) => {
      inflight.delete(track.id);
      throw e;
    });
  inflight.set(track.id, p);
  return p;
}

export function useLyrics(track: Track | null, enabled = true): LyricsState {
  const [state, setState] = useState<LyricsState>({ loading: false, data: null, error: false });
  const id = track?.id || '';

  useEffect(() => {
    if (!track || !enabled) return;
    const hit = cache.get(track.id);
    if (hit) {
      setState({ loading: false, data: hit, error: false });
      return;
    }
    let alive = true;
    setState({ loading: true, data: null, error: false });
    fetchLyrics(track)
      .then((data) => {
        if (alive) setState({ loading: false, data, error: false });
      })
      .catch(() => {
        if (alive) setState({ loading: false, data: null, error: true });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, enabled]);

  return state;
}
