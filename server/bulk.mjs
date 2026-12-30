/**
 * Streaming ZIP writer for bulk library downloads.
 *
 * Each selected track is turned into a tagged .m4a (see tagger.mjs) and streamed
 * into a single ZIP archive (STORE method — audio is already compressed). Tracks
 * are processed sequentially; failures are reported in `Failed downloads.txt`
 * inside the archive instead of aborting the whole download.
 */
import fs from 'node:fs';
import { once } from 'node:events';
import {
  getBestPartTaggedTrack,
  getPreparedBestPartError,
  getPreparedBestPartTrack,
  getPreparedTaggedTrack,
  getTaggedTrack,
  listPreparedTrackIds,
  listTaggedTrackIds,
  normalizeBestPart,
  removePreparedJob,
} from './tagger.mjs';

const MAX_TRACKS = 150;
const JOB_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;

// Per-job pacing state while the browser uploads audio for a bulk job.
const preparedPacing = new Map();

/**
 * Pacing between tracks (env-overridable). Downloads are intentionally spread
 * out with randomised, human-like gaps so bulk jobs don't hammer YouTube /
 * iTunes / LRCLIB and trigger IP rate limits.
 */
function envInt(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : fallback;
}
const BULK_MIN_GAP = envInt('BULK_MIN_INTERVAL_MS', 8_000);
const BULK_MAX_GAP = Math.max(BULK_MIN_GAP, envInt('BULK_MAX_INTERVAL_MS', 20_000));
const BULK_PAUSE_EVERY = Math.max(1, envInt('BULK_PAUSE_EVERY', 5));
const BULK_PAUSE_MIN = envInt('BULK_PAUSE_MIN_MS', 30_000);
const BULK_PAUSE_MAX = Math.max(BULK_PAUSE_MIN, envInt('BULK_PAUSE_MAX_MS', 55_000));
const BULK_CACHED_MIN = envInt('BULK_CACHED_MIN_MS', 250);
const BULK_CACHED_MAX = Math.max(BULK_CACHED_MIN, envInt('BULK_CACHED_MAX_MS', 900));

function randBetween(min, max) {
  const lo = Math.max(0, Math.round(min));
  const hi = Math.max(lo, Math.round(max));
  return Math.round(lo + Math.random() * (hi - lo));
}

/**
 * Decide how long to wait before processing the next track.
 * - Both tracks fully cached → short jitter only (no network is touched).
 * - Otherwise → randomised 8–20s gap; every Nth non-cached track gets a
 *   longer 30–55s cooldown to break up bursts.
 */
export function planBulkDelay({ previousCached = false, nextCached = false, uncachedDone = 0 } = {}) {
  if (previousCached && nextCached) return randBetween(BULK_CACHED_MIN, BULK_CACHED_MAX);
  if (!previousCached && uncachedDone > 0 && uncachedDone % BULK_PAUSE_EVERY === 0) {
    return randBetween(BULK_PAUSE_MIN, BULK_PAUSE_MAX);
  }
  return randBetween(BULK_MIN_GAP, BULK_MAX_GAP);
}

/**
 * Record one browser-prepared track for a bulk job and return the gentle
 * randomised delay the browser should wait before fetching the next one.
 */
export function notePreparedTrack(jobId) {
  const key = String(jobId || '');
  if (!JOB_ID_RE.test(key)) return 0;
  const state = preparedPacing.get(key) || { uncachedDone: 0 };
  state.uncachedDone += 1;
  preparedPacing.set(key, state);
  // Keep abandoned job entries bounded.
  if (preparedPacing.size > 500) {
    const oldest = preparedPacing.keys().next().value;
    if (oldest !== undefined) preparedPacing.delete(oldest);
  }
  return planBulkDelay({ previousCached: false, nextCached: false, uncachedDone: state.uncachedDone });
}

/** Sleep in small slices so a closed tab/download can abort the job promptly. */
function pausableSleep(ms, isAborted) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (isAborted() || Date.now() - started >= ms) {
        clearInterval(timer);
        resolve();
      }
    }, Math.min(500, Math.max(50, ms)));
  });
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Update(crc, buf) {
  let c = crc;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return c >>> 0;
}

