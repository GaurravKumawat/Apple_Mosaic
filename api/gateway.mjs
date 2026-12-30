/**
 * Vercel metadata API: YouTube Music browse/search, artwork, lyrics and the
 * image proxy run here (close to the frontend), while the Docker/Render backend
 * is kept for yt-dlp downloads and audio relay fallback.
 *
 * Every `/api/*` request is rewritten here by `vercel.json` (Vercel's
 * zero-config `api/` functions only match one path segment, so nested routes
 * like `/api/album/:id` are forwarded via the `__am_path` query parameter).
 *
 * The same routes stay available on the Express server for local development
 * and combined/self-hosted deployments.
 */
import {
  getHome, getNew, getPlaylists, getMood, search, suggestRich, getAlbum, getPlaylist, getArtist, getAutoplay,
} from '../server/ytmusic.mjs';
import { getStream } from '../server/stream.mjs';
import { findArtwork, getLyrics } from '../server/media.mjs';
import { getProxiedImage } from '../server/imgproxy.mjs';
import { parseCleanMode, parseHideVideos } from '../server/clean.mjs';
import { translateLines } from '../server/translate.mjs';

const str = (v) => (typeof v === 'string' ? v : '');

// `s-maxage` + `stale-while-revalidate` let Vercel's edge CDN answer repeat
// requests without invoking the function again.
const CACHE = {
  none: 'no-store',
  feed: 'public, s-maxage=300, stale-while-revalidate=1800',
  detail: 'public, s-maxage=600, stale-while-revalidate=3600',
  search: 'public, s-maxage=120, stale-while-revalidate=600',
  suggest: 'public, s-maxage=300, stale-while-revalidate=900',
  stream: 'public, s-maxage=600, stale-while-revalidate=1800',
  lyrics: 'public, s-maxage=3600, stale-while-revalidate=86400',
  artwork: 'public, s-maxage=3600, stale-while-revalidate=86400',
  img: 'public, max-age=86400, s-maxage=604800, immutable',
};

function sendJson(res, status, data, cacheControl = CACHE.none) {
  const body = JSON.stringify(data);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.setHeader('Cache-Control', cacheControl);
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message }, CACHE.none);
}

function decodeId(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return '';
  }
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return req.body.trim() ? JSON.parse(req.body) : {};
  if (Buffer.isBuffer(req.body)) {
    const raw = req.body.toString('utf8');
    return raw.trim() ? JSON.parse(raw) : {};
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw.trim() ? JSON.parse(raw) : {};
}

