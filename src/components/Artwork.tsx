import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Music2 } from 'lucide-react';
import { useArtwork } from '../hooks/useArtwork';
import type { ArtQuery } from '../lib/artwork';
import { imgUrl } from '../lib/img';
import { cn, hashHue } from '../lib/format';

interface ArtworkProps {
  src?: string;
  query?: ArtQuery | null;
  alt?: string;
  className?: string;
  imgClassName?: string;
  rounded?: string;
  eager?: boolean;
  style?: CSSProperties;
  onResolved?: (url: string) => void;
}

/**
 * Artwork with lazy iTunes resolution, graceful fallbacks and a soft fade-in.
 *
 * Artwork served instantly from the persistent cache (Cache Storage) can finish
 * loading before React's onLoad handler runs, so completion is also checked
 * synchronously with a native listener + layout effect. That makes cached
 * covers appear on the very first paint instead of staying transparent behind
 * the fallback gradient.
 */
export function Artwork({
  src,
  query,
  alt = '',
  className,
  imgClassName,
  rounded = 'rounded-lg',
  eager = false,
  style,
  onResolved,
}: ArtworkProps) {
  const ref = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [visible, setVisible] = useState(eager);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [dead, setDead] = useState(false);

  useEffect(() => {
    if (visible) return;
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '260px 300px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  const fallbackSrc = imgUrl(src);
  const { src: finalSrc, resolved } = useArtwork(query || null, fallbackSrc, visible);
  const activeSrc = failed && resolved ? fallbackSrc : finalSrc;
  const loaded = !!activeSrc && loadedSrc === activeSrc;

  useEffect(() => {
    setFailed(false);
    setDead(false);
  }, [activeSrc]);

  // Detect images that already finished (e.g. served synchronously from the
  // artwork cache) before any React event handler could see the load event.
  useLayoutEffect(() => {
    const img = imgRef.current;
    if (!img || !activeSrc) return;

    const fail = () => {
      if (resolved && activeSrc !== fallbackSrc && fallbackSrc) setFailed(true);
      else setDead(true);
    };
    const markLoaded = () => {
      if (img.naturalWidth > 0) setLoadedSrc(activeSrc);
    };

    if (img.complete) {
      if (img.naturalWidth > 0) setLoadedSrc(activeSrc);
      else fail();
    }
    // Native listener as a safety net in addition to React's onLoad.
    img.addEventListener('load', markLoaded);
    img.addEventListener('error', fail);
    return () => {
      img.removeEventListener('load', markLoaded);
      img.removeEventListener('error', fail);
    };
  }, [activeSrc, resolved, fallbackSrc]);

  useEffect(() => {
    if (resolved && onResolved) onResolved(resolved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved]);

  const hue = hashHue(alt || src || 'music');
  const gradient = `linear-gradient(135deg, hsl(${hue} 38% 26%), hsl(${(hue + 50) % 360} 34% 14%))`;
  const fallbackStyle: CSSProperties = { background: gradient, ...style };
  const showImg = !!activeSrc && !dead;

  return (
    <div ref={ref} className={cn('relative overflow-hidden bg-white/[0.05]', rounded, className)} style={style ? { background: gradient, ...style } : fallbackStyle}>
      {!showImg && (
        <div className="absolute inset-0 grid place-items-center text-white/35" style={{ background: gradient }}>
          <Music2 className="h-1/3 w-1/3" strokeWidth={1.4} />
        </div>
      )}
      {showImg && (
        <img
          ref={imgRef}
          key={activeSrc}
          src={activeSrc}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={() => setLoadedSrc(activeSrc)}
          onError={() => {
            if (resolved && activeSrc !== fallbackSrc && fallbackSrc) setFailed(true);
            else setDead(true);
          }}
          className={cn(
            'h-full w-full object-cover transition-[opacity,transform,filter] duration-500 ease-apple-out',
            loaded ? 'opacity-100' : 'opacity-0',
            imgClassName,
          )}
        />
      )}
    </div>
  );
}
