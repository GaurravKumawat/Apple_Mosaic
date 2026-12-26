/**
 * YouTube Music (InnerTube) client + normalisers.
 *
 * Everything here turns YouTube Music's deeply nested renderer trees into small,
 * stable JSON shapes that the frontend consumes:
 *   Track  { kind:'song', mediaType:'song'|'video', videoType?, id, title, artists[], album?, duration, thumbnail, explicit }
 *   Album  { kind:'album', id, title, artists[], year?, thumbnail }
 *   Artist { kind:'artist', id, name, thumbnail }
 *   List   { kind:'playlist', id, title, author?, thumbnail }
 */
import { TTLCache, fetchWithTimeout } from './cache.mjs';
import {
  createCleanService, filterEditorialPlaylists, isEditorialPlaylist, isVideoItem, parseCleanMode, parseHeaderMetrics,
  parseViewCount, withoutVideos,
} from './clean.mjs';

const YT_BASE = 'https://music.youtube.com/youtubei/v1';
const CLIENT = {
  clientName: 'WEB_REMIX',
  clientVersion: '1.20241201.01.00',
  hl: process.env.YT_HL || 'en',
  gl: process.env.YT_GL || 'US',
};

const cache = new TTLCache(400);
const cleanService = createCleanService({ browse: (id) => innertube('browse', { browseId: id }) });
const TTL = {
  home: 10 * 60_000,
  detail: 30 * 60_000,
  search: 10 * 60_000,
  suggest: 60 * 60_000,
  mood: 30 * 60_000,
};

const SEARCH_PARAMS = {
  songs: 'EgWKAQIIAWoMEA4QChADEAQQCRAF',
  albums: 'EgWKAQIYAWoMEA4QChADEAQQCRAF',
  artists: 'EgWKAQIgAWoMEA4QChADEAQQCRAF',
  playlists: 'EgWKAQIoAWoMEA4QChADEAQQCRAF',
  videos: 'EgWKAQIQAWoMEA4QChADEAQQCRAF',
};

const KIND_WORDS = new Set([
  'Song', 'Video', 'Music video', 'Album', 'Single', 'EP', 'Artist', 'Playlist', 'Podcast',
  'Profile', 'Channel', 'Mix', 'Community playlist', 'Audiobook', 'Show', 'Episode', 'Genre',
]);

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// The InnerTube search endpoint answers datacenter egress (Render, etc.) with
// Google's 403 "Sorry..." page while the public /search page still renders the
// same result data. Remember API blocks briefly so later searches skip it.
const SEARCH_API_BLOCK_MS = 10 * 60_000;
let searchApiBlockedUntil = 0;
const searchHtmlInflight = new Map();

export async function innertube(endpoint, body, timeout = 15000) {
  const res = await fetchWithTimeout(`${YT_BASE}/${endpoint}?prettyPrint=false`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent': BROWSER_UA,
      Origin: 'https://music.youtube.com',
      Referer: 'https://music.youtube.com/',
    },
    body: JSON.stringify({ context: { client: CLIENT }, ...body }),
  }, timeout);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`YouTube Music responded ${res.status}: ${text.slice(0, 120)}`);
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// Primitive helpers
// ---------------------------------------------------------------------------
const textOf = (t) => {
  if (!t) return '';
  if (typeof t === 'string') return t;
  if (typeof t.simpleText === 'string') return t.simpleText;
  if (Array.isArray(t.runs)) return t.runs.map((r) => r.text || '').join('');
  return '';
};
const runsOf = (t) => (t && Array.isArray(t.runs) ? t.runs : []);
const pageTypeOf = (ep) =>
  ep?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';
const runNav = (run) => {
  const ep = run?.navigationEndpoint || {};
  return {
    browseId: ep.browseEndpoint?.browseId || '',
    pageType: pageTypeOf(ep),
    videoId: ep.watchEndpoint?.videoId || '',
    playlistId: ep.watchEndpoint?.playlistId || ep.browseEndpoint?.browseId || '',
  };
};