async function route(req, res, url) {
  let pathname = url.pathname;
  if (pathname === '/api') pathname = '/';
  else if (pathname.startsWith('/api/')) pathname = pathname.slice(4);
  if (pathname.length > 1) pathname = pathname.replace(/\/+$/, '');

  const q = str(url.searchParams.get('q'));
  const clean = parseCleanMode(url.searchParams.get('clean'));
  const hideVideos = parseHideVideos(url.searchParams.get('hideVideos'));
  let m;

  if (pathname === '/health') {
    return sendJson(res, 200, { ok: true, uptime: process.uptime(), now: Date.now() }, CACHE.none);
  }
  if (pathname === '/home') {
    return sendJson(res, 200, await getHome(clean, hideVideos), CACHE.feed);
  }
  if (pathname === '/new') {
    return sendJson(res, 200, await getNew(clean, hideVideos), CACHE.feed);
  }
  if (pathname === '/playlists') {
    return sendJson(res, 200, await getPlaylists(clean), CACHE.feed);
  }
  if (pathname === '/mood') {
    const params = str(url.searchParams.get('params'));
    if (!params) return sendError(res, 400, 'params is required');
    return sendJson(res, 200, await getMood(params, str(url.searchParams.get('name')), clean), CACHE.detail);
  }
  if (pathname === '/search') {
    const type = str(url.searchParams.get('type')) || 'all';
    if (!q.trim()) {
      return sendJson(res, 200, { query: '', top: null, songs: [], videos: [], albums: [], artists: [], playlists: [] }, CACHE.search);
    }
    return sendJson(res, 200, await search(q, type, clean, hideVideos), CACHE.search);
  }
  if (pathname === '/suggest') {
    return sendJson(res, 200, await suggestRich(q, clean, hideVideos), CACHE.suggest);
  }
  if (pathname === '/translate') {
    if (req.method !== 'POST') return sendError(res, 405, 'Method not allowed');
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      return sendError(res, 400, 'Invalid JSON body');
    }
    try {
      const translations = await translateLines(body?.texts, str(body?.target), str(body?.source) || 'auto');
      return sendJson(res, 200, { translations, target: str(body?.target) }, CACHE.none);
    } catch (err) {
      if (err?.status === 400) return sendError(res, 400, err.message || 'Invalid translation request');
      if (err?.status === 429) return sendError(res, 429, 'Translation is busy right now. Try again in a moment.');
      return sendError(res, 502, 'Translation service is unavailable right now.');
    }
  }
  if (pathname === '/lyrics') {
    return sendJson(res, 200, await getLyrics({
      title: str(url.searchParams.get('title')),
      artist: str(url.searchParams.get('artist')),
      album: str(url.searchParams.get('album')),
      duration: str(url.searchParams.get('duration')),
      id: str(url.searchParams.get('id')),
    }), CACHE.lyrics);
  }
  if (pathname === '/artwork') {
    const rawKind = str(url.searchParams.get('kind'));
    const kind = rawKind === 'album' ? 'album' : rawKind === 'artist' ? 'artist' : 'song';
    return sendJson(res, 200, await findArtwork({
      title: str(url.searchParams.get('title')),
      artist: str(url.searchParams.get('artist')),
      album: str(url.searchParams.get('album')),
      kind,
    }), CACHE.artwork);
  }
  if (pathname === '/img') {
    let hit;
    try {
      hit = await getProxiedImage(str(url.searchParams.get('u')));
    } catch (err) {
      if (err?.status === 400) return sendError(res, 400, err.message);
      return sendError(res, err?.status || 502, 'Image fetch failed');
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', hit.type);
    res.setHeader('Content-Length', hit.buf.length);
    res.setHeader('Cache-Control', CACHE.img);
    res.end(hit.buf);
    return;
  }

  if ((m = pathname.match(/^\/album\/([^/]+)$/))) {
    const id = decodeId(m[1]);
    if (!/^[\w-]+$/.test(id)) return sendError(res, 400, 'Invalid album id');
    return sendJson(res, 200, await getAlbum(id, hideVideos), CACHE.detail);
  }
  if ((m = pathname.match(/^\/playlist\/([^/]+)$/))) {
    const id = decodeId(m[1]);
    if (!/^[\w-]+$/.test(id)) return sendError(res, 400, 'Invalid playlist id');
    return sendJson(res, 200, await getPlaylist(id, hideVideos), CACHE.detail);
  }
  if ((m = pathname.match(/^\/artist\/([^/]+)$/))) {
    const id = decodeId(m[1]);
    if (!/^[\w-]+$/.test(id)) return sendError(res, 400, 'Invalid artist id');
    return sendJson(res, 200, await getArtist(id, hideVideos), CACHE.detail);
  }
  if ((m = pathname.match(/^\/stream\/([^/]+)$/))) {
    const id = decodeId(m[1]);
    if (!/^[\w-]{6,20}$/.test(id)) return sendError(res, 400, 'Invalid video id');
    return sendJson(res, 200, await getStream(id), CACHE.stream);
  }
  if ((m = pathname.match(/^\/autoplay\/([^/]+)$/))) {
    const id = decodeId(m[1]);
    if (!/^[\w-]{6,20}$/.test(id)) return sendError(res, 400, 'Invalid video id');
    return sendJson(res, 200, { tracks: await getAutoplay(id, hideVideos) }, CACHE.detail);
  }

  return sendError(res, 404, 'Not found');
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || 'Content-Type, Range');
  res.setHeader('Access-Control-Max-Age', '86400');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'POST') return sendError(res, 405, 'Method not allowed');

  const url = new URL(req.url || '/', 'http://localhost');
  // `vercel.json` rewrites `/api/:path*` to `/api/gateway?__am_path=:path*`;
  // rebuild the original API pathname so the router below stays unchanged.
  const rewrittenPath = url.searchParams.get('__am_path');
  if (rewrittenPath !== null) {
    url.pathname = `/api/${rewrittenPath.replace(/^\/+/, '')}`;
    url.searchParams.delete('__am_path');
  }
  try {
    await route(req, res, url);
  } catch (err) {
    if (res.headersSent) return;
    const status = Number(err?.status) || 502;
    const message = err?.name === 'AbortError' ? 'Upstream request timed out' : err?.message || 'Unexpected error';
    console.error(`[api] ${req.method} ${req.url} -> ${status}: ${message}`);
    sendError(res, status, message);
  }
}
