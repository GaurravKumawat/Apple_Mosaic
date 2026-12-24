import { useEffect, useState } from 'react';
import { getPalette, paletteFromString, type Palette } from '../lib/color';

export function usePalette(url: string | undefined | null, seed = ''): Palette {
  const [palette, setPalette] = useState<Palette>(() => paletteFromString(seed || url || 'music'));
  useEffect(() => {
    let alive = true;
    if (!url) {
      setPalette(paletteFromString(seed || 'music'));
      return;
    }
    getPalette(url, seed).then((p) => {
      if (alive) setPalette(p);
    });
    return () => {
      alive = false;
    };
  }, [url, seed]);
  return palette;
}
