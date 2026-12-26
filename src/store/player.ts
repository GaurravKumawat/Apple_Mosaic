import { create } from 'zustand';
import type { PlayContext, StreamCandidate, Track } from '../types';
import { api, prefetchStream, resolveStream } from '../lib/api';
import { imgUrl } from '../lib/img';
import { shuffleArray } from '../lib/format';
import { useLibraryStore } from './library';
import { getOfflineBlobUrl } from './downloads';
import { useOfflineStore } from './offline';

export type RepeatMode = 'off' | 'all' | 'one';

const PERSIST_KEY = 'am-player-v2';

interface PersistedPlayer {
  queue: Track[];
  index: number;
  progress: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  context: PlayContext | null;
  /** Endless "Continue Playing" radio (infinity button). */
  autoplay: boolean;
  /** Spatial / Automix: fade transitions + Dolby Atmos indicator. */
  spatialMix: boolean;
  /** Queue index where autoplay-generated tracks begin (-1 = none). */
  autoStart: number;
}

function loadPersisted(): PersistedPlayer {
  const fallback: PersistedPlayer = {
    queue: [], index: 0, progress: 0, volume: 0.85, muted: false, shuffle: false, repeat: 'off', context: null,
    autoplay: true, spatialMix: true, autoStart: -1,
  };
  try {
    const raw = localStorage.getItem(PERSIST_KEY);
    if (!raw) return fallback;
    const d = JSON.parse(raw);
    const queue = Array.isArray(d.queue) ? d.queue.filter((t: Track) => t && t.id) : [];
    const index = Math.min(Math.max(0, Number(d.index) || 0), Math.max(0, queue.length - 1));
    const progress = queue.length ? Math.max(0, Number(d.progress) || 0) : 0;
    const autoStart =
      typeof d.autoStart === 'number' && d.autoStart >= 0 && d.autoStart < queue.length ? d.autoStart : -1;
    return {
      queue,
      index,
      progress,
      volume: typeof d.volume === 'number' ? Math.min(1, Math.max(0, d.volume)) : 0.85,
      muted: !!d.muted,
      shuffle: !!d.shuffle,
      repeat: d.repeat === 'all' || d.repeat === 'one' ? d.repeat : 'off',
      context: d.context || null,
      autoplay: d.autoplay !== false,
      spatialMix: d.spatialMix !== false,
      autoStart,
    };
  } catch {
    return fallback;
  }
}

const initial = loadPersisted();

export type SleepMode = 'off' | 'end' | 'timed';

interface PlayerState extends PersistedPlayer {
  isPlaying: boolean;
  isLoading: boolean;
  isBuffering: boolean;
  duration: number;
  error: string | null;

  /** True while similar songs are being fetched for autoplay. */
  autoLoading: boolean;
  /** Sleep timer: 'end' pauses after the current track, 'timed' after a countdown. */
  sleepMode: SleepMode;
  sleepEndsAt: number;
  sleepRemaining: number;
  /** Duration originally chosen for the timed sleep timer (0 when not timed). */
  sleepMinutes: number;

