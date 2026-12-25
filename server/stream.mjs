/**
 * Audio stream resolution.
 *
 * YouTube locks direct stream URLs to the requesting IP and increasingly requires
 * bot attestation, so we resolve audio through a chain of public proxies:
 *   1. Invidious instances  -> /latest_version?id=..&itag=140&local=true (Range + CORS, best quality)
 *   2. InnerTube ANDROID_VR -> direct googlevideo URL (when YouTube allows it)
 *   3. Cobalt instances     -> tunnel URL (transcoded mp3, slower, last resort)
 *   4. Same-origin relay    -> /api/audio/:id (server pipes the stream, Range aware)
 */
import { Readable } from 'node:stream';
import { TTLCache, fetchWithTimeout } from './cache.mjs';

const cache = new TTLCache(300);
const STREAM_TTL = 20 * 60_000;
const HEALTH_TTL = 5 * 60_000;

const STATIC_INVIDIOUS = (process.env.INVIDIOUS_INSTANCES || [
  'https://yt.chocolatemoo53.com',
  'https://yewtu.be',
  'https://invidious.nerdvpn.de',
  'https://inv.nadeko.net',
  'https://invidious.privacyredirect.com',
  'https://iv.melmac.space',
  'https://invidious.jing.rocks',
  'https://invidious.f5.si',
  'https://invidious.materialio.us',
  'https://invidious.reallyaweso.me',
  'https://invidious.dhusch.de',
  'https://invidious.privacydev.net',
  'https://invidious.private.coffee',
  'https://invidious.adminforge.de',
].join(','))
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

const COBALT_INSTANCES = (process.env.COBALT_INSTANCES || 'https://api.cobalt.liubquanti.click')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// The primary Invidious instance no longer serves /latest_version?...&local=true
// directly (nginx 403); it redirects to rotating companion proxy hosts that support
// `local=true` streaming with Range + CORS. We keep a pool of known companions and
// race them when the current one stops serving audio.
const PRIMARY_INVIDIOUS = 'https://yt.chocolatemoo53.com';
const COMPANION_BASES = [
  'https://yt-comp5.chocolatemoo53.com/companion',
  'https://yt-comp4.chocolatemoo53.com/companion',
  'https://yt-comp3.chocolatemoo53.com/companion',
  'https://yt-comp6.chocolatemoo53.com/companion',
  'https://yt-comp1.chocolatemoo53.com/companion',
];
let companionBase = COMPANION_BASES[0];

function localStreamUrl(inst, videoId, itag, base = companionBase) {
  const root = inst === PRIMARY_INVIDIOUS ? `${base}/latest_version` : `${inst}/latest_version`;
  return `${root}?id=${encodeURIComponent(videoId)}&itag=${itag}&local=true`;
}

const health = new Map(); // instance -> { fails, lastFail, lastOk, latency }
let dynamicInstances = [];
let dynamicFetchedAt = 0;

function healthOf(inst) {
  return health.get(inst) || { fails: 0, lastFail: 0, lastOk: 0, latency: 0 };
}

function markOk(inst, latency = 0) {
  const h = healthOf(inst);
  health.set(inst, { fails: 0, lastFail: h.lastFail, lastOk: Date.now(), latency });
}

function markFail(inst) {
  const h = healthOf(inst);
  health.set(inst, { ...h, fails: h.fails + 1, lastFail: Date.now() });
}

async function discoverInstances() {
  if (Date.now() - dynamicFetchedAt < 6 * 60 * 60_000) return;
  dynamicFetchedAt = Date.now();
  try {
    const res = await fetchWithTimeout('https://api.invidious.io/instances.json?sort_by=type,users', {}, 6000);
    if (!res.ok) return;
    const list = await res.json();
    dynamicInstances = list
      .filter(([, info]) => info?.type === 'https' && info?.uri && info?.api !== false)
      .map(([, info]) => String(info.uri).replace(/\/$/, ''));
  } catch {
    /* keep static list */
  }
}

