/**
 * Tagged .m4a builder for bulk library downloads.
 *
 * Takes a cached/downloaded audio file and writes a copy with embedded iTunes
 * metadata: title, artist, album, album artist, year, track number, high-res
 * artwork (attached_pic) and plain lyrics (Aclyr). Results are cached on disk
 * keyed by a hash of the track metadata so repeat downloads are instant.
 *
 * Bulk jobs can also receive audio fetched by the browser (see
 * prepareTaggedTrack) when the backend's own egress is blocked by YouTube /
 * public proxies, as on some PaaS hosts.
 */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import { getAudioFile } from './download.mjs';
import { findArtwork, getPlainLyrics } from './media.mjs';
import { getAlbum } from './ytmusic.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = process.env.TAGGED_CACHE_DIR || path.join(ROOT, '.cache', 'tagged');
const JOBS_DIR = path.join(CACHE_DIR, 'jobs');
const JOB_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;
const JOB_TTL_MS = 12 * 60 * 60_000;
const FFMPEG_PATH =
  process.env.FFMPEG_PATH || (ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path) ? ffmpegInstaller.path : 'ffmpeg');
const MAX_CONCURRENT = 2;
const FETCH_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let active = 0;
const waiters = [];
async function acquire() {
  if (active < MAX_CONCURRENT) {
    active++;
    return;
  }
  await new Promise((resolve) => waiters.push(resolve));
}
function release() {
  const next = waiters.shift();
  if (next) next();
  else active = Math.max(0, active - 1);
}

let dirReady = null;
function ensureCacheDir() {
  if (!dirReady) dirReady = fsp.mkdir(CACHE_DIR, { recursive: true });
  return dirReady;
}

async function usableFile(filePath) {
  try {
    const st = await fsp.stat(filePath);
    return st.isFile() && st.size > 20_000;
  } catch {
    return false;
  }
}

function jobDirFor(jobId) {
  const id = String(jobId || '');
  if (!JOB_ID_RE.test(id)) throw new Error('Invalid bulk job id');
  return path.join(JOBS_DIR, id);
}

async function sweepStaleJobs() {
  try {
    await fsp.mkdir(JOBS_DIR, { recursive: true });
    const entries = await fsp.readdir(JOBS_DIR, { withFileTypes: true });
    const cutoff = Date.now() - JOB_TTL_MS;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(JOBS_DIR, entry.name);
      const st = await fsp.stat(dir).catch(() => null);
      if (st && st.mtimeMs < cutoff) await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  } catch {
    /* ignore cleanup failures */
  }
}

function sanitizePart(value) {
  return String(value || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTitle(raw) {
  const s = String(raw || '').trim();
  const cleaned = s
    .replace(/\s*[\(\[][^\)\]]*(official|lyrics?|video|audio|visualizer|hd|4k|m\/v|music video|full song)[^\)\]]*[\)\]]\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || s;
}

function normalizeArtists(track) {
  const raw = Array.isArray(track?.artists) ? track.artists : [];
  const names = raw
    .map((a) => (typeof a === 'string' ? a : a?.name))
    .filter(Boolean)
    .map((s) => String(s).trim())
    .filter(Boolean);
  if (!names.length && track?.artist) names.push(String(track.artist).trim());
  return names;
}