  playQueue: (tracks: Track[], startIndex?: number, context?: PlayContext) => void;
  playShuffled: (tracks: Track[], context?: PlayContext) => void;
  playTrack: (track: Track, context?: PlayContext) => void;
  toggle: () => void;
  play: () => void;
  pause: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  seek: (seconds: number) => void;
  seekBy: (delta: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  toggleAutoplay: () => void;
  toggleSpatialMix: () => void;
  ensureAutoplay: () => Promise<void>;
  setSleepTimer: (mode: SleepMode, minutes?: number) => void;
  addToQueue: (track: Track) => void;
  addManyToQueue: (tracks: Track[], label?: string) => void;
  playNext: (track: Track) => void;
  jumpTo: (index: number) => void;
  removeFromQueue: (index: number) => void;
  moveInQueue: (from: number, to: number) => void;
  clearUpcoming: () => void;
  stop: () => void;
  retry: () => void;
}

// ---------------------------------------------------------------------------
// Audio engine (module singleton)
// ---------------------------------------------------------------------------
const audio: HTMLAudioElement | null = typeof Audio !== 'undefined' ? new Audio() : null;
if (audio) {
  audio.preload = 'auto';
  audio.volume = initial.volume;
  audio.muted = initial.muted;
}

let loadToken = 0;
let candidates: StreamCandidate[] = [];
let candidateIndex = 0;
let switching = false;
let pendingResume = 0;
let forcedRetry = false;
let consecutiveFailures = 0;
let hasPlayedCurrent = false;
let lastPersist = 0;
let persistTimer: number | undefined;
let currentMediaArt = '';
// Some iOS/Safari builds report a streamed track's `audio.duration` as roughly
// double its real length (leaving a silent "blank" second half). Remember when
// that happens for the current load so we keep metadata duration and end the
// track at the right time.
let mediaDurationInflated = false;
let endHandledForLoad = false;
let lastDurationWatchTime = 0;
let lastDurationWatchAdvanceAt = 0;

// Automix fade state (Spatial/Automix toggle)
let mixGain = 1;
let fadingOut = false;
let fadeRaf = 0;
let pendingFadeIn = false;

// Preloaded next track: warms the stream so the handoff at track end is tight.
let preloadAudio: HTMLAudioElement | null = null;
let preloadForId = '';

// Autoplay radio fetch de-dupe
let autoInflight: Promise<void> | null = null;

// Sleep timer ticker
let sleepInterval: number | undefined;

const currentOf = (s: { queue: Track[]; index: number }): Track | null => s.queue[s.index] || null;

/** True when the media element claims a far longer duration than track metadata. */
function isInflatedMediaDuration(trackDuration: number, mediaDuration: number): boolean {
  const meta = Number.isFinite(trackDuration) && trackDuration > 0 ? trackDuration : 0;
  const media = Number.isFinite(mediaDuration) && mediaDuration > 0 ? mediaDuration : 0;
  return meta > 0 && media > meta * 1.15 + 1.5;
}

/**
 * Reconcile `audio.duration` with the known track metadata. Normal devices keep
 * the media element's more precise value; inflated iOS values are ignored.
 */
function applyMediaDuration(): number {
  if (!audio) return 0;
  const cur = currentOf(usePlayerStore.getState());
  const meta = cur && cur.duration > 0 ? cur.duration : 0;
  const raw = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
  if (isInflatedMediaDuration(meta, raw)) mediaDurationInflated = true;
  else if (raw > 0) mediaDurationInflated = false;
  const chosen = mediaDurationInflated ? meta : raw || meta;
  if (chosen > 0) usePlayerStore.setState({ duration: chosen });
  return chosen;
}

function persistNow() {
  const s = usePlayerStore.getState();
  try {
    const data: PersistedPlayer = {
      queue: s.queue.slice(0, 200),
      index: s.index,
      progress: s.progress,
      volume: s.volume,
      muted: s.muted,
      shuffle: s.shuffle,
      repeat: s.repeat,
      context: s.context,
      autoplay: s.autoplay,
      spatialMix: s.spatialMix,
      autoStart: s.autoStart,
    };
    localStorage.setItem(PERSIST_KEY, JSON.stringify(data));
  } catch {
    /* ignore */
  }
}

function schedulePersist() {
  const now = Date.now();
  if (now - lastPersist < 900) {
    if (!persistTimer) {
      persistTimer = window.setTimeout(() => {
        persistTimer = undefined;
        lastPersist = Date.now();
        persistNow();
      }, 1000);
    }
    return;
  }
  lastPersist = now;
  persistNow();
}

function setMediaMetadata(track: Track | null) {
  if (!('mediaSession' in navigator)) return;
  if (!track) {
    navigator.mediaSession.metadata = null;
    return;
  }
  const rawArt = currentMediaArt || track.thumbnail || '';
  let art = '';
  try {
    art = rawArt ? new URL(imgUrl(rawArt), window.location.origin).href : '';
  } catch {
    art = rawArt;
  }
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: (track.artists || []).map((a) => a.name).join(', ') || 'Unknown Artist',
      album: track.album?.name || 'Apple Music',
      artwork: art ? [{ src: art, sizes: '512x512', type: 'image/jpeg' }] : [],
    });
  } catch {
    /* ignore */
  }
}

export function updateMediaArtwork(url: string | undefined | null) {
  if (!url) return;
  const st = usePlayerStore.getState();
  const cur = currentOf(st);
  if (!cur) return;
  currentMediaArt = url;
  setMediaMetadata(cur);
}

/**
 * Authoritative playback position in seconds. Reads the audio element directly
 * so karaoke-style word highlighting can animate at animation-frame rate
 * instead of waiting for the ~4 Hz `timeupdate` event that drives `progress`.
 */
export function getPlaybackTime(): number {
  if (audio && audio.getAttribute('src') && Number.isFinite(audio.currentTime)) {
    return audio.currentTime;
  }
  return usePlayerStore.getState().progress;
}

function prefetchNext() {
  const st = usePlayerStore.getState();
  if (st.queue.length < 2) return;
  let ni = st.index + 1;
  if (ni >= st.queue.length) ni = st.repeat === 'all' ? 0 : -1;
  if (ni >= 0 && st.queue[ni] && st.queue[ni].id !== currentOf(st)?.id) {
    if (!getOfflineBlobUrl(st.queue[ni].id)) prefetchStream(st.queue[ni].id);
  }
}

// ---------------------------------------------------------------------------
// Spatial / Automix helpers (fade transitions + next-track preloading)
// ---------------------------------------------------------------------------
function applyVolume() {
  if (!audio) return;
  const st = usePlayerStore.getState();
  audio.volume = Math.max(0, Math.min(1, st.volume * mixGain));
  audio.muted = st.muted;
}

function cancelFade() {
  if (fadeRaf) {
    cancelAnimationFrame(fadeRaf);
    fadeRaf = 0;
  }
}

