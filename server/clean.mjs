/**
 * Clean Mode: hide YouTube user channels, fake covers, duplicate uploads and
 * random user playlists, keeping verified artists above an audience threshold
 * and YouTube Music's own editorial playlists.
 *
 * Modes:
 *   off    - no artist/channel/playlist filtering; tracks still need 1M total plays/views
 *   light  - hide @handle channels, no-audience profiles and tracks under 1.5M
 *   medium - require >= 50K monthly audience OR subscribers, and tracks >= 2M
 *   heavy  - require >= 100K monthly audience OR subscribers, and tracks >= 3M
 *
 * Play/view counts are actual lifetime totals reported by YouTube Music (not
 * monthly listeners). They act as a hidden quality floor in every mode so
 * low-play covers and spam uploads are dropped even when the artist is known.
 */
import { TTLCache, mapLimit } from './cache.mjs';

export const CLEAN_MODES = ['off', 'light', 'medium', 'heavy'];
export const CLEAN_THRESHOLDS = { light: 0, medium: 50_000, heavy: 100_000 };
export const CLEAN_VIEW_THRESHOLDS = { off: 1_000_000, light: 1_500_000, medium: 2_000_000, heavy: 3_000_000 };
// User/label channels (not artist profiles) need to look established to keep
// their playlists in Light mode; this keeps official labels while dropping
// random personal playlists.
const LIGHT_CHANNEL_MIN = 100_000;

export function parseCleanMode(value) {
  const s = String(value || '').trim().toLowerCase();
  return s === 'light' || s === 'medium' || s === 'heavy' ? s : 'off';
}

/** Parse "11B plays" / "9.2M views" style text into `{ count, text }`. */
export function parseViewCount(input) {
  const s = String(input || '');
  const m = /(\d[\d.,]*\s*[KMB]?)\s+(views?|plays?)\b/i.exec(s);
  if (!m) return null;
  const count = parseOneCount(m[1].replace(/\s+/g, ''));
  if (!Number.isFinite(count) || count < 0) return null;
  return { count, text: m[0].replace(/\s+/g, ' ').trim() };
}

/** Hidden lifetime view/play floor for tracks (applies in every mode). Unknown counts are kept. */
export function trackPassesViews(item, modeRaw) {
  const mode = parseCleanMode(modeRaw);
  const count = Number(item?.viewCount);
  if (item?.viewCount == null || !Number.isFinite(count)) return true;
  return count >= CLEAN_VIEW_THRESHOLDS[mode];
}

/** Parse the `hideVideos` content-filter query flag. */
export function parseHideVideos(value) {
  const s = String(value ?? '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'on' || s === 'yes';
}

/** True for playable items that YouTube Music identifies as music videos. */
export function isVideoItem(item) {
  if (!item || item.kind !== 'song') return false;
  if (item.mediaType === 'video') return true;
  const type = String(item.videoType || '').trim().toUpperCase();
  return !!type && type !== 'ATV';
}

/** Remove music videos from a list while preserving all other cards/tracks. */
export function withoutVideos(items) {
  return (items || []).filter((item) => !isVideoItem(item));
}

function textOf(t) {
  if (!t) return '';
  if (typeof t === 'string') return t;
  if (typeof t.simpleText === 'string') return t.simpleText;
  if (Array.isArray(t.runs)) return t.runs.map((r) => r.text || '').join('');
  return '';
}

function parseOneCount(raw) {
  const m = /^([\d.,]+)\s*([KMB]?)$/i.exec(String(raw || '').trim());
  if (!m) return 0;
  const n = parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n)) return 0;
  const mult = m[2] ? { K: 1e3, M: 1e6, B: 1e9 }[m[2].toUpperCase()] || 1 : 1;
  return Math.round(n * mult);
}

/** Parse "509M monthly audience" / "279K subscribers" style text into numbers. */
export function parseAudienceText(text) {
  const s = String(text || '');
  const monthlyMatch = /([\d.,]+\s*[KMB]?)\s*(?:monthly\s+(?:audience|listeners?))/i.exec(s);
  const subsMatch = /([\d.,]+\s*[KMB]?)\s*subscribers?/i.exec(s);
  return {
    monthly: monthlyMatch ? parseOneCount(monthlyMatch[1].replace(/\s+/g, '')) : 0,
    subscribers: subsMatch ? parseOneCount(subsMatch[1].replace(/\s+/g, '')) : 0,
  };
}

export function isHandleSubtitle(subtitle) {
  const s = String(subtitle || '').trim();
  if (!s) return false;
  if (/^@/.test(s)) return true;
  return s.split('•').some((part) => /^\s*@/.test(part));
}

export function parseArtistSubtitle(subtitle) {
  if (isHandleSubtitle(subtitle)) return { handle: true, monthly: 0, subscribers: 0 };
  const { monthly, subscribers } = parseAudienceText(subtitle);
  return { handle: false, monthly, subscribers };
}