function orderedInstances() {
  const all = [...new Set([...STATIC_INVIDIOUS, ...dynamicInstances])];
  const now = Date.now();
  return all
    .map((inst, idx) => {
      const h = healthOf(inst);
      const recentlyFailed = h.fails > 0 && now - h.lastFail < HEALTH_TTL;
      // recently failing instances go last, but are still retried
      const score = (recentlyFailed ? 100 : 0) + h.fails * 10 - (h.lastOk > h.lastFail ? 5 : 0) + idx * 0.01;
      return { inst, score };
    })
    .sort((a, b) => a.score - b.score)
    .map((x) => x.inst);
}

const AUDIO_ITAG_PREFERENCE = ['140', '251', '250', '249', '139'];

function pickAudioFormats(adaptiveFormats = []) {
  const audio = adaptiveFormats
    .filter((f) => String(f.type || f.mimeType || '').startsWith('audio') && (f.url || f.itag))
    .map((f) => ({
      itag: String(f.itag),
      mime: String(f.type || f.mimeType || ''),
      bitrate: Number(f.bitrate) || 0,
      url: f.url || '',
    }))
    .filter((f) => f.itag);
  audio.sort((a, b) => {
    const ai = AUDIO_ITAG_PREFERENCE.indexOf(a.itag);
    const bi = AUDIO_ITAG_PREFERENCE.indexOf(b.itag);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
  return audio;
}

async function resolveViaInvidious(videoId) {
  void discoverInstances();
  const instances = orderedInstances().slice(0, 6);
  for (const inst of instances) {
    const started = Date.now();
    try {
      const res = await fetchWithTimeout(
        `${inst}/api/v1/videos/${encodeURIComponent(videoId)}?fields=title,lengthSeconds,adaptiveFormats`,
        { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' } },
        7000,
      );
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data = await res.json();
      const audio = pickAudioFormats(data.adaptiveFormats || []);
      if (!audio.length) throw new Error('no audio formats');
      markOk(inst, Date.now() - started);
      const candidates = audio.slice(0, 3).map((f) => ({
        url: localStreamUrl(inst, videoId, f.itag),
        type: 'invidious',
        itag: f.itag,
        mime: f.mime,
        bitrate: f.bitrate,
        instance: inst,
      }));
      return { title: data.title, lengthSeconds: Number(data.lengthSeconds) || 0, candidates };
    } catch (e) {
      markFail(inst);
    }
  }
  return null;
}

async function resolveViaInnerTube(videoId) {
  try {
    const res = await fetchWithTimeout(
      'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12; GB) gzip',
          Origin: 'https://www.youtube.com',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'ANDROID_VR',
              clientVersion: '1.60.19',
              androidSdkVersion: 32,
              deviceMake: 'Oculus',
              deviceModel: 'Quest 3',
              osName: 'Android',
              osVersion: '12',
              hl: 'en',
              gl: 'US',
            },
          },
          videoId,
          contentCheckOk: true,
          racyCheckOk: true,
        }),
      },
      8000,
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.playabilityStatus?.status !== 'OK') return null;
    const audio = pickAudioFormats(data.streamingData?.adaptiveFormats || []).filter((f) => f.url);
    if (!audio.length) return null;
    return {
      title: data.videoDetails?.title,
      lengthSeconds: Number(data.videoDetails?.lengthSeconds) || 0,
      candidates: audio.slice(0, 2).map((f) => ({
        url: f.url,
        type: 'innertube',
        itag: f.itag,
        mime: f.mime,
        bitrate: f.bitrate,
      })),
    };
  } catch {
    return null;
  }
}