function fadeMixTo(target: number, ms: number, onDone?: () => void) {
  cancelFade();
  const from = mixGain;
  const start = performance.now();
  const safeMs = Math.max(60, ms);
  const step = (now: number) => {
    const p = Math.min(1, (now - start) / safeMs);
    mixGain = from + (target - from) * p;
    applyVolume();
    if (p < 1) {
      fadeRaf = requestAnimationFrame(step);
    } else {
      fadeRaf = 0;
      onDone?.();
    }
  };
  fadeRaf = requestAnimationFrame(step);
}

function resetMix() {
  cancelFade();
  fadingOut = false;
  pendingFadeIn = false;
  mixGain = 1;
}

function hasUpcoming(st: { queue: Track[]; index: number; repeat: RepeatMode; autoplay: boolean; shuffle: boolean }) {
  return st.queue.length > 1 || st.repeat === 'all' || st.autoplay || st.shuffle;
}

function nextIndexForPreload(st: PlayerState): Track | null {
  if (!st.queue.length || st.shuffle) return null;
  let ni = st.index + 1;
  if (ni >= st.queue.length) ni = st.repeat === 'all' ? 0 : -1;
  if (ni < 0 || ni >= st.queue.length) return null;
  return st.queue[ni] || null;
}

function preloadNext() {
  const st = usePlayerStore.getState();
  const nxt = nextIndexForPreload(st);
  if (!nxt || preloadForId === nxt.id) return;
  preloadForId = nxt.id;
  void (async () => {
    try {
      const offlineUrl = getOfflineBlobUrl(nxt.id);
      let url = offlineUrl || '';
      if (!url) {
        const info = await resolveStream(nxt.id);
        url = info.candidates?.[0]?.url || '';
      }
      if (!url || preloadForId !== nxt.id) return;
      if (preloadAudio) {
        preloadAudio.removeAttribute('src');
        preloadAudio = null;
      }
      const el = new Audio();
      el.preload = 'auto';
      el.src = url;
      el.load();
      preloadAudio = el;
    } catch {
      /* best effort */
    }
  })();
}

function clearPreload() {
  preloadForId = '';
  if (preloadAudio) {
    try {
      preloadAudio.pause();
      preloadAudio.removeAttribute('src');
      preloadAudio.load();
    } catch {
      /* ignore */
    }
    preloadAudio = null;
  }
}

// ---------------------------------------------------------------------------
// Endless Autoplay ("Continue Playing" similar music)
// ---------------------------------------------------------------------------
async function appendRadio(seedId: string, opts: { guardQueueLength?: number; force?: boolean } = {}): Promise<boolean> {
  const before = usePlayerStore.getState();
  if (!before.autoplay && !opts.force) return false;
  if (useOfflineStore.getState().online === false) return false;
  if (!seedId) return false;
  if (autoInflight) {
    await autoInflight;
    const s = usePlayerStore.getState();
    return s.index + 1 < s.queue.length;
  }
  const p = (async () => {
    usePlayerStore.setState({ autoLoading: true });
    try {
      const tracks = await api.autoplay(seedId);
      const cur = usePlayerStore.getState();
      if (!cur.autoplay && !opts.force) return;
      if (opts.guardQueueLength != null && cur.queue.length !== opts.guardQueueLength) return;
      const existing = new Set(cur.queue.map((t) => t.id));
      const fresh = (tracks || [])
        .filter((t) => t && t.id && !existing.has(t.id))
        .slice(0, 25)
        .map((t) => ({ ...t }));
      if (!fresh.length) return;
      const autoStart = cur.autoStart >= 0 ? cur.autoStart : cur.queue.length;
      usePlayerStore.setState({ queue: [...cur.queue, ...fresh], autoStart });
      persistNow();
    } catch {
      /* leave queue as is */
    } finally {
      usePlayerStore.setState({ autoLoading: false });
    }
  })();
  autoInflight = p;
  try {
    await p;
  } finally {
    if (autoInflight === p) autoInflight = null;
  }
  const s = usePlayerStore.getState();
  return s.index + 1 < s.queue.length;
}

function ensureAutoplayInternal(force = false) {
  const st = usePlayerStore.getState();
  if (!st.autoplay && !force) return;
  if (!st.queue.length) return;
  if (st.autoStart >= 0 && st.queue.length > st.autoStart) return;
  if (autoInflight) return;
  const seed = st.queue[st.queue.length - 1]?.id;
  if (!seed) return;
  void appendRadio(seed, { guardQueueLength: st.queue.length, force });
}

function finishQueueEnd() {
  const st = usePlayerStore.getState();
  if (audio) {
    audio.pause();
    try {
      audio.currentTime = 0;
    } catch {
      /* ignore */
    }
  }
  resetMix();
  applyVolume();
  usePlayerStore.setState({ isPlaying: false, progress: 0, isBuffering: false });
  persistNow();
}

