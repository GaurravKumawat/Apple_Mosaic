import express from 'express';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  getHome, getNew, getPlaylists, getMood, search, suggestRich, getAlbum, getPlaylist, getArtist, getAutoplay,
} from './ytmusic.mjs';
import { getStream, relayAudio, instanceStatus } from './stream.mjs';
import { findArtwork, getLyrics } from './media.mjs';
import { getAudioFile, buildDownloadFilename } from './download.mjs';
import { TTLCache, fetchWithTimeout } from './cache.mjs';
import { streamBulkZip } from './bulk.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT) || 8787;

const app = express();
app.disable('x-powered-by');
app.use(compression());

// CORS for split hosting (e.g. Vercel frontend + separate Docker backend).
// CORS_ORIGINS is a comma-separated allowlist of frontend origins; unset or `*`
// allows any origin. The API is public and cookie-free, so this is safe by default.
const CORS_ORIGINS = (process.env.CORS_ORIGINS || process.env.CORS_ORIGIN || '*')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const ALLOW_ANY_ORIGIN = !CORS_ORIGINS.length || CORS_ORIGINS.includes('*');
const EXPOSED_HEADERS = 'Content-Disposition, Content-Length, Content-Range, Accept-Ranges, X-Download-Source';

app.use('/api', (req, res, next) => {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
  if (ALLOW_ANY_ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else {
    // Responses depend on Origin; keep browser/CDN caches keyed per origin so a
    // no-Origin image/download load never poisons a later CORS fetch.
    res.vary('Origin');
    if (origin && CORS_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
    }
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || 'Content-Type, Range');
  res.setHeader('Access-Control-Expose-Headers', EXPOSED_HEADERS);
  res.setHeader('Access-Control-Max-Age', '86400');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const str = (v) => (typeof v === 'string' ? v : '');

app.get('/api/health', (req, res) => {
  res.json({ ok: true, uptime: process.uptime(), now: Date.now() });
});

app.get('/api/home', wrap(async (req, res) => res.json(await getHome())));
app.get('/api/new', wrap(async (req, res) => res.json(await getNew())));
app.get('/api/playlists', wrap(async (req, res) => res.json(await getPlaylists())));

app.get('/api/mood', wrap(async (req, res) => {
  const params = str(req.query.params);
  if (!params) return res.status(400).json({ error: 'params is required' });
  res.json(await getMood(params, str(req.query.name)));
}));

app.get('/api/search', wrap(async (req, res) => {
  const q = str(req.query.q);
  const type = str(req.query.type) || 'all';
  if (!q.trim()) return res.json({ query: '', top: null, songs: [], albums: [], artists: [], playlists: [] });
  res.json(await search(q, type));
}));

app.get('/api/suggest', wrap(async (req, res) => {
  res.json(await suggestRich(str(req.query.q)));
}));

app.get('/api/album/:id', wrap(async (req, res) => {
  const id = str(req.params.id);
  if (!/^[\w-]+$/.test(id)) return res.status(400).json({ error: 'Invalid album id' });
  res.json(await getAlbum(id));
}));

app.get('/api/playlist/:id', wrap(async (req, res) => {
  const id = str(req.params.id);
  if (!/^[\w-]+$/.test(id)) return res.status(400).json({ error: 'Invalid playlist id' });
  res.json(await getPlaylist(id));
}));

app.get('/api/artist/:id', wrap(async (req, res) => {
  const id = str(req.params.id);
  if (!/^[\w-]+$/.test(id)) return res.status(400).json({ error: 'Invalid artist id' });
  res.json(await getArtist(id));
}));

app.get('/api/stream/:id', wrap(async (req, res) => {
  const id = str(req.params.id);
  if (!/^[\w-]{6,20}$/.test(id)) return res.status(400).json({ error: 'Invalid video id' });
  res.json(await getStream(id));
}));

// Endless autoplay: similar songs radio seeded from a track ("Continue Playing").
app.get('/api/autoplay/:id', wrap(async (req, res) => {
  const id = str(req.params.id);
  if (!/^[\w-]{6,20}$/.test(id)) return res.status(400).json({ error: 'Invalid video id' });
  res.json({ tracks: await getAutoplay(id) });
}));

app.get('/api/audio/:id', wrap(relayAudio));

// Full-track download (yt-dlp → itag 140 .m4a). Supports Range requests so it
// doubles as the source for offline caching in the browser.
app.get('/api/download/:id', wrap(async (req, res) => {
  const id = str(req.params.id);
  if (!/^[\w-]{6,20}$/.test(id)) return res.status(400).json({ error: 'Invalid video id' });
  let file;
  try {
    file = await getAudioFile(id, str(req.query.quality) || 'standard');
  } catch (err) {
    return res.status(err?.status || 502).json({ error: err?.message || 'Unable to download this track right now' });
  }
  const name = buildDownloadFilename({ title: str(req.query.title), artist: str(req.query.artist) }, id);
  const asciiName =
    name.replace(/[^\x20-\x7E]/g, '').replace(/["\\;]/g, '').replace(/\.m4a$/, '').trim() + '.m4a' || `${id}.m4a`;
  res.sendFile(
    file.path,
    {
      acceptRanges: true,
      headers: {
        'Content-Type': 'audio/mp4',
        'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Cache-Control': 'private, max-age=3600',
        'X-Download-Source': file.source,
      },
    },
    (err) => {
      if (err && !res.headersSent) {
        res.status(err.status || 500).json({ error: 'Failed to send the downloaded file' });
      }
    },
  );
}));

app.get('/api/lyrics', wrap(async (req, res) => {
  res.json(await getLyrics({
    title: str(req.query.title),
    artist: str(req.query.artist),
    album: str(req.query.album),
    duration: str(req.query.duration),
    id: str(req.query.id),
  }));
}));

app.get('/api/artwork', wrap(async (req, res) => {
  const rawKind = str(req.query.kind);
  const kind = rawKind === 'album' ? 'album' : rawKind === 'artist' ? 'artist' : 'song';
  res.json(await findArtwork({
    title: str(req.query.title),
    artist: str(req.query.artist),
    album: str(req.query.album),
    kind,
  }));
}));

// Image proxy for artwork that lacks CORS headers (e.g. YouTube Music "radio art").
const imgCache = new TTLCache(600);
const IMG_HOSTS = new Set([
  'music.youtube.com',
  'yt3.googleusercontent.com',
  'yt3.ggpht.com',
  'i.ytimg.com',
  'lh3.googleusercontent.com',
  'is1-ssl.mzstatic.com',
  'is2-ssl.mzstatic.com',
  'is3-ssl.mzstatic.com',
  'is4-ssl.mzstatic.com',
  'is5-ssl.mzstatic.com',
]);
const imgInflight = new Map();

// Google's thumbnail URLs accept an on-the-fly resize directive. Cards render at
// ~200 CSS px (≈400 device px on retina), so ask for 400px variants instead of
// the full 544px images to cut bytes and upstream latency.
function shrinkGoogleThumb(url) {
  if (url.hostname !== 'yt3.googleusercontent.com' && url.hostname !== 'yt3.ggpht.com' && url.hostname !== 'lh3.googleusercontent.com') {
    return url;
  }
  const shrunk = url.href.replace(/=w\d+-h\d+(-[a-z0-9,-]+)?$/i, '=w400-h400$1');
  return shrunk !== url.href ? new URL(shrunk) : url;
}

async function fetchImage(url) {
  const upstream = await fetchWithTimeout(url.href, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Referer: 'https://music.youtube.com/',
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    },
  }, 12000);
  if (!upstream.ok) {
    upstream.body?.cancel?.().catch(() => {});
    const err = new Error(`Upstream responded ${upstream.status}`);
    err.status = upstream.status === 404 ? 404 : 502;
    throw err;
  }
  const type = upstream.headers.get('content-type') || 'image/jpeg';
  if (!/^image\//i.test(type)) {
    upstream.body?.cancel?.().catch(() => {});
    const err = new Error('Upstream did not return an image');
    err.status = 502;
    throw err;
  }
  const buf = Buffer.from(await upstream.arrayBuffer());
  return { buf, type };
}

app.get('/api/img', wrap(async (req, res) => {
  const raw = str(req.query.u);
  let url;
  try {
    url = new URL(raw);
  } catch {
    return res.status(400).json({ error: 'Invalid image url' });
  }
  const hostOk =
    url.protocol === 'https:' &&
    IMG_HOSTS.has(url.hostname) &&
    (url.hostname !== 'music.youtube.com' || url.pathname.startsWith('/image/'));
  if (!hostOk) return res.status(400).json({ error: 'Image host not allowed' });
  const key = shrinkGoogleThumb(url).href;
  let hit = imgCache.get(key);
  if (!hit) {
    let pending = imgInflight.get(key);
    if (!pending) {
      pending = fetchImage(new URL(key))
        .then((result) => {
          imgCache.set(key, result, 6 * 60 * 60_000);
          return result;
        })
        .finally(() => imgInflight.delete(key));
      imgInflight.set(key, pending);
    }
    try {
      hit = await pending;
    } catch (err) {
      return res.status(err.status || 502).json({ error: 'Image fetch failed' });
    }
  }
  res.setHeader('Content-Type', hit.type);
  res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
  res.send(hit.buf);
}));

app.get('/api/instances', (req, res) => res.json({ instances: instanceStatus() }));

// TEMPORARY: audio-source reachability probe for deployed backend debugging.
app.get('/api/diag/:id', wrap(async (req, res) => {
  const id = str(req.params.id);
  if (!/^[\w-]{6,20}$/.test(id)) return res.status(400).json({ error: 'Invalid video id' });
  const { runDiagnostics } = await import('./diag.mjs');
  res.json(await runDiagnostics(id));
}));

// Bulk library download: streams a ZIP of tagged .m4a files (metadata, iTunes
// artwork and LRCLIB plain lyrics embedded). Accepts JSON or form submissions.
const bulkBody = [express.urlencoded({ extended: false, limit: '4mb' }), express.json({ limit: '4mb' })];
app.post('/api/download/bulk', bulkBody, wrap(async (req, res) => {
  let tracks = req.body?.tracks;
  if (typeof tracks === 'string') {
    try {
      tracks = JSON.parse(tracks);
    } catch {
      tracks = [];
    }
  }
  if (!Array.isArray(tracks) || !tracks.length) {
    return res.status(400).json({ error: 'No tracks selected' });
  }
  const started = await streamBulkZip(req, res, tracks, {
    quality: str(req.body?.quality) || 'standard',
    name: str(req.body?.name) || 'Apple Music',
  });
  if (!started && !res.headersSent) res.status(400).json({ error: 'No valid tracks selected' });
}));

// ---------------------------------------------------------------------------
// Static frontend (production build) + SPA fallback
// ---------------------------------------------------------------------------
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST, {
    index: false,
    setHeaders(res, filePath) {
      if (/\.(js|css|woff2?|png|jpg|jpeg|svg|webp|ico)$/i.test(filePath) && !/(^|[\\/])sw\.js$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  }));
  app.get(/^\/(?!api\/).*/, (req, res, next) => {
    if (req.method !== 'GET') return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(DIST, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.type('text/plain').send('Apple Music Web API is running. Start the Vite dev server on :5173 (npm run dev) or build the frontend (npm run build && npm start).');
  });
}

// 404 for unknown API routes
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Central error handler
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status) || 502;
  const message = err?.name === 'AbortError' ? 'Upstream request timed out' : err?.message || 'Unexpected error';
  console.error(`[api] ${req.method} ${req.originalUrl} -> ${status}: ${message}`);
  res.status(status).json({ error: message });
});

app.listen(PORT, () => {
  console.log(`\n  ♪ Apple Music Web server ready on http://localhost:${PORT}`);
  console.log(`    API:  http://localhost:${PORT}/api/health`);
  if (!fs.existsSync(DIST)) console.log('    (frontend dev server expected on http://localhost:5173)\n');
});
