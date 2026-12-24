/**
 * Track downloads.
 *
 * Primary path: yt-dlp (bundled at bin/yt-dlp.exe) extracts YouTube's itag 140
 * (AAC in MP4) directly as a .m4a file. If yt-dlp is unavailable or YouTube
 * rejects it, we fall back to the same public relay chain used for streaming.
 * Finished files are cached on disk so repeat downloads are instant.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchRelayAudio } from './stream.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';
const CACHE_DIR = process.env.DOWNLOAD_CACHE_DIR || path.join(ROOT, '.cache', 'downloads');
const MAX_CONCURRENT = 2;
const YTDLP_TIMEOUT_MS = 150_000;
const VIDEO_ID_RE = /^[\w-]{6,20}$/;

function resolveYtDlp() {
  const explicit = process.env.YTDLP_PATH;
  if (explicit) return explicit;
  const bundled = path.join(ROOT, 'bin', IS_WIN ? 'yt-dlp.exe' : 'yt-dlp');
  if (fs.existsSync(bundled)) return bundled;
  return IS_WIN ? 'yt-dlp.exe' : 'yt-dlp';
}

const ytDlpPath = resolveYtDlp();
let ytDlpUnavailableUntil = 0;

/** Optional authenticated YouTube cookies (unlocks 256 kbps AAC / itag 141 where offered). */
function resolveCookiesFile() {
  const explicit = process.env.YTDLP_COOKIES || process.env.YTDLP_COOKIE_FILE;
  if (explicit) return fs.existsSync(explicit) ? explicit : '';
  for (const candidate of [path.join(ROOT, 'bin', 'cookies.txt'), path.join(ROOT, 'cookies.txt')]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

function ytDlpReady() {
  if (Date.now() < ytDlpUnavailableUntil) return false;
  if (path.isAbsolute(ytDlpPath)) return fs.existsSync(ytDlpPath);
  return true;
}

// Simple FIFO concurrency gate so heavy downloads don't spawn too many processes.
let activeSlots = 0;
const slotWaiters = [];
function acquireSlot() {
  if (activeSlots < MAX_CONCURRENT) {
    activeSlots++;
    return Promise.resolve();
  }
  return new Promise((resolve) => slotWaiters.push(resolve));
}
function releaseSlot() {
  const next = slotWaiters.shift();
  if (next) next();
  else activeSlots = Math.max(0, activeSlots - 1);
}

const inflight = new Map();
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

function lastLine(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines[lines.length - 1] || '';
}

// Quality preference → yt-dlp format selector. YouTube's catalogue tops out at
// AAC 256 kbps (m4a), so "high" and "lossless" pick the best m4a source available.
const QUALITY_FORMATS = {
  standard: '140/m4a',
  high: 'bestaudio[ext=m4a][abr>=200]/bestaudio[ext=m4a]/140/m4a',
  lossless: 'bestaudio[ext=m4a][abr>=200]/bestaudio[ext=m4a]/140/m4a',
};
function normalizeQuality(q) {
  const s = String(q || '').toLowerCase();
  return s === 'high' || s === 'lossless' ? s : 'standard';
}

function runYtDlp(videoId, finalPath, quality = 'standard') {
  return new Promise((resolve) => {
    const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const template = path.join(CACHE_DIR, `${videoId}.${token}.%(ext)s`);
    const args = [
      '--no-playlist',
      '--no-warnings',
      '--no-progress',
      '--no-part',
      '--no-mtime',
      '--socket-timeout',
      '15',
      '--retries',
      '2',
      '-f',
      QUALITY_FORMATS[quality] || QUALITY_FORMATS.standard,
      '-o',
      template,
      `https://www.youtube.com/watch?v=${videoId}`,
    ];
    const cookiesFile = resolveCookiesFile();
    if (cookiesFile) args.splice(args.length - 1, 0, '--cookies', cookiesFile);

    let child;
    try {
      child = spawn(ytDlpPath, args, { windowsHide: true });
    } catch (err) {
      resolve({ ok: false, error: err?.message || 'Failed to start yt-dlp' });
      return;
    }

    let stderr = '';
    let settled = false;
    const finish = async (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Clean any leftover temp pieces for this attempt.
      const tmp = path.join(CACHE_DIR, `${videoId}.${token}.m4a`);
      if (result.ok) {
        try {
          await fsp.rename(tmp, finalPath);
          result.ok = true;
        } catch (err) {
          result = { ok: false, error: `Could not store download: ${err.message}` };
        }
      }
      try {
        for (const f of await fsp.readdir(CACHE_DIR)) {
          if (f.startsWith(`${videoId}.${token}.`)) await fsp.unlink(path.join(CACHE_DIR, f)).catch(() => {});
        }
      } catch {
        /* ignore */
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      finish({ ok: false, error: 'yt-dlp timed out' });
    }, YTDLP_TIMEOUT_MS);

    child.stderr?.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 6000) stderr = stderr.slice(-3000);
    });
    child.on('error', (err) => {
      if (err?.code === 'ENOENT') ytDlpUnavailableUntil = Date.now() + 5 * 60_000;
      finish({ ok: false, error: err?.code === 'ENOENT' ? 'yt-dlp is not installed' : err?.message || 'yt-dlp error' });
    });
    child.on('close', async (code) => {
      if (code !== 0) {
        finish({ ok: false, error: lastLine(stderr) || `yt-dlp exited with code ${code}` });
        return;
      }
      const produced = path.join(CACHE_DIR, `${videoId}.${token}.m4a`);
      const ok = await usableFile(produced);
      finish(ok ? { ok: true } : { ok: false, error: lastLine(stderr) || 'yt-dlp produced no audio file' });
    });
  });
}

