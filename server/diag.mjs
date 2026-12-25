/**
 * TEMPORARY diagnostics endpoint used to see which audio sources are reachable
 * from the deployed backend (datacenter IPs). Safe to remove once the playback
 * fallback chain is settled.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const clip = (s, n = 300) => String(s == null ? '' : s).replace(/\s+/g, ' ').slice(0, n);

async function timed(fn) {
  const started = Date.now();
  try {
    const value = await fn();
    return { ms: Date.now() - started, ...value };
  } catch (e) {
    return { ms: Date.now() - started, error: clip(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `timeout: ${e.message}` : e?.message || e) };
  }
}

async function getRange(url, headers = {}, timeout = 12_000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: '*/*', Range: 'bytes=0-1023', ...headers },
    signal: AbortSignal.timeout(timeout),
    redirect: 'follow',
  });
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    status: res.status,
    ct: res.headers.get('content-type') || '',
    cr: res.headers.get('content-range') || '',
    bytes: buf.length,
    snippet: /json|text|html/i.test(res.headers.get('content-type') || '') ? clip(buf.toString('utf8'), 200) : '',
  };
}

async function testInvidious(videoId) {
  const candidates = [
    ['primary-companion', `https://yt-comp5.chocolatemoo53.com/companion/latest_version?id=${videoId}&itag=140&local=true`],
    ['primary-api', `https://yt.chocolatemoo53.com/api/v1/videos/${videoId}?fields=title,adaptiveFormats`],
    ['tiekoetter-api', `https://invidious.tiekoetter.com/api/v1/videos/${videoId}?fields=title,adaptiveFormats`],
    ['yewtu-api', `https://yewtu.be/api/v1/videos/${videoId}?fields=title,adaptiveFormats`],
    ['nerdvpn-api', `https://invidious.nerdvpn.de/api/v1/videos/${videoId}?fields=title,adaptiveFormats`],
    ['f5si-api', `https://invidious.f5.si/api/v1/videos/${videoId}?fields=title,adaptiveFormats`],
    ['materialio-api', `https://invidious.materialio.us/api/v1/videos/${videoId}?fields=title,adaptiveFormats`],
    ['privacyredirect-api', `https://invidious.privacyredirect.com/api/v1/videos/${videoId}?fields=title,adaptiveFormats`],
  ];
  return Promise.all(
    candidates.map(([name, url]) =>
      timed(async () => {
        const res = await fetch(url, {
          headers: { 'User-Agent': UA, Accept: '*/*', Range: 'bytes=0-1023' },
          signal: AbortSignal.timeout(10_000),
          redirect: 'follow',
        });
        const ct = res.headers.get('content-type') || '';
        const buf = Buffer.from(await res.arrayBuffer());
        let extra = '';
        if (/json|html|text/i.test(ct)) {
          const txt = buf.toString('utf8');
          try {
            const j = JSON.parse(txt);
            extra = j.error ? `error=${j.error}` : `title=${j.title} adaptive=${j.adaptiveFormats?.length ?? '-'}`;
          } catch {
            extra = clip(txt, 180);
          }
        }
        return { name, status: res.status, ct, bytes: buf.length, cr: res.headers.get('content-range') || '', extra };
      }).then((r) => ({ name, ...r })),
    ),
  );
}

async function testCobalt(videoId) {
  const instances = [
    'https://api.cobalt.liubquanti.click',
    'https://co.eepy.today',
    'https://cobalt-api.kwiatekmiki.com',
    'https://cobalt-backend.canine.tools',
    'https://api.cobalt.tools',
  ];
  return Promise.all(
    instances.map((inst) =>
      timed(async () => {
        const res = await fetch(`${inst}/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA },
          body: JSON.stringify({
            url: `https://music.youtube.com/watch?v=${videoId}`,
            downloadMode: 'audio',
            audioFormat: 'mp3',
          }),
          signal: AbortSignal.timeout(12_000),
        });
        const body = clip(await res.text(), 260);
        let tunnel = null;
        try {
          const j = JSON.parse(body.startsWith('{') ? body : '{}');
          if (j.url) {
            tunnel = await getRange(j.url, {}, 15_000).catch((e) => ({ error: clip(e?.message || e) }));
          }
        } catch {
          /* ignore */
        }
        return { inst, status: res.status, body, tunnel };
      }).then((r) => ({ inst, ...r })),
    ),
  );
}