const albumCache = new Map();
const normTitle = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/\(feat\.?[^)]*\)|\[feat\.?[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

async function albumInfo(albumId, trackId, trackTitle = '') {
  if (!albumId) return null;
  let pending = albumCache.get(albumId);
  if (!pending) {
    pending = getAlbum(albumId).catch(() => null);
    albumCache.set(albumId, pending);
    if (albumCache.size > 60) {
      const first = albumCache.keys().next().value;
      if (first !== undefined) albumCache.delete(first);
    }
  }
  const data = await pending;
  if (!data) return null;
  const tracks = Array.isArray(data.tracks) ? data.tracks : [];
  let idx = tracks.findIndex((t) => t && t.id === trackId);
  if (idx < 0 && trackTitle) {
    const want = normTitle(trackTitle);
    if (want) idx = tracks.findIndex((t) => t && normTitle(t.title) === want);
  }
  const yearMatch = String(data.year || '').match(/(19|20)\d{2}/);
  return {
    title: data.title || '',
    year: yearMatch ? yearMatch[0] : '',
    trackNo: idx >= 0 ? idx + 1 : 0,
    trackTotal: tracks.length,
  };
}

async function fetchImage(url) {
  if (!url) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': FETCH_UA, Accept: 'image/*,*/*;q=0.8' }, signal: ctrl.signal });
    if (!res.ok) return null;
    const type = String(res.headers.get('content-type') || '').toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1000) return null;
    let ext = '.jpg';
    if (type.includes('png')) ext = '.png';
    else if (type.includes('webp')) ext = '.webp';
    else if (type.includes('jpeg') || type.includes('jpg')) ext = '.jpg';
    else {
      // Sniff common image signatures when the server omitted/lied about the type.
      if (buf[0] === 0x89 && buf[1] === 0x50) ext = '.png';
      else if (buf[0] === 0x52 && buf[1] === 0x49) ext = '.webp';
      else if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
    }
    // The bundled ffmpeg only decodes JPEG/PNG reliably.
    if (ext === '.webp') return null;
    return { buf, ext };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function taggedFilename({ trackNo, artists, title }) {
  const num = trackNo ? `${String(trackNo).padStart(2, '0')} - ` : '';
  const artist = sanitizePart(artists[0] || artists.join(', ') || 'Unknown Artist');
  const name = sanitizePart(title || 'Untitled');
  const base = `${num}${artist} - ${name}`.slice(0, 120).trim() || 'Track';
  return `${base}.m4a`;
}

async function buildTaggedTrack(track, { quality = 'standard', baseOverride = null, outPathOverride = '' } = {}) {
  const id = String(track?.id || '');
  if (!/^[\w-]{6,20}$/.test(id)) throw new Error('Invalid track id');

  const title = cleanTitle(track.title) || 'Unknown Title';
  const artists = normalizeArtists(track);
  const artistLine = artists.join(', ') || 'Unknown Artist';
  const albumArtist = artists[0] || artistLine;
  const rawAlbum = track.album && typeof track.album === 'object' ? track.album : null;
  const albumNameRaw = rawAlbum?.name || (typeof track.album === 'string' ? track.album : '');
  const duration = Number(track.duration) > 0 ? Math.round(Number(track.duration)) : 0;

  const lyricsPromise = getPlainLyrics({
    title,
    artist: artistLine,
    album: albumNameRaw || '',
    duration,
  }).catch(() => null);
  const artPromise = findArtwork({
    title,
    artist: artists[0] || '',
    album: albumNameRaw || '',
    kind: albumNameRaw ? 'album' : 'song',
  }).catch(() => null);

  const [base, info, lyrics, art] = await Promise.all([
    baseOverride ? Promise.resolve(baseOverride) : getAudioFile(id, quality),
    albumInfo(rawAlbum?.id, id, title).catch(() => null),
    lyricsPromise,
    artPromise,
  ]);

  const albumName = albumNameRaw || info?.title || '';
  let cover = null;
  for (const url of [art?.url, track.thumbnail]) {
    if (!url) continue;
    cover = await fetchImage(url);
    if (cover) break;
  }

  await ensureCacheDir();
  let outPath = outPathOverride;
  if (!outPath) {
    const sig = crypto
      .createHash('sha1')
      .update(
        JSON.stringify({
          id,
          quality,
          title,
          artistLine,
          albumArtist,
          albumName,
          year: info?.year || '',
          trackNo: info?.trackNo || 0,
          trackTotal: info?.trackTotal || 0,
          lyrics: lyrics || '',
          cover: art?.url || (cover ? 'fallback' : ''),
          base: base.path,
        }),
      )
      .digest('hex')
      .slice(0, 16);
    outPath = path.join(CACHE_DIR, `${id}-${sig}.m4a`);
  }
  const filename = taggedFilename({ trackNo: info?.trackNo, artists, title });

  if (await usableFile(outPath)) return { path: outPath, filename, cached: true };
  await fsp.mkdir(path.dirname(outPath), { recursive: true });

  const token = `${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 6)}`;
  const tmpOut = path.join(path.dirname(outPath), `${id}-${token}.tmp.m4a`);
  let tmpCover = '';
  try {
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', base.path];
    if (cover) {
      tmpCover = path.join(path.dirname(outPath), `${id}-${token}.cover${cover.ext}`);
      await fsp.writeFile(tmpCover, cover.buf);
      args.push('-i', tmpCover);
    }
    args.push('-map', '0:a:0');
    if (cover) {
      args.push('-map', '1:v:0', '-c:v', 'mjpeg', '-q:v', '2', '-disposition:v:0', 'attached_pic');
    }
    args.push('-c:a', 'copy');
    const meta = (key, value) => {
      if (value === undefined || value === null) return;
      const text = String(value).trim();
      if (text) args.push('-metadata', `${key}=${text}`);
    };
    meta('title', title);
    meta('artist', artistLine);
    meta('album_artist', albumArtist);
    meta('album', albumName);
    meta('date', info?.year);
    if (info?.trackNo) meta('track', info.trackTotal ? `${info.trackNo}/${info.trackTotal}` : String(info.trackNo));
    meta('lyrics', lyrics);
    if (cover) {
      args.push('-metadata:s:v:0', 'title=Album cover', '-metadata:s:v:0', 'comment=Cover (front)');
    }
    args.push('-movflags', '+faststart', tmpOut);

    await acquire();
    try {
      await execFileAsync(FFMPEG_PATH, args, {
        timeout: 120_000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      });
    } finally {
      release();
    }

    if (!(await usableFile(tmpOut))) throw new Error('Tagging produced no audio file');
    try {
      await fsp.rename(tmpOut, outPath);
    } catch (err) {
      if (!(await usableFile(outPath))) throw err;
    }
    return { path: outPath, filename, cached: false };
  } catch (err) {
    throw new Error(err?.code === 'ENOENT' ? 'Audio tagger is unavailable' : 'Could not add metadata to this track');
  } finally {
    fsp.rm(tmpOut, { force: true }).catch(() => {});
    if (tmpCover) fsp.rm(tmpCover, { force: true }).catch(() => {});
  }
}

/**
 * Resolve (and cache) a fully tagged .m4a for a track payload.
 * @param {{id:string,title?:string,artists?:any[],album?:any,duration?:number,thumbnail?:string}} track
 * @param {{quality?:string}} opts
 */
export async function getTaggedTrack(track, { quality = 'standard' } = {}) {
  return buildTaggedTrack(track, { quality });
}

/**
 * Tag a track whose audio was fetched by the browser (for hosts where the
 * backend itself cannot reach YouTube/proxies). Files are stored under a
 * per-job directory and consumed by the final streaming ZIP request.
 */
export async function prepareTaggedTrack(track, audioBuffer, { quality = 'standard', jobId } = {}) {
  const id = String(track?.id || '');
  if (!/^[\w-]{6,20}$/.test(id)) throw new Error('Invalid track id');
  if (!Buffer.isBuffer(audioBuffer) || audioBuffer.length < 20_000) {
    throw new Error('Downloaded audio file was empty');
  }
  const dir = jobDirFor(jobId);
  await fsp.mkdir(dir, { recursive: true });
  await sweepStaleJobs();
  const basePath = path.join(dir, `${id}.source.m4a`);
  await fsp.writeFile(basePath, audioBuffer);
  const outPath = path.join(dir, `${id}.tagged.m4a`);
  const result = await buildTaggedTrack(track, {
    quality,
    baseOverride: { path: basePath, source: 'browser' },
    outPathOverride: outPath,
  });
  await fsp.writeFile(path.join(dir, `${id}.json`), JSON.stringify({ filename: result.filename, savedAt: Date.now() }));
  // The raw upload is no longer needed once the tagged copy exists.
  fsp.rm(basePath, { force: true }).catch(() => {});
  return result;
}

/** Track ids that were successfully prepared for a bulk job. */
export async function listPreparedTrackIds(jobId) {
  const ids = new Set();
  try {
    const dir = jobDirFor(jobId);
    const files = await fsp.readdir(dir);
    for (const file of files) {
      const m = file.match(/^([\w-]{6,20})\.json$/);
      if (m && (await usableFile(path.join(dir, `${m[1]}.tagged.m4a`)))) ids.add(m[1]);
    }
  } catch {
    /* no prepared tracks */
  }
  return ids;
}

/** Look up one browser-prepared, already-tagged track for a bulk job. */
export async function getPreparedTaggedTrack(jobId, trackId) {
  try {
    const id = String(trackId || '');
    if (!/^[\w-]{6,20}$/.test(id)) return null;
    const dir = jobDirFor(jobId);
    const filePath = path.join(dir, `${id}.tagged.m4a`);
    if (!(await usableFile(filePath))) return null;
    let filename = `${id}.m4a`;
    try {
      const meta = JSON.parse(await fsp.readFile(path.join(dir, `${id}.json`), 'utf8'));
      if (meta?.filename) filename = String(meta.filename);
    } catch {
      /* use fallback filename */
    }
    return { path: filePath, filename, cached: true };
  } catch {
    return null;
  }
}

/** Remove a prepared bulk job's temporary directory. */
export async function removePreparedJob(jobId) {
  try {
    if (!JOB_ID_RE.test(String(jobId || ''))) return;
    await fsp.rm(path.join(JOBS_DIR, String(jobId)), { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

/** Track ids that already have at least one fully tagged file in the cache. */
export async function listTaggedTrackIds() {
  const ids = new Set();
  try {
    await ensureCacheDir();
    const files = await fsp.readdir(CACHE_DIR);
    for (const file of files) {
      const m = file.match(/^([\w-]{6,20})-[0-9a-f]{16}\.m4a$/);
      if (m) ids.add(m[1]);
    }
  } catch {
    /* ignore */
  }
  return ids;
}

export function taggerInfo() {
  return { ffmpeg: FFMPEG_PATH, available: FFMPEG_PATH === 'ffmpeg' ? true : fs.existsSync(FFMPEG_PATH), cacheDir: CACHE_DIR };
}