/**
 * Resolve a playable .m4a for `videoId`, downloading it if needed.
 * @returns {Promise<{path:string, source:'yt-dlp'|'relay'|'relay-cobalt'|'cache'}>}
 */
export async function getAudioFile(videoId, qualityRaw = 'standard') {
  if (!VIDEO_ID_RE.test(String(videoId || ''))) {
    const err = new Error('Invalid video id');
    err.status = 400;
    throw err;
  }
  const quality = normalizeQuality(qualityRaw);
  await ensureCacheDir();
  const baseName = quality === 'standard' ? videoId : `${videoId}.${quality}`;
  const finalPath = path.join(CACHE_DIR, `${baseName}.m4a`);

  if (await usableFile(finalPath)) {
    const now = new Date();
    fsp.utimes(finalPath, now, now).catch(() => {});
    return { path: finalPath, source: 'cache', quality };
  }

  const pending = inflight.get(baseName);
  if (pending) return pending;

  const job = (async () => {
    let source = 'yt-dlp';
    let ok = false;

    if (ytDlpReady()) {
      await acquireSlot();
      try {
        const result = await runYtDlp(videoId, finalPath, quality);
        ok = result.ok;
        if (!ok) console.warn(`[download] yt-dlp failed for ${videoId}: ${result.error}`);
      } catch (err) {
        console.warn(`[download] yt-dlp error for ${videoId}: ${err?.message || err}`);
      } finally {
        releaseSlot();
      }
    }

    if (!ok) {
      const relay = await fetchRelayAudio(videoId, '140').catch(() => null);
      if (relay?.buffer?.length > 20_000) {
        const tmp = `${finalPath}.${process.pid}.${Date.now().toString(36)}.tmp`;
        await fsp.writeFile(tmp, relay.buffer);
        await fsp.rename(tmp, finalPath);
        ok = true;
        source = relay.source || 'relay';
      }
    }

    if (!ok) {
      const err = new Error('Unable to download this track right now');
      err.status = 502;
      throw err;
    }
    return { path: finalPath, source, quality };
  })().finally(() => inflight.delete(baseName));

  inflight.set(baseName, job);
  return job;
}

/** Safe "Artist - Title.m4a" filename. */
export function buildDownloadFilename({ title = '', artist = '' } = {}, fallbackId = 'track') {
  const clean = (s) =>
    String(s || '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const base = [clean(artist), clean(title)].filter(Boolean).join(' - ') || fallbackId;
  return `${base.slice(0, 110).trim()}.m4a`;
}

export function downloadInfo() {
  return { engine: ytDlpPath, available: ytDlpReady(), cacheDir: CACHE_DIR, inflight: inflight.size };
}

/** Remove cached files that haven't been used in 7 days. */
async function pruneCache() {
  try {
    await ensureCacheDir();
    const cutoff = Date.now() - 7 * 24 * 60 * 60_000;
    for (const f of await fsp.readdir(CACHE_DIR)) {
      const base = f.replace(/\.m4a$/, '');
      if (inflight.has(base) || inflight.has(base.replace(/\.(high|lossless)$/, ''))) continue;
      const p = path.join(CACHE_DIR, f);
      const st = await fsp.stat(p).catch(() => null);
      if (st?.isFile() && st.mtimeMs < cutoff) await fsp.unlink(p).catch(() => {});
    }
  } catch {
    /* ignore */
  }
}

const pruneTimer = setInterval(pruneCache, 6 * 60 * 60_000);
pruneTimer.unref?.();
void pruneCache();