export function artistPassesMetrics(metrics, modeRaw) {
  const mode = parseCleanMode(modeRaw);
  if (mode === 'off') return true;
  if (!metrics || metrics.handle) return false;
  const best = Math.max(Number(metrics.monthly) || 0, Number(metrics.subscribers) || 0);
  if (mode === 'light') return best > 0;
  return best >= CLEAN_THRESHOLDS[mode];
}

export function playlistOwnerPasses(metrics, pageType, modeRaw) {
  const mode = parseCleanMode(modeRaw);
  if (mode === 'off') return true;
  if (!metrics || metrics.handle) return false;
  const best = Math.max(Number(metrics.monthly) || 0, Number(metrics.subscribers) || 0);
  if (mode === 'light') {
    const isArtist = pageType ? pageType === 'MUSIC_PAGE_TYPE_ARTIST' : !!metrics.official;
    return isArtist ? best > 0 : best >= LIGHT_CHANNEL_MIN;
  }
  return best >= CLEAN_THRESHOLDS[mode];
}

export function isEditorialAuthor(author) {
  const a = String(author || '').trim();
  return /^youtube(\s+(music|charts?))?$/i.test(a) || /^youtube music charts?$/i.test(a);
}

export function isEditorialPlaylist(p) {
  return !!p && p.kind === 'playlist' && isEditorialAuthor(p.author);
}

export function filterEditorialPlaylists(items) {
  return (items || []).filter((p) => !p || p.kind !== 'playlist' || isEditorialPlaylist(p));
}

/** Extract audience/subscriber numbers from an artist/channel browse header. */
export function parseHeaderMetrics(headerKey, header) {
  const h = header || {};
  const monthlyText = textOf(h.monthlyListenerCount).trim();
  const subRenderer = h.subscriptionButton?.subscribeButtonRenderer;
  let subscriberText = (
    textOf(subRenderer?.longSubscriberCountText) ||
    textOf(subRenderer?.shortSubscriberCountText) ||
    textOf(h.subscriberCountText) ||
    ''
  ).trim();
  if (!subscriberText) {
    const sub = textOf(h.subtitle).trim();
    if (/subscribers?/i.test(sub)) subscriberText = sub;
  }
  const monthly = parseAudienceText(monthlyText).monthly;
  const subscribers = parseAudienceText(subscriberText).subscribers;
  return {
    monthlyText,
    subscriberText,
    monthly,
    subscribers,
    official: headerKey === 'musicImmersiveHeaderRenderer' || monthly > 0,
  };
}

