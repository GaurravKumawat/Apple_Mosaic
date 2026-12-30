/**
 * Lyrics translation helper. Uses Google Translate's public web endpoint
 * (same free endpoint many browser extensions use), batched by lyric lines so
 * a whole song is usually one or two upstream requests. No API key required.
 */

const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const MAX_LINES = 400;
const MAX_LINE_CHARS = 600;
const MAX_TOTAL_CHARS = 12_000;
const CHUNK_CHARS = 1800;

const LANG_RE = /^[a-z]{2,3}(?:-[a-z]{2,4})?$/i;

async function fetchWithTimeout(url, ms = 12_000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Apple Mosaic Web)',
        Accept: 'application/json,text/plain,*/*',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function translateChunk(text, target, source = 'auto') {
  const qs = new URLSearchParams({
    client: 'gtx',
    sl: source || 'auto',
    tl: target,
    dt: 't',
    q: text,
  });
  const res = await fetchWithTimeout(`${ENDPOINT}?${qs.toString()}`);
  if (!res.ok) {
    const err = new Error(`Translation service returned ${res.status}`);
    err.status = res.status === 429 ? 429 : 502;
    throw err;
  }
  const data = await res.json();
  const segments = Array.isArray(data?.[0]) ? data[0] : [];
  return segments.map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : '')).join('');
}

export async function translateLines(input, targetRaw, sourceRaw = 'auto') {
  const target = String(targetRaw || '').trim();
  if (!LANG_RE.test(target)) {
    const err = new Error('Unsupported target language');
    err.status = 400;
    throw err;
  }
  const source = String(sourceRaw || 'auto').trim();
  const sourceLang = source === 'auto' ? 'auto' : LANG_RE.test(source) ? source : 'auto';
  if (!Array.isArray(input)) {
    const err = new Error('texts must be an array');
    err.status = 400;
    throw err;
  }
  const lines = input.slice(0, MAX_LINES).map((v) => String(v ?? '').slice(0, MAX_LINE_CHARS));
  const totalChars = lines.reduce((sum, line) => sum + line.length, 0);
  if (totalChars > MAX_TOTAL_CHARS) {
    const err = new Error('Text is too long to translate');
    err.status = 400;
    throw err;
  }
  const result = lines.map(() => '');
  const indexes = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim()) indexes.push(i);
  }
  if (!indexes.length) return result;

  // Group consecutive non-empty lines into newline-separated chunks.
  const chunks = [];
  let current = [];
  let currentChars = 0;
  for (const idx of indexes) {
    const line = lines[idx];
    if (current.length && currentChars + line.length + 1 > CHUNK_CHARS) {
      chunks.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(idx);
    currentChars += line.length + 1;
  }
  if (current.length) chunks.push(current);

  for (const chunk of chunks) {
    const joined = chunk.map((i) => lines[i]).join('\n');
    const translated = await translateChunk(joined, target, sourceLang);
    let parts = translated.split('\n');
    if (parts.length !== chunk.length) {
      // The service occasionally merges/splits lines; fall back to one request
      // per line for this chunk so every lyric line still maps correctly.
      parts = [];
      for (const idx of chunk) {
        const single = await translateChunk(lines[idx], target, sourceLang);
        parts.push(single.replace(/\r?\n/g, ' '));
      }
    }
    chunk.forEach((idx, n) => {
      result[idx] = String(parts[n] ?? '').trim();
    });
  }
  return result;
}