function failPlayback(token: number) {
  if (token !== loadToken) return;
  const st = usePlayerStore.getState();
  usePlayerStore.setState({
    isLoading: false,
    isBuffering: false,
    isPlaying: false,
    error:
      useOfflineStore.getState().online === false || (typeof navigator !== 'undefined' && navigator.onLine === false)
        ? 'You’re offline — only downloaded music can be played.'
        : 'Unable to play this track right now.',
  });
  // Auto-skip to the next track a couple of times if the queue has more music.
  if (consecutiveFailures < 2 && st.queue.length > 1) {
    consecutiveFailures++;
    const failedToken = token;
    window.setTimeout(() => {
      const now = usePlayerStore.getState();
      if (loadToken === failedToken && now.error && !now.isPlaying) {
        now.next(true);
      }
    }, 1100);
  }
}

async function tryCandidate(token: number) {
  if (!audio) return;
  if (token !== loadToken) return;
  if (candidateIndex >= candidates.length) {
    await allCandidatesFailed(token);
    return;
  }
  const c = candidates[candidateIndex];
  switching = true;
  try {
    audio.src = c.url;
    audio.load();
    applyVolume();
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err: any) => {
        if (token !== loadToken) return;
        if (err?.name === 'NotAllowedError') {
          usePlayerStore.setState({ isPlaying: false, isLoading: false, isBuffering: false });
          return;
        }
        if (err?.name === 'AbortError') return;
        // Other errors are usually followed by the 'error' event; advance defensively.
        advanceCandidate(token);
      });
    }
  } catch {
    advanceCandidate(token);
  }
  window.setTimeout(() => {
    switching = false;
  }, 30);
}

function advanceCandidate(token: number) {
  if (token !== loadToken) return;
  if (hasPlayedCurrent && audio) {
    // Playback dropped mid-track: retry the candidate chain from the same position.
    hasPlayedCurrent = false;
    pendingResume = audio.currentTime || usePlayerStore.getState().progress || 0;
    candidateIndex = 0;
    forcedRetry = false;
  } else {
    candidateIndex++;
  }
  tryCandidate(token);
}

async function allCandidatesFailed(token: number) {
  if (token !== loadToken) return;
  const cur = currentOf(usePlayerStore.getState());
  if (!cur) return failPlayback(token);
  if (!forcedRetry) {
    forcedRetry = true;
    try {
      const info = await resolveStream(cur.id, true);
      if (token !== loadToken) return;
      candidates = info.candidates || [];
      candidateIndex = 0;
      await tryCandidate(token);
    } catch {
      failPlayback(token);
    }
    return;
  }
  failPlayback(token);
}

async function loadAndPlay(resumeAt = 0) {
  const st = usePlayerStore.getState();
  const track = currentOf(st);
  const token = ++loadToken;
  candidates = [];
  candidateIndex = 0;
  forcedRetry = false;
  hasPlayedCurrent = false;
  mediaDurationInflated = false;
  endHandledForLoad = false;
  lastDurationWatchTime = 0;
  lastDurationWatchAdvanceAt = 0;
  pendingResume = Math.max(0, resumeAt);
  if (track?.duration && pendingResume > track.duration) {
    pendingResume = Math.max(0, track.duration - 0.35);
  }
  currentMediaArt = '';
  preloadForId = '';
  if (!pendingFadeIn) {
    cancelFade();
    fadingOut = false;
    mixGain = 1;
  }

  if (!track || !audio) {
    usePlayerStore.setState({ isPlaying: false, isLoading: false });
    return;
  }

  setMediaMetadata(track);
  usePlayerStore.setState({
    isLoading: true,
    isBuffering: false,
    isPlaying: false,
    error: null,
    progress: pendingResume,
    duration: track.duration > 0 ? track.duration : 0,
  });

  // Offline copy saved in IndexedDB? Play it straight from the local Blob URL,
  // no network involved at all.
  const offlineUrl = getOfflineBlobUrl(track.id);
  if (offlineUrl) {
    candidates = [{ url: offlineUrl, type: 'offline', itag: '140', mime: 'audio/mp4' }];
    candidateIndex = 0;
    await tryCandidate(token);
    return;
  }

  try {
    const info = await resolveStream(track.id);
    if (token !== loadToken) return;
    candidates = info.candidates || [];
    candidateIndex = 0;
    if (!candidates.length) {
      await allCandidatesFailed(token);
      return;
    }
    await tryCandidate(token);
  } catch {
    if (token === loadToken) failPlayback(token);
  }
}

function stopEngine() {
  loadToken++;
  candidates = [];
  candidateIndex = 0;
  hasPlayedCurrent = false;
  mediaDurationInflated = false;
  endHandledForLoad = false;
  switching = true;
  resetMix();
  clearPreload();
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    try {
      audio.load();
    } catch {
      /* ignore */
    }
  }
  window.setTimeout(() => {
    switching = false;
  }, 30);
}