async function crcAndSize(filePath) {
  let crc = 0xffffffff;
  let size = 0;
  for await (const chunk of fs.createReadStream(filePath)) {
    crc = crc32Update(crc, chunk);
    size += chunk.length;
  }
  return { crc: (crc ^ 0xffffffff) >>> 0, size };
}

function dosDateTime(d = new Date()) {
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | (Math.floor(d.getSeconds() / 2) & 0x1f);
  const date = (((Math.max(1980, d.getFullYear()) - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

function cleanArchiveName(name) {
  const safe = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return safe || 'Apple Music';
}

function uniqueEntryName(name, used) {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; n < 1000; n++) {
    const candidate = `${base} (${n})${ext}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  const fallback = `${base} (${Date.now()})${ext}`;
  used.add(fallback);
  return fallback;
}

/**
 * Stream a ZIP archive of tagged .m4a files to `res`.
 * Returns true when the response was handled, false if no valid tracks.
 */
export async function streamBulkZip(
  req,
  res,
  tracksIn,
  { quality = 'standard', name = 'Apple Music', jobId = '', prepErrors: prepErrorsIn = [] } = {},
) {
  const list = (Array.isArray(tracksIn) ? tracksIn : [])
    .filter((t) => t && /^[\w-]{6,20}$/.test(String(t.id || '')))
    .slice(0, MAX_TRACKS);
  if (!list.length) return false;
  const job = JOB_ID_RE.test(String(jobId || '')) ? String(jobId) : '';
  const prepErrors = new Map();
  if (Array.isArray(prepErrorsIn)) {
    for (const entry of prepErrorsIn) {
      if (entry && entry.id) prepErrors.set(String(entry.id), String(entry.error || ''));
    }
  }

  const label = cleanArchiveName(name);
  const zipName = `${label} - ${list.length} ${list.length === 1 ? 'song' : 'songs'}.zip`;
  const asciiName = zipName.replace(/[^\x20-\x7E]/g, '').replace(/["\\]/g, '').trim() || 'Apple Music.zip';

  res.status(200);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(zipName)}`);
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.flushHeaders?.();

  let offset = 0;
  const central = [];
  const usedNames = new Set();
  const failed = [];
  const { time, date } = dosDateTime();
  let aborted = false;
  req.on('aborted', () => {
    aborted = true;
  });

  const write = async (buf) => {
    if (aborted || res.destroyed) throw new Error('Client disconnected');
    offset += buf.length;
    if (!res.write(buf)) await once(res, 'drain');
  };

  const writeEntry = async (entryName, size, crc, source) => {
    const nameBuf = Buffer.from(entryName, 'utf8');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6); // UTF-8 file names
    header.writeUInt16LE(0, 8); // stored
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(date, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(size, 18);
    header.writeUInt32LE(size, 22);
    header.writeUInt16LE(nameBuf.length, 26);
    header.writeUInt16LE(0, 28);

    const localOffset = offset;
    await write(header);
    await write(nameBuf);
    if (typeof source === 'string') {
      for await (const chunk of fs.createReadStream(source)) await write(chunk);
    } else {
      await write(source);
    }
    central.push({ nameBuf, crc, size, localOffset });
  };

  const addFile = async (entryName, filePath) => {
    const { crc, size } = await crcAndSize(filePath);
    await writeEntry(entryName, size, crc, filePath);
  };

  const addBuffer = async (entryName, buf) => {
    const crc = (crc32Update(0xffffffff, buf) ^ 0xffffffff) >>> 0;
    await writeEntry(entryName, buf.length, crc, buf);
  };

  try {
    const cachedIds = await listTaggedTrackIds();
    const preparedIds = job ? await listPreparedTrackIds(job) : new Set();
    let lastCached = false;
    let uncachedDone = 0;

    for (let i = 0; i < list.length; i++) {
      if (aborted || res.destroyed) return true;
      const track = list[i];
      const trackId = String(track.id);
      const isPrepared = preparedIds.has(trackId);

      // Randomised pacing between tracks to keep request patterns gentle.
      // Browser-assisted jobs were already paced while preparing; final ZIP
      // assembly only touches local prepared files, so cached jitter applies.
      if (i > 0) {
        const nextCached = !!job || isPrepared || cachedIds.has(trackId);
        const waitMs = planBulkDelay({ previousCached: lastCached, nextCached, uncachedDone });
        if (waitMs > 0) {
          console.log(
            `[bulk] pausing ${(waitMs / 1000).toFixed(1)}s before track ${i + 1}/${list.length}${nextCached ? ' (cached)' : ''}`,
          );
          await pausableSleep(waitMs, () => aborted || res.destroyed);
          if (aborted || res.destroyed) return true;
        }
      }

      try {
        let tagged;
        if (job) {
          // Browser-assisted job: the browser already fetched the audio using
          // its own connection and uploaded it for tagging. Never wait on this
          // host's blocked egress for tracks the browser could not prepare.
          if (!isPrepared) {
            throw new Error(prepErrors.get(trackId) || 'Could not download this track on this device');
          }
          tagged = await getPreparedTaggedTrack(job, trackId);
          if (!tagged) throw new Error('Could not include this prepared track');
        } else {
          tagged = await getTaggedTrack(track, { quality });
        }
        const { path: filePath, filename, cached } = tagged;
        lastCached = !!cached;
        if (!cached) uncachedDone++;
        const entryName = uniqueEntryName(filename, usedNames);
        await addFile(entryName, filePath);
        console.log(`[bulk] ${i + 1}/${list.length} ${cached ? 'cached' : 'tagged'} ${entryName}`);

        // Optional trimmed "Best Part" copy placed right after the full song.
        const bestRange = normalizeBestPart(track.bestPart, track.duration);
        if (bestRange) {
          try {
            let bestTagged;
            if (job) {
              bestTagged = await getPreparedBestPartTrack(job, trackId);
              if (!bestTagged) {
                const recorded = await getPreparedBestPartError(job, trackId);
                throw new Error(recorded || 'Could not include this Best Part');
              }
            } else {
              bestTagged = await getBestPartTaggedTrack(track, bestRange, { quality });
            }
            const bestEntry = uniqueEntryName(bestTagged.filename, usedNames);
            await addFile(bestEntry, bestTagged.path);
            console.log(`[bulk] ${i + 1}/${list.length} best part ${bestEntry}`);
          } catch (err) {
            failed.push(`${track.title || track.id} (Best Part): ${err?.message || 'failed'}`);
            console.warn(`[bulk] ${i + 1}/${list.length} best part failed ${track.title || track.id}: ${err?.message || err}`);
          }
        }
      } catch (err) {
        lastCached = !!job;
        if (!job) uncachedDone++;
        failed.push(`${track.title || track.id}: ${err?.message || 'failed'}`);
        console.warn(`[bulk] ${i + 1}/${list.length} failed ${track.title || track.id}: ${err?.message || err}`);
      }
    }

    if (failed.length) {
      const body = Buffer.from(
        `Some tracks could not be included in this download:\n\n${failed.map((line) => `- ${line}`).join('\n')}\n`,
        'utf8',
      );
      await addBuffer(uniqueEntryName('Failed downloads.txt', usedNames), body);
    }

    const cdStart = offset;
    for (const entry of central) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(20, 4);
      h.writeUInt16LE(20, 6);
      h.writeUInt16LE(0x0800, 8);
      h.writeUInt16LE(0, 10);
      h.writeUInt16LE(time, 12);
      h.writeUInt16LE(date, 14);
      h.writeUInt32LE(entry.crc, 16);
      h.writeUInt32LE(entry.size, 20);
      h.writeUInt32LE(entry.size, 24);
      h.writeUInt16LE(entry.nameBuf.length, 28);
      h.writeUInt16LE(0, 30); // extra len
      h.writeUInt16LE(0, 32); // comment len
      h.writeUInt16LE(0, 34); // disk
      h.writeUInt16LE(0, 36); // internal attrs
      h.writeUInt32LE(0, 38); // external attrs
      h.writeUInt32LE(entry.localOffset, 42);
      await write(h);
      await write(entry.nameBuf);
    }
    const cdSize = offset - cdStart;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(central.length, 8);
    eocd.writeUInt16LE(central.length, 10);
    eocd.writeUInt32LE(cdSize, 12);
    eocd.writeUInt32LE(cdStart, 16);
    eocd.writeUInt16LE(0, 20);
    await write(eocd);
    res.end();
  } catch {
    try {
      res.destroy();
    } catch {
      /* ignore */
    }
  } finally {
    if (job) {
      preparedPacing.delete(job);
      await removePreparedJob(job);
    }
  }
  return true;
}
