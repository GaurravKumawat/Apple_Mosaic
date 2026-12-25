// TEMPORARY: probe which audio sources are reachable from Vercel's serverless egress.
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const clip = (s, n = 220) => String(s == null ? '' : s).replace(/\s+/g, ' ').slice(0, n);

async function timed(fn) {
  const t = Date.now();
  try {
    return { ms: Date.now() - t, ...(await fn()) };
  } catch (e) {
    return { ms: Date.now() - t, error: clip(e?.message || e) };
  }
}

export default async function handler(req, res) {
  const id = String(req.query.id || 'JSFG-IE8n_c');
  const out = { id, region: process.env.VERCEL_REGION || '', node: process.version };

  const range = async (url, headers = {}) => {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: '*/*', Range: 'bytes=0-1023', ...headers },
      signal: AbortSignal.timeout(12000),
      redirect: 'follow',
    });
    const buf = Buffer.from(await r.arrayBuffer());
    const ct = r.headers.get('content-type') || '';
    return {
      status: r.status,
      ct,
      cr: r.headers.get('content-range') || '',
      bytes: buf.length,
      snip: /json|html|text/i.test(ct) ? clip(buf.toString('utf8'), 140) : '',
    };
  };

  out.invidious = await Promise.all(
    [
      ['primary-companion', `https://yt-comp5.chocolatemoo53.com/companion/latest_version?id=${id}&itag=140&local=true`],
      ['primary-api', `https://yt.chocolatemoo53.com/api/v1/videos/${id}?fields=title,adaptiveFormats`],
      ['f5si-api', `https://invidious.f5.si/api/v1/videos/${id}?fields=title,adaptiveFormats`],
      ['materialio-api', `https://invidious.materialio.us/api/v1/videos/${id}?fields=title,adaptiveFormats`],
    ].map(([name, url]) => timed(async () => ({ name, ...(await range(url)) })).then((r) => ({ name, ...r }))),
  );

  out.cobalt = await Promise.all(
    ['https://api.cobalt.liubquanti.click', 'https://co.eepy.today', 'https://cobalt-api.kwiatekmiki.com'].map((inst) =>
      timed(async () => {
        const r = await fetch(`${inst}/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA },
          body: JSON.stringify({
            url: `https://music.youtube.com/watch?v=${id}`,
            downloadMode: 'audio',
            audioFormat: 'mp3',
          }),
          signal: AbortSignal.timeout(12000),
        });
        const body = clip(await r.text(), 200);
        let tunnel = null;
        try {
          const j = JSON.parse(body);
          if (j.url) tunnel = await range(j.url).catch((e) => ({ error: clip(e?.message || e) }));
        } catch {
          /* ignore */
        }
        return { inst, status: r.status, body, tunnel };
      }).then((r) => ({ inst, ...r })),
    ),
  );

  out.innertube = await Promise.all(
    [
      ['ANDROID_VR', 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false', { clientName: 'ANDROID_VR', clientVersion: '1.60.19', androidSdkVersion: 32, deviceMake: 'Oculus', deviceModel: 'Quest 3', osName: 'Android', osVersion: '12', hl: 'en', gl: 'US' }],
      ['IOS', 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false', { clientName: 'IOS', clientVersion: '19.45.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.1.0.22B83', hl: 'en', gl: 'US' }],
      ['TVHTML5', 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false', { clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER', clientVersion: '2.0', hl: 'en', gl: 'US' }],
      ['WEB_REMIX_MUSIC', 'https://music.youtube.com/youtubei/v1/player?prettyPrint=false', { clientName: 'WEB_REMIX', clientVersion: '1.20241201.01.00', hl: 'en', gl: 'US' }],
    ].map(([name, url, client]) =>
      timed(async () => {
        const r = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': UA,
            Origin: name.includes('MUSIC') ? 'https://music.youtube.com' : 'https://www.youtube.com',
          },
          body: JSON.stringify({
            context: { client },
            videoId: id,
            contentCheckOk: true,
            racyCheckOk: true,
          }),
          signal: AbortSignal.timeout(10000),
        });
        const txt = await r.text();
        let o = { name, status: r.status, body: clip(txt, 120) };
        try {
          const j = JSON.parse(txt);
          const af = (j.streamingData?.adaptiveFormats || []).filter((f) => String(f.mimeType || '').startsWith('audio'));
          o = {
            name,
            status: r.status,
            playability: j.playabilityStatus?.status || '',
            reason: clip(j.playabilityStatus?.reason || '', 100),
            audio: af.length,
            urls: af.filter((f) => f.url).length,
          };
        } catch {
          /* ignore */
        }
        return o;
      }).then((r) => ({ name, ...r })),
    ),
  );

  out.piped = await Promise.all(
    ['https://api.piped.private.coffee', 'https://pipedapi.leptons.xyz', 'https://pipedapi.owo.si'].map((inst) =>
      timed(async () => {
        const r = await fetch(`${inst}/streams/${id}`, {
          headers: { 'User-Agent': UA, Accept: 'application/json' },
          signal: AbortSignal.timeout(10000),
        });
        const txt = await r.text();
        let info = clip(txt, 120);
        try {
          const j = JSON.parse(txt);
          info = j.error ? `error=${clip(j.error, 100)}` : `audio=${(j.audioStreams || []).length}`;
        } catch {
          /* ignore */
        }
        return { inst, status: r.status, info };
      }).then((r) => ({ inst, ...r })),
    ),
  );

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(out);
}