function handleEnded(forced = false) {
  if (endHandledForLoad) return;
  endHandledForLoad = true;
  const st = usePlayerStore.getState();
  if (forced && audio && !audio.paused) {
    try {
      audio.pause();
    } catch {
      /* ignore */
    }
  }
  // Sleep timer set to "End of Track": pause here instead of advancing.
  if (st.sleepMode === 'end') {
    if (audio) audio.pause();
    resetMix();
    applyVolume();
    usePlayerStore.setState({ isPlaying: false, sleepMode: 'off', sleepEndsAt: 0, sleepRemaining: 0, sleepMinutes: 0 });
    return;
  }
  if (st.repeat === 'one' && audio) {
    resetMix();
    try {
      audio.currentTime = 0;
    } catch {
      /* ignore */
    }
    endHandledForLoad = false;
    lastDurationWatchTime = 0;
    lastDurationWatchAdvanceAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    applyVolume();
    audio.play().catch(() => {});
    return;
  }
  // Spatial / Automix: fade the incoming track in from silence.
  cancelFade();
  fadingOut = false;
  pendingFadeIn = st.spatialMix;
  mixGain = st.spatialMix ? 0 : 1;
  st.next(true);
}

if (audio) {
  audio.addEventListener('loadedmetadata', () => {
    const chosen = applyMediaDuration();
    if (pendingResume > 0) {
      const dur = chosen || pendingResume + 1;
      try {
        audio.currentTime = Math.min(pendingResume, Math.max(0, dur - 0.35));
      } catch {
        /* ignore */
      }
      pendingResume = 0;
    }
  });
  audio.addEventListener('durationchange', () => {
    applyMediaDuration();
  });
  audio.addEventListener('timeupdate', () => {
    if (switching) return;
    const s = usePlayerStore.getState();
    const cur = currentOf(s);
    if (!cur) return;
    if (!mediaDurationInflated && isInflatedMediaDuration(cur.duration, audio.duration)) {
      mediaDurationInflated = true;
      if (cur.duration > 0) usePlayerStore.setState({ duration: cur.duration });
    }
    const rawDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    const dur = mediaDurationInflated
      ? cur.duration > 0
        ? cur.duration
        : s.duration || 0
      : rawDur || s.duration || cur.duration || 0;
    const time = dur > 0 ? Math.min(audio.currentTime, dur) : audio.currentTime;
    usePlayerStore.setState({ progress: time });
    schedulePersist();

    // Some iOS builds keep the native media element "playing" in the phantom
    // second half (or stall at the real end). End the track at metadata duration.
    if (mediaDurationInflated && cur.duration > 0 && audio.currentTime >= cur.duration) {
      handleEnded(true);
      return;
    }
    const remaining = dur - audio.currentTime;

    // Warm the next stream so the handoff at the end of the track is tight.
    if (remaining > 0.4 && remaining <= 20 && s.queue.length > 1) preloadNext();

    // Spatial / Automix: gently fade out the last ~2.4s before the track ends.
    if (s.spatialMix && s.isPlaying && remaining > 0 && remaining <= 2.4 && remaining > 0.12 && hasUpcoming(s)) {
      if (!fadingOut) {
        fadingOut = true;
        fadeMixTo(0, Math.max(180, (remaining - 0.06) * 1000));
      }
    }
  });
  audio.addEventListener('playing', () => {
    // Do not ignore this while `switching` is true: locally cached blob URLs can
    // start playing within the 30ms switch window, and dropping this event would
    // leave the UI stuck on the loading spinner even though audio is advancing.
    if (!audio.getAttribute('src')) return;
    hasPlayedCurrent = true;
    consecutiveFailures = 0;
    const cur = currentOf(usePlayerStore.getState());
    usePlayerStore.setState({ isPlaying: true, isLoading: false, isBuffering: false, error: null });
    if (cur) useLibraryStore.getState().addRecent(cur);
    prefetchNext();
    // Spatial / Automix: fade the incoming track in when it follows another automatically.
    if (pendingFadeIn && usePlayerStore.getState().spatialMix) {
      pendingFadeIn = false;
      fadingOut = false;
      mixGain = 0;
      applyVolume();
      fadeMixTo(1, 1100);
    } else {
      pendingFadeIn = false;
      if (!fadingOut && !fadeRaf) {
        mixGain = 1;
        applyVolume();
      }
    }
    // Keep the Autoplay queue topped up in the background.
    ensureAutoplayInternal();
    const now = usePlayerStore.getState();
    if (now.autoplay && now.queue.length > 1 && now.index >= now.queue.length - 2 && !autoInflight) {
      const last = now.queue[now.queue.length - 1];
      if (last?.id) void appendRadio(last.id);
    }
  });
  audio.addEventListener('waiting', () => {
    if (usePlayerStore.getState().isPlaying) usePlayerStore.setState({ isBuffering: true });
  });
  audio.addEventListener('canplay', () => {
    if (usePlayerStore.getState().isBuffering) usePlayerStore.setState({ isBuffering: false });
  });
  audio.addEventListener('pause', () => {
    if (switching || audio.ended) return;
    if (usePlayerStore.getState().isPlaying) usePlayerStore.setState({ isPlaying: false });
    schedulePersist();
  });
  audio.addEventListener('ended', () => handleEnded(false));
  audio.addEventListener('error', () => {
    if (switching) return;
    if (!audio.getAttribute('src')) return;
    advanceCandidate(loadToken);
  });

  // Watch for the iOS inflated-duration stall at the real end of the track,
  // where playback freezes at metadata duration and the native `ended` event
  // never arrives.
  window.setInterval(() => {
    if (!audio || audio.paused || !mediaDurationInflated || endHandledForLoad) return;
    const st = usePlayerStore.getState();
    const cur = currentOf(st);
    if (!cur || cur.duration <= 0) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const t = audio.currentTime;
    if (t !== lastDurationWatchTime) {
      lastDurationWatchTime = t;
      lastDurationWatchAdvanceAt = now;
    }
    const stalledFor = now - lastDurationWatchAdvanceAt;
    const nearEnd = t >= cur.duration - 1.25;
    if (t >= cur.duration || (nearEnd && stalledFor >= 2000)) {
      handleEnded(true);
    }
  }, 500);
}