async function resolveViaCobalt(videoId) {
  for (const inst of COBALT_INSTANCES) {
    try {
      const res = await fetchWithTimeout(
        `${inst}/`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            url: `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
            downloadMode: 'audio',
            audioFormat: 'mp3',
          }),
        },
        15000,
      );
      if (!res.ok) continue;
      const data = await res.json().catch(() => null);
      if (data?.url && (data.status === 'tunnel' || data.status === 'redirect')) {
        return {
          candidates: [{ url: data.url, type: 'cobalt', mime: 'audio/mpeg', bitrate: 128000, instance: inst }],
        };
      }
    } catch {
      /* try next */
    }
  }
  return null;
}

/** True when this backend's own egress has recently fetched Invidious audio. */
function backendCanRelay() {
  const h = healthOf(PRIMARY_INVIDIOUS);
  return h.lastOk > 0 && h.lastOk >= h.lastFail && Date.now() - h.lastOk < 15 * 60_000;
}

/**
 * Browser-direct relay candidates: the client fetches these itself (from its
 * own residential/mobile IP), so playback still works when the backend runs on
 * a datacenter host whose IP is blocked by YouTube and the public proxies.
 * The Invidious companion answers with Range support and CORS `*`.
 */
function directAudioCandidates(videoId) {
  const bases = [...COMPANION_BASES, PRIMARY_INVIDIOUS];
  return bases.map((base) => ({
    url: base === PRIMARY_INVIDIOUS
      ? `${PRIMARY_INVIDIOUS}/latest_version?id=${encodeURIComponent(videoId)}&itag=140&local=true`
      : `${base}/latest_version?id=${encodeURIComponent(videoId)}&itag=140&local=true`,
    type: 'invidious-direct',
    itag: '140',
    mime: 'audio/mp4',
    instance: base,
  }));
}

/** Resolve playable candidates for a videoId. */
export async function getStream(videoId) {
  const key = `stream:${videoId}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const relay = {
    url: `/api/audio/${encodeURIComponent(videoId)}`,
    type: 'relay',
    itag: '140',
    mime: 'audio/mp4',
  };
  const direct = directAudioCandidates(videoId);

  // Prefer same-origin relay only while the backend has proven it can reach
  // the proxies; otherwise the browser fetches the companion hosts directly
  // and `/api/audio` stays as the last-resort fallback.
  const candidates = backendCanRelay() ? [relay, ...direct] : [...direct, relay];

  const result = { videoId, candidates, resolvedAt: Date.now() };
  cache.set(key, result, STREAM_TTL);
  return result;
}

function parseRange(header) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m) return null;
  const start = m[1] === '' ? null : Number(m[1]);
  const end = m[2] === '' ? null : Number(m[2]);
  if (start === null && end === null) return null;
  if (start === null) return { suffix: end };
  return { start, end: end ?? undefined };
}

async function pipeUpstream(upstream, req, res) {
  const headers = {
    'Content-Type': upstream.headers.get('content-type') || 'audio/mp4',
    'Cache-Control': 'no-store',
  };
  for (const h of ['content-length', 'content-range', 'accept-ranges', 'content-disposition']) {
    const v = upstream.headers.get(h);
    if (v) headers[h] = v;
  }
  if (!headers['accept-ranges'] && upstream.status === 206) headers['accept-ranges'] = 'bytes';
  res.writeHead(upstream.status, headers);
  if (!upstream.body) {
    res.end();
    return;
  }
  const nodeStream = Readable.fromWeb(upstream.body);
  nodeStream.on('error', () => res.destroy());
  req.on('close', () => nodeStream.destroy());
  nodeStream.pipe(res);
}

async function tryInstanceAudio(inst, videoId, itag, range, base = companionBase) {
  const upstream = await fetchWithTimeout(
    localStreamUrl(inst, videoId, itag, base),
    {
      headers: {
        Accept: '*/*',
        'User-Agent': BROWSER_UA,
        ...(range ? { Range: range } : {}),
      },
    },
    9000,
  );
  const type = upstream.headers.get('content-type') || '';
  if ((upstream.status === 200 || upstream.status === 206) && type.startsWith('audio')) return upstream;
  upstream.body?.cancel?.().catch(() => {});
  return null;
}

// Race the companion hosts; the first one that returns audio becomes the new primary.
async function raceCompanionAudio(videoId, itag, range) {
  let settled = false;
  const ordered = [companionBase, ...COMPANION_BASES.filter((b) => b !== companionBase)];
  const attempts = ordered.map((b) =>
    tryInstanceAudio(PRIMARY_INVIDIOUS, videoId, itag, range, b)
      .catch(() => null)
      .then((u) => {
        if (!u) throw new Error('no audio');
        if (settled) {
          u.body?.cancel?.().catch(() => {});
          throw new Error('late');
        }
        return { u, b };
      }),
  );
  try {
    const winner = await Promise.any(attempts);
    settled = true;
    companionBase = winner.b;
    return winner.u;
  } catch {
    settled = true;
    return null;
  }
}

/**
 * Fetch a complete audio file through the same proxy chain as the live relay.
 * Used by the download endpoint as a fallback when yt-dlp cannot reach YouTube.
 */
export async function fetchRelayAudio(videoId, itag = '140') {
  const instances = orderedInstances().slice(0, 5);
  for (const inst of instances) {
    try {
      const upstream =
        inst === PRIMARY_INVIDIOUS
          ? await raceCompanionAudio(videoId, itag, undefined)
          : await tryInstanceAudio(inst, videoId, itag, undefined);
      if (upstream) {
        markOk(inst);
        const contentType = upstream.headers.get('content-type') || 'audio/mp4';
        const buffer = Buffer.from(await upstream.arrayBuffer());
        if (buffer.length > 1000) return { buffer, contentType, source: 'relay' };
      }
      markFail(inst);
    } catch {
      markFail(inst);
    }
  }
  try {
    const cb = await resolveViaCobalt(videoId);
    const url = cb?.candidates?.[0]?.url;
    if (url) {
      const upstream = await fetchWithTimeout(url, { headers: { Accept: '*/*' } }, 45_000);
      if (upstream.ok) {
        const buffer = Buffer.from(await upstream.arrayBuffer());
        if (buffer.length > 1000) {
          return {
            buffer,
            contentType: upstream.headers.get('content-type') || 'audio/mpeg',
            source: 'relay-cobalt',
          };
        }
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Same-origin audio relay with Range support. Tries Invidious local proxy first,
 * then Cobalt. Used as a fallback candidate by the client.
 */
export async function relayAudio(req, res) {
  const videoId = req.params.id;
  if (!/^[\w-]{6,20}$/.test(videoId)) {
    res.status(400).json({ error: 'Invalid video id' });
    return;
  }
  const range = req.headers.range;
  const itag = /^\d+$/.test(String(req.query.itag || '')) ? String(req.query.itag) : '140';
  const instances = orderedInstances().slice(0, 5);

  // 1) Invidious local proxy (primary instance's companion hosts, raced for speed)
  for (const inst of instances) {
    try {
      const upstream =
        inst === PRIMARY_INVIDIOUS
          ? await raceCompanionAudio(videoId, itag, range)
          : await tryInstanceAudio(inst, videoId, itag, range);
      if (upstream) {
        markOk(inst);
        await pipeUpstream(upstream, req, res);
        return;
      }
      markFail(inst);
    } catch {
      markFail(inst);
      /* next */
    }
  }

  // 2) Cobalt tunnel
  try {
    const cb = await resolveViaCobalt(videoId);
    if (cb?.candidates?.[0]?.url) {
      const upstream = await fetchWithTimeout(cb.candidates[0].url, { headers: { Accept: '*/*' } }, 20000);
      if (upstream.ok) {
        const r = parseRange(range);
        res.setHeader('Accept-Ranges', 'none');
        res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/mpeg');
        res.setHeader('Cache-Control', 'no-store');
        res.status(200);
        const nodeStream = Readable.fromWeb(upstream.body);
        nodeStream.on('error', () => res.destroy());
        req.on('close', () => nodeStream.destroy());
        if (r && r.start) {
          // No range support upstream: discard bytes until the requested offset.
          let skipped = 0;
          nodeStream.on('data', (chunk) => {
            if (skipped >= r.start) return;
            const need = r.start - skipped;
            if (chunk.length <= need) {
              skipped += chunk.length;
            } else {
              skipped = r.start;
              res.write(chunk.subarray(need));
            }
          });
          nodeStream.on('end', () => res.end());
        } else {
          nodeStream.pipe(res);
        }
        return;
      }
    }
  } catch {
    /* fallthrough */
  }

  if (!res.headersSent) res.status(502).json({ error: 'Unable to relay audio for this track' });
}

export function instanceStatus() {
  return orderedInstances().map((inst) => ({ instance: inst, ...healthOf(inst) }));
}
