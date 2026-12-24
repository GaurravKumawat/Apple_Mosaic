import { hashHue } from './format';

export interface Palette {
  base: [number, number, number];
  light: [number, number, number];
  dark: [number, number, number];
}

const cache = new Map<string, Palette>();
const pending = new Map<string, Promise<Palette>>();

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))));
  };
  return [f(0), f(8), f(4)];
}

export function paletteFromString(str: string): Palette {
  const h = hashHue(str || 'music');
  return {
    base: hslToRgb(h, 0.52, 0.42),
    light: hslToRgb(h, 0.6, 0.62),
    dark: hslToRgb((h + 320) % 360, 0.5, 0.18),
  };
}

export function rgbCss([r, g, b]: [number, number, number], alpha = 1): string {
  return alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0;
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    switch (max) {
      case r: h = ((g - b) / d) % 6; break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4;
    }
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, s, l];
}

function extract(url: string): Promise<Palette> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      try {
        const size = 28;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('no canvas');
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        // Average in a saturation/brightness weighted space to avoid muddy greys.
        let wr = 0, wg = 0, wb = 0, wsum = 0;
        const buckets: Array<{ r: number; g: number; b: number; w: number }> = [];
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
          if (a < 128) continue;
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
          // Skip near-black / near-white pixels and weight colourful midtones.
          const w = (0.15 + sat * 1.4) * (lum > 0.08 && lum < 0.94 ? 1 : 0.15);
          wr += r * w; wg += g * w; wb += b * w; wsum += w;
          buckets.push({ r, g, b, w });
        }
        if (!wsum) throw new Error('empty');
        let avg: [number, number, number] = [Math.round(wr / wsum), Math.round(wg / wsum), Math.round(wb / wsum)];
        // Slightly boost saturation so the ambient backdrop feels vivid.
        const [h, s, l] = rgbToHsl(avg[0], avg[1], avg[2]);
        avg = hslToRgb(h, Math.min(0.85, s * 1.18 + 0.08), Math.min(0.62, Math.max(0.3, l)));
        const palette: Palette = {
          base: avg,
          light: hslToRgb(h, Math.min(0.9, s * 1.1 + 0.1), Math.min(0.74, l + 0.2)),
          dark: hslToRgb((h + 350) % 360, Math.min(0.7, s * 0.9 + 0.08), 0.14),
        };
        resolve(palette);
      } catch {
        resolve(paletteFromString(url));
      }
    };
    img.onerror = () => resolve(paletteFromString(url));
    img.src = url;
  });
}

/** Extract an ambient palette from an image URL (cached, never throws). */
export function getPalette(url: string | undefined | null, fallbackSeed = ''): Promise<Palette> {
  if (!url) return Promise.resolve(paletteFromString(fallbackSeed || 'music'));
  const hit = cache.get(url);
  if (hit) return Promise.resolve(hit);
  const inflight = pending.get(url);
  if (inflight) return inflight;
  const p = extract(url).then((pal) => {
    cache.set(url, pal);
    pending.delete(url);
    return pal;
  });
  pending.set(url, p);
  return p;
}
