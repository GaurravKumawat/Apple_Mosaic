/**
 * Artwork (iTunes Search API) + synced lyrics (LRCLIB) helpers, with caching.
 */
import { TTLCache, fetchWithTimeout } from './cache.mjs';

const cache = new TTLCache(2500);
const ART_TTL = 24 * 60 * 60_000;
const ART_MISS_TTL = 3 * 60_000;
const LYRICS_TTL = 6 * 60 * 60_000;
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ---------------------------------------------------------------------------
// iTunes artwork (+ Apple Music catalogue page fallback)
// ---------------------------------------------------------------------------
function normalize(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(feat\.?[^)]*\)|\[feat\.?[^\]]*\]|\(ft\.?[^)]*\)|\(with [^)]*\)/g, ' ')
    .replace(/\s*-\s*(single|ep|album)\s*$/i, ' ')
    .replace(/\b(remaster(ed)?|deluxe( edition)?|expanded edition|bonus track|explicit|clean|radio edit|single version|album version|original mix)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenScore(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.82;
  const ta = new Set(a.split(' ').filter((t) => t.length > 1));
  const tb = new Set(b.split(' ').filter((t) => t.length > 1));
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common++;
  return (2 * common) / (ta.size + tb.size);
}

function upscale(url) {
  if (!url) return '';
  return url
    .replace(/\{w\}x\{h\}[^{]*\{f\}/, '1000x1000bb.jpg')
    .replace(/\/\d+x\d+(bb|sr)?\.(jpg|png)$/i, '/1000x1000bb.jpg');
}

// The public iTunes Search API is aggressively rate-limited / bot-blocked from
// datacenter IPs (403/429). Trip a circuit breaker after consecutive failures so
// we go straight to the Apple Music catalogue fallback instead of stalling.
let itunesFailStreak = 0;
let itunesBlockedUntil = 0;

async function itunesSearch(params) {
  if (Date.now() < itunesBlockedUntil) throw new Error('iTunes temporarily unavailable');
  const qs = new URLSearchParams({ media: 'music', country: 'US', limit: '12', ...params });
  try {
    const res = await fetchWithTimeout(
      `https://itunes.apple.com/search?${qs.toString()}`,
      { headers: { 'User-Agent': 'AppleMusicWebClone/1.0', Accept: 'application/json' } },
      5000,
    );
    if (!res.ok) throw new Error(`iTunes responded ${res.status}`);
    const data = await res.json();
    itunesFailStreak = 0;
    return Array.isArray(data.results) ? data.results : [];
  } catch (err) {
    itunesFailStreak++;
    if (itunesFailStreak >= 2) itunesBlockedUntil = Date.now() + 4 * 60_000;
    throw err;
  }
}

// Fallback: Apple Music's own server-rendered search page embeds full catalogue
// results (songs / albums / artists) with official mzstatic artwork URLs.
const amPageCache = new TTLCache(800);
const amInflight = new Map();

function parseAppleMusicPage(html) {
  const m = html.match(/<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return [];
  let json;
  try {
    json = JSON.parse(m[1]);
  } catch {
    return [];
  }
  const sections = json?.data?.[0]?.data?.sections || [];
  const items = [];
  for (const s of sections) {
    const sid = String(s.id || '');
    const parts = sid.split(' - ');
    const sectionKind = parts.length > 1 ? parts[parts.length - 1].trim() : '';
    const isTop = sid.startsWith('top-search');
    for (const it of s.items || []) {
      const art = it?.artwork?.dictionary?.url;
      if (!art) continue;
      let kind = isTop ? String(it.itemKind || '') : sectionKind || String(it.itemKind || '');
      if (kind === 'songs') kind = 'song';
      else if (kind === 'albums') kind = 'album';
      else if (kind === 'artists') kind = 'artist';
      else if (kind === 'playlists') kind = 'playlist';
      else if (kind === 'music_video' || kind === 'musicVideo') kind = 'musicVideo';
      const title = it.title || it.titleLinks?.[0]?.title || '';
      let artist = it.subtitleLinks?.[0]?.title || '';
      if (isTop && !artist && typeof it.subtitle === 'string' && it.subtitle.includes('·')) {
        artist = it.subtitle.split('·').slice(1).join('·').trim();
      }
      if (!title) continue;
      items.push({ kind, title, artist, art: upscale(art) });
    }
  }
  return items;
}

async function appleMusicSearchPage(term) {
  const key = term.trim().toLowerCase();
  if (!key) return [];
  const hit = amPageCache.get(key);
  if (hit !== undefined) return hit;
  const pending = amInflight.get(key);
  if (pending) return pending;
  const p = (async () => {
    try {
      const res = await fetchWithTimeout(
        `https://music.apple.com/us/search?term=${encodeURIComponent(term)}`,
        {
          headers: {
            'User-Agent': BROWSER_UA,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        },
        9000,
      );
      if (!res.ok) throw new Error(`Apple Music page responded ${res.status}`);
      const items = parseAppleMusicPage(await res.text());
      amPageCache.set(key, items, items.length ? ART_TTL : 10 * 60_000);
      return items;
    } catch {
      amPageCache.set(key, [], 90_000);
      return [];
    } finally {
      amInflight.delete(key);
    }
  })();
  amInflight.set(key, p);
  return p;
}

function scoreCandidates(results, { nTitle, nArtist, nAlbum, wantAlbum, applyBias = false }) {
  let best = null;
  for (const r of results) {
    if (!r.url) continue;
    const rTitle = r.titleNorm;
    const rArtist = r.artistNorm;
    let titleScore = tokenScore(nTitle, rTitle);
    if (!wantAlbum && nAlbum) {
      // album-based fallback: compare album names
      titleScore = Math.max(titleScore, tokenScore(nAlbum, rTitle) * 0.92);
    }
    const artistScore = nArtist ? tokenScore(nArtist, rArtist) : 0;
    let score = nArtist ? titleScore * 0.68 + artistScore * 0.32 : titleScore;
    if (applyBias && r.bias) score += r.bias;
    if (!best || score > best.score) best = { url: r.url, score };
  }
  const threshold = nArtist ? 0.52 : 0.64;
  return best && best.score >= threshold ? best : null;
}

async function fromItunes({ title, artist, album, kind }) {
  const wantAlbum = kind === 'album' || (!title && !!album);
  const name = wantAlbum ? album || title : title;
  const term = [name, artist].filter(Boolean).join(' ').trim();
  if (!term) return null;

  const results = [];
  try {
    if (wantAlbum) {
      results.push(...(await itunesSearch({ term, entity: 'album', limit: '12' })));
    } else {
      results.push(...(await itunesSearch({ term, entity: 'song', limit: '10' })));
      // Some tracks only surface as albums; try album search as a secondary source.
      if (album) {
        try {
          results.push(
            ...(await itunesSearch({ term: [album, artist].filter(Boolean).join(' '), entity: 'album', limit: '5' })),
          );
        } catch {
          /* ignore secondary failure */
        }
      }
    }
  } catch {
    return null;
  }

  const mapped = [];
  for (const r of results) {
    const artwork = r.artworkUrl100 || r.artworkUrl60 || '';
    if (!artwork) continue;
    const isAlbumResult = r.collectionName && !r.trackName;
    mapped.push({
      url: upscale(artwork),
      titleNorm: normalize(isAlbumResult ? r.collectionName : r.trackName || r.collectionName || ''),
      artistNorm: normalize(r.artistName || ''),
    });
  }
  return scoreCandidates(mapped, {
    nTitle: normalize(name),
    nArtist: normalize(artist),
    nAlbum: normalize(album),
    wantAlbum,
  });
}

async function fromAppleMusicPage({ title, artist, album, kind }) {
  if (kind === 'artist') {
    const name = (title || artist || '').trim();
    if (!name) return null;
    const items = await appleMusicSearchPage(name);
    const nName = normalize(name);
    let best = null;
    for (const r of items) {
      if (r.kind !== 'artist') continue;
      const score = tokenScore(nName, normalize(r.title));
      if (!best || score > best.score) best = { url: r.art, score };
    }
    return best && best.score >= 0.7 ? { url: best.url } : null;
  }

  const wantAlbum = kind === 'album' || (!title && !!album);
  const name = wantAlbum ? album || title : title;
  if (!name) return null;
  const term = [name, artist].filter(Boolean).join(' ').trim();
  const items = await appleMusicSearchPage(term);
  const allowed = wantAlbum ? ['album', 'song'] : ['song', 'album'];
  const mapped = items
    .filter((r) => allowed.includes(r.kind))
    .map((r) => ({
      url: r.art,
      titleNorm: normalize(r.title),
      artistNorm: normalize(r.artist),
      // Slight preference for the exact result type.
      bias: (wantAlbum ? r.kind === 'album' : r.kind === 'song') ? 0 : -0.015,
    }));
  return scoreCandidates(mapped, {
    nTitle: normalize(name),
    nArtist: normalize(artist),
    nAlbum: normalize(album),
    wantAlbum,
    applyBias: true,
  });
}

const artInflight = new Map();

/**
 * Find hi-res cover art on the iTunes / Apple Music catalogue.
 * @param {{title?:string, artist?:string, album?:string, kind?:'song'|'album'|'artist'}} q
 */
export async function findArtwork({ title = '', artist = '', album = '', kind = 'song' }) {
  const k = kind === 'album' ? 'album' : kind === 'artist' ? 'artist' : 'song';
  const cacheKey = `art:${k}:${normalize(title)}|${normalize(artist)}|${normalize(album)}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;
  const pending = artInflight.get(cacheKey);
  if (pending) return pending;

  const p = (async () => {
    let hit = null;
    if (k !== 'artist') {
      hit = await fromItunes({ title, artist, album, kind: k }).catch(() => null);
    }
    if (!hit) {
      hit = await fromAppleMusicPage({ title, artist, album, kind: k }).catch(() => null);
    }
    const answer = hit ? { url: hit.url } : { url: null };
    cache.set(cacheKey, answer, hit ? ART_TTL : ART_MISS_TTL);
    return answer;
  })().finally(() => artInflight.delete(cacheKey));

  artInflight.set(cacheKey, p);
  return p;
}

// ---------------------------------------------------------------------------
// Synced lyrics: Lastwave Lyrics (word-by-word) with LRCLIB fallback
// ---------------------------------------------------------------------------
const LASTWAVE_BASE = (process.env.LASTWAVE_API_BASE || 'https://clashgram.org').replace(/\/+$/, '');
const LASTWAVE_UA = 'AppleMusicWebClone/1.0 (Apple Music Web local player)';
const round2 = (n) => Math.round(n * 100) / 100;

function parseStamp(m) {
  let frac = 0;
  if (m[3] !== undefined) frac = Number(m[3]) / Math.pow(10, m[3].length);
  return Number(m[1]) * 60 + Number(m[2]) + frac;
}

/**
 * Lastwave (and enhanced LRC) word tokens frequently omit the spaces between
 * words, e.g. ["I", "was", "a", "ghost"]. Rebuild each token's text from the
 * fully spaced lyric line so karaoke rendering keeps natural word spacing.
 * Returns null when tokens cannot be aligned to the line text.
 */
function alignWordTextToLine(words, lineText) {
  if (!Array.isArray(words) || !words.length || !lineText) return null;
  const cleanText = String(lineText).replace(/\s+/g, ' ').trim();
  if (!cleanText) return null;
  const strip = (s) => String(s || '').replace(/\s+/g, '');
  const strippedWords = words.map((w) => strip(w.text));
  if (strippedWords.join('') !== strip(cleanText)) return null;

  const spans = [];
  let pos = 0;
  for (const token of strippedWords) {
    while (pos < cleanText.length && /\s/.test(cleanText[pos])) pos++;
    const start = pos;
    let matched = 0;
    while (pos < cleanText.length && matched < token.length) {
      const ch = cleanText[pos];
      if (/\s/.test(ch)) {
        pos++;
        continue;
      }
      if (ch !== token[matched]) return null;
      pos++;
      matched++;
    }
    if (matched !== token.length) return null;
    spans.push({ start });
  }
  return words.map((word, i) => {
    const end = i + 1 < spans.length ? spans[i + 1].start : cleanText.length;
    return { ...word, text: cleanText.slice(spans[i].start, end) };
  });
}

function parseLrc(lrc) {
  if (!lrc) return null;
  const lines = [];
  const lineTimeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const wordTimeRe = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
  for (const raw of String(lrc).split(/\r?\n/)) {
    lineTimeRe.lastIndex = 0;
    const stamps = [];
    let m;
    while ((m = lineTimeRe.exec(raw))) stamps.push(parseStamp(m));
    if (!stamps.length) continue;
    const body = raw.replace(lineTimeRe, '');

    // Enhanced LRC (`[mm:ss.xx] <mm:ss.xx>word ...`) carries word timing too.
    let words;
    if (stamps.length === 1 && /<\d{1,3}:\d{1,2}/.test(body)) {
      wordTimeRe.lastIndex = 0;
      const tags = [];
      let wm;
      while ((wm = wordTimeRe.exec(body))) {
        tags.push({ start: wm.index, end: wm.index + wm[0].length, time: parseStamp(wm) });
      }
      const collected = [];
      for (let i = 0; i < tags.length; i++) {
        const chunk = body.slice(tags[i].end, i + 1 < tags.length ? tags[i + 1].start : body.length);
        if (chunk) collected.push({ text: chunk, time: tags[i].time });
      }
      if (collected.length > 1) {
        words = collected.map((w, i) => {
          const next = collected[i + 1]?.time;
          const out = { text: w.text, time: round2(w.time) };
          if (next != null && next > w.time) out.end = round2(next);
          return out;
        });
      }
    }

    const text = body.replace(wordTimeRe, '').trim();
    const alignedWords = words ? alignWordTextToLine(words, text) : null;
    for (const t of stamps) {
      const line = { time: round2(t), text };
      if (alignedWords) line.words = alignedWords;
      lines.push(line);
    }
  }
  if (!lines.length) return null;
  lines.sort((a, b) => a.time - b.time);
  // Drop leading empty metadata lines but keep instrumental gaps as empty lines for spacing.
  return lines.filter((l, i) => l.text !== '' || (i > 0 && lines[i - 1].text !== ''));
}

/** Convert a Lastwave `/v1/lyrics` payload into the app's LyricLine shape. */
function mapLastwaveRecord(rec) {
  const rawLines = Array.isArray(rec?.lines) ? rec.lines : [];
  const lines = [];
  for (const raw of rawLines) {
    const startMs = Number(raw?.start);
    if (!Number.isFinite(startMs)) continue;

    let words;
    if (Array.isArray(raw.words) && raw.words.length) {
      const list = raw.words
        .map((w) => ({
          text: String(w?.text ?? ''),
          startMs: Number(w?.start),
          endMs: w?.end != null ? Number(w.end) : undefined,
        }))
        .filter((w) => w.text.length > 0 && Number.isFinite(w.startMs))
        .sort((a, b) => a.startMs - b.startMs);
      const lineEndMs = raw.end != null && Number.isFinite(Number(raw.end)) ? Number(raw.end) : undefined;
      if (list.length) {
        words = list.map((w, i) => {
          const next = list[i + 1]?.startMs;
          let endMs = Number.isFinite(w.endMs) ? w.endMs : undefined;
          if (endMs == null || endMs <= w.startMs) {
            if (next != null && next > w.startMs) endMs = next;
            else if (lineEndMs != null && lineEndMs > w.startMs) endMs = lineEndMs;
          }
          return {
            text: w.text,
            time: round2(w.startMs / 1000),
            ...(endMs != null && endMs > w.startMs ? { end: round2(endMs / 1000) } : {}),
          };
        });
      }
    }

    const text =
      String(raw?.text ?? '').replace(/\s+/g, ' ').trim() ||
      (words ? words.map((w) => w.text).join('').trim() : '');
    if (!text) continue;
    const alignedWords = words ? alignWordTextToLine(words, text) : null;
    const line = { time: round2(startMs / 1000), text };
    if (raw?.end != null && Number.isFinite(Number(raw.end))) line.end = round2(Number(raw.end) / 1000);
    if (alignedWords) line.words = alignedWords;
    if (raw?.isBg) line.bg = true;
    lines.push(line);
  }
  if (!lines.length) return null;
  lines.sort((a, b) => a.time - b.time);
  return {
    found: true,
    synced: true,
    wordSynced: lines.some((l) => l.words && l.words.length > 0),
    lines,
    plain: lines.map((l) => l.text).join('\n'),
    instrumental: false,
    trackName: rec.title,
    artistName: rec.artist,
    albumName: rec.album || undefined,
    duration: rec.durationMs ? Math.round(Number(rec.durationMs) / 1000) : undefined,
    source: 'Lastwave',
  };
}

async function fetchLastwaveLyrics({ title, artist, album, duration, ytId }) {
  if (!ytId && (!title || !artist)) return null;
  const qs = new URLSearchParams();
  if (title) qs.set('title', title);
  if (artist) qs.set('artist', artist);
  if (album) qs.set('album', album);
  if (duration) qs.set('duration', String(duration));
  if (ytId) qs.set('yt_id', ytId);
  const res = await fetchWithTimeout(
    `${LASTWAVE_BASE}/v1/lyrics?${qs.toString()}`,
    {
      headers: {
        'User-Agent': LASTWAVE_UA,
        'X-Client-ID': 'apple-music-web-clone',
        Accept: 'application/json',
      },
    },
    7000,
  );
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return mapLastwaveRecord(data);
}

function pickBest(results, { title, artist, duration }) {
  const nTitle = normalize(title);
  const nArtist = normalize(artist);
  let best = null;
  for (const r of results || []) {
    if (!r.syncedLyrics && !r.plainLyrics) continue;
    const t = tokenScore(nTitle, normalize(r.trackName));
    const a = tokenScore(nArtist, normalize(r.artistName));
    let score = t * 0.65 + a * 0.35;
    if (r.syncedLyrics) score += 0.15;
    if (duration && r.duration) {
      const diff = Math.abs(Number(r.duration) - Number(duration));
      if (diff <= 2) score += 0.12;
      else if (diff > 12) score -= 0.15;
    }
    if (!best || score > best.score) best = { ...r, score };
  }
  return best;
}

export async function getLyrics({ title = '', artist = '', album = '', duration = '', id = '' }) {
  const dur = Number(duration) > 0 ? Math.round(Number(duration)) : 0;
  const ytId = /^[\w-]{6,20}$/.test(String(id || '')) ? String(id) : '';
  const cacheKey = `lyr:${ytId}:${normalize(title)}|${normalize(artist)}|${dur}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;

  const cleanTitle = String(title).replace(/\s*[\(\[].*?(official|lyrics?|video|audio|visualizer|hd|4k).*?[\)\]]\s*/gi, ' ').trim();
  const cleanArtist = String(artist).split(/,|&|feat\.?/i)[0].trim();
  const headers = { 'User-Agent': 'AppleMusicWebClone/1.0 (https://github.com/)' };

  // 1) Lastwave Lyrics — word-by-word timing when available (line-synced otherwise).
  try {
    const lw = await fetchLastwaveLyrics({
      title: cleanTitle,
      artist: cleanArtist,
      album: album || undefined,
      duration: dur || undefined,
      ytId: ytId || undefined,
    });
    if (lw?.found) {
      cache.set(cacheKey, lw, LYRICS_TTL);
      return lw;
    }
  } catch {
    /* Lastwave unavailable or rate limited — fall back to LRCLIB */
  }

  const tryGet = async () => {
    if (!dur) return null;
    const qs = new URLSearchParams({ artist_name: cleanArtist, track_name: cleanTitle, album_name: album || '', duration: String(dur) });
    const res = await fetchWithTimeout(`https://lrclib.net/api/get?${qs.toString()}`, { headers }, 8000);
    if (!res.ok) return null;
    return res.json();
  };
  const trySearch = async (track, artistName) => {
    const qs = new URLSearchParams({ track_name: track, artist_name: artistName });
    const res = await fetchWithTimeout(`https://lrclib.net/api/search?${qs.toString()}`, { headers }, 8000);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  };

  let record = null;
  try {
    record = await tryGet();
  } catch {
    record = null;
  }
  if (!record || (!record.syncedLyrics && !record.plainLyrics)) {
    try {
      const results = await trySearch(cleanTitle, cleanArtist);
      record = pickBest(results, { title: cleanTitle, artist: cleanArtist, duration: dur });
    } catch {
      record = null;
    }
  }
  if ((!record || (!record.syncedLyrics && !record.plainLyrics)) && cleanArtist) {
    // Last resort: free-text search.
    try {
      const qs = new URLSearchParams({ q: `${cleanTitle} ${cleanArtist}` });
      const res = await fetchWithTimeout(`https://lrclib.net/api/search?${qs.toString()}`, { headers }, 8000);
      if (res.ok) record = pickBest(await res.json(), { title: cleanTitle, artist: cleanArtist, duration: dur });
    } catch {
      /* ignore */
    }
  }

  let answer;
  if (!record) {
    answer = { found: false, synced: false, lines: null, plain: null, source: 'LRCLIB' };
  } else {
    const lines = parseLrc(record.syncedLyrics);
    answer = {
      found: true,
      synced: !!lines,
      wordSynced: !!(lines && lines.some((l) => l.words && l.words.length > 0)),
      lines,
      plain: record.plainLyrics || null,
      instrumental: !!record.instrumental,
      trackName: record.trackName,
      artistName: record.artistName,
      albumName: record.albumName,
      duration: record.duration,
      source: 'LRCLIB',
    };
  }
  cache.set(cacheKey, answer, answer.found ? LYRICS_TTL : 15 * 60_000);
  return answer;
}

/**
 * Plain (unsynced) lyrics from LRCLIB, used when embedding lyrics into
 * downloaded files. Falls back to stripping timestamps from synced lyrics.
 */
export async function getPlainLyrics({ title = '', artist = '', album = '', duration = '' }) {
  const rawTitle = String(title || '').trim();
  const cleanTitle =
    rawTitle
      .replace(/\s*[\(\[].*?(official|lyrics?|video|audio|visualizer|hd|4k).*?[\)\]]\s*/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim() || rawTitle;
  const rawArtist = String(artist || '').trim();
  const cleanArtist = rawArtist.split(/,|&|feat\.?/i)[0].trim() || rawArtist;
  const dur = Number(duration) > 0 ? Math.round(Number(duration)) : 0;
  if (!cleanTitle) return null;

  const cacheKey = `plainlyr:${normalize(cleanTitle)}|${normalize(cleanArtist)}|${normalize(album)}|${dur}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;

  const headers = { 'User-Agent': 'AppleMusicWebClone/1.0 (https://github.com/)' };
  const toPlain = (rec) => {
    if (!rec) return null;
    const plain = rec.plainLyrics && String(rec.plainLyrics).trim();
    if (plain) return plain;
    if (rec.syncedLyrics) {
      const lines = parseLrc(rec.syncedLyrics);
      const text = lines
        ? lines
            .map((l) => l.text)
            .filter(Boolean)
            .join('\n')
        : '';
      if (text.trim()) return text;
    }
    return null;
  };

  let text = null;
  try {
    if (dur) {
      const qs = new URLSearchParams({
        artist_name: cleanArtist,
        track_name: cleanTitle,
        album_name: album || '',
        duration: String(dur),
      });
      const res = await fetchWithTimeout(`https://lrclib.net/api/get?${qs.toString()}`, { headers }, 8000);
      if (res.ok) text = toPlain(await res.json());
    }
  } catch {
    /* ignore */
  }
  if (!text) {
    try {
      const qs = new URLSearchParams({ track_name: cleanTitle, artist_name: cleanArtist });
      const res = await fetchWithTimeout(`https://lrclib.net/api/search?${qs.toString()}`, { headers }, 8000);
      if (res.ok) {
        const results = await res.json();
        text = toPlain(pickBest(Array.isArray(results) ? results : [], { title: cleanTitle, artist: cleanArtist, duration: dur }));
      }
    } catch {
      /* ignore */
    }
  }
  if (!text) {
    try {
      const qs = new URLSearchParams({ q: `${cleanTitle} ${cleanArtist}`.trim() });
      const res = await fetchWithTimeout(`https://lrclib.net/api/search?${qs.toString()}`, { headers }, 8000);
      if (res.ok) {
        const results = await res.json();
        text = toPlain(pickBest(Array.isArray(results) ? results : [], { title: cleanTitle, artist: cleanArtist, duration: dur }));
      }
    } catch {
      /* ignore */
    }
  }

  cache.set(cacheKey, text, text ? LYRICS_TTL : 30 * 60_000);
  return text;
}
