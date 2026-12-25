// TEMPORARY search diagnostics for Render.
const YT_BASE = 'https://music.youtube.com/youtubei/v1';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CLIENT = { clientName: 'WEB_REMIX', clientVersion: '1.20241201.01.00', hl: 'en', gl: 'US' };

async function probe(label, endpoint, ctx, headers = {}) {
  const t = Date.now();
  try {
    const r = await fetch(`${YT_BASE}/${endpoint}?prettyPrint=false`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept-Language': 'en-US,en;q=0.9', 'User-Agent': UA, Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/', ...headers },
      body: JSON.stringify({ context: { client: ctx }, query: 'Taylor Swift' }),
      signal: AbortSignal.timeout(15000),
    });
    const text = await r.text();
    let keys = [];
    let sections = 0;
    let error = '';
    let note = '';
    try {
      const j = JSON.parse(text);
      keys = Object.keys(j).slice(0, 12);
      error = JSON.stringify(j.error || '').slice(0, 160);
      const root = j?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents;
      sections = Array.isArray(root) ? root.length : 0;
      note = JSON.stringify(root?.[0] || j?.contents || j).slice(0, 260);
    } catch {}
    return { label, status: r.status, ms: Date.now() - t, bytes: text.length, keys, error, sections, note, snippet: text.replace(/\s+/g, ' ').slice(0, 220) };
  } catch (e) {
    return { label, err: String(e).slice(0, 180), ms: Date.now() - t };
  }
}

export async function searchDiag() {
  const out = {};
  out.current = await probe('current', 'search', CLIENT);
  // Try fetching music.youtube.com for visitor data + api key.
  let visitorData = '';
  let apiKey = '';
  let cfgKeys = [];
  try {
    const home = await fetch('https://music.youtube.com/', { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }, signal: AbortSignal.timeout(15000) });
    const html = await home.text();
    out.homeStatus = home.status;
    out.homeBytes = html.length;
    visitorData = (html.match(/"VISITOR_DATA":"([^"]+)"/) || [])[1] || '';
    apiKey = (html.match(/"INNERTUBE_API_KEY":"([^"]+)"/) || [])[1] || '';
    cfgKeys = [...html.matchAll(/"([A-Z_]{4,})":"/g)].map((m) => m[1]).filter((v, i, a) => a.indexOf(v) === i).slice(0, 30);
    out.visitorData = visitorData.slice(0, 24) + '...';
    out.hasApiKey = !!apiKey;
    out.cfgKeys = cfgKeys;
  } catch (e) {
    out.homeErr = String(e).slice(0, 160);
  }
  if (visitorData) {
    const ctx = { ...CLIENT, visitorData };
    const h = { 'X-Goog-Visitor-Id': visitorData };
    out.withVisitor = await probe('withVisitor', 'search', ctx, h);
    out.withVisitorHeaderOnly = await probe('withVisitorHeaderOnly', 'search', CLIENT, h);
  }
  // Other clients
  out.web = await probe('WEB', 'search', { clientName: 'WEB', clientVersion: '2.20241201.01.00', hl: 'en', gl: 'US' }, { Origin: 'https://www.youtube.com', Referer: 'https://www.youtube.com/' });
  out.androidMusic = await probe('ANDROID_MUSIC', 'search', { clientName: 'ANDROID_MUSIC', clientVersion: '7.27.52', androidSdkVersion: 34, osName: 'Android', osVersion: '14', hl: 'en', gl: 'US' }, { 'User-Agent': 'com.google.android.apps.youtube.music/7.27.52 (Linux; U; Android 14; en_US) gzip', Origin: '', Referer: '' });
  out.iosMusic = await probe('IOS_MUSIC', 'search', { clientName: 'IOS_MUSIC', clientVersion: '7.27.1', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.1.0.22B83', hl: 'en', gl: 'US' }, { 'User-Agent': 'com.google.ios.youtube/7.27.1 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)', Origin: '', Referer: '' });
  for (const [label, url] of [
    ['searchHtml', 'https://music.youtube.com/search?q=Taylor+Swift'],
    ['ytHtml', 'https://www.youtube.com/results?search_query=Taylor+Swift'],
  ]) {
    const t = Date.now();
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }, signal: AbortSignal.timeout(15000) });
      const html = await r.text();
      out[label] = {
        label, status: r.status, ms: Date.now() - t, bytes: html.length,
        title: (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '',
        sorry: /Sorry\.\.\.|unusual traffic|not a robot/i.test(html),
        videoIds: (html.match(/videoId/g) || []).length,
        musicListItems: (html.match(/musicResponsiveListItemRenderer/g) || []).length,
        ytInitialData: html.includes('ytInitialData'),
        initialData: html.includes('initialData'),
        artistText: (html.match(/Taylor Swift/g) || []).length,
        snippet: html.replace(/\s+/g, ' ').slice(0, 140),
      };
    } catch (e) {
      out[label] = { label, err: String(e).slice(0, 160), ms: Date.now() - t };
    }
  }
  return out;
}
