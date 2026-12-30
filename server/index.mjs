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
import { getProxiedImage } from './imgproxy.mjs';
import { streamBulkZip, notePreparedTrack } from './bulk.mjs';
import { prepareTaggedTrack } from './tagger.mjs';
import { parseCleanMode, parseHideVideos } from './clean.mjs';
import { translateLines } from './translate.mjs';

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

const hideVideosOf = (req) => parseHideVideos(req.query.hideVideos);

app.get('/api/home', wrap(async (req, res) => res.json(await getHome(parseCleanMode(str(req.query.clean)), hideVideosOf(req)))));
app.get('/api/new', wrap(async (req, res) => res.json(await getNew(parseCleanMode(str(req.query.clean)), hideVideosOf(req)))));
app.get('/api/playlists', wrap(async (req, res) => res.json(await getPlaylists(parseCleanMode(str(req.query.clean))))));

app.get('/api/mood', wrap(async (req, res) => {
  const params = str(req.query.params);
  if (!params) return res.status(400).json({ error: 'params is required' });
  res.json(await getMood(params, str(req.query.name), parseCleanMode(str(req.query.clean))));
}));

app.get('/api/search', wrap(async (req, res) => {
  const q = str(req.query.q);
  const type = str(req.query.type) || 'all';
  if (!q.trim()) return res.json({ query: '', top: null, songs: [], videos: [], albums: [], artists: [], playlists: [] });
  res.json(await search(q, type, parseCleanMode(str(req.query.clean)), hideVideosOf(req)));
}));

app.get('/api/suggest', wrap(async (req, res) => {
  res.json(await suggestRich(str(req.query.q), parseCleanMode(str(req.query.clean)), hideVideosOf(req)));
}));

app.get('/api/album/:id', wrap(async (req, res) => {
  const id = str(req.params.id);
  if (!/^[\w-]+$/.test(id)) return res.status(400).json({ error: 'Invalid album id' });
  res.json(await getAlbum(id, hideVideosOf(req)));
}));

app.get('/api/playlist/:id', wrap(async (req, res) => {
  const id = str(req.params.id);
  if (!/^[\w-]+$/.test(id)) return res.status(400).json({ error: 'Invalid playlist id' });
  res.json(await getPlaylist(id, hideVideosOf(req)));
}));

app.get('/api/artist/:id', wrap(async (req, res) => {
  const id = str(req.params.id);
  if (!/^[\w-]+$/.test(id)) return res.status(400).json({ error: 'Invalid artist id' });
  res.json(await getArtist(id, hideVideosOf(req)));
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
  res.json({ tracks: await getAutoplay(id, hideVideosOf(req)) });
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

app.post('/api/translate', express.json({ limit: '256kb' }), wrap(async (req, res) => {
  const texts = req.body?.texts;
  const target = str(req.body?.target);
  const source = str(req.body?.source) || 'auto';
  try {
    const translations = await translateLines(texts, target, source);
    res.json({ translations, target });
  } catch (err) {
    if (err?.status === 400) return res.status(400).json({ error: err.message || 'Invalid translation request' });
    if (err?.status === 429) return res.status(429).json({ error: 'Translation is busy right now. Try again in a moment.' });
    res.status(502).json({ error: 'Translation service is unavailable right now.' });
  }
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
app.get('/api/img', wrap(async (req, res) => {
  let hit;
  try {
    hit = await getProxiedImage(str(req.query.u));
  } catch (err) {
    if (err?.status === 400) return res.status(400).json({ error: err.message });
    return res.status(err?.status || 502).json({ error: 'Image fetch failed' });
  }
  res.setHeader('Content-Type', hit.type);
  res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
  res.send(hit.buf);
}));

app.get('/api/instances', (req, res) => res.json({ instances: instanceStatus() }));

// Bulk library download: streams a ZIP of tagged .m4a files (metadata, iTunes
// artwork and LRCLIB plain lyrics embedded). Accepts JSON or form submissions.
const bulkBody = [express.urlencoded({ extended: false, limit: '4mb' }), express.json({ limit: '4mb' })];
const bulkJobRe = /^[a-zA-Z0-9_-]{8,80}$/;

function parseBulkTrackMeta(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 12_000) return null;
  try {
    return JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

// Browser-assisted bulk preparation: when the backend host's egress is blocked
// by YouTube, the browser fetches audio over its own connection (the same path
// individual downloads use) and uploads each track here one at a time. The
// server tags/caches it for the final streaming ZIP job.
app.post(
  '/api/download/bulk/prepare',
  express.raw({ type: () => true, limit: '64mb' }),
  wrap(async (req, res) => {
    const job = str(req.query.job);
    if (!bulkJobRe.test(job)) return res.status(400).json({ error: 'Invalid bulk download job' });
    const track = parseBulkTrackMeta(str(req.query.meta));
    if (!track || !/^[\w-]{6,20}$/.test(String(track.id || ''))) {
      return res.status(400).json({ error: 'Invalid track metadata' });
    }
    if (!Buffer.isBuffer(req.body) || req.body.length < 20_000) {
      return res.status(400).json({ error: 'Downloaded audio file was empty' });
    }
    try {
      const tagged = await prepareTaggedTrack(track, req.body, {
        quality: str(req.query.quality) || 'standard',
        jobId: job,
      });
      res.json({
        ok: true,
        filename: tagged.filename,
        bytes: req.body.length,
        nextDelayMs: notePreparedTrack(job),
      });
    } catch (err) {
      const message = err?.message || 'Could not prepare this track';
      res.status(/Invalid|empty/i.test(message) ? 400 : 502).json({ error: message });
    }
  }),
);

app.post('/api/download/bulk', bulkBody, wrap(async (req, res) => {
  let tracks = req.body?.tracks;
  if (typeof tracks === 'string') {
    try {
      tracks = JSON.parse(tracks);
    } catch {
      tracks = [];
    }
  }
  let prepErrors = req.body?.prepErrors;
  if (typeof prepErrors === 'string') {
    try {
      prepErrors = JSON.parse(prepErrors);
    } catch {
      prepErrors = [];
    }
  }
  if (!Array.isArray(tracks) || !tracks.length) {
    return res.status(400).json({ error: 'No tracks selected' });
  }
  const jobId = str(req.body?.job);
  const started = await streamBulkZip(req, res, tracks, {
    quality: str(req.body?.quality) || 'standard',
    name: str(req.body?.name) || 'Apple Music',
    jobId: bulkJobRe.test(jobId) ? jobId : '',
    prepErrors: Array.isArray(prepErrors) ? prepErrors : [],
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