export function createCleanService({ browse }) {
  const metricsCache = new TTLCache(1200);
  const inflight = new Map();
  const EMPTY = { monthly: 0, subscribers: 0, official: false, handle: false, header: '' };

  async function getArtistMetrics(id) {
    if (!id || !/^[\w-]+$/.test(id)) return { ...EMPTY };
    const cached = metricsCache.get(id);
    if (cached) return cached;
    const pending = inflight.get(id);
    if (pending) return pending;

    const task = (async () => {
      try {
        const raw = await browse(id);
        const headerWrap = raw?.header || {};
        const headerKey = Object.keys(headerWrap)[0] || '';
        const header = headerWrap[headerKey] || null;
        const m = parseHeaderMetrics(headerKey, header);
        const result = {
          id,
          name: textOf(header?.title).trim(),
          monthly: m.monthly,
          subscribers: m.subscribers,
          monthlyText: m.monthlyText,
          subscriberText: m.subscriberText,
          official: m.official,
          handle: false,
          header: headerKey,
        };
        metricsCache.set(id, result, 6 * 60 * 60_000);
        return result;
      } catch {
        const failed = { ...EMPTY, id, failed: true };
        metricsCache.set(id, failed, 2 * 60_000);
        return failed;
      }
    })().finally(() => inflight.delete(id));
    inflight.set(id, task);
    return task;
  }

  async function loadMetrics(ids) {
    const unique = [...new Set(ids.filter(Boolean))];
    const map = new Map();
    await mapLimit(unique, 10, async (id) => {
      map.set(id, await getArtistMetrics(id));
    });
    return map;
  }

  async function filterArtists(artists, mode) {
    if (!artists?.length) return [];
    const unknownIds = [];
    for (const a of artists) {
      const sm = parseArtistSubtitle(a.subtitle);
      if (!sm.handle && !sm.monthly && !sm.subscribers && a.id) unknownIds.push(a.id);
    }
    const metricsMap = await loadMetrics(unknownIds);
    return artists.filter((a) => {
      const sm = parseArtistSubtitle(a.subtitle);
      if (sm.handle) return false;
      if (sm.monthly || sm.subscribers) return artistPassesMetrics(sm, mode);
      return artistPassesMetrics(metricsMap.get(a.id), mode);
    });
  }

  async function filterByPrimaryArtist(items, mode) {
    if (!items?.length) return [];
    const metricsMap = await loadMetrics(items.map((it) => it?.artists?.[0]?.id));
    return items.filter((it) => {
      if (!trackPassesViews(it, mode)) return false;
      const id = it?.artists?.[0]?.id;
      if (!id) return false;
      return artistPassesMetrics(metricsMap.get(id), mode);
    });
  }

  async function filterPlaylists(playlists, mode) {
    if (!playlists?.length) return [];
    const editorial = [];
    const others = [];
    for (const p of playlists) {
      if (isEditorialPlaylist(p)) editorial.push(p);
      else others.push(p);
    }
    const metricsMap = await loadMetrics(others.map((p) => p?.ownerId));
    const kept = others.filter((p) => {
      if (!p?.ownerId) return false;
      return playlistOwnerPasses(metricsMap.get(p.ownerId), p.ownerPageType, mode);
    });
    return [...editorial, ...kept];
  }

  async function filterSingleItem(item, mode) {
    if (!item) return null;
    if (item.kind === 'song' || item.kind === 'album') {
      const [kept] = await filterByPrimaryArtist([item], mode);
      return kept || null;
    }
    if (item.kind === 'artist') {
      const [kept] = await filterArtists([item], mode);
      return kept || null;
    }
    if (item.kind === 'playlist') {
      const [kept] = await filterPlaylists([item], mode);
      return kept || null;
    }
    return item;
  }

  function filterSearchResultsByViews(data, mode) {
    const hasVideos = Array.isArray(data.videos);
    const songs = (data.songs || []).filter((it) => trackPassesViews(it, mode));
    const videos = hasVideos ? data.videos.filter((it) => trackPassesViews(it, mode)) : undefined;
    const albums = data.albums || [];
    const artists = data.artists || [];
    const playlists = data.playlists || [];
    const top = data.top && trackPassesViews(data.top, mode)
      ? data.top
      : songs[0] || videos?.[0] || albums[0] || artists[0] || playlists[0] || null;
    return { ...data, top, songs, ...(hasVideos ? { videos } : {}), albums, artists, playlists };
  }

  async function filterSearchResults(data, modeRaw) {
    const mode = parseCleanMode(modeRaw);
    if (!data) return data;
    // Off keeps every artist/channel/playlist, but still applies the hidden
    // lifetime view floor without paying for artist-metric lookups.
    if (mode === 'off') return filterSearchResultsByViews(data, mode);
    const hasVideos = Array.isArray(data.videos);
    const [songs, videos, albums, artists, playlists, topFiltered] = await Promise.all([
      filterByPrimaryArtist(data.songs || [], mode),
      hasVideos ? filterByPrimaryArtist(data.videos, mode) : Promise.resolve(undefined),
      filterByPrimaryArtist(data.albums || [], mode),
      filterArtists(data.artists || [], mode),
      filterPlaylists(data.playlists || [], mode),
      data.top ? filterSingleItem(data.top, mode) : Promise.resolve(null),
    ]);
    const top = topFiltered || songs[0] || videos?.[0] || albums[0] || artists[0] || playlists[0] || null;
    return { ...data, top, songs, ...(hasVideos ? { videos } : {}), albums, artists, playlists };
  }

  /** Filter an arbitrary mixed list (cards, songs, artists, playlists) preserving order. */
  async function filterItems(items, modeRaw) {
    const mode = parseCleanMode(modeRaw);
    if (!items?.length) return items || [];
    if (mode === 'off') return items.filter((it) => trackPassesViews(it, mode));
    const groups = { song: [], album: [], artist: [], playlist: [] };
    const others = [];
    for (const it of items) {
      if (it && groups[it.kind]) groups[it.kind].push(it);
      else others.push(it);
    }
    const [songs, albums, artists, playlists] = await Promise.all([
      filterByPrimaryArtist(groups.song, mode),
      filterByPrimaryArtist(groups.album, mode),
      filterArtists(groups.artist, mode),
      filterPlaylists(groups.playlist, mode),
    ]);
    const kept = new Set([...others, ...songs, ...albums, ...artists, ...playlists]);
    const filtered = items.filter((it) => kept.has(it));
    // Feeds often label artist cards with a generic "Artist" subtitle. In
    // Clean Mode we already verified them, so show their audience/subscriber
    // line there too.
    const artistItems = filtered.filter((it) => it && it.kind === 'artist');
    if (!artistItems.length) return filtered;
    const metricsMap = await loadMetrics(artistItems.map((a) => a.id));
    return filtered.map((it) => {
      if (!it || it.kind !== 'artist') return it;
      const m = metricsMap.get(it.id);
      const label = m?.monthlyText || m?.subscriberText;
      if (!label || /\d/.test(it.subtitle || '')) return it;
      return { ...it, subtitle: label };
    });
  }

  return { getArtistMetrics, filterSearchResults, filterItems };
}