// Media Session action handlers
if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const safe = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try {
      ms.setActionHandler(action, handler);
    } catch {
      /* unsupported */
    }
  };
  safe('play', () => usePlayerStore.getState().play());
  safe('pause', () => usePlayerStore.getState().pause());
  safe('previoustrack', () => usePlayerStore.getState().prev());
  safe('nexttrack', () => usePlayerStore.getState().next());
  safe('seekbackward', () => usePlayerStore.getState().seekBy(-10));
  safe('seekforward', () => usePlayerStore.getState().seekBy(10));
  safe('seekto', (d) => {
    if (typeof d.seekTime === 'number') usePlayerStore.getState().seek(d.seekTime);
  });
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------
export const usePlayerStore = create<PlayerState>((set, get) => ({
  ...initial,
  duration: currentOf(initial)?.duration || 0,
  isPlaying: false,
  isLoading: false,
  isBuffering: false,
  error: null,
  autoLoading: false,
  sleepMode: 'off',
  sleepEndsAt: 0,
  sleepRemaining: 0,
  sleepMinutes: 0,

  playQueue: (tracks, startIndex = 0, context) => {
    const list = (tracks || []).filter((t) => t && t.id).map((t) => ({ ...t }));
    if (!list.length) return;
    let start = Math.min(Math.max(0, startIndex), list.length - 1);
    let queue = list;
    if (get().shuffle && list.length > 1) {
      const picked = list[start];
      queue = [picked, ...shuffleArray(list.filter((_, i) => i !== start))];
      start = 0;
    }
    resetMix();
    clearPreload();
    set({ queue, index: start, autoStart: -1, context: context || { type: 'queue', name: 'Queue' }, error: null });
    persistNow();
    void loadAndPlay(0);
    ensureAutoplayInternal();
  },

  playShuffled: (tracks, context) => {
    const list = (tracks || []).filter((t) => t && t.id);
    if (!list.length) return;
    const queue = shuffleArray(list).map((t) => ({ ...t }));
    resetMix();
    clearPreload();
    set({ queue, index: 0, autoStart: -1, shuffle: true, context: context || { type: 'queue', name: 'Queue' }, error: null });
    persistNow();
    void loadAndPlay(0);
    ensureAutoplayInternal();
  },

  playTrack: (track, context) => {
    if (!track || !track.id) return;
    get().playQueue([track], 0, context || { type: 'single', name: 'Single' });
  },

  play: () => {
    const st = get();
    const cur = currentOf(st);
    if (!cur || !audio) return;
    if (st.isPlaying) return;
    if (!audio.getAttribute('src') || st.error) {
      void loadAndPlay(st.progress || 0);
      return;
    }
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err: any) => {
        if (err?.name === 'NotAllowedError') {
          set({ isPlaying: false });
        } else {
          void loadAndPlay(st.progress || 0);
        }
      });
    }
  },

  pause: () => {
    cancelFade();
    fadingOut = false;
    mixGain = 1;
    audio?.pause();
    applyVolume();
    set({ isPlaying: false });
  },

  toggle: () => {
    const st = get();
    if (st.isPlaying) st.pause();
    else st.play();
  },

  next: (auto = false) => {
    const st = get();
    if (!st.queue.length) return;
    if (!auto) resetMix();
    let ni: number;
    const qLen = st.queue.length;
    if (st.shuffle && qLen > 1) {
      do {
        ni = Math.floor(Math.random() * qLen);
      } while (ni === st.index);
    } else if (st.index + 1 < qLen) {
      ni = st.index + 1;
    } else if (auto && st.repeat === 'off') {
      // End of the queue. With Autoplay (∞) on, fetch more similar music from
      // the last track and keep going forever; otherwise stop cleanly.
      if (st.autoplay) {
        const seed = st.queue[qLen - 1]?.id;
        if (seed) {
          void appendRadio(seed).then(() => {
            const now = usePlayerStore.getState();
            if (now.index + 1 < now.queue.length) {
              usePlayerStore.setState({ index: now.index + 1 });
              persistNow();
              void loadAndPlay(0);
            } else {
              finishQueueEnd();
            }
          });
          return;
        }
      }
      finishQueueEnd();
      return;
    } else {
      ni = 0;
    }
    set({ index: ni });
    persistNow();
    void loadAndPlay(0);
  },

  prev: () => {
    const st = get();
    if (!st.queue.length) return;
    if (st.progress > 3 || st.queue.length === 1) {
      st.seek(0);
      return;
    }
    resetMix();
    const ni = st.index > 0 ? st.index - 1 : st.repeat === 'all' ? st.queue.length - 1 : 0;
    set({ index: ni });
    persistNow();
    void loadAndPlay(0);
  },

  seek: (seconds) => {
    const st = get();
    const dur = st.duration || currentOf(st)?.duration || 0;
    const t = Math.max(0, Math.min(dur || seconds, seconds));
    // Manual seeks cancel an in-progress Automix fade and restore full volume.
    cancelFade();
    fadingOut = false;
    mixGain = 1;
    if (audio && audio.getAttribute('src') && audio.readyState > 0) {
      try {
        audio.currentTime = t;
      } catch {
        /* ignore */
      }
    } else {
      pendingResume = t;
    }
    applyVolume();
    set({ progress: t });
    schedulePersist();
  },

  seekBy: (delta) => {
    const st = get();
    st.seek((st.progress || 0) + delta);
  },

  setVolume: (v) => {
    const volume = Math.min(1, Math.max(0, v));
    const muted = volume > 0 ? false : get().muted;
    set({ volume, muted });
    applyVolume();
    schedulePersist();
  },

  toggleMute: () => {
    const muted = !get().muted;
    set({ muted });
    applyVolume();
    schedulePersist();
  },

  toggleShuffle: () => {
    const shuffle = !get().shuffle;
    set({ shuffle });
    persistNow();
  },

  cycleRepeat: () => {
    const cur = get().repeat;
    const nextMode: RepeatMode = cur === 'off' ? 'all' : cur === 'all' ? 'one' : 'off';
    set({ repeat: nextMode });
    persistNow();
  },

  toggleAutoplay: () => {
    const st = get();
    const next = !st.autoplay;
    if (!next) {
      // Turning Autoplay off drops the generated tracks. If an autoplay track is
      // playing right now, keep it (and drop the rest of the generated tail).
      let queue = st.queue;
      let index = st.index;
      let autoStart = -1;
      if (st.autoStart >= 0) {
        if (st.index >= st.autoStart) {
          queue = st.queue.slice(0, st.index + 1);
        } else {
          queue = st.queue.slice(0, st.autoStart);
        }
      }
      set({ autoplay: false, queue, index, autoStart });
      persistNow();
    } else {
      set({ autoplay: true });
      persistNow();
      ensureAutoplayInternal(true);
    }
  },

  toggleSpatialMix: () => {
    const spatialMix = !get().spatialMix;
    set({ spatialMix });
    if (!spatialMix) {
      cancelFade();
      fadingOut = false;
      mixGain = 1;
      applyVolume();
    }
    persistNow();
  },

  ensureAutoplay: async () => {
    ensureAutoplayInternal(true);
    if (autoInflight) await autoInflight;
  },

  setSleepTimer: (mode, minutes) => {
    if (sleepInterval) {
      window.clearInterval(sleepInterval);
      sleepInterval = undefined;
    }
    if (mode === 'off') {
      set({ sleepMode: 'off', sleepEndsAt: 0, sleepRemaining: 0, sleepMinutes: 0 });
      return;
    }
    if (mode === 'end') {
      set({ sleepMode: 'end', sleepEndsAt: 0, sleepRemaining: 0, sleepMinutes: 0 });
      return;
    }
    const mins = Math.max(1, Number(minutes) || 15);
    const endsAt = Date.now() + mins * 60_000;
    set({ sleepMode: 'timed', sleepEndsAt: endsAt, sleepRemaining: mins * 60_000, sleepMinutes: mins });
    sleepInterval = window.setInterval(() => {
      const cur = usePlayerStore.getState();
      if (cur.sleepMode !== 'timed') {
        if (sleepInterval) window.clearInterval(sleepInterval);
        sleepInterval = undefined;
        return;
      }
      const remaining = Math.max(0, cur.sleepEndsAt - Date.now());
      if (remaining <= 0) {
        if (sleepInterval) window.clearInterval(sleepInterval);
        sleepInterval = undefined;
        // Fade out gently, then pause.
        cancelFade();
        fadeMixTo(0, 900, () => {
          audio?.pause();
          mixGain = 1;
          fadingOut = false;
          applyVolume();
          usePlayerStore.setState({
            isPlaying: false,
            sleepMode: 'off',
            sleepEndsAt: 0,
            sleepRemaining: 0,
            sleepMinutes: 0,
          });
        });
      } else {
        usePlayerStore.setState({ sleepRemaining: remaining });
      }
    }, 500);
  },

  jumpTo: (i) => {
    const st = get();
    if (i < 0 || i >= st.queue.length) return;
    if (i === st.index) {
      if (!st.isPlaying) st.play();
      return;
    }
    resetMix();
    set({ index: i, error: null });
    persistNow();
    void loadAndPlay(0);
  },

  addToQueue: (track) => {
    if (!track || !track.id) return;
    const st = get();
    if (!st.queue.length) {
      st.playQueue([track], 0, { type: 'queue', name: 'Queue' });
      return;
    }
    // Keep user-queued tracks ahead of the autoplay-generated tail.
    const insertAt = st.autoStart >= 0 ? st.autoStart : st.queue.length;
    const q = [...st.queue];
    q.splice(insertAt, 0, { ...track });
    set({ queue: q, autoStart: st.autoStart >= 0 ? st.autoStart + 1 : -1 });
    persistNow();
  },

  addManyToQueue: (tracks, label) => {
    const list = (tracks || []).filter((t) => t && t.id).map((t) => ({ ...t }));
    if (!list.length) return;
    const st = get();
    if (!st.queue.length) {
      st.playQueue(list, 0, { type: 'queue', name: label || 'Queue' });
      return;
    }
    const insertAt = st.autoStart >= 0 ? st.autoStart : st.queue.length;
    const q = [...st.queue];
    q.splice(insertAt, 0, ...list);
    set({ queue: q, autoStart: st.autoStart >= 0 ? st.autoStart + list.length : -1 });
    persistNow();
  },

  playNext: (track) => {
    if (!track || !track.id) return;
    const st = get();
    if (!st.queue.length) {
      st.playQueue([track], 0, { type: 'queue', name: 'Queue' });
      return;
    }
    const p = st.index + 1;
    const q = [...st.queue];
    q.splice(p, 0, { ...track });
    set({ queue: q, autoStart: st.autoStart >= 0 && p <= st.autoStart ? st.autoStart + 1 : st.autoStart });
    persistNow();
  },

  removeFromQueue: (i) => {
    const st = get();
    if (i < 0 || i >= st.queue.length) return;
    const q = st.queue.filter((_, k) => k !== i);
    if (!q.length) {
      st.stop();
      return;
    }
    let autoStart = st.autoStart;
    if (autoStart >= 0 && i < autoStart) autoStart = Math.max(0, autoStart - 1);
    if (i === st.index) {
      const ni = Math.min(st.index, q.length - 1);
      resetMix();
      set({ queue: q, index: ni, autoStart });
      persistNow();
      void loadAndPlay(0);
    } else {
      set({ queue: q, index: i < st.index ? st.index - 1 : st.index, autoStart });
      persistNow();
    }
  },

  moveInQueue: (from, to) => {
    const st = get();
    if (from === to || from < 0 || to < 0 || from >= st.queue.length || to >= st.queue.length) return;
    const cur = st.queue[st.index];
    const q = [...st.queue];
    const [moved] = q.splice(from, 1);
    q.splice(to, 0, moved);
    const ni = Math.max(0, q.indexOf(cur));
    let autoStart = st.autoStart;
    // Keep the boundary opaque: moving an item within the queue is fine, but if an
    // autoplay track is dragged into the user region it becomes a regular queue item.
    if (autoStart >= 0) {
      if (from >= autoStart && to < autoStart) autoStart = Math.max(0, autoStart - 1);
      else if (from < autoStart && to >= autoStart) autoStart = Math.min(q.length, autoStart + 1);
    }
    set({ queue: q, index: ni, autoStart });
    persistNow();
  },

  clearUpcoming: () => {
    const st = get();
    if (!st.queue.length) return;
    set({ queue: st.queue.slice(0, st.index + 1), autoStart: -1 });
    persistNow();
    ensureAutoplayInternal();
  },

  stop: () => {
    stopEngine();
    set({ isPlaying: false, isLoading: false, isBuffering: false, progress: 0 });
    persistNow();
  },

  retry: () => {
    resetMix();
    void loadAndPlay(get().progress || 0);
  },
}));

// Persist metadata changes (volume, shuffle, repeat, queue…) but not every tick.
usePlayerStore.subscribe((s, prev) => {
  if (
    s.queue !== prev.queue ||
    s.index !== prev.index ||
    s.volume !== prev.volume ||
    s.muted !== prev.muted ||
    s.shuffle !== prev.shuffle ||
    s.repeat !== prev.repeat ||
    s.context !== prev.context ||
    s.autoplay !== prev.autoplay ||
    s.spatialMix !== prev.spatialMix ||
    s.autoStart !== prev.autoStart
  ) {
    schedulePersist();
  }
});

// Persist when the tab is hidden / closed.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', persistNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistNow();
  });
}

export const useCurrentTrack = () => usePlayerStore((s) => s.queue[s.index] || null);