async function testPiped(videoId) {
  const instances = [
    'https://pipedapi.kavin.rocks',
    'https://pipedapi.adminforge.de',
    'https://api.piped.yt',
    'https://pipedapi.reallyaweso.me',
    'https://pipedapi.drgns.space',
    'https://pipedapi.leptons.xyz',
  ];
  return Promise.all(
    instances.map((inst) =>
      timed(async () => {
        const res = await fetch(`${inst}/streams/${videoId}`, {
          headers: { 'User-Agent': UA, Accept: 'application/json' },
          signal: AbortSignal.timeout(10_000),
        });
        const text = await res.text();
        let extra = clip(text, 160);
        let proxied = 0;
        try {
          const j = JSON.parse(text);
          if (j.error) extra = `error=${j.error}`;
          else {
            const audio = (j.audioStreams || []).filter((a) => a.url);
            proxied = audio.length;
            extra = `title=${clip(j.title, 40)} audio=${audio.length}`;
          }
        } catch {
          /* ignore */
        }
        return { inst, status: res.status, extra };
      }).then((r) => ({ inst, ...r })),
    ),
  );
}

async function testInnerTube(videoId) {
  const clients = [
    ['ANDROID_VR', { clientName: 'ANDROID_VR', clientVersion: '1.60.19', androidSdkVersion: 32, deviceMake: 'Oculus', deviceModel: 'Quest 3', osName: 'Android', osVersion: '12' }],
    ['IOS', { clientName: 'IOS', clientVersion: '19.45.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.1.0.22B83' }],
    ['ANDROID', { clientName: 'ANDROID', clientVersion: '19.44.38', androidSdkVersion: 30, osName: 'Android', osVersion: '11' }],
    ['WEB_REMIX', { clientName: 'WEB_REMIX', clientVersion: '1.20241201.01.00' }],
    ['MWEB', { clientName: 'MWEB', clientVersion: '2.20241202.07.00' }],
  ];
  return Promise.all(
    clients.map(([name, client]) =>
      timed(async () => {
        const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Origin: 'https://www.youtube.com' },
          body: JSON.stringify({
            context: { client: { ...client, hl: 'en', gl: 'US' } },
            videoId,
            contentCheckOk: true,
            racyCheckOk: true,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        const text = await res.text();
        let out = { name, status: res.status, body: clip(text, 150) };
        try {
          const j = JSON.parse(text);
          const af = (j.streamingData?.adaptiveFormats || []).filter((f) => String(f.mimeType || f.type || '').startsWith('audio'));
          out = {
            name,
            status: res.status,
            playability: j.playabilityStatus?.status || '',
            reason: clip(j.playabilityStatus?.reason || '', 120),
            audioFormats: af.length,
            hasUrl: af.filter((f) => f.url).length,
          };
        } catch {
          /* ignore */
        }
        return out;
      }).then((r) => ({ name, ...r })),
    ),
  );
}

function testYtDlp(videoId, extraArgs = []) {
  return timed(
    () =>
      new Promise((resolve) => {
        const bin = process.env.YTDLP_PATH || path.join(ROOT, 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
        if (!fs.existsSync(bin)) return resolve({ bin, missing: true });
        execFile(
          bin,
          [...extraArgs, '-f', '140/bestaudio', '--no-playlist', '--no-warnings', '--socket-timeout', '20', '-g', `https://www.youtube.com/watch?v=${videoId}`],
          { timeout: 45_000, maxBuffer: 1024 * 1024 },
          (err, stdout, stderr) => {
            resolve({
              bin,
              args: extraArgs,
              code: err ? err.code ?? 1 : 0,
              gotUrl: /googlevideo\.com/.test(stdout || ''),
              urlHost: /https?:\/\/([^/]+)/.exec(stdout || '')?.[1] || '',
              stderr: clip(stderr || err?.message || '', 420),
            });
          },
        );
      }),
  );
}

export async function runDiagnostics(videoId) {
  const reach = await Promise.all(
    ['https://www.youtube.com/', 'https://music.youtube.com/', 'https://api.invidious.io/instances.json'].map((url) =>
      timed(async () => {
        const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000), redirect: 'follow' });
        return { url, status: res.status, ct: res.headers.get('content-type') || '' };
      }).then((r) => ({ url, ...r })),
    ),
  );
  const [invidious, cobalt, piped, innertube, ytdlp, ytdlpNode, ytdlpNodeWeb] = await Promise.all([
    testInvidious(videoId),
    testCobalt(videoId),
    testPiped(videoId),
    testInnerTube(videoId),
    testYtDlp(videoId, ['--js-runtimes', 'node']),
    testYtDlp(videoId, ['--js-runtimes', 'node', '--remote-components', 'ejs:github']),
    testYtDlp(videoId, ['--js-runtimes', 'node', '--extractor-args', 'youtube:player_client=web_safari,web,mweb']),
  ]);
  return {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    env: {
      hasProxy: !!(process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy),
      hasCobalt: !!process.env.COBALT_INSTANCES,
    },
    reach,
    invidious,
    cobalt,
    piped,
    innertube,
    ytdlp,
    ytdlpNode,
    ytdlpNodeWeb,
  };
}
