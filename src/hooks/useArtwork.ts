import { useEffect, useRef, useState } from 'react';
import { artKey, getCachedArtwork, requestArtwork, type ArtQuery } from '../lib/artwork';

/**
 * Resolve official artwork for a song / album query. Requests are only sent when
 * `enabled` is true (typically once the element scrolls into view).
 */
export function useArtwork(query: ArtQuery | null, fallback = '', enabled = true) {
  const key = query ? artKey(query) : '';
  const cached = query ? getCachedArtwork(query) : undefined;
  const [res, setRes] = useState<{ key: string; url: string | null | undefined }>({ key, url: cached });
  const queryRef = useRef(query);
  queryRef.current = query;

  useEffect(() => {
    const q = queryRef.current;
    if (!q || !key) return;
    const hit = getCachedArtwork(q);
    if (hit !== undefined) {
      setRes({ key, url: hit });
      return;
    }
    if (!enabled) return;
    let alive = true;
    requestArtwork(q).then((url) => {
      if (alive) setRes({ key, url });
    });
    return () => {
      alive = false;
    };
  }, [key, enabled]);

  const url = res.key === key ? res.url : cached;
  const src = url || fallback || '';
  return { src, resolved: url || null };
}