function deepFind(obj, key, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 14) return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
  for (const k of Object.keys(obj)) {
    const found = deepFind(obj[k], key, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

function upgradeThumbUrl(url) {
  if (!url) return '';
  if (url.includes('googleusercontent.com')) {
    // =w60-h60-l90-rj  ->  =w544-h544-l90-rj
    if (/=w\d+-h\d+/.test(url)) return url.replace(/=w\d+-h\d+.*$/, '=w544-h544-l90-rj');
    return url;
  }
  if (url.includes('i.ytimg.com/vi/')) {
    return url.replace(/\/(hq|mq|sd|maxres|default)default\.(jpg|webp).*$/i, '/hqdefault.jpg');
  }
  return url;
}

function pickThumb(list) {
  if (!Array.isArray(list) || !list.length) return '';
  const sorted = [...list].sort((a, b) => (b.width || 0) - (a.width || 0));
  return upgradeThumbUrl(sorted[0]?.url || '');
}

const thumbsFromMusicThumbnail = (mt) => pickThumb(mt?.thumbnail?.thumbnails);
const thumbsFromResponsive = (r) => pickThumb(r?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);

function parseDuration(text) {
  const m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(String(text || '').trim());
  if (!m) return 0;
  return m[3] ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2];
}

const isYear = (s) => /^(19|20)\d{2}$/.test(s);
const isPlays = (s) => /(plays?|views?|subscribers?|likes?|songs?|minutes?|hours?)$/i.test(s) && /^[\d.,]+[KMB]?\s/i.test(s);

function isExplicit(r) {
  try {
    return /MUSIC_EXPLICIT_BADGE|"EXPLICIT"/.test(JSON.stringify(r.badges || ''));
  } catch {
    return false;
  }
}

function artistRefsFromRuns(runs) {
  const out = [];
  for (const run of runs || []) {
    const nav = runNav(run);
    if (nav.pageType === 'MUSIC_PAGE_TYPE_ARTIST' && run.text) {
      const name = run.text.replace(/,\s*$/, '').trim();
      if (name && !out.some((a) => a.name === name)) out.push({ name, id: nav.browseId || undefined });
    }
  }
  return out;
}

function splitArtists(text) {
  return String(text || '')
    .split(/\s*(?:,|&|feat\.?|ft\.?|×|x)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((name) => ({ name }));
}

function kindFromPageType(pageType, browseId = '', videoId = '') {
  if (pageType === 'MUSIC_PAGE_TYPE_ALBUM') return 'album';
  if (pageType === 'MUSIC_PAGE_TYPE_ARTIST') return 'artist';
  if (pageType === 'MUSIC_PAGE_TYPE_PLAYLIST' || pageType === 'MUSIC_PAGE_TYPE_LIBRARY_PLAYLIST') return 'playlist';
  if (pageType === 'MUSIC_PAGE_TYPE_PODCAST_SHOW_DETAIL_PAGE') return 'playlist';
  if (pageType === 'MUSIC_PAGE_TYPE_ALBUM_TRACK' || pageType === 'MUSIC_PAGE_TYPE_TRACK') return 'song';
  if (browseId.startsWith('MPREb_')) return 'album';
  if (browseId.startsWith('VL') || browseId.startsWith('PL')) return 'playlist';
  if (browseId.startsWith('UC')) return 'artist';
  if (videoId) return 'song';
  return '';
}

const AUDIO_TRACK_VIDEO_TYPE = 'MUSIC_VIDEO_TYPE_ATV';

/**
 * YouTube Music labels each playable item with a `musicVideoType`:
 * `ATV` is an audio song/art track, while `OMV` (official music video), `UGC`
 * and other values are videos. Read it straight from the raw renderer.
 */
function musicVideoTypeOf(obj) {
  const raw = deepFind(obj, 'musicVideoType');
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

function mediaFields(videoType, labelWord = '') {
  const type = String(videoType || '').trim().toUpperCase();
  const labelIsVideo = /^(?:video|music video)$/i.test(String(labelWord || '').trim());
  const isVideo = type ? type !== AUDIO_TRACK_VIDEO_TYPE : labelIsVideo;
  return {
    mediaType: isVideo ? 'video' : 'song',
    ...(type ? { videoType: type.replace(/^MUSIC_VIDEO_TYPE_/, '') } : {}),
  };
}

/**
 * Normalised view/play count hidden on the Track. YouTube Music exposes this
 * as "9.2B views" for videos and "11B plays" for audio tracks, in different
 * columns depending on the shelf type, so scan each candidate text.
 */
function viewFieldsFrom(...texts) {
  for (const text of texts) {
    const parsed = parseViewCount(text);
    if (parsed) return { plays: parsed.text, viewCount: parsed.count };
  }
  return {};
}

function kindFromWord(word) {
  switch (word) {
    case 'Song':
    case 'Video':
    case 'Music video':
      return 'song';
    case 'Album':
    case 'Single':
    case 'EP':
      return 'album';
    case 'Artist':
    case 'Profile':
    case 'Channel':
      return 'artist';
    case 'Playlist':
    case 'Community playlist':
    case 'Mix':
    case 'Podcast':
    case 'Show':
      return 'playlist';
    default:
      return '';
  }
}

// ---------------------------------------------------------------------------
// Renderer parsers
// ---------------------------------------------------------------------------

/** musicResponsiveListItemRenderer -> Track | Album | Artist | Playlist */
function parseListItem(r, ctx = {}) {
  if (!r) return null;
  const flex = (r.flexColumns || []).map((c) => c?.musicResponsiveListItemFlexColumnRenderer).filter(Boolean);
  const titleRuns = runsOf(flex[0]?.text);
  const title = textOf(flex[0]?.text).trim();
  if (!title) return null;
  const col1Runs = runsOf(flex[1]?.text);
  const col1 = textOf(flex[1]?.text);
  const fixed = (r.fixedColumns || [])
    .map((c) => textOf(c?.musicResponsiveListItemFixedColumnRenderer?.text))
    .filter(Boolean);

  const tokens = col1.split(' • ').map((s) => s.trim()).filter(Boolean);
  let kindWord = '';
  if (tokens.length && KIND_WORDS.has(tokens[0])) kindWord = tokens.shift();
  let kind = kindFromWord(kindWord) || ctx.kind || '';
  const media = mediaFields(musicVideoTypeOf(r), kindWord);

  let duration = 0;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const d = parseDuration(tokens[i]);
    if (d) {
      duration = d;
      tokens.splice(i, 1);
      break;
    }
  }
  if (!duration) duration = parseDuration(fixed[0]);

  // Navigation targets
  const titleNav = runNav(titleRuns[0]);
  const navEp = r.navigationEndpoint || {};
  const overlayPlay =
    r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint
      ?.watchEndpoint;
  const videoId =
    r.playlistItemData?.videoId ||
    overlayPlay?.videoId ||
    titleNav.videoId ||
    deepFind(r, 'watchEndpoint')?.videoId ||
    '';
  const itemBrowseId = navEp.browseEndpoint?.browseId || titleNav.browseId || '';
  const browseId = itemBrowseId || (videoId ? '' : col1Runs.map(runNav).find((n) => n.browseId)?.browseId || '');
  const pageType = pageTypeOf(navEp) || titleNav.pageType;
  if (!kind) {
    if (pageType === 'MUSIC_PAGE_TYPE_ALBUM' || pageType === 'MUSIC_PAGE_TYPE_PLAYLIST' || pageType === 'MUSIC_PAGE_TYPE_LIBRARY_PLAYLIST' || pageType === 'MUSIC_PAGE_TYPE_PODCAST_SHOW_DETAIL_PAGE') {
      kind = kindFromPageType(pageType);
    } else if (pageType === 'MUSIC_PAGE_TYPE_ARTIST' && !videoId) {
      kind = 'artist';
    } else if (videoId) {
      kind = 'song';
    } else {
      kind = kindFromPageType('', browseId, '') || 'song';
    }
  }
  if (ctx.kind) kind = ctx.kind; // explicit context (album tracks, top songs) always wins
  if (!kind) kind = 'song';

  const thumbnail = thumbsFromResponsive(r) || ctx.thumbnail || '';
  const explicit = isExplicit(r);

  if (kind === 'song') {
    let artists = artistRefsFromRuns(col1Runs);
    const albumRun = col1Runs.find((run) => runNav(run).pageType === 'MUSIC_PAGE_TYPE_ALBUM');
    let album;
    if (albumRun) {
      album = { name: albumRun.text.trim(), id: runNav(albumRun).browseId || undefined };
    }
    const rest = tokens.filter((t) => !isYear(t) && !isPlays(t));
    if (!artists.length && rest.length) {
      // "Artist • Album" or just "Artist"
      const artistText = rest[0] || '';
      artists = splitArtists(artistText);
      if (!album && rest.length > 1) album = { name: rest[1] };
    }
    if (ctx.album && !album) album = ctx.album;
    if (ctx.artists && !artists.length) artists = ctx.artists;
    return {
      kind: 'song',
      ...media,
      id: videoId,
      title,
      artists,
      album,
      duration,
      thumbnail,
      explicit,
      ...viewFieldsFrom(textOf(flex[2]?.text), col1, fixed.join(' • ')),
    };
  }

  if (kind === 'album') {
    let artists = artistRefsFromRuns(col1Runs);
    const rest = tokens.filter((t) => !isYear(t) && !isPlays(t));
    if (!artists.length && rest.length) artists = splitArtists(rest[0]);
    const year = tokens.find(isYear);
    return {
      kind: 'album',
      id: browseId,
      title,
      artists,
      year,
      thumbnail,
      explicit,
      subtitle: col1,
    };
  }

  if (kind === 'artist') {
    return {
      kind: 'artist',
      id: browseId,
      name: title,
      thumbnail,
      subtitle: tokens.join(' • '),
    };
  }

  // playlist
  const rest = tokens.filter((t) => !isPlays(t));
  const author = rest[0] || '';
  const trackCount = tokens.find((t) => /^\d[\d,.]*[KMB]?\s+(tracks|songs)$/i.test(t));
  const ownerNav = col1Runs
    .map((run) => runNav(run))
    .find((nav) => nav.browseId && (nav.pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL' || nav.pageType === 'MUSIC_PAGE_TYPE_ARTIST'));
  return {
    kind: 'playlist',
    id: browseId,
    title,
    author,
    trackCount,
    ownerId: ownerNav?.browseId,
    ownerPageType: ownerNav?.pageType,
    thumbnail,
    subtitle: col1,
  };
}

/** musicTwoRowItemRenderer -> card */
function parseTwoRow(r, ctx = {}) {
  if (!r) return null;
  const title = textOf(r.title).trim();
  if (!title) return null;
  const subRuns = runsOf(r.subtitle);
  const sub = textOf(r.subtitle).trim();
  const nav = r.navigationEndpoint || {};
  const browseId = nav.browseEndpoint?.browseId || '';
  const pageType = pageTypeOf(nav);
  const watch = nav.watchEndpoint || nav.reelWatchEndpoint?.watchEndpoint || {};
  const videoId = watch.videoId || '';
  const thumbList =
    r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
    r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
    [];
  const thumbnail = pickThumb(thumbList);
  const explicit = isExplicit(r) || /MUSIC_EXPLICIT_BADGE/.test(JSON.stringify(r.subtitleBadges || ''));

  let kind = kindFromPageType(pageType, browseId, videoId);
  if (!kind) kind = ctx.kind || 'playlist';
  const media = mediaFields(musicVideoTypeOf(r));

  if (kind === 'song') {
    let artists = artistRefsFromRuns(subRuns);
    if (!artists.length) artists = splitArtists(sub);
    return {
      kind: 'song',
      ...media,
      id: videoId || browseId,
      title,
      artists,
      duration: 0,
      thumbnail,
      explicit,
      ...viewFieldsFrom(sub),
    };
  }
  if (kind === 'album') {
    let artists = artistRefsFromRuns(subRuns);
    if (!artists.length) artists = splitArtists(sub.split(' • ')[0] || '');
    return {
      kind: 'album',
      id: browseId,
      title,
      artists,
      thumbnail,
      explicit,
      subtitle: sub,
    };
  }
  if (kind === 'artist') {
    return { kind: 'artist', id: browseId, name: title, thumbnail, subtitle: sub };
  }
  // playlist / mix
  const author = subRuns.length ? subRuns[0].text.trim() : sub.split(' • ')[0] || '';
  const ownerNav = subRuns
    .map((run) => runNav(run))
    .find((nav) => nav.browseId && (nav.pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL' || nav.pageType === 'MUSIC_PAGE_TYPE_ARTIST'));
  return {
    kind: 'playlist',
    id: browseId,
    title,
    author: author && author !== title ? author : 'YouTube Music',
    ownerId: ownerNav?.browseId,
    ownerPageType: ownerNav?.pageType,
    thumbnail,
    subtitle: sub,
  };
}

function parseCardShelf(cs) {
  if (!cs) return null;
  const titleRuns = runsOf(cs.title);
  const title = textOf(cs.title).trim();
  if (!title) return null;
  const subRuns = runsOf(cs.subtitle);
  const sub = textOf(cs.subtitle).trim();
  const nav = titleRuns[0]?.navigationEndpoint || {};
  const browseId = nav.browseEndpoint?.browseId || '';
  const pageType = pageTypeOf(nav);
  const videoId = nav.watchEndpoint?.videoId || '';
  const thumbnail = pickThumb(cs.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
  const tokens = sub.split(' • ').map((s) => s.trim()).filter(Boolean);
  const labelWord = tokens[0] || '';
  let kind = kindFromWord(labelWord) || kindFromPageType(pageType, browseId, videoId) || 'song';
  const rest = KIND_WORDS.has(labelWord) ? tokens.slice(1) : tokens;
  const explicit = isExplicit(cs);
  const media = mediaFields(musicVideoTypeOf(cs), labelWord);
  if (kind === 'song') {
    let artists = artistRefsFromRuns(subRuns);
    if (!artists.length) artists = splitArtists(rest[0] || '');
    const album = rest.find((t) => !isYear(t) && !isPlays(t) && t !== rest[0]);
    return {
      kind: 'song',
      ...media,
      id: videoId || browseId,
      title,
      artists,
      album: album ? { name: album } : undefined,
      duration: 0,
      thumbnail,
      explicit,
      ...viewFieldsFrom(sub),
    };
  }
  if (kind === 'album') {
    let artists = artistRefsFromRuns(subRuns);
    if (!artists.length) artists = splitArtists(rest.filter((t) => !isYear(t))[0] || '');
    return { kind: 'album', id: browseId, title, artists, year: rest.find(isYear), thumbnail, explicit, subtitle: sub };
  }
  if (kind === 'artist') return { kind: 'artist', id: browseId, name: title, thumbnail, subtitle: rest.join(' • ') };
  const ownerNav = subRuns
    .map((run) => runNav(run))
    .find((nav) => nav.browseId && (nav.pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL' || nav.pageType === 'MUSIC_PAGE_TYPE_ARTIST'));
  return {
    kind: 'playlist',
    id: browseId,
    title,
    author: rest[0] || 'YouTube Music',
    ownerId: ownerNav?.browseId,
    ownerPageType: ownerNav?.pageType,
    thumbnail,
    subtitle: sub,
  };
}

function parseAnyItem(item, ctx = {}) {
  if (!item) return null;
  if (item.musicTwoRowItemRenderer) return parseTwoRow(item.musicTwoRowItemRenderer, ctx);
  if (item.musicResponsiveListItemRenderer) return parseListItem(item.musicResponsiveListItemRenderer, ctx);
  if (item.musicCardShelfRenderer) return parseCardShelf(item.musicCardShelfRenderer);
  return null;
}

function parseNavButton(r) {
  if (!r) return null;
  const name = textOf(r.buttonText).trim();
  if (!name) return null;
  const color = r.solid?.leftStripeColor;
  const be = r.clickCommand?.browseEndpoint || {};
  return {
    kind: 'mood',
    name,
    browseId: be.browseId || '',
    params: be.params || '',
    color: typeof color === 'number' ? `#${(color & 0xffffff).toString(16).padStart(6, '0')}` : undefined,
  };
}

function parseCarousel(c) {
  const h = c.header?.musicCarouselShelfBasicHeaderRenderer;
  const title = textOf(h?.title).trim();
  const more = h?.moreContentButton?.buttonRenderer?.navigationEndpoint?.browseEndpoint;
  const items = (c.contents || [])
    .map((it) => (it.musicNavigationButtonRenderer ? parseNavButton(it.musicNavigationButtonRenderer) : parseAnyItem(it)))
    .filter(Boolean);
  return { title, more, items };
}

function parseShelf(s) {
  const items = (s.contents || []).map((it) => parseAnyItem(it)).filter(Boolean);
  return { title: textOf(s.title).trim(), items };
}

function layoutFor(items) {
  if (!items.length) return 'cards';
  const kinds = new Set(items.map((i) => i.kind));
  if (kinds.size === 1 && kinds.has('song')) return 'songs';
  if (kinds.size === 1 && kinds.has('mood')) return 'moods';
  if (kinds.size === 1 && kinds.has('artist')) return 'circle';
  return 'cards';
}

function topSections(raw) {
  const tabs = raw?.contents?.singleColumnBrowseResultsRenderer?.tabs || [];
  for (const t of tabs) {
    const c = t.tabRenderer?.content?.sectionListRenderer?.contents;
    if (c) return c;
  }
  return [];
}

function sectionsToBlocks(sections) {
  const blocks = [];
  for (const s of sections || []) {
    if (s.musicCarouselShelfRenderer) {
      const c = parseCarousel(s.musicCarouselShelfRenderer);
      if (c.items.length) blocks.push({ ...c, layout: layoutFor(c.items), items: c.items });
    } else if (s.musicShelfRenderer) {
      const sh = parseShelf(s.musicShelfRenderer);
      if (sh.items.length) blocks.push({ ...sh, layout: layoutFor(sh.items), items: sh.items });
    } else if (s.gridRenderer) {
      const items = (s.gridRenderer.items || [])
        .map((it) => (it.musicNavigationButtonRenderer ? parseNavButton(it.musicNavigationButtonRenderer) : parseAnyItem(it)))
        .filter(Boolean);
      if (items.length) blocks.push({ title: textOf(s.gridRenderer.header?.gridHeaderRenderer?.title).trim(), items, layout: layoutFor(items) });
    }
  }
  return blocks;
}

function dedupeBy(items, keyFn) {
  const seen = new Set();
  return items.filter((it) => {
    const k = keyFn(it);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------------------------------------------------------------------------
// High-level API
// ---------------------------------------------------------------------------
function decodeJsString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = raw[++i];
    if (n === 'x') {
      out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (n === 'u') {
      out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 5), 16));
      i += 4;
    } else if (n === 'n') out += '\n';
    else if (n === 'r') out += '\r';
    else if (n === 't') out += '\t';
    else if (n === 'b') out += '\b';
    else if (n === 'f') out += '\f';
    else if (n === 'v') out += '\v';
    else if (n === '0') out += '\0';
    else out += n;
  }
  return out;
}

/** Pull the `/search` initialData JSON out of the server-rendered HTML page. */
function searchDataFromHtml(html) {
  const re = /initialData\.push\(\{\s*path:\s*'((?:[^'\\]|\\.)*)',\s*params:[\s\S]*?,\s*data:\s*'((?:[^'\\]|\\.)*)'\s*\}\)/g;
  let m;
  while ((m = re.exec(html))) {
    if (decodeJsString(m[1]) !== '/search') continue;
    try {
      const data = JSON.parse(decodeJsString(m[2]));
      if (data?.contents?.tabbedSearchResultsRenderer) return data;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

/** Fallback search that reads results from the public YouTube Music search page. */
async function searchHtmlRaw(query) {
  const key = `search-html:${query.toLowerCase()}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const inflight = searchHtmlInflight.get(key);
  if (inflight) return inflight;

  const task = (async () => {
    const res = await fetchWithTimeout(
      `https://music.youtube.com/search?q=${encodeURIComponent(query)}`,
      {
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent': BROWSER_UA,
        },
      },
      20000,
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`YouTube Music search page responded ${res.status}: ${text.slice(0, 120)}`);
    }
    const html = await res.text();
    const data = searchDataFromHtml(html);
    if (!data) throw new Error('YouTube Music search page contained no results');
    cache.set(key, data, TTL.search);
    return data;
  })().finally(() => searchHtmlInflight.delete(key));
  searchHtmlInflight.set(key, task);
  return task;
}

export async function searchRaw(query, type = 'all') {
  const body = { query };
  if (type !== 'all' && SEARCH_PARAMS[type]) body.params = SEARCH_PARAMS[type];
  const key = `search:${type}:${query.toLowerCase()}`;
  const cached = cache.get(key);
  if (cached) return cached;

  let raw;
  if (Date.now() < searchApiBlockedUntil) {
    raw = await searchHtmlRaw(query);
  } else {
    try {
      raw = await innertube('search', body);
    } catch (err) {
      if (/responded (403|429)/.test(String(err?.message))) {
        searchApiBlockedUntil = Date.now() + SEARCH_API_BLOCK_MS;
      }
      raw = await searchHtmlRaw(query);
    }
  }
  cache.set(key, raw, TTL.search);
  return raw;
}

function parseSearchResults(raw, type) {
  const root = raw?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
  if (type === 'all') {
    let top = null;
    const buckets = { songs: [], albums: [], artists: [], playlists: [] };
    for (const s of root) {
      if (s.musicCardShelfRenderer && !top) top = parseCardShelf(s.musicCardShelfRenderer);
      if (s.itemSectionRenderer) {
        for (const c of s.itemSectionRenderer.contents || []) {
          const it = parseAnyItem(c);
          if (!it) continue;
          if (it.kind === 'song' && it.id) buckets.songs.push(it);
          else if (it.kind === 'album' && it.id) buckets.albums.push(it);
          else if (it.kind === 'artist' && it.id) buckets.artists.push(it);
          else if (it.kind === 'playlist' && it.id) buckets.playlists.push(it);
        }
      }
      if (s.musicShelfRenderer) {
        const sh = parseShelf(s.musicShelfRenderer);
        for (const it of sh.items) {
          if (it.kind === 'song' && it.id) buckets.songs.push(it);
          else if (it.kind === 'album' && it.id) buckets.albums.push(it);
          else if (it.kind === 'artist' && it.id) buckets.artists.push(it);
          else if (it.kind === 'playlist' && it.id) buckets.playlists.push(it);
        }
      }
    }
    return { top, ...buckets };
  }
  const items = [];
  for (const s of root) {
    if (s.musicShelfRenderer) items.push(...parseShelf(s.musicShelfRenderer).items);
    else if (s.itemSectionRenderer) {
      for (const c of s.itemSectionRenderer.contents || []) {
        const it = parseAnyItem(c);
        if (it) items.push(it);
      }
    } else if (s.musicCarouselShelfRenderer) {
      items.push(...parseCarousel(s.musicCarouselShelfRenderer).items);
    }
  }
  return { items };
}

export async function search(query, type = 'all', clean = 'off', hideVideos = false) {
  const q = String(query || '').trim();
  if (!q) return { query: q, top: null, songs: [], videos: [], albums: [], artists: [], playlists: [] };
  const mode = parseCleanMode(clean);
  const hide = !!hideVideos;
  const resultKey = `search:result:${type}:${q.toLowerCase()}:${mode}:${hide ? 'novideo' : 'all'}`;
  const cachedResult = cache.get(resultKey);
  if (cachedResult) return cachedResult;
  const types = hide ? ['songs', 'albums', 'artists', 'playlists'] : ['songs', 'albums', 'artists', 'playlists', 'videos'];
  const [allRaw, ...raws] = await Promise.all([
    searchRaw(q, 'all').catch(() => null),
    ...types.map((t) => searchRaw(q, t).catch(() => null)),
  ]);
  const parsedAll = allRaw ? parseSearchResults(allRaw, 'all') : { top: null, songs: [], videos: [], albums: [], artists: [], playlists: [] };
  // When the InnerTube search API is rate-limited, searchRaw falls back to the
  // public search page, which only has the mixed "all" tab. Every typed request
  // then returns that same raw object; don't misclassify its audio rows as
  // videos or duplicates as dedicated-tab results.
  const fallbackOnly = !!allRaw && raws.every((raw) => raw === allRaw);
  const byType = {};
  if (!fallbackOnly) {
    types.forEach((t, i) => {
      const raw = raws[i];
      byType[t] = raw
        ? parseSearchResults(raw, t).items
            .filter((it) => it && it.id)
            // Everything returned by YouTube Music's dedicated Videos tab is a video.
            .map((it) => (t === 'videos' && it.kind === 'song' ? { ...it, mediaType: 'video' } : it))
        : [];
    });
  }
  const pick = (list, kind) => (list || []).filter((it) => it.kind === kind);
  // Filtered song results carry duration + album, so prefer them over the mixed tab.
  const rawSongs = fallbackOnly
    ? dedupeBy(pick(parsedAll.songs, 'song'), (t) => t.id)
    : dedupeBy([...pick(byType.songs, 'song'), ...pick(parsedAll.songs, 'song')], (t) => t.id);
  const songs = withoutVideos(rawSongs).slice(0, 20);
  const videos = hide
    ? []
    : fallbackOnly
      ? rawSongs.filter((t) => t.mediaType === 'video').slice(0, 16)
      : dedupeBy(
          [
            ...pick(byType.videos, 'song'),
            ...rawSongs.filter((t) => t.mediaType === 'video'),
          ],
          (t) => t.id,
        ).slice(0, 16);
  const albums = fallbackOnly
    ? dedupeBy(pick(parsedAll.albums, 'album'), (t) => t.id).slice(0, 16)
    : dedupeBy([...pick(byType.albums, 'album'), ...parsedAll.albums], (t) => t.id).slice(0, 16);
  const artists = fallbackOnly
    ? dedupeBy(pick(parsedAll.artists, 'artist'), (t) => t.id).slice(0, 12)
    : dedupeBy([...pick(byType.artists, 'artist'), ...parsedAll.artists], (t) => t.id).slice(0, 12);
  const rawPlaylists = fallbackOnly
    ? dedupeBy(pick(parsedAll.playlists, 'playlist'), (t) => t.id)
    : dedupeBy([...pick(byType.playlists, 'playlist'), ...parsedAll.playlists], (t) => t.id);
  // In Clean Mode keep YouTube Music's own playlists first so user playlists
  // in the raw results can't push them out before filtering/slicing.
  const playlists = (
    mode === 'off'
      ? rawPlaylists
      : [...rawPlaylists.filter(isEditorialPlaylist), ...rawPlaylists.filter((p) => !isEditorialPlaylist(p))]
  ).slice(0, 16);
  let top = hide
    ? isVideoItem(parsedAll.top)
      ? songs[0] || albums[0] || artists[0] || playlists[0] || null
      : parsedAll.top
    : parsedAll.top || songs[0] || videos[0] || albums[0] || artists[0] || playlists[0] || null;
  let result = { query: q, top, songs, videos, albums, artists, playlists };
  if (mode !== 'off') {
    try {
      result = await cleanService.filterSearchResults(result, mode);
    } catch (err) {
      console.warn(`[clean] search filter failed: ${err?.message || err}`);
    }
  }
  if (hide) {
    const audioSongs = withoutVideos(result.songs);
    top = isVideoItem(result.top)
      ? audioSongs[0] || result.albums[0] || result.artists[0] || result.playlists[0] || null
      : result.top;
    result = { ...result, top, songs: audioSongs, videos: [] };
  }
  cache.set(resultKey, result, TTL.search);
  return result;
}

/**
 * Rich Apple Music-style search suggestions: plain text suggestions plus
 * entity rows (songs, albums, artists, playlists) with artwork for the dropdown.
 */
export async function suggestRich(input, clean = 'off', hideVideos = false) {
  const q = String(input || '').trim();
  if (!q) return { suggestions: [], items: [] };
  const mode = parseCleanMode(clean);
  const hide = !!hideVideos;
  const key = `suggest:rich:${q.toLowerCase()}:${mode}:${hide ? 'novideo' : 'all'}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const [texts, raw] = await Promise.all([
    suggest(q).catch(() => []),
    searchRaw(q, 'all').catch(() => null),
  ]);
  const parsed = raw ? parseSearchResults(raw, 'all') : { top: null, songs: [], videos: [], albums: [], artists: [], playlists: [] };
  let songs = (parsed.songs || [])
    .filter((s) => s && s.kind === 'song' && s.id && (!hide || !isVideoItem(s)))
    // Keep audio songs ahead of videos, but include both with clear labels.
    .sort((a, b) => Number(isVideoItem(a)) - Number(isVideoItem(b)));
  let albums = (parsed.albums || []).filter((a) => a && a.kind === 'album' && a.id);
  let artists = (parsed.artists || []).filter((a) => a && a.kind === 'artist' && a.id);
  let playlists = (parsed.playlists || []).filter((p) => p && p.kind === 'playlist' && p.id && !isRadioPlaylist(p));
  if (mode !== 'off') {
    try {
      const filtered = await cleanService.filterSearchResults(
        { query: q, top: null, songs, videos: [], albums, artists, playlists },
        mode,
      );
      songs = filtered.songs;
      albums = filtered.albums;
      artists = filtered.artists;
      playlists = filtered.playlists;
    } catch (err) {
      console.warn(`[clean] suggest filter failed: ${err?.message || err}`);
    }
  }
  if (hide) songs = withoutVideos(songs);
  // Mirror Apple Music: song rows first, then a few albums / artists / playlists.
  const items = dedupeBy(
    [...songs.slice(0, 5), ...albums.slice(0, 2), ...artists.slice(0, 2), ...playlists.slice(0, 1)],
    (x) => `${x.kind}:${x.id}`,
  ).slice(0, 10);
  const data = { suggestions: (texts || []).slice(0, 5), items };
  cache.set(key, data, TTL.suggest);
  return data;
}

export async function suggest(input) {
  const q = String(input || '').trim();
  if (!q) return [];
  const key = `suggest:${q.toLowerCase()}`;
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const raw = await innertube('music/get_search_suggestions', { input: q }, 6000);
    const out = [];
    const walk = (o) => {
      if (!o || typeof o !== 'object') return;
      if (o.searchSuggestionRenderer) {
        const t = textOf(o.searchSuggestionRenderer.suggestion).trim();
        if (t) out.push(t);
      }
      for (const k of Object.keys(o)) if (typeof o[k] === 'object') walk(o[k]);
    };
    walk(raw.contents);
    const unique = [...new Set(out)].slice(0, 8);
    cache.set(key, unique, TTL.suggest);
    return unique;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Home / New / Playlists feeds
// ---------------------------------------------------------------------------
function heroFromCard(card, index) {
  const artists = card.artists?.map((a) => a.name).join(', ') || card.author || card.subtitle || 'YouTube Music';
  let eyebrow = 'FEATURED';
  if (card.kind === 'album') {
    if (/\bsingle\b/i.test(card.title)) eyebrow = 'NEW SINGLE';
    else if (/\bEP\b/.test(card.title)) eyebrow = 'NEW EP';
    else eyebrow = 'NEW ALBUM';
  } else if (card.kind === 'playlist') {
    eyebrow = index % 2 === 0 ? 'UPDATED PLAYLIST' : 'MADE FOR YOU';
  } else if (card.kind === 'artist') {
    eyebrow = 'ARTIST SPOTLIGHT';
  } else if (card.kind === 'song') {
    eyebrow = card.mediaType === 'video' ? 'MUSIC VIDEO' : 'NEW SONG';
  }
  const description =
    card.kind === 'album'
      ? `The new release from ${artists} — out now.`
      : card.kind === 'playlist'
        ? `A handpicked mix${card.author && card.author !== 'YouTube Music' ? ` from ${card.author}` : ''}, refreshed for you.`
        : card.kind === 'artist'
          ? `The essential tracks and latest releases from ${card.name || card.title}.`
          : `The new ${card.mediaType === 'video' ? 'music video' : 'single'} from ${artists}.`;
  return {
    eyebrow,
    title: card.title || card.name,
    subtitle: artists,
    description,
    image: card.thumbnail,
    thumbnail: card.thumbnail,
    kind: card.kind,
    id: card.id,
  };
}


async function fetchMoods() {
  const key = 'moods';
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const raw = await innertube('browse', { browseId: 'FEmusic_moods_and_genres' });
    const blocks = sectionsToBlocks(topSections(raw));
    const moods = dedupeBy(
      blocks.flatMap((b) => b.items).filter((i) => i.kind === 'mood'),
      (m) => m.name,
    );
    cache.set(key, moods, 6 * 60 * 60_000);
    return moods;
  } catch {
    return [];
  }
}

/** YouTube Music "Radio" stations use collage artwork that can be racy — keep them out of feeds. */
function isRadioPlaylist(p) {
  if (!p || p.kind !== 'playlist') return false;
  return /radio/i.test(p.title || '') || /radioart|\/image\//i.test(p.thumbnail || '');
}

// ---------------------------------------------------------------------------
// Editorial layer
//
// YouTube Music's logged-out home feed is heavily geo-localised, which makes it
// inconsistent with a US-style "Apple Music" storefront. Instead we compose the
// Home / New / Playlists feeds from a set of editorial topics (pop, R&B, chill,
// focus, K-pop …) using YouTube Music search, and blend in the real "New
// releases" and chart data. Results are cached for 10 minutes.
// ---------------------------------------------------------------------------
const TOPICS = [
  { key: 'pop', title: 'Pop', subtitle: 'The biggest pop picks, refreshed daily', query: 'pop hits' },
  { key: 'rnb', title: 'R&B', subtitle: 'Smooth, soulful and slow-burning', query: 'rnb hits' },
  { key: 'chill', title: 'Chill', subtitle: 'Wind down with laid-back favourites', query: 'chill songs' },
  { key: 'hiphop', title: 'Hip-Hop', subtitle: 'Heavy hitters and rising names', query: 'hip hop hits' },
  { key: 'kpop', title: 'K-Pop', subtitle: 'The global sound of now', query: 'kpop hits' },
  { key: 'rock', title: 'Rock', subtitle: 'Anthems that never get old', query: 'rock classics' },
  { key: 'workout', title: 'Workout', subtitle: 'Energy for every rep', query: 'workout songs' },
  { key: 'party', title: 'Party', subtitle: 'Turn the night up', query: 'party hits' },
  { key: 'country', title: 'Country', subtitle: 'Stories from the heartland', query: 'country hits' },
  { key: 'electronic', title: 'Electronic', subtitle: 'Club-ready synths and drops', query: 'electronic hits' },
  { key: 'love', title: 'Love', subtitle: 'For the romantics', query: 'love songs' },
  { key: 'jazz', title: 'Jazz', subtitle: 'Timeless standards and late-night sets', query: 'jazz songs' },
  { key: 'latin', title: 'Latin', subtitle: 'Ritmo para todo el día', query: 'latin hits' },
  { key: 'indie', title: 'Indie', subtitle: 'Discover your next favourite band', query: 'indie hits' },
  { key: 'soul', title: 'Soul', subtitle: 'Deep grooves and classic voices', query: 'soul classics' },
  { key: 'acoustic', title: 'Acoustic', subtitle: 'Unplugged and intimate', query: 'acoustic songs' },
  { key: 'throwback', title: 'Throwbacks', subtitle: 'Relive the 2010s', query: '2010s hits' },
  { key: 'newmusic', title: 'New Music', subtitle: 'Fresh drops every Friday', query: 'new music friday' },
];

const isLatinText = (s) => /^[\x20-\x7E\u00A0-\u024F\u2010-\u2027\u2030-\u205E]+$/.test(String(s || ''));
const latinFirst = (items, keyFn = (x) => `${x.title || x.name || ''} ${(x.artists || []).map((a) => a.name).join(' ')} ${x.author || ''}`) =>
  [...items].sort((a, b) => Number(isLatinText(keyFn(b))) - Number(isLatinText(keyFn(a))));

const isCanonicalSong = (s) =>
  s && s.kind === 'song' && s.mediaType !== 'video' && s.id && s.duration >= 60 && s.duration <= 480 && s.title.length <= 60 && (s.artists || []).length >= 1 && (s.artists || []).length <= 4 &&
  !/slowed|reverb|sped up|mashup|megamix|non-?stop|jukebox|dj mix|8d audio|bass boosted/i.test(s.title);

function roundRobin(lists, take) {
  const out = [];
  const cursors = lists.map(() => 0);
  let added = true;
  while (added && out.length < take) {
    added = false;
    for (let i = 0; i < lists.length; i++) {
      const list = lists[i];
      while (cursors[i] < list.length && out.some((x) => x.id === list[cursors[i]].id)) cursors[i]++;
      if (cursors[i] < list.length && out.length < take) {
        out.push(list[cursors[i]++]);
        added = true;
      }
    }
  }
  return out;
}

async function loadEditorial() {
  const key = 'editorial';
  const cached = cache.get(key);
  if (cached) return cached;
  const topics = await Promise.all(
    TOPICS.map(async (t) => {
      const [allRaw, songsRaw] = await Promise.all([
        searchRaw(t.query, 'all').catch(() => null),
        searchRaw(t.query, 'songs').catch(() => null),
      ]);
      const all = allRaw ? parseSearchResults(allRaw, 'all') : { top: null, songs: [], albums: [], artists: [], playlists: [] };
      const filtered = songsRaw ? parseSearchResults(songsRaw, 'songs').items : [];
      const songs = dedupeBy([...filtered, ...(all.songs || [])].filter(isCanonicalSong), (s) => s.id).slice(0, 8);
      const playlists = dedupeBy(
        [...(all.top && all.top.kind === 'playlist' ? [all.top] : []), ...(all.playlists || [])].filter(
          (p) => p && p.kind === 'playlist' && p.id && !isRadioPlaylist(p),
        ),
        (p) => p.id,
      );
      const albums = (all.albums || []).filter((a) => a && a.kind === 'album' && a.id);
      const artists = (all.artists || []).filter((a) => a && a.kind === 'artist' && a.id);
      return { ...t, songs, playlists, albums, artists };
    }),
  );
  const withTop = topics.map((t) => ({ ...t, top: t.playlists[0] || t.albums[0] || t.artists[0] || t.songs[0] || null }));
  cache.set(key, withTop, TTL.home);
  return withTop;
}

async function loadFeeds() {
  const [homeRaw, newRaw, chartsRaw, exploreRaw, moods, topics] = await Promise.all([
    innertube('browse', { browseId: 'FEmusic_home' }).catch(() => null),
    innertube('browse', { browseId: 'FEmusic_new_releases' }).catch(() => null),
    innertube('browse', { browseId: 'FEmusic_charts' }).catch(() => null),
    innertube('browse', { browseId: 'FEmusic_explore' }).catch(() => null),
    fetchMoods(),
    loadEditorial(),
  ]);
  const homeBlocks = sectionsToBlocks(topSections(homeRaw));
  const newBlocks = sectionsToBlocks(topSections(newRaw));
  const chartBlocks = sectionsToBlocks(topSections(chartsRaw));
  const exploreBlocks = sectionsToBlocks(topSections(exploreRaw));

  const newGridItems = newBlocks.flatMap((b) => b.items).filter((i) => (i.kind === 'album' || i.kind === 'playlist') && !isRadioPlaylist(i));
  const newAlbums = latinFirst(dedupeBy(newGridItems.filter((i) => i.kind === 'album' && i.id), (i) => i.id));
  const newMixes = dedupeBy([...newGridItems.filter((i) => i.kind === 'playlist' && i.id), ...homeBlocks.filter((b) => b.layout === 'cards').flatMap((b) => b.items).filter((i) => !isRadioPlaylist(i))], (i) => i.id).filter((i) => i.kind === 'playlist');

  // Curated playlists ("mixes") – one or two per editorial topic.
  const mixes = [];
  for (const t of topics) {
    for (const p of t.playlists.slice(0, 2)) {
      if (p && p.id && !mixes.some((m) => m.id === p.id)) mixes.push({ ...p, topic: t.title });
    }
  }
  // Round-robin canonical songs across topics for a varied "trending" list.
  const allSongs = roundRobin(topics.map((t) => t.songs), 120);
  // Albums from editorial topics are far more representative than the geo-localised
  // "new releases" grid, so we build "New releases" / "New This Week" from those.
  const albumTopics = ['pop', 'rnb', 'kpop', 'country', 'rock', 'electronic', 'latin', 'indie', 'soul', 'jazz', 'acoustic', 'throwback', 'newmusic', 'hiphop', 'love'];
  const editorialAlbums = latinFirst(
    roundRobin(
      albumTopics.map((k) => topics.find((t) => t.key === k)?.albums || []),
      48,
    ),
  );
  const releaseAlbums = dedupeBy([...editorialAlbums, ...newAlbums], (a) => a.id);
  // "Top artists" are derived from the canonical songs so they are real, recognisable acts.
  const seenArtists = new Set();
  const songArtists = [];
  for (const s of allSongs) {
    for (const a of s.artists || []) {
      if (a.id && a.name && !seenArtists.has(a.id)) {
        seenArtists.add(a.id);
        songArtists.push({ kind: 'artist', id: a.id, name: a.name, thumbnail: s.thumbnail, subtitle: 'Artist' });
      }
    }
  }
  const chartArtists = chartBlocks.filter((b) => b.layout === 'circle').flatMap((b) => b.items);
  const topArtists = dedupeBy([...songArtists, ...chartArtists], (a) => a.id).slice(0, 24);
  const videos = latinFirst(
    dedupeBy(
      [
        ...exploreBlocks.filter((b) => /video/i.test(b.title)).flatMap((b) => b.items),
        ...newBlocks.filter((b) => /video/i.test(b.title)).flatMap((b) => b.items),
      ]
        .filter((v) => v && v.kind === 'song' && v.id)
        // These sections are explicitly music videos, even if YouTube omits the type.
        .map((v) => ({ ...v, mediaType: 'video' })),
      (v) => v.id,
    ),
  );
  return { homeBlocks, newBlocks, chartBlocks, exploreBlocks, moods, topics, newAlbums: releaseAlbums, newMixes, mixes, allSongs, topArtists, videos };
}

function heroForTopic(topic, index) {
  const card = topic.top;
  if (!card) return null;
  const base = heroFromCard(card, index);
  return {
    ...base,
    eyebrow: index % 3 === 0 ? 'MADE FOR YOU' : index % 3 === 1 ? 'CURATED PLAYLIST' : 'STATION',
    description: topic.subtitle,
    topic: topic.key,
  };
}

function cleanTopicForMode(t) {
  const playlists = t.playlists.filter(isEditorialPlaylist);
  return {
    ...t,
    playlists,
    top: playlists[0] || t.albums[0] || t.artists[0] || t.songs[0] || null,
  };
}

function stripVideoSections(sections) {
  if (!Array.isArray(sections)) return sections;
  return sections
    .map((s) => {
      if (!s || !Array.isArray(s.items)) return s;
      const items = withoutVideos(s.items);
      return items.length === s.items.length ? s : { ...s, items };
    })
    .filter((s) => s && (!Array.isArray(s.items) || s.items.length > 0));
}

function stripVideoDetail(data) {
  if (!data) return data;
  const tracks = withoutVideos(data.tracks);
  const related = stripVideoSections(data.related || []);
  return {
    ...data,
    tracks,
    ...(data.kind === 'album'
      ? { totalSeconds: tracks.reduce((a, t) => a + (t.duration || 0), 0) }
      : data.kind === 'playlist'
        ? { trackCount: tracks.length }
        : {}),
    related,
  };
}

function stripVideoArtist(data) {
  if (!data) return data;
  return {
    ...data,
    topSongs: withoutVideos(data.topSongs),
    sections: stripVideoSections(data.sections || []),
  };
}

export async function getHome(clean = 'off', hideVideos = false) {
  const mode = parseCleanMode(clean);
  const hide = !!hideVideos;
  const key = `feed:home:${mode}:${hide ? 'novideo' : 'all'}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const f = await loadFeeds();
  const topics = mode === 'off' ? f.topics : f.topics.map(cleanTopicForMode);
  const mixes = mode === 'off' ? f.mixes : f.mixes.filter(isEditorialPlaylist);
  const heroTopics = ['pop', 'rnb', 'hiphop', 'kpop', 'party', 'electronic', 'jazz', 'country', 'acoustic', 'rock', 'latin', 'chill'];
  const hero = heroTopics
    .map((k, i) => {
      const t = topics.find((x) => x.key === k);
      return t ? heroForTopic(t, i) : null;
    })
    .filter(Boolean)
    .slice(0, 8);

  const sections = [];
  const push = (s) => {
    if (s && s.items && s.items.length && !sections.some((x) => x.title.toLowerCase() === (s.title || '').toLowerCase())) sections.push(s);
  };
  push({ title: 'Trending songs', subtitle: 'What everyone is playing right now', layout: 'songs', items: f.allSongs.slice(0, 20) });
  push({ title: 'New releases', subtitle: 'Fresh albums and singles', layout: 'cards', items: f.newAlbums.slice(0, 24) });
  push({ title: 'Made for you', subtitle: 'Mixes and stations picked for you', layout: 'cards', items: mixes.slice(0, 18) });
  push({ title: 'Top artists', subtitle: 'The voices dominating the charts', layout: 'circle', items: f.topArtists.slice(0, 20) });
  push({ title: 'Moods & genres', layout: 'moods', items: f.moods });
  for (const t of topics) {
    const items = dedupeBy([...t.playlists.slice(0, 6), ...t.albums.slice(0, 6)], (x) => x.id).slice(0, 10);
    if (items.length >= 3) push({ title: t.title, subtitle: t.subtitle, layout: 'cards', items });
  }
  if (!hide) push({ title: 'New music videos', layout: 'cards', items: f.videos.slice(0, 20) });

  let visibleSections = hide ? stripVideoSections(sections) : sections;
  if (mode !== 'off') {
    const filtered = await Promise.all(
      visibleSections.map(async (s) => {
        if (s.layout === 'moods') return s;
        const items = await cleanService.filterItems(s.items, mode);
        return items.length ? { ...s, items } : null;
      }),
    );
    visibleSections = filtered.filter(Boolean);
  }

  const data = { hero, sections: visibleSections, moods: f.moods };
  cache.set(key, data, TTL.home);
  return data;
}

export async function getNew(clean = 'off', hideVideos = false) {
  const mode = parseCleanMode(clean);
  const hide = !!hideVideos;
  const key = `feed:new:${mode}:${hide ? 'novideo' : 'all'}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const f = await loadFeeds();
  const newMusicRaw = f.topics.find((t) => t.key === 'newmusic');
  const newMusic = newMusicRaw && mode !== 'off' ? cleanTopicForMode(newMusicRaw) : newMusicRaw;
  let heroCards = dedupeBy(
    [
      ...(newMusic?.playlists.filter((p) => !/spotify|playlist|mix\b/i.test(p.title) && !/user|channel/i.test(p.author || '')).slice(0, 1) || []),
      ...f.newAlbums.filter((a) => !/various artists/i.test((a.artists || [])[0]?.name || '')).slice(0, 7),
      ...f.newAlbums.slice(0, 8),
    ],
    (c) => c.id,
  ).slice(0, 8);
  let bestNewSongs = f.allSongs.slice(0, 16);
  let newThisWeek = f.newAlbums.slice(0, 24);
  if (mode !== 'off') {
    [heroCards, bestNewSongs, newThisWeek] = await Promise.all([
      cleanService.filterItems(heroCards, mode),
      cleanService.filterItems(bestNewSongs, mode),
      cleanService.filterItems(newThisWeek, mode),
    ]);
  }
  if (hide) bestNewSongs = withoutVideos(bestNewSongs);
  const hero = heroCards.map((c, i) => {
    const base = heroFromCard(c, i);
    if (c.kind === 'playlist' && newMusic && c.id === newMusic.playlists[0]?.id) {
      return { ...base, eyebrow: 'UPDATED PLAYLIST', description: newMusic.subtitle };
    }
    return base;
  });
  const freshMixes = (mode === 'off' ? f.mixes : f.mixes.filter(isEditorialPlaylist)).slice(0, 18);
  let sections = [];
  if (!hide && f.videos.length) sections.push({ title: 'New music videos', layout: 'cards', items: f.videos.slice(0, 16) });
  if (f.topArtists.length) sections.push({ title: 'Artists to watch', layout: 'circle', items: f.topArtists.slice(0, 16) });
  if (hide) sections = stripVideoSections(sections);
  if (mode !== 'off') {
    const filteredSections = await Promise.all(
      sections.map(async (s) => {
        const items = await cleanService.filterItems(s.items, mode);
        return items.length ? { ...s, items } : null;
      }),
    );
    sections = filteredSections.filter(Boolean);
  }
  const data = { hero, bestNewSongs, newThisWeek, freshMixes, sections, moods: f.moods };
  cache.set(key, data, TTL.home);
  return data;
}

export async function getPlaylists(clean = 'off') {
  const mode = parseCleanMode(clean);
  const key = mode === 'off' ? 'feed:playlists' : `feed:playlists:${mode}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const f = await loadFeeds();
  const mixes = mode === 'off' ? f.mixes : f.mixes.filter(isEditorialPlaylist);
  const charts = dedupeBy(f.chartBlocks.filter((b) => b.layout === 'cards').flatMap((b) => b.items), (c) => c.id).filter((c) => c && c.id && !isRadioPlaylist(c));
  const fresh = mode === 'off' ? f.newAlbums.slice(0, 12) : await cleanService.filterItems(f.newAlbums.slice(0, 12), mode);
  const data = { mixes, moods: f.moods, charts, fresh, topics: f.topics.map((t) => ({ key: t.key, title: t.title, subtitle: t.subtitle })) };
  cache.set(key, data, TTL.home);
  return data;
}

export async function getMood(params, name, clean = 'off') {
  const mode = parseCleanMode(clean);
  const key = mode === 'off' ? `mood:${params}` : `mood:${params}:${mode}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const raw = await innertube('browse', { browseId: 'FEmusic_moods_and_genres_category', params });
  const blocks = sectionsToBlocks(topSections(raw));
  const rawPlaylists = dedupeBy(blocks.flatMap((b) => b.items), (i) => i.id).filter((i) => i.kind === 'playlist' || i.kind === 'album');
  const mapped = rawPlaylists.map((p) => ({ ...p, author: p.author === 'Playlist' || !p.author ? 'YouTube Music' : p.author }));
  const visible = mode === 'off' ? mapped : filterEditorialPlaylists(mapped);
  const playlists = latinFirst(visible).slice(0, 30);
  const data = { name: name || 'Mood', playlists, total: visible.length };
  cache.set(key, data, TTL.mood);
  return data;
}
// ---------------------------------------------------------------------------
// Detail pages
// ---------------------------------------------------------------------------
function detailParts(raw) {
  const twoCol = raw?.contents?.twoColumnBrowseResultsRenderer;
  const single = raw?.contents?.singleColumnBrowseResultsRenderer;
  const tabSections = twoCol?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || single?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
  const secondary = twoCol?.secondaryContents?.sectionListRenderer?.contents || [];
  return { tabSections, secondary, headerWrap: tabSections[0] };
}

function headerOf(raw) {
  const { headerWrap } = detailParts(raw);
  if (!headerWrap) return null;
  if (headerWrap.musicResponsiveHeaderRenderer) return headerWrap.musicResponsiveHeaderRenderer;
  if (headerWrap.musicEditablePlaylistDetailHeaderRenderer) {
    return headerWrap.musicEditablePlaylistDetailHeaderRenderer.header?.musicResponsiveHeaderRenderer || null;
  }
  if (headerWrap.musicDetailHeaderRenderer) return headerWrap.musicDetailHeaderRenderer;
  return null;
}

function descriptionOf(header) {
  const d = header?.description?.musicDescriptionShelfRenderer?.description;
  return d ? textOf(d).trim() : '';
}

export async function getAlbum(browseId, hideVideos = false) {
  const key = `album:${browseId}`;
  const cached = cache.get(key);
  if (cached) return hideVideos ? stripVideoDetail(cached) : cached;
  const raw = await innertube('browse', { browseId });
  const header = headerOf(raw);
  if (!header) throw Object.assign(new Error('Album not found'), { status: 404 });
  const { secondary } = detailParts(raw);
  const title = textOf(header.title).trim();
  const subRuns = runsOf(header.subtitle);
  const subText = textOf(header.subtitle);
  const year = subText.match(/\b(19|20)\d{2}\b/)?.[0];
  const typeText = subRuns[0]?.text?.trim() || 'Album';
  let artists = artistRefsFromRuns(runsOf(header.straplineTextOne));
  if (!artists.length) artists = artistRefsFromRuns(runsOf(header.strapline));
  if (!artists.length) artists = artistRefsFromRuns(subRuns);
  if (!artists.length) {
    const name = textOf(header.straplineTextOne) || textOf(header.strapline) || subRuns.map((r) => r.text).filter((t) => t !== typeText && t !== year && !/^[•·]/.test(t.trim())).join(' ').trim();
    if (name) artists = splitArtists(name);
  }
  const thumbnail = thumbsFromMusicThumbnail(header.thumbnail?.musicThumbnailRenderer) || pickThumb(deepFind(header, 'thumbnails'));
  const explicit = /MUSIC_EXPLICIT_BADGE/.test(JSON.stringify(header.badges || ''));
  const tracks = [];
  let related = [];
  for (const s of secondary) {
    if (s.musicShelfRenderer) {
      for (const c of s.musicShelfRenderer.contents || []) {
        const it = parseListItem(c.musicResponsiveListItemRenderer, { kind: 'song', album: { name: title, id: browseId }, artists, thumbnail });
        if (it && it.kind === 'song') tracks.push(it);
      }
    } else if (s.musicCarouselShelfRenderer) {
      const c = parseCarousel(s.musicCarouselShelfRenderer);
      if (c.items.length) related.push({ title: c.title, layout: layoutFor(c.items), items: c.items });
    }
  }
  const totalSeconds = tracks.reduce((a, t) => a + (t.duration || 0), 0);
  const data = {
    kind: 'album',
    id: browseId,
    title,
    artists,
    year,
    type: typeText,
    description: descriptionOf(header),
    thumbnail,
    explicit,
    tracks,
    totalSeconds,
    related,
  };
  cache.set(key, data, TTL.detail);
  return hideVideos ? stripVideoDetail(data) : data;
}

export async function getPlaylist(browseIdRaw, hideVideos = false) {
  let browseId = String(browseIdRaw || '');
  if (browseId.startsWith('PL')) browseId = 'VL' + browseId;
  const key = `playlist:${browseId}`;
  const cached = cache.get(key);
  if (cached) return hideVideos ? stripVideoDetail(cached) : cached;
  const raw = await innertube('browse', { browseId });
  const header = headerOf(raw);
  const { secondary } = detailParts(raw);
  const title = textOf(header?.title).trim() || 'Playlist';
  const subRuns = runsOf(header?.subtitle);
  const subText = textOf(header?.subtitle);
  const secondText = textOf(header?.secondSubtitle);
  const year = subText.match(/\b(19|20)\d{2}\b/)?.[0];
  const thumbnail =
    thumbsFromMusicThumbnail(header?.thumbnail?.musicThumbnailRenderer) ||
    pickThumb(deepFind(header, 'thumbnails'));
  // author: first subtitle run that isn't a label/year, or the strapline above the title
  const authorRun = subRuns.find((r) => {
    const t = (r.text || '').trim();
    return t && !runNav(r).browseId && !/^[•·\s]+$/.test(t) && !/^(Playlist|Mix|Community playlist)$/i.test(t) && !isYear(t) && !isPlays(t);
  });
  const author = textOf(header?.straplineTextOne).trim() || authorRun?.text?.trim() || '';
  const tracks = [];
  const related = [];
  for (const s of secondary) {
    if (s.musicPlaylistShelfRenderer) {
      for (const c of s.musicPlaylistShelfRenderer.contents || []) {
        const r = c.musicResponsiveListItemRenderer;
        if (!r) continue;
        const it = parseListItem(r, { kind: 'song' });
        if (it && it.kind === 'song' && it.id) tracks.push(it);
      }
    } else if (s.musicShelfRenderer) {
      for (const c of s.musicShelfRenderer.contents || []) {
        const it = parseListItem(c.musicResponsiveListItemRenderer, { kind: 'song' });
        if (it && it.kind === 'song' && it.id) tracks.push(it);
      }
    } else if (s.musicCarouselShelfRenderer) {
      const c = parseCarousel(s.musicCarouselShelfRenderer);
      if (c.items.length) related.push({ title: c.title, layout: layoutFor(c.items), items: c.items });
    }
  }
  const trackCount = Number((secondText.match(/([\d,]+)\s+tracks?/) || [])[1]?.replace(/,/g, '')) || tracks.length;
  const data = {
    kind: 'playlist',
    id: browseId,
    title,
    author,
    year,
    description: descriptionOf(header),
    thumbnail,
    trackCount,
    tracks,
    related,
  };
  cache.set(key, data, TTL.detail);
  return hideVideos ? stripVideoDetail(data) : data;
}

/**
 * Endless "Autoplay / Continue Playing" radio for a seed video id (YouTube
 * Music's RDAMVM mix). Returns similar songs excluding the seed itself.
 */
export async function getAutoplay(videoId, hideVideos = false) {
  const id = String(videoId || '');
  if (!/^[\w-]{6,20}$/.test(id)) return [];
  const key = `autoplay:${id}`;
  const cached = cache.get(key);
  if (cached !== undefined) return hideVideos ? withoutVideos(cached) : cached;
  try {
    const raw = await innertube('next', { videoId: id, playlistId: `RDAMVM${id}` }, 15000);
    const panel =
      raw?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs?.[0]
        ?.tabRenderer?.content?.musicQueueRenderer?.content?.playlistPanelRenderer;
    const list = panel?.contents || [];
    const tracks = [];
    const seen = new Set([id]);
    for (const c of list) {
      const r = c?.playlistPanelVideoRenderer;
      if (!r?.videoId || seen.has(r.videoId)) continue;
      const title = textOf(r.title).trim();
      if (!title) continue;
      const bylineRuns = r.longBylineText?.runs || r.shortBylineText?.runs || [];
      const artists = [];
      let album;
      for (const run of bylineRuns) {
        const t = String(run.text || '').trim();
        if (!t || /^[•·]+$/.test(t)) continue;
        const nav = runNav(run);
        if (nav.pageType === 'MUSIC_PAGE_TYPE_ARTIST' && nav.browseId) {
          artists.push({ name: t, id: nav.browseId });
        } else if (nav.pageType === 'MUSIC_PAGE_TYPE_ALBUM' && nav.browseId) {
          album = { name: t, id: nav.browseId };
        } else if (!artists.length) {
          artists.push({ name: t });
        }
      }
      if (!artists.length) {
        const firstPart = textOf(r.longBylineText).split('•')[0].trim();
        if (firstPart) artists.push({ name: firstPart });
      }
      tracks.push({
        kind: 'song',
        ...mediaFields(musicVideoTypeOf(r)),
        id: r.videoId,
        title,
        artists,
        ...(album ? { album } : {}),
        duration: parseDuration(textOf(r.lengthText)) || 0,
        thumbnail: pickThumb(r.thumbnail?.thumbnails || []) || '',
      });
      seen.add(r.videoId);
      if (tracks.length >= 25) break;
    }
    cache.set(key, tracks, TTL.detail);
    return hideVideos ? withoutVideos(tracks) : tracks;
  } catch {
    cache.set(key, [], 60_000);
    return [];
  }
}

export async function getArtist(channelId, hideVideos = false) {
  const key = `artist:${channelId}`;
  const cached = cache.get(key);
  if (cached) return hideVideos ? stripVideoArtist(cached) : cached;
  const raw = await innertube('browse', { browseId: channelId });
  const headerWrap = raw?.header || {};
  const headerKey = Object.keys(headerWrap)[0] || '';
  const header = headerWrap.musicImmersiveHeaderRenderer || headerWrap.musicVisualHeaderRenderer || headerWrap.musicDetailHeaderRenderer || (headerKey ? headerWrap[headerKey] : null);
  const headerMetrics = parseHeaderMetrics(headerKey, header);
  const { tabSections } = detailParts(raw);
  const name = textOf(header?.title).trim() || 'Artist';
  const thumbs = header?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || deepFind(header, 'thumbnails') || [];
  const thumbnail = pickThumb(thumbs) || '';
  const description = textOf(header?.description).trim();
  const blocks = sectionsToBlocks(tabSections);
  let topSongs = [];
  const sections = [];
  for (const b of blocks) {
    if (/top songs|popular/i.test(b.title) && b.layout === 'songs' && !topSongs.length) {
      topSongs = b.items.slice(0, 10);
      continue;
    }
    if (b.layout === 'songs') {
      sections.push({ title: b.title || 'Songs', layout: 'songs', items: b.items.slice(0, 12) });
    } else {
      sections.push({ title: b.title || 'Releases', layout: b.layout, items: b.items });
    }
  }
  const data = {
    kind: 'artist',
    id: channelId,
    name,
    thumbnail,
    description,
    ...(headerMetrics.monthlyText ? { monthlyAudience: headerMetrics.monthlyText } : {}),
    ...(headerMetrics.subscriberText ? { subscriberCount: headerMetrics.subscriberText } : {}),
    topSongs,
    sections,
  };
  cache.set(key, data, TTL.detail);
  return hideVideos ? stripVideoArtist(data) : data;
}

export function clearMusicCache() {
  cache.map.clear();
}

export const __debug = { parseListItem, parseTwoRow, parseDuration, mediaFields, musicVideoTypeOf };
