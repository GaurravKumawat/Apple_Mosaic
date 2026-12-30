import { create } from 'zustand';
import type { PlayContext, PlaybackHandoff, StreamCandidate, Track } from '../types';
import { api, prefetchStream, resolveStream } from '../lib/api';
import { imgUrl } from '../lib/img';
import { shuffleArray } from '../lib/format';
import {
  activePlayRange,
  playRangeBounds,
  type BestPartPlayRange,
} from '../lib/bestPart';
import { useLibraryStore } from './library';
import { getOfflineBlobUrl } from './downloads';
import { useOfflineStore } from './offline';
import { useSettingsStore } from './settings';
import { isPrivateListening } from './privacy';
import { getAutoBestPart, useBestPartStore } from './bestPart';
import { toast } from './ui';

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
  /** True while two tracks are overlapping in an active equal-power crossfade. */
  isCrossfading: boolean;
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
  /**
   * Ephemeral playback boundary for "Play the Best Part": playback of the
   * current track starts at `start` and finishes (advances/stops) at `end`.
   * Not persisted; cleared on track change or manual seek.
   */
  playRange: BestPartPlayRange | null;

  playQueue: (tracks: Track[], startIndex?: number, context?: PlayContext) => void;
  playShuffled: (tracks: Track[], context?: PlayContext) => void;
  playTrack: (track: Track, context?: PlayContext) => void;
  /** Play only the given section of a track (from "Play the Best Part"). */
  playBestPart: (track: Track, opts: { start: number; end: number; from?: number; context?: PlayContext }) => void;
  /** Update (or clear) the active Best Part boundary while previewing. */
  setPlayRange: (range: BestPartPlayRange | null) => void;
  /** Turn off Best Part and keep playing the original song from the same spot. */
  exitBestPart: () => void;
  /** Continue playback from another signed-in device (queue/position/Best Part). */
  applyHandoff: (snapshot: PlaybackHandoff) => void;
  toggle: () => void;
  play: () => void;
  pause: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  seek: (seconds: number, opts?: { keepRange?: boolean; exact?: boolean }) => void;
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

interface CrossfadeState {
  outgoing: HTMLAudioElement;
  incoming: HTMLAudioElement;
  nextIndex: number;
  /** Best Part range to keep when repeat-one blends the clip into its restart. */
  nextPlayRange: BestPartPlayRange | null;
  candidates: StreamCandidate[];
  candidateIndex: number;
  startedAt: number;
  durationMs: number;
  pausedAt: number;
  pausedP: number;
  gainOut: number;
  gainIn: number;
  raf: number;
  finishTimer: number;
  token: number;
  onIncomingError: () => void;
  onIncomingEnded: () => void;
}

// ---------------------------------------------------------------------------
// Audio engine (module singleton, dual deck for true overlapping crossfades)
// ---------------------------------------------------------------------------
const audioDeckA: HTMLAudioElement | null = typeof Audio !== 'undefined' ? new Audio() : null;
const audioDeckB: HTMLAudioElement | null = typeof Audio !== 'undefined' ? new Audio() : null;
let audio: HTMLAudioElement | null = audioDeckA;
let spareAudio: HTMLAudioElement | null = audioDeckB;

function mountAudioDeck(deck: HTMLAudioElement) {
  if (typeof document === 'undefined' || deck.isConnected) return;
  const attach = () => {
    if (deck.isConnected) return;
    deck.setAttribute('aria-hidden', 'true');
    deck.tabIndex = -1;
    deck.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none';
    (document.body || document.documentElement).appendChild(deck);
  };
  if (document.body) attach();
  else document.addEventListener('DOMContentLoaded', attach, { once: true });
}

for (const deck of [audioDeckA, audioDeckB]) {
  if (!deck) continue;
  deck.preload = 'auto';
  // CORS mode is required if this native deck is later attached to Web Audio
  // for a foreground crossfade. Playback otherwise stays native.
  deck.crossOrigin = 'anonymous';
  deck.volume = initial.volume;
  deck.muted = initial.muted;
  // Keeping the media elements in the document lets iOS register a real
  // media-element Now Playing session (with next/previous/seek controls)
  // instead of falling back to the play/pause-only Web Audio session.
  mountAudioDeck(deck);
}

let loadToken = 0;
let candidates: StreamCandidate[] = [];
let candidateIndex = 0;
let switching = false;
let pendingResume = 0;
let pendingSeek: { target: number; token: number; at: number } | null = null;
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
/** Set when the listener explicitly exits a Best Part or seeks the full song. */
let suppressAutoBestPartForTrackId: string | null = null;
let lastDurationWatchTime = 0;
let lastDurationWatchAdvanceAt = 0;

// Crossfade / Automix state
const CROSSFADE_MS = 6_000;
const PRELOAD_LEAD_SECONDS = 14;

function configuredCrossfadeMs(): number {
  const seconds = Number(useSettingsStore.getState().crossfadeSeconds);
  if (!Number.isFinite(seconds)) return CROSSFADE_MS;
  return Math.max(0, Math.min(12, seconds)) * 1000;
}
const CROSSFADE_TRIGGER_LEAD = 0.45;
let mixGain = 1;
let fadingOut = false;
let fadeRaf = 0;
let fadeTimer: number | undefined;
let pendingFadeFinish: (() => void) | null = null;
let pendingFadeIn = false;

let crossfade: CrossfadeState | null = null;
let crossfadePreparing: { seq: number; incoming: HTMLAudioElement } | null = null;
let crossfadePrepSeq = 0;
let crossfadeAttemptedToken = -1;
let crossfadeFailedForLoad = -1;
let plannedNext: { fromIndex: number; fromId: string; index: number; trackId: string } | null = null;

// The spare deck is pre-warmed with the next track before the crossfade begins.
let preloadDeckToken = -1;
let preloadDeckTrackId = '';
let preloadDeckUrl = '';
let preloadDeckIndex = -1;

// Web Audio gain graph: gives sample-accurate equal-power curves and works on
// iOS where HTMLMediaElement.volume is effectively read-only. Falls back to
// element volumes when AudioContext/media sources are unavailable.
let audioCtx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let deckGains = new WeakMap<HTMLAudioElement, GainNode>();
let webAudioReady = false;
let audioSessionConfigured = false;

/** Ask Safari for a playback audio session so background/lock audio is allowed. */
function configurePlaybackAudioSession() {
  if (audioSessionConfigured || typeof navigator === 'undefined') return;
  try {
    const session = (navigator as Navigator & { audioSession?: { type?: string } }).audioSession;
    if (session) {
      session.type = 'playback';
      audioSessionConfigured = true;
    }
  } catch {
    /* Audio Session API unavailable or blocked outside a gesture */
  }
}

function syncMediaSessionState(playing: boolean) {
  try {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    }
  } catch {
    /* ignore */
  }
}

let lastMediaPositionSync = 0;
/** Keep lock-screen / system Now Playing duration on the metadata duration. */
function syncMediaSessionPosition(position?: number, duration?: number, force = false) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  const now = Date.now();
  if (!force && now - lastMediaPositionSync < 900) return;
  lastMediaPositionSync = now;
  const st = usePlayerStore.getState();
  const cur = currentOf(st);
  const metaDur = cur && cur.duration > 0 ? cur.duration : 0;
  const fallbackDur = duration && Number.isFinite(duration) && duration > 0 ? duration : st.duration || 0;
  const range = activePlayRange(st.playRange, cur?.id);
  const bounds = range ? playRangeBounds(range, metaDur) : null;
  // Best Part playback advertises the trimmed clip timeline to the lock screen,
  // while the media element itself keeps using original-track seconds.
  const dur = bounds ? bounds.duration : metaDur || fallbackDur;
  if (!Number.isFinite(dur) || dur <= 0) return;
  const rawPos = position != null && Number.isFinite(position) ? position : st.progress || 0;
  const pos = bounds
    ? Math.max(0, Math.min(bounds.duration, rawPos - bounds.start))
    : Math.max(0, Math.min(dur, rawPos));
  try {
    navigator.mediaSession.setPositionState({ duration: dur, playbackRate: 1, position: pos });
  } catch {
    /* ignore unsupported / invalid state */
  }
}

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
  const chosen = mediaDurationInflated ? meta || raw / 2 : raw || meta;
  if (chosen > 0) usePlayerStore.setState({ duration: chosen });
  return chosen;
}

interface ResolvedStreamSource {
  url: string;
  duration: number;
}
const resolvedSourceCache = new Map<string, ResolvedStreamSource>();

/**
 * Resolve a companion stream URL to its final direct media URL (avoiding a
 * 302 round-trip on every seek) and read the authoritative `dur` query value.
 * Only one byte is requested; works for duration: 0 tracks too.
 */
async function resolveStreamSource(url: string): Promise<ResolvedStreamSource> {
  const fallback = { url, duration: 0 };
  if (!url || typeof fetch === 'undefined' || url.startsWith('blob:') || url.startsWith('data:')) return fallback;
  const cached = resolvedSourceCache.get(url);
  if (cached) return cached;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { headers: { Range: 'bytes=0-1', Accept: '*/*' }, signal: ctrl.signal });
    const finalUrl = res.url || url;
    try {
      await res.body?.cancel?.();
    } catch {
      /* ignore */
    }
    let duration = 0;
    try {
      const parsed = new URL(finalUrl);
      const dur = Number(parsed.searchParams.get('dur') || parsed.searchParams.get('duration'));
      if (Number.isFinite(dur) && dur > 0) duration = dur;
    } catch {
      /* ignore */
    }
    const result = { url: finalUrl, duration };
    if (resolvedSourceCache.size > 120) resolvedSourceCache.clear();
    resolvedSourceCache.set(url, result);
    return result;
  } catch {
    return fallback;
  } finally {
    window.clearTimeout(timer);
  }
}

function applyResolvedDuration(trackId: string, duration: number) {
  if (!trackId || !(duration > 0)) return;
  const rounded = Math.max(1, Math.round(duration));
  const st = usePlayerStore.getState();
  let changed = false;
  const queue = st.queue.map((t) => {
    if (t.id === trackId && !(t.duration > 0)) {
      changed = true;
      return { ...t, duration: rounded };
    }
    return t;
  });
  if (changed) usePlayerStore.setState({ queue });
  const cur = currentOf(usePlayerStore.getState());
  if (cur && cur.id === trackId) {
    usePlayerStore.setState({ duration: rounded });
    syncMediaSessionPosition(usePlayerStore.getState().progress, rounded, true);
    setMediaMetadata(cur);
  }
}

async function resolveMissingTrackDuration(trackId: string, streamCandidates: StreamCandidate[]): Promise<number> {
  for (const c of streamCandidates || []) {
    if (!c?.url) continue;
    const resolved = await resolveStreamSource(c.url);
    if (resolved.duration > 0) {
      applyResolvedDuration(trackId, resolved.duration);
      return Math.round(resolved.duration);
    }
  }
  return 0;
}

function persistNow() {
  // Private Listening leaves no playback trace in browser storage.
  if (isPrivateListening()) return;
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
  if (isPrivateListening()) return;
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
// Spatial / Automix / crossfade helpers
// ---------------------------------------------------------------------------
const clampUnit = (value: number) => Math.max(0, Math.min(1, value));

function attachDeckToGraph(deck: HTMLAudioElement, initialGain: number): boolean {
  if (!audioCtx || !masterGain || deckGains.has(deck)) return deckGains.has(deck);
  try {
    deck.crossOrigin = 'anonymous';
    if (!deck.crossOrigin) deck.setAttribute('crossorigin', 'anonymous');
    const src = audioCtx.createMediaElementSource(deck);
    const gain = audioCtx.createGain();
    gain.gain.value = initialGain;
    src.connect(gain);
    gain.connect(masterGain);
    deckGains.set(deck, gain);
    deck.volume = 1;
    deck.muted = false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Create/resume the AudioContext during the initial user play gesture so it
 * is already running when a later automatic crossfade attaches its decks.
 * No audio element is routed through it here: normal playback stays native.
 */
function ensureAudioContext(): boolean {
  configurePlaybackAudioSession();
  if (audioCtx && masterGain) {
    if (String(audioCtx.state) !== 'running') void audioCtx.resume().catch(() => {});
    return true;
  }
  if (typeof window === 'undefined') return false;
  const audioWindow = window as typeof window & { webkitAudioContext?: typeof AudioContext };
  const Ctor = window.AudioContext || audioWindow.webkitAudioContext;
  if (!Ctor) return false;
  try {
    const ctx = new Ctor();
    const master = ctx.createGain();
    const st = usePlayerStore.getState();
    master.gain.value = st.muted ? 0 : st.volume;
    master.connect(ctx.destination);

    audioCtx = ctx;
    masterGain = master;
    deckGains = new WeakMap<HTMLAudioElement, GainNode>();
    webAudioReady = true;

    const nudgeContext = () => {
      if (!audioCtx || !usePlayerStore.getState().isPlaying) return;
      if (String(audioCtx.state) !== 'running') void audioCtx.resume().catch(() => {});
    };
    try {
      ctx.addEventListener('statechange', nudgeContext);
    } catch {
      /* ignore */
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    return true;
  } catch {
    try {
      void audioCtx?.close();
    } catch {
      /* ignore */
    }
    audioCtx = null;
    masterGain = null;
    deckGains = new WeakMap<HTMLAudioElement, GainNode>();
    webAudioReady = false;
    return false;
  }
}

function ensureAudioGraph() {
  if (!ensureAudioContext() || !audio || !spareAudio) return;
  // CORS mode lets the media elements feed Web Audio gain nodes cleanly.
  // Stream candidates returned by /api/stream all send CORS headers.
  attachDeckToGraph(audio, 1);
  attachDeckToGraph(spareAudio, 0);
}

function setNodeGain(node: GainNode | undefined, value: number) {
  if (!node || !audioCtx) return;
  const now = audioCtx.currentTime;
  try {
    node.gain.cancelScheduledValues(now);
    node.gain.setValueAtTime(value, now);
  } catch {
    node.gain.value = value;
  }
}

function applyVolume() {
  const st = usePlayerStore.getState();
  const vol = clampUnit(st.volume);
  if (webAudioReady && audioCtx && masterGain) {
    const target = st.muted ? 0 : vol;
    try {
      masterGain.gain.setTargetAtTime(target, audioCtx.currentTime, 0.012);
    } catch {
      masterGain.gain.value = target;
    }
    if (crossfade) {
      // Scheduled Web Audio curves own graphed deck gains; native fallback
      // decks (iOS background handoff) still use element volume.
      for (const deck of [audio, spareAudio]) {
        if (deck && deckGains.has(deck)) {
          deck.volume = 1;
          deck.muted = false;
        }
      }
      if (!deckGains.has(crossfade.outgoing)) {
        crossfade.outgoing.muted = st.muted;
        crossfade.outgoing.volume = clampUnit(vol * crossfade.gainOut);
      }
      if (!deckGains.has(crossfade.incoming)) {
        crossfade.incoming.muted = st.muted;
        crossfade.incoming.volume = clampUnit(vol * crossfade.gainIn);
      }
      return;
    }
    const activeNode = audio ? deckGains.get(audio) : undefined;
    if (activeNode && audio) {
      audio.volume = 1;
      audio.muted = false;
      setNodeGain(activeNode, mixGain);
    } else if (audio) {
      audio.muted = st.muted;
      audio.volume = clampUnit(vol * mixGain);
    }
    if (spareAudio && spareAudio !== audio) {
      const spareNode = deckGains.get(spareAudio);
      if (spareNode) {
        spareAudio.volume = 1;
        spareAudio.muted = false;
        setNodeGain(spareNode, 0);
      } else {
        spareAudio.muted = st.muted;
        spareAudio.volume = 0;
      }
    }
    return;
  }
  if (!audio) return;
  audio.muted = st.muted;
  audio.volume = clampUnit(vol * (crossfade ? crossfade.gainOut : mixGain));
  if (crossfade) {
    crossfade.incoming.muted = st.muted;
    crossfade.incoming.volume = clampUnit(vol * crossfade.gainIn);
  } else if (spareAudio && spareAudio !== audio) {
    spareAudio.muted = st.muted;
    spareAudio.volume = 0;
  }
}

function equalPowerAt(progress: number) {
  const p = clampUnit(progress);
  // Smoothstep timing removes any abrupt slope at the start/end of the fade.
  const eased = p * p * (3 - 2 * p);
  const angle = (eased * Math.PI) / 2;
  return { out: Math.cos(angle), in: Math.sin(angle) };
}

function scheduleCrossfadeCurves(xf: CrossfadeState, fromP: number, durationMs: number) {
  if (!webAudioReady || !audioCtx) return;
  const outNode = deckGains.get(xf.outgoing);
  const inNode = deckGains.get(xf.incoming);
  if (!outNode || !inNode) return;
  const now = audioCtx.currentTime;
  const seconds = Math.max(0.04, durationMs / 1000);
  const steps = 64;
  const outCurve = new Float32Array(steps);
  const inCurve = new Float32Array(steps);
  for (let i = 0; i < steps; i++) {
    const p = fromP + (1 - fromP) * (i / (steps - 1));
    const g = equalPowerAt(p);
    outCurve[i] = g.out;
    inCurve[i] = g.in;
  }
  for (const [node, curve] of [[outNode, outCurve], [inNode, inCurve]] as const) {
    try {
      node.gain.cancelScheduledValues(now);
      node.gain.setValueAtTime(curve[0], now);
      node.gain.setValueCurveAtTime(curve, now, seconds);
    } catch {
      try {
        node.gain.cancelScheduledValues(now);
        node.gain.setValueAtTime(curve[0], now);
        node.gain.linearRampToValueAtTime(curve[steps - 1], now + seconds);
      } catch {
        /* ignore */
      }
    }
  }
}

function cancelFade() {
  if (fadeRaf) {
    cancelAnimationFrame(fadeRaf);
    fadeRaf = 0;
  }
  if (fadeTimer !== undefined) {
    window.clearTimeout(fadeTimer);
    fadeTimer = undefined;
  }
  pendingFadeFinish = null;
}

function fadeMixTo(target: number, ms: number, onDone?: () => void) {
  cancelFade();
  const from = mixGain;
  const start = performance.now();
  const safeMs = Math.max(60, ms);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    pendingFadeFinish = null;
    if (fadeRaf) {
      cancelAnimationFrame(fadeRaf);
      fadeRaf = 0;
    }
    if (fadeTimer !== undefined) {
      window.clearTimeout(fadeTimer);
      fadeTimer = undefined;
    }
    mixGain = target;
    applyVolume();
    onDone?.();
  };
  pendingFadeFinish = finish;
  // rAF is paused in background tabs; never leave background playback stuck
  // at zero gain (or a sleep-timer pause unfired).
  if (typeof document !== 'undefined' && document.hidden) {
    finish();
    return;
  }
  const step = (now: number) => {
    if (done) return;
    const p = Math.min(1, (now - start) / safeMs);
    mixGain = from + (target - from) * p;
    applyVolume();
    if (p < 1) {
      fadeRaf = requestAnimationFrame(step);
    } else {
      fadeRaf = 0;
      finish();
    }
  };
  fadeRaf = requestAnimationFrame(step);
  fadeTimer = window.setTimeout(finish, safeMs + 180);
}

function hardStopDeck(el: HTMLAudioElement | null) {
  if (!el) return;
  try {
    el.pause();
    el.removeAttribute('src');
    el.load();
  } catch {
    /* ignore */
  }
  if (!webAudioReady || !deckGains.has(el)) el.volume = 0;
}



function resetPreloadState() {
  preloadDeckToken = -1;
  preloadDeckTrackId = '';
  preloadDeckUrl = '';
  preloadDeckIndex = -1;
}

function invalidatePreload() {
  resetPreloadState();
  if (spareAudio && !crossfade && !crossfadePreparing) hardStopDeck(spareAudio);
}

function clearCrossfadeFinishTimer(xf: CrossfadeState) {
  if (xf.finishTimer) {
    window.clearTimeout(xf.finishTimer);
    xf.finishTimer = 0;
  }
}

function scheduleCrossfadeFinishTimer(xf: CrossfadeState) {
  clearCrossfadeFinishTimer(xf);
  const now = performance.now();
  const elapsed = Math.max(0, (xf.pausedAt || now) - xf.startedAt);
  const remaining = Math.max(30, xf.durationMs - elapsed + 60);
  xf.finishTimer = window.setTimeout(() => {
    xf.finishTimer = 0;
    if (crossfade === xf && !xf.pausedAt) finishCrossfade();
  }, remaining);
}

function tickCrossfade() {
  const xf = crossfade;
  if (!xf) return;
  if (xf.pausedAt) {
    xf.raf = 0;
    return;
  }
  const now = performance.now();
  const p = clampUnit((now - xf.startedAt) / xf.durationMs);
  const g = equalPowerAt(p);
  xf.gainOut = g.out;
  xf.gainIn = g.in;
  if (!webAudioReady || !deckGains.has(xf.outgoing) || !deckGains.has(xf.incoming)) applyVolume();
  if (p >= 1) {
    finishCrossfade();
    return;
  }
  xf.raf = requestAnimationFrame(tickCrossfade);
}

function finishCrossfade() {
  const xf = crossfade;
  if (!xf) return;
  crossfade = null;
  crossfadePrepSeq++;
  crossfadePreparing = null;
  if (xf.raf) cancelAnimationFrame(xf.raf);
  clearCrossfadeFinishTimer(xf);
  xf.incoming.removeEventListener('error', xf.onIncomingError);
  xf.incoming.removeEventListener('ended', xf.onIncomingEnded);

  const outgoing = xf.outgoing;
  const incoming = xf.incoming;
  const nextTrack = usePlayerStore.getState().queue[xf.nextIndex] || null;
  const activeTime = Math.max(0, Number.isFinite(incoming.currentTime) ? incoming.currentTime : 0);

  // Two fixed persistent decks: the incoming deck becomes the active one and
  // the outgoing deck stays attached to the graph for preloading the next track.
  audio = incoming;
  spareAudio = outgoing;
  hardStopDeck(outgoing);
  if (webAudioReady && audioCtx) {
    setNodeGain(deckGains.get(outgoing), 0);
    setNodeGain(deckGains.get(incoming), 1);
  }
  mixGain = 1;
  fadingOut = false;
  pendingFadeIn = false;
  cancelFade();
  resetPreloadState();

  loadToken += 1;
  candidates = xf.candidates;
  candidateIndex = xf.candidateIndex;
  forcedRetry = false;
  pendingResume = 0;
  hasPlayedCurrent = true;
  consecutiveFailures = 0;
  mediaDurationInflated = false;
  endHandledForLoad = false;
  lastDurationWatchTime = 0;
  lastDurationWatchAdvanceAt = performance.now();
  currentMediaArt = '';
  switching = false;
  pendingSeek = null;
  crossfadeFailedForLoad = -1;
  plannedNext = null;

  const duration = nextTrack
    ? nextTrack.duration > 0
      ? nextTrack.duration
      : Number.isFinite(incoming.duration) && incoming.duration > 0
        ? incoming.duration
        : 0
    : 0;
  suppressAutoBestPartForTrackId = null;
  usePlayerStore.setState({
    index: xf.nextIndex,
    isPlaying: true,
    isLoading: false,
    isBuffering: false,
    isCrossfading: false,
    error: null,
    progress: Math.max(0, activeTime),
    duration,
    playRange: xf.nextPlayRange,
  });
  if (nextTrack) {
    // Set position/duration before the metadata or playback-state change so
    // iOS computes the new Now Playing session with the metadata duration.
    syncMediaSessionPosition(activeTime, duration, true);
    setMediaMetadata(nextTrack);
  }
  syncMediaSessionState(true);
  syncMediaSessionPosition(activeTime, duration, true);
  applyVolume();
  persistNow();
  if (nextTrack) {
    if (!(nextTrack.duration > 0)) void resolveMissingTrackDuration(nextTrack.id, xf.candidates);
    afterTrackStarted();
  }
}

function cancelCrossfade() {
  crossfadePrepSeq++;
  const prep = crossfadePreparing;
  crossfadePreparing = null;
  const xf = crossfade;
  crossfade = null;
  if (!xf && !prep) return;
  if (xf) {
    if (xf.raf) cancelAnimationFrame(xf.raf);
    clearCrossfadeFinishTimer(xf);
    xf.incoming.removeEventListener('error', xf.onIncomingError);
    xf.incoming.removeEventListener('ended', xf.onIncomingEnded);
    hardStopDeck(xf.incoming);
  } else if (prep) {
    hardStopDeck(prep.incoming);
  }
  resetPreloadState();
  mixGain = 1;
  fadingOut = false;
  if (usePlayerStore.getState().isCrossfading) usePlayerStore.setState({ isCrossfading: false });
  applyVolume();
}

function abortCrossfadeToOutgoing() {
  const xf = crossfade;
  if (!xf) return;
  crossfade = null;
  if (xf.raf) cancelAnimationFrame(xf.raf);
  clearCrossfadeFinishTimer(xf);
  xf.incoming.removeEventListener('error', xf.onIncomingError);
  xf.incoming.removeEventListener('ended', xf.onIncomingEnded);
  hardStopDeck(xf.incoming);
  resetPreloadState();
  crossfadeFailedForLoad = loadToken;
  mixGain = 1;
  fadingOut = false;
  usePlayerStore.setState({ isCrossfading: false });
  applyVolume();
}

function failCrossfadePrep(seq: number) {
  if (crossfadePreparing?.seq !== seq) return;
  crossfadePreparing = null;
  crossfadeFailedForLoad = loadToken;
  if (spareAudio) hardStopDeck(spareAudio);
  resetPreloadState();
  applyVolume();
}

function resetMix() {
  cancelCrossfade();
  invalidatePreload();
  cancelFade();
  fadingOut = false;
  pendingFadeIn = false;
  mixGain = 1;
  applyVolume();
}

/** Queue edits invalidate any planned/preloaded or in-flight next-track handoff. */
function stabilizePlaybackForQueueChange() {
  plannedNext = null;
  if (crossfade || crossfadePreparing) cancelCrossfade();
  invalidatePreload();
}

function autoRangeForTrack(track: Track | null): BestPartPlayRange | null {
  if (!track || !track.id) return null;
  const auto = getAutoBestPart(track.id);
  return auto ? { trackId: track.id, start: auto.start, end: auto.end } : null;
}

/**
 * Apply an auto Best Part when playback (re)starts fresh for the current song.
 * Returns the clip start offset, or null when normal full-song start applies.
 */
function maybeAutoStartCurrent(): number | null {
  const st = usePlayerStore.getState();
  const cur = currentOf(st);
  if (!cur || st.playRange) return null;
  if (suppressAutoBestPartForTrackId === cur.id) return null;
  const range = autoRangeForTrack(cur);
  if (!range) return null;
  usePlayerStore.setState({ playRange: range });
  return range.start;
}

function afterTrackStarted() {
  const now = usePlayerStore.getState();
  const cur = currentOf(now);
  if (cur && !isPrivateListening()) useLibraryStore.getState().addRecent(cur);
  // A Best Part is a bounded clip: don't pull in endless autoplay tracks while
  // it is playing (a standalone Best Part should simply stop at its end).
  const rangeActive = !!(now.playRange && cur && now.playRange.trackId === cur.id);
  prefetchNext();
  if (rangeActive) return;
  ensureAutoplayInternal();
  if (now.autoplay && now.queue.length > 1 && now.index >= now.queue.length - 2 && !autoInflight) {
    const last = now.queue[now.queue.length - 1];
    if (last?.id) void appendRadio(last.id);
  }
}

function resolveNextIndex(st: PlayerState): number | null {
  if (!st.queue.length) return null;
  const cur = currentOf(st);
  const fromId = cur?.id || '';
  if (
    plannedNext &&
    plannedNext.fromIndex === st.index &&
    plannedNext.fromId === fromId &&
    st.queue[plannedNext.index]?.id === plannedNext.trackId
  ) {
    return plannedNext.index;
  }
  let ni: number | null = null;
  const len = st.queue.length;
  if (st.repeat === 'one') {
    ni = st.index;
  } else if (st.shuffle && len > 1) {
    let guard = 0;
    do {
      ni = Math.floor(Math.random() * len);
      guard++;
    } while (ni === st.index && guard < 20);
    if (ni === st.index) ni = (st.index + 1) % len;
  } else if (st.index + 1 < len) {
    ni = st.index + 1;
  } else if (st.repeat === 'all') {
    ni = 0;
  }
  if (ni == null) {
    plannedNext = null;
    return null;
  }
  const track = st.queue[ni];
  if (!track) {
    plannedNext = null;
    return null;
  }
  plannedNext = { fromIndex: st.index, fromId, index: ni, trackId: track.id };
  return ni;
}

function crossfadeDurationMs(nextTrack: Track | null): number {
  const configured = configuredCrossfadeMs();
  if (!(configured > 0)) return 0;
  if (!nextTrack || !(nextTrack.duration > 0)) return configured;
  // Never overlap longer than ~45% of a very short incoming track.
  return Math.max(400, Math.min(configured, nextTrack.duration * 1000 * 0.45));
}

/** Fade length for the outgoing deck, also keeping a short Best Part intact. */
function outgoingCrossfadeMs(
  nextTrack: Track | null,
  range: BestPartPlayRange | null,
  fullTrackDuration: number,
  selfBlend = false,
): number {
  const base = crossfadeDurationMs(nextTrack);
  if (!(base > 0)) return 0;
  if (!range) return base;
  const bounds = playRangeBounds(range, fullTrackDuration);
  const clipMs = bounds ? bounds.duration * 1000 : 0;
  if (!(clipMs > 0)) return base;
  // A repeating Best Part blends into its own restart: keep the fade to a
  // quarter of the clip so the restarted clip still gets a clear full pass
  // before the next loop's fade window opens.
  return Math.max(300, Math.min(base, clipMs * (selfBlend ? 0.25 : 0.45)));
}

function durationForDeck(el: HTMLAudioElement | null, st: PlayerState): number {
  const cur = currentOf(st);
  const raw = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
  if (mediaDurationInflated) return cur?.duration || st.duration || raw || 0;
  return raw || st.duration || cur?.duration || 0;
}

async function preloadNextDeck(index: number, track: Track) {
  const token = loadToken;
  if (!spareAudio || spareAudio === audio || crossfade || crossfadePreparing) return;
  if (preloadDeckToken === token && preloadDeckTrackId === track.id && preloadDeckIndex === index) return;
  preloadDeckToken = token;
  preloadDeckTrackId = track.id;
  preloadDeckIndex = index;
  preloadDeckUrl = '';

  let cands: StreamCandidate[] = [];
  const offlineUrl = getOfflineBlobUrl(track.id);
  if (offlineUrl) {
    cands = [{ url: offlineUrl, type: 'offline', itag: '140', mime: 'audio/mp4' }];
  } else {
    try {
      const info = await resolveStream(track.id);
      cands = info.candidates || [];
    } catch {
      return;
    }
  }
  let directFirst = '';
  if (cands[0]?.url) {
    const resolved = await resolveStreamSource(cands[0].url);
    directFirst = resolved.url || cands[0].url;
    if (!(track.duration > 0)) {
      if (resolved.duration > 0) applyResolvedDuration(track.id, resolved.duration);
      else void resolveMissingTrackDuration(track.id, cands.slice(1));
    }
  }
  if (
    token !== loadToken ||
    preloadDeckToken !== token ||
    preloadDeckTrackId !== track.id ||
    preloadDeckIndex !== index ||
    crossfade ||
    crossfadePreparing
  ) {
    return;
  }
  const st = usePlayerStore.getState();
  if (!st.spatialMix || st.queue[index]?.id !== track.id) return;
  const url = directFirst || cands[0]?.url;
  if (!url) return;
  try {
    if (spareAudio.getAttribute('src') !== url) {
      spareAudio.src = url;
      spareAudio.load();
    }
    if (webAudioReady) {
      spareAudio.volume = 1;
      spareAudio.muted = false;
      setNodeGain(deckGains.get(spareAudio), 0);
    } else {
      spareAudio.volume = 0;
      spareAudio.muted = st.muted;
    }
    preloadDeckUrl = url;
  } catch {
    /* best effort */
  }
}

function startIncomingCandidate(deck: HTMLAudioElement, url: string, startAt = 0): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;
    let onMeta: (() => void) | null = null;
    const onErr = () => finish(false);
    const cleanup = () => {
      deck.removeEventListener('error', onErr);
      if (onMeta) deck.removeEventListener('loadedmetadata', onMeta);
      window.clearTimeout(timer);
    };
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(ok);
    };
    const beginPlayback = () => {
      if (settled) return;
      try {
        try {
          if (startAt > 0.05) deck.currentTime = startAt;
          else if (deck.currentTime > 0.05) deck.currentTime = 0;
        } catch {
          /* ignore */
        }
        const p = deck.play();
        if (p && typeof p.then === 'function') {
          p.then(() => finish(true)).catch(() => finish(false));
        } else {
          finish(true);
        }
      } catch {
        finish(false);
      }
    };
    deck.addEventListener('error', onErr);
    timer = window.setTimeout(() => finish(false), 15_000);
    try {
      if (deck.getAttribute('src') !== url) {
        deck.src = url;
        deck.load();
      }
      if (webAudioReady) {
        deck.volume = 1;
        deck.muted = false;
        setNodeGain(deckGains.get(deck), 0);
      } else {
        deck.volume = 0;
        deck.muted = usePlayerStore.getState().muted;
      }
      // A Best Part self-blend must enter at the clip's start, not the song
      // intro. Wait for metadata if needed so the seek lands before playback.
      if (startAt > 0.05 && deck.readyState < 1) {
        onMeta = () => {
          onMeta = null;
          beginPlayback();
        };
        deck.addEventListener('loadedmetadata', onMeta, { once: true });
      } else {
        beginPlayback();
      }
    } catch {
      finish(false);
    }
  });
}

async function beginCrossfade(nextIndex: number) {
  const st0 = usePlayerStore.getState();
  if (!audio || !spareAudio || crossfade || crossfadePreparing) return;
  if (!st0.spatialMix || !st0.isPlaying) return;
  const nextTrack = st0.queue[nextIndex];
  if (!nextTrack) return;
  // Repeat-one needs to blend a track (or an active Best Part clip) into its
  // own restart using the second deck. Best Part restarts inside the trim, so
  // the incoming deck must start at the clip's original-track start offset.
  const selfBlendRange =
    nextIndex === st0.index ? activePlayRange(st0.playRange, currentOf(st0)?.id) : null;
  // A next song with an auto Best Part enters at its clip start so the blend
  // lands inside the Best Part (and keeps the trim range when it takes over).
  const nextClipRange = nextIndex === st0.index ? selfBlendRange : autoRangeForTrack(nextTrack);
  const incomingStartAt = nextClipRange
    ? playRangeBounds(nextClipRange, nextTrack.duration || 0)?.start || 0
    : 0;
  const outgoing = audio;
  const incoming = spareAudio;
  // Normal playback stays on native audio; Web Audio is only engaged for the
  // foreground blend (both decks need to be graph sources to fade smoothly).
  ensureAudioGraph();
  if (webAudioReady) {
    attachDeckToGraph(outgoing, 1);
    attachDeckToGraph(incoming, 0);
  }
  const token = loadToken;
  const seq = ++crossfadePrepSeq;
  crossfadePreparing = { seq, incoming };
  crossfadeAttemptedToken = token;

  let cands: StreamCandidate[] = [];
  const offlineUrl = getOfflineBlobUrl(nextTrack.id);
  try {
    if (offlineUrl) {
      cands = [{ url: offlineUrl, type: 'offline', itag: '140', mime: 'audio/mp4' }];
    } else {
      const info = await resolveStream(nextTrack.id);
      cands = info.candidates || [];
    }
  } catch {
    cands = [];
  }
  const stillValid = () =>
    seq === crossfadePrepSeq &&
    token === loadToken &&
    audio === outgoing &&
    usePlayerStore.getState().spatialMix &&
    !crossfade &&
    crossfadePreparing?.seq === seq;

  if (!stillValid()) {
    if (crossfadePreparing?.seq === seq) crossfadePreparing = null;
    return;
  }
  if (!cands.length) {
    failCrossfadePrep(seq);
    return;
  }

  let chosen = -1;
  for (let ci = 0; ci < cands.length; ci++) {
    const c = cands[ci];
    if (!c?.url) continue;
    if (!stillValid()) return;
    const resolved = await resolveStreamSource(c.url);
    if (!stillValid()) return;
    if (!(nextTrack.duration > 0) && resolved.duration > 0) applyResolvedDuration(nextTrack.id, resolved.duration);
    const ok = await startIncomingCandidate(incoming, resolved.url || c.url, incomingStartAt);
    if (!ok) continue;
    if (!stillValid()) {
      hardStopDeck(incoming);
      return;
    }
    chosen = ci;
    break;
  }
  if (chosen < 0) {
    failCrossfadePrep(seq);
    return;
  }
  crossfadePreparing = null;

  const stNow = usePlayerStore.getState();
  const fullDur = durationForDeck(outgoing, stNow);
  const activeRangeNow = activePlayRange(stNow.playRange, currentOf(stNow)?.id);
  const boundsNow = playRangeBounds(activeRangeNow, fullDur);
  const selfBlendNow = nextIndex === stNow.index && !!activeRangeNow;
  const nextPlayRange =
    selfBlendNow && activeRangeNow
      ? activeRangeNow
      : nextIndex !== stNow.index
        ? autoRangeForTrack(nextTrack)
        : null;
  // Best Part playback blends from its trim end, not from the end of the full song.
  const outgoingEnd = boundsNow ? boundsNow.end : fullDur;
  const remaining = Math.max(0, outgoingEnd - (outgoing.currentTime || 0));
  if (remaining <= 0.08) {
    hardStopDeck(incoming);
    resetPreloadState();
    applyVolume();
    return;
  }
  const targetMs = outgoingCrossfadeMs(nextTrack, activeRangeNow, fullDur, selfBlendNow);
  const fadeMs = Math.max(250, Math.min(targetMs + 350, remaining * 1000));
  resetPreloadState();
  const onIncomingError = () => {
    if (crossfade && crossfade.incoming === incoming) abortCrossfadeToOutgoing();
  };
  // If the incoming track reaches its end while the blend is still waiting
  // (e.g. heavily throttled background timer), still advance cleanly.
  const onIncomingEnded = () => {
    if (!crossfade || crossfade.incoming !== incoming) return;
    finishCrossfade();
    if (audio?.ended) handleEnded(false);
  };
  incoming.addEventListener('error', onIncomingError);
  incoming.addEventListener('ended', onIncomingEnded);
  crossfade = {
    outgoing,
    incoming,
    nextIndex,
    nextPlayRange,
    candidates: cands,
    candidateIndex: chosen,
    startedAt: performance.now(),
    durationMs: fadeMs,
    pausedAt: 0,
    pausedP: 0,
    gainOut: 1,
    gainIn: 0,
    raf: 0,
    finishTimer: 0,
    token,
    onIncomingError,
    onIncomingEnded,
  };
  usePlayerStore.setState({ isCrossfading: true });
  if (webAudioReady) scheduleCrossfadeCurves(crossfade, 0, fadeMs);
  else applyVolume();
  crossfade.raf = requestAnimationFrame(tickCrossfade);
  scheduleCrossfadeFinishTimer(crossfade);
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
  usePlayerStore.setState({ isPlaying: false, progress: 0, isBuffering: false, isCrossfading: false, playRange: null });
  syncMediaSessionState(false);
  persistNow();
}

function failPlayback(token: number) {
  if (token !== loadToken) return;
  const st = usePlayerStore.getState();
  usePlayerStore.setState({
    isLoading: false,
    isBuffering: false,
    isPlaying: false,
    isCrossfading: false,
    error:
      useOfflineStore.getState().online === false || (typeof navigator !== 'undefined' && navigator.onLine === false)
        ? 'You’re offline — only downloaded music can be played.'
        : 'Unable to play this track right now.',
  });
  syncMediaSessionState(false);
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
  ensureAudioGraph();
  cancelCrossfade();
  invalidatePreload();
  plannedNext = null;
  crossfadeFailedForLoad = -1;
  crossfadeAttemptedToken = -1;
  const st = usePlayerStore.getState();
  const track = currentOf(st);
  const playRange = st.playRange && track && st.playRange.trackId === track.id ? st.playRange : null;
  if (st.playRange && !playRange) usePlayerStore.setState({ playRange: null });
  const token = ++loadToken;
  candidates = [];
  candidateIndex = 0;
  forcedRetry = false;
  hasPlayedCurrent = false;
  mediaDurationInflated = false;
  endHandledForLoad = false;
  lastDurationWatchTime = 0;
  lastDurationWatchAdvanceAt = 0;
  pendingSeek = null;
  pendingResume = Math.max(0, resumeAt);
  if (playRange) {
    // "Play the Best Part": start at the section start and never load past it.
    const lo = Math.max(0, playRange.start);
    const hi = Math.max(lo, playRange.end - 0.15);
    if (pendingResume <= 0.01) pendingResume = lo;
    pendingResume = Math.min(Math.max(pendingResume, lo), hi);
  }
  if (track?.duration && pendingResume > track.duration) {
    pendingResume = Math.max(0, track.duration - 0.35);
  }
  currentMediaArt = '';
  if (!pendingFadeIn) {
    cancelFade();
    fadingOut = false;
    mixGain = 1;
  }

  if (!track || !audio) {
    usePlayerStore.setState({ isPlaying: false, isLoading: false, isCrossfading: false });
    return;
  }

  // Prime position state before metadata/play so iOS never briefly (or
  // persistently) advertises the media element's doubled duration.
  syncMediaSessionPosition(pendingResume, track.duration > 0 ? track.duration : undefined, true);
  setMediaMetadata(track);
  usePlayerStore.setState({
    isLoading: true,
    isBuffering: false,
    isPlaying: false,
    isCrossfading: false,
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
    if (candidates[0]?.url) {
      const resolved = await resolveStreamSource(candidates[0].url);
      if (token !== loadToken) return;
      if (resolved.url) candidates[0] = { ...candidates[0], url: resolved.url };
      if (!(track.duration > 0)) {
        if (resolved.duration > 0) applyResolvedDuration(track.id, resolved.duration);
        else await resolveMissingTrackDuration(track.id, candidates.slice(1));
        if (token !== loadToken) return;
      }
    } else if (!(track.duration > 0)) {
      await resolveMissingTrackDuration(track.id, candidates);
      if (token !== loadToken) return;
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
  pendingSeek = null;
  switching = true;
  plannedNext = null;
  resetMix();
  hardStopDeck(audio);
  hardStopDeck(spareAudio);
  usePlayerStore.setState({ isCrossfading: false });
  syncMediaSessionState(false);
  window.setTimeout(() => {
    switching = false;
  }, 30);
}

function handleEnded(forced = false) {
  // An active equal-power crossfade already owns the transition; the outgoing
  // deck ending is expected and must not advance the queue a second time.
  if (crossfade) return;
  if (crossfadePreparing) cancelCrossfade();
  if (endHandledForLoad) return;
  pendingSeek = null;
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
    const cur = currentOf(st);
    const activeRange = st.playRange && cur && st.playRange.trackId === cur.id ? st.playRange : null;
    let restartAt = 0;
    if (activeRange) {
      restartAt = Math.max(0, activeRange.start);
      if (cur && cur.duration > 0) restartAt = Math.min(restartAt, Math.max(0, cur.duration - 0.35));
    }
    try {
      audio.currentTime = restartAt;
    } catch {
      /* ignore */
    }
    if (activeRange) usePlayerStore.setState({ progress: restartAt });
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

function wireDeck(el: HTMLAudioElement) {
  el.addEventListener('loadedmetadata', () => {
    if (el !== audio) return;
    const chosen = applyMediaDuration();
    if (pendingResume > 0) {
      const dur = chosen || pendingResume + 1;
      try {
        el.currentTime = Math.min(pendingResume, Math.max(0, dur - 0.35));
      } catch {
        /* ignore */
      }
      pendingResume = 0;
    }
  });
  el.addEventListener('durationchange', () => {
    if (el !== audio) return;
    applyMediaDuration();
  });
  el.addEventListener('timeupdate', () => {
    if (el !== audio) return;
    if (switching) return;
    const s = usePlayerStore.getState();
    const cur = currentOf(s);
    if (!cur) return;
    if (!mediaDurationInflated && isInflatedMediaDuration(cur.duration, el.duration)) {
      mediaDurationInflated = true;
      if (cur.duration > 0) usePlayerStore.setState({ duration: cur.duration });
    }
    const rawDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    const dur = mediaDurationInflated
      ? cur.duration > 0
        ? cur.duration
        : s.duration || 0
      : rawDur || s.duration || cur.duration || 0;
    if (pendingSeek && pendingSeek.token === loadToken) {
      const target = dur > 0 ? Math.min(pendingSeek.target, dur) : pendingSeek.target;
      if (Math.abs(el.currentTime - target) <= 0.8 || performance.now() - pendingSeek.at > 5000) {
        pendingSeek = null;
      } else {
        // Keep the scrubbed position stable until the media element catches
        // up instead of snapping back to the old timeupdate for 1–2 seconds.
        usePlayerStore.setState({ progress: target });
        syncMediaSessionPosition(target, dur);
        return;
      }
    }
    const time = dur > 0 ? Math.min(el.currentTime, dur) : el.currentTime;
    const activeRange = activePlayRange(s.playRange, cur.id);
    const bounds = activeRange ? playRangeBounds(activeRange, dur) : null;
    if (bounds && s.isPlaying) {
      const nearTrackEnd = dur > 0 && bounds.end >= dur - 0.15;
      // "Play the Best Part": finish the track at the section end instead of
      // playing the rest of the song. (When the section ends at the natural
      // track end we let the normal `ended` event advance the queue.)
      if (el.currentTime >= bounds.end - 0.05 && !nearTrackEnd) {
        if (crossfade) {
          // The outgoing Best Part reached its trim while a blend to the next
          // track was already underway: let the incoming deck take over now.
          finishCrossfade();
          return;
        }
        const stopAt = Math.max(0, bounds.end);
        usePlayerStore.setState({ progress: stopAt });
        syncMediaSessionPosition(stopAt, dur, true);
        handleEnded(true);
        return;
      }
    }
    usePlayerStore.setState({ progress: time });
    schedulePersist();
    syncMediaSessionPosition(time, dur);

    // Some iOS builds keep the native media element "playing" in the phantom
    // second half (or stall at the real end). End the track at metadata duration.
    if (mediaDurationInflated && cur.duration > 0 && el.currentTime >= cur.duration) {
      handleEnded(true);
      return;
    }
    // Best Part playback treats its trim end as the end of the song for
    // preloading and crossfading too.
    const remaining = bounds ? bounds.end - el.currentTime : dur - el.currentTime;

    // True overlapping crossfade: pre-warm the next track early, then overlay
    // and equal-power blend both decks during the final seconds of this track
    // (or of the active Best Part clip).
    if (
      s.spatialMix &&
      s.isPlaying &&
      remaining > 0.12 &&
      !crossfade &&
      !crossfadePreparing &&
      crossfadeFailedForLoad !== loadToken
    ) {
      const ni = resolveNextIndex(s);
      // A repeating song — or a repeating Best Part clip — can crossfade into
      // its own restart via the two fixed decks (repeat-one / single-item
      // repeat-all); Best Part keeps its trim range across that blend.
      if (ni != null) {
        const nxt = s.queue[ni];
        if (nxt) {
          const selfBlend = ni === s.index && !!activeRange;
          const xfSec = outgoingCrossfadeMs(nxt, activeRange, dur, selfBlend) / 1000;
          if (xfSec > 0 && remaining <= xfSec + CROSSFADE_TRIGGER_LEAD && remaining > 0.22) {
            if (crossfadeAttemptedToken !== loadToken) void beginCrossfade(ni);
          } else if (
            xfSec > 0 &&
            remaining <= PRELOAD_LEAD_SECONDS &&
            remaining > xfSec + CROSSFADE_TRIGGER_LEAD
          ) {
            void preloadNextDeck(ni, nxt);
          }
        }
      }
    }
  });
  el.addEventListener('playing', () => {
    if (el !== audio) return;
    // Do not ignore this while `switching` is true: locally cached blob URLs can
    // start playing within the 30ms switch window, and dropping this event would
    // leave the UI stuck on the loading spinner even though audio is advancing.
    if (!el.getAttribute('src')) return;
    hasPlayedCurrent = true;
    consecutiveFailures = 0;
    usePlayerStore.setState({ isPlaying: true, isLoading: false, isBuffering: false, error: null });
    registerMediaSessionHandlers();
    syncMediaSessionPosition(el.currentTime, undefined, true);
    syncMediaSessionState(true);
    // Fallback gentle fade-in when a track starts after the previous one ended
    // without a crossfade (e.g. very short track or blocked second deck).
    if (!crossfade) {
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
    }
    afterTrackStarted();
  });
  el.addEventListener('waiting', () => {
    if (el !== audio) return;
    if (usePlayerStore.getState().isPlaying) usePlayerStore.setState({ isBuffering: true });
  });
  el.addEventListener('canplay', () => {
    if (el !== audio) return;
    if (usePlayerStore.getState().isBuffering) usePlayerStore.setState({ isBuffering: false });
  });
  el.addEventListener('pause', () => {
    if (el !== audio) return;
    if (switching || el.ended) return;
    if (usePlayerStore.getState().isPlaying) usePlayerStore.setState({ isPlaying: false });
    syncMediaSessionPosition(el.currentTime, undefined, true);
    syncMediaSessionState(false);
    schedulePersist();
  });
  el.addEventListener('seeked', () => {
    if (el !== audio) return;
    pendingSeek = null;
    const s = usePlayerStore.getState();
    const dur = durationForDeck(el, s);
    const time = dur > 0 ? Math.min(el.currentTime, dur) : el.currentTime;
    usePlayerStore.setState({ progress: time });
    syncMediaSessionPosition(time, dur, true);
    schedulePersist();
  });
  el.addEventListener('ended', () => {
    if (el !== audio) return;
    handleEnded(false);
  });
  el.addEventListener('error', () => {
    if (el !== audio) return;
    if (switching) return;
    if (!el.getAttribute('src')) return;
    if (crossfade) {
      finishCrossfade();
      return;
    }
    advanceCandidate(loadToken);
  });
}
if (audioDeckA) wireDeck(audioDeckA);
if (audioDeckB) wireDeck(audioDeckB);

function resumeWebAudioIfNeeded() {
  const ctx = audioCtx;
  if (!ctx || !usePlayerStore.getState().isPlaying) return;
  if (String(ctx.state) !== 'running') void ctx.resume().catch(() => {});
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      // Finish any rAF-driven fallback fade immediately so background audio
      // never stays at zero gain. Crossfades keep running on the audio thread.
      if (pendingFadeFinish) pendingFadeFinish();
      resumeWebAudioIfNeeded();
      return;
    }
    resumeWebAudioIfNeeded();
    if (crossfade && !crossfade.raf && !crossfade.pausedAt) {
      crossfade.raf = requestAnimationFrame(tickCrossfade);
      scheduleCrossfadeFinishTimer(crossfade);
    }
  });
}

// Watch for the iOS inflated-duration stall at the real end of the track,
// where playback freezes at metadata duration and the native `ended` event
// never arrives.
if (audio) {
  window.setInterval(() => {
    if (!audio || crossfade || audio.paused || !mediaDurationInflated || endHandledForLoad) return;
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
function registerMediaSessionHandlers() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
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
  // Do not register seekbackward/seekforward: iOS replaces previous/next with
  // 10-second skip buttons when those handlers exist. seekto keeps scrubbing.
  safe('seekto', (d) => {
    if (typeof d.seekTime !== 'number') return;
    const st = usePlayerStore.getState();
    const cur = currentOf(st);
    const range = activePlayRange(st.playRange, cur?.id);
    if (range) {
      const fullDur = cur?.duration || st.duration || 0;
      const bounds = playRangeBounds(range, fullDur);
      const target = (bounds?.start || 0) + Math.max(0, Math.min(bounds?.duration || 0, d.seekTime));
      st.seek(target, { keepRange: true, exact: true });
      return;
    }
    st.seek(d.seekTime);
  });
}
registerMediaSessionHandlers();

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------
export const usePlayerStore = create<PlayerState>((set, get) => ({
  ...initial,
  duration: currentOf(initial)?.duration || 0,
  isPlaying: false,
  isLoading: false,
  isBuffering: false,
  isCrossfading: false,
  error: null,
  autoLoading: false,
  sleepMode: 'off',
  sleepEndsAt: 0,
  sleepRemaining: 0,
  sleepMinutes: 0,
  playRange: null,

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
    suppressAutoBestPartForTrackId = null;
    const firstAuto = autoRangeForTrack(queue[start]);
    set({ queue, index: start, autoStart: -1, playRange: firstAuto, context: context || { type: 'queue', name: 'Queue' }, error: null });
    persistNow();
    void loadAndPlay(firstAuto ? firstAuto.start : 0);
    ensureAutoplayInternal();
  },

  playShuffled: (tracks, context) => {
    const list = (tracks || []).filter((t) => t && t.id);
    if (!list.length) return;
    const queue = shuffleArray(list).map((t) => ({ ...t }));
    resetMix();
    suppressAutoBestPartForTrackId = null;
    const firstAuto = autoRangeForTrack(queue[0]);
    set({ queue, index: 0, autoStart: -1, shuffle: true, playRange: firstAuto, context: context || { type: 'queue', name: 'Queue' }, error: null });
    persistNow();
    void loadAndPlay(firstAuto ? firstAuto.start : 0);
    ensureAutoplayInternal();
  },

  playTrack: (track, context) => {
    if (!track || !track.id) return;
    get().playQueue([track], 0, context || { type: 'single', name: 'Single' });
  },

  playBestPart: (track, opts) => {
    if (!track || !track.id) return;
    const start = Number(opts?.start);
    const end = Number(opts?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return;
    const from = Math.max(0, Math.round(start * 1000) / 1000);
    const to = Math.round(end * 1000) / 1000;
    if (!(to > from + 0.05)) return;
    // Optional starting position inside the clip (used by playhead scrubbing).
    const requestedFrom = Number(opts?.from);
    const startAt = Number.isFinite(requestedFrom)
      ? Math.min(Math.max(requestedFrom, from), to - 0.05)
      : from;
    const range = { trackId: track.id, start: from, end: to };
    const context = opts?.context || { type: 'single' as const, name: 'Best Part' };
    suppressAutoBestPartForTrackId = null;
    // Count user-initiated Best Part plays for the same saved clip. After 3
    // plays normal playback of this song automatically starts as the clip.
    if (!isPrivateListening()) {
      const saved = useBestPartStore.getState().parts[track.id];
      if (saved && Math.abs(saved.start - from) < 0.05 && Math.abs(saved.end - to) < 0.05) {
        const habit = useBestPartStore.getState().recordPlay(track.id, from, to);
        if (habit.justEnabled) toast('Auto Best Part enabled · starts trimmed next time', 'check');
      }
    }
    const st = get();
    const cur = currentOf(st);
    if (cur && cur.id === track.id) {
      // Keep the current queue/context: just restart this song at its Best Part
      // and stop (advance) at the section's end.
      resetMix();
      crossfadeFailedForLoad = -1;
      crossfadeAttemptedToken = -1;
      plannedNext = null;
      // Re-arm end handling: a previous Best Part preview may have already
      // consumed the end for this load, which would otherwise let playback run
      // straight past the section on replay.
      endHandledForLoad = false;
      set({ playRange: range, error: null });
      const el = audio;
      const hasLoadedSource = !!el && !!el.getAttribute('src') && el.readyState > 0;
      if (!hasLoadedSource) {
        pendingResume = startAt;
        void loadAndPlay(startAt);
        return;
      }
      // Use an exact seek for trim entry: fastSeek can land on a distant
      // keyframe and make the clip start (or sound) like the full song.
      get().seek(startAt, { keepRange: true, exact: true });
      get().play();
      return;
    }
    resetMix();
    suppressAutoBestPartForTrackId = null;
    // Keep the listener's existing queue after this Best Part so the clip can
    // still crossfade into a next song. With nothing queued it stays a single
    // bounded clip and stops cleanly at the trim end.
    const rest = (st.queue || []).filter((t) => t && t.id && t.id !== track.id);
    set({
      queue: [{ ...track }, ...rest],
      index: 0,
      autoStart: -1,
      playRange: range,
      context: rest.length ? st.context || context : context,
      error: null,
    });
    persistNow();
    void loadAndPlay(startAt);
  },

  setPlayRange: (range) => {
    const st = get();
    if (!range) {
      crossfadeFailedForLoad = -1;
      crossfadeAttemptedToken = -1;
      plannedNext = null;
      endHandledForLoad = false;
      if (st.playRange) set({ playRange: null });
      return;
    }
    const cur = currentOf(st);
    if (!cur || cur.id !== range.trackId) return;
    const start = Number(range.start);
    const end = Number(range.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return;
    const dur = cur.duration > 0 ? cur.duration : 0;
    const from = Math.max(0, dur > 0 ? Math.min(start, dur) : start);
    const to = dur > 0 ? Math.min(end, dur) : end;
    if (!(to > from + 0.05)) return;
    // A changed trim end means a previously planned crossfade must be re-evaluated.
    crossfadeFailedForLoad = -1;
    crossfadeAttemptedToken = -1;
    plannedNext = null;
    endHandledForLoad = false;
    set({ playRange: { trackId: range.trackId, start: from, end: to } });
  },

  exitBestPart: () => {
    const st = get();
    const cur = currentOf(st);
    const range = activePlayRange(st.playRange, cur?.id);
    if (!cur || !range) return;
    // If a fade to the next song already started near the clip's end, cancel
    // it and keep the current deck playing; the original song simply continues
    // from the same position.
    cancelCrossfade();
    invalidatePreload();
    cancelFade();
    fadingOut = false;
    pendingFadeIn = false;
    mixGain = 1;
    crossfadeFailedForLoad = -1;
    crossfadeAttemptedToken = -1;
    plannedNext = null;
    endHandledForLoad = false;
    const fullDur = cur.duration > 0 ? cur.duration : st.duration || 0;
    const hasLiveAudio = !!audio && !!audio.getAttribute('src') && Number.isFinite(audio.currentTime);
    const rawTime = hasLiveAudio ? audio!.currentTime : st.progress || 0;
    const position = fullDur > 0 ? Math.max(0, Math.min(fullDur, rawTime)) : Math.max(0, rawTime);
    suppressAutoBestPartForTrackId = cur.id;
    set({ playRange: null, progress: position });
    applyVolume();
    syncMediaSessionPosition(position, fullDur, true);
    schedulePersist();
    // If the clip ended exactly at the natural end of the song while a blend
    // was underway, the original song is already over: advance normally.
    if (audio?.ended) handleEnded(false);
  },

  applyHandoff: (snapshot) => {
    if (!snapshot || !Array.isArray(snapshot.queue)) return;
    const tracks = snapshot.queue.filter((t) => t && t.id).map((t) => ({ ...t }));
    if (!tracks.length) return;
    const index = Math.min(Math.max(0, Math.floor(Number(snapshot.index) || 0)), tracks.length - 1);
    const track = tracks[index];
    const range =
      snapshot.playRange && snapshot.playRange.trackId === track.id
        ? { ...snapshot.playRange }
        : null;
    const fullDur = track.duration > 0 ? track.duration : snapshot.duration || 0;
    let position = Math.max(0, Number(snapshot.progress) || 0);
    if (range) {
      const bounds = playRangeBounds(range, fullDur);
      if (bounds) position = Math.max(bounds.start, Math.min(bounds.end - 0.15, position));
    } else if (fullDur > 0) {
      position = Math.min(position, fullDur);
    }
    resetMix();
    suppressAutoBestPartForTrackId = null;
    const repeat = snapshot.repeat === 'all' || snapshot.repeat === 'one' ? snapshot.repeat : 'off';
    set({
      queue: tracks,
      index,
      autoStart: Number.isFinite(snapshot.autoStart) ? Math.max(-1, Math.floor(snapshot.autoStart)) : -1,
      shuffle: !!snapshot.shuffle,
      repeat,
      autoplay: snapshot.autoplay !== false,
      spatialMix: snapshot.spatialMix !== false,
      context: snapshot.context || { type: 'queue', name: 'Handoff' },
      playRange: range,
      progress: position,
      error: null,
    });
    persistNow();
    void loadAndPlay(position);
  },

  play: () => {
    ensureAudioGraph();
    const st = get();
    const cur = currentOf(st);
    if (!cur || !audio) return;
    if (st.isPlaying) return;
    // Resuming after the track's end (e.g. replaying a finished Best Part or a
    // single-track queue) needs the end handler armed again for this load.
    endHandledForLoad = false;
    if (crossfade) {
      const xf = crossfade;
      if (xf.pausedAt) {
        const now = performance.now();
        xf.startedAt += now - xf.pausedAt;
        xf.pausedAt = 0;
        const remainingMs = Math.max(60, xf.durationMs - (now - xf.startedAt));
        if (webAudioReady) scheduleCrossfadeCurves(xf, xf.pausedP, remainingMs);
        if (!xf.raf) xf.raf = requestAnimationFrame(tickCrossfade);
        scheduleCrossfadeFinishTimer(xf);
      }
      const outgoingPlay = xf.outgoing.play();
      const incomingPlay = xf.incoming.play();
      if (outgoingPlay && typeof outgoingPlay.catch === 'function') {
        outgoingPlay.catch((err: any) => {
          if (err?.name === 'NotAllowedError') set({ isPlaying: false });
        });
      }
      if (incomingPlay && typeof incomingPlay.catch === 'function') {
        incomingPlay.catch(() => {
          if (crossfade === xf) abortCrossfadeToOutgoing();
        });
      }
      return;
    }
    if (!audio.getAttribute('src') || st.error) {
      const autoStart = maybeAutoStartCurrent();
      if (autoStart != null) {
        persistNow();
        void loadAndPlay(autoStart);
        return;
      }
      void loadAndPlay(st.progress || 0);
      return;
    }
    if (audio.ended || (audio.currentTime <= 0.05 && (st.progress || 0) <= 0.05)) {
      const autoStart = maybeAutoStartCurrent();
      if (autoStart != null) {
        persistNow();
        void loadAndPlay(autoStart);
        return;
      }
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
    if (crossfade) {
      const xf = crossfade;
      const now = performance.now();
      const p = clampUnit((now - xf.startedAt) / xf.durationMs);
      const g = equalPowerAt(p);
      xf.gainOut = g.out;
      xf.gainIn = g.in;
      xf.pausedP = p;
      xf.pausedAt = now;
      if (xf.raf) {
        cancelAnimationFrame(xf.raf);
        xf.raf = 0;
      }
      clearCrossfadeFinishTimer(xf);
      if (webAudioReady && audioCtx) {
        setNodeGain(deckGains.get(xf.outgoing), g.out);
        setNodeGain(deckGains.get(xf.incoming), g.in);
      } else {
        applyVolume();
      }
      xf.outgoing.pause();
      xf.incoming.pause();
      set({ isPlaying: false });
      syncMediaSessionPosition(undefined, undefined, true);
      syncMediaSessionState(false);
      schedulePersist();
      return;
    }
    cancelFade();
    fadingOut = false;
    mixGain = 1;
    audio?.pause();
    applyVolume();
    set({ isPlaying: false });
    syncMediaSessionPosition(undefined, undefined, true);
    syncMediaSessionState(false);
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
      // A standalone "Play the Best Part" clip just stops at its end.
      const curTrack = currentOf(st);
      const standaloneBestPart = !!(st.playRange && curTrack && st.playRange.trackId === curTrack.id && qLen === 1);
      if (st.autoplay && !standaloneBestPart) {
        const seed = st.queue[qLen - 1]?.id;
        if (seed) {
          void appendRadio(seed).then(() => {
            const now = usePlayerStore.getState();
            if (now.index + 1 < now.queue.length) {
              const nextAuto = autoRangeForTrack(now.queue[now.index + 1]);
              suppressAutoBestPartForTrackId = null;
              usePlayerStore.setState({ index: now.index + 1, playRange: nextAuto });
              persistNow();
              void loadAndPlay(nextAuto ? nextAuto.start : 0);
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
    const nextAuto = autoRangeForTrack(st.queue[ni]);
    suppressAutoBestPartForTrackId = null;
    set({ index: ni, playRange: nextAuto });
    persistNow();
    void loadAndPlay(nextAuto ? nextAuto.start : 0);
  },

  prev: () => {
    const st = get();
    if (!st.queue.length) return;
    const cur = currentOf(st);
    const activeRange = activePlayRange(st.playRange, cur?.id);
    if (activeRange) {
      // Previous inside a Best Part always returns to the section's start.
      st.seek(activeRange.start, { keepRange: true, exact: true });
      return;
    }
    if (st.progress > 3 || st.queue.length === 1) {
      st.seek(0);
      return;
    }
    resetMix();
    const ni = st.index > 0 ? st.index - 1 : st.repeat === 'all' ? st.queue.length - 1 : 0;
    const prevAuto = autoRangeForTrack(st.queue[ni]);
    suppressAutoBestPartForTrackId = null;
    set({ index: ni, playRange: prevAuto });
    persistNow();
    void loadAndPlay(prevAuto ? prevAuto.start : 0);
  },

  seek: (seconds, opts) => {
    const st = get();
    const keepRange = opts?.keepRange === true;
    // Trim previews and clip-timeline scrubs need frame-exact targets; regular
    // scrubbing stays fast.
    const exact = opts?.exact === true || keepRange;
    const dur = currentOf(st)?.duration || st.duration || 0;
    const t = Math.max(0, Math.min(dur || seconds, seconds));
    // Manual seeks cancel an in-progress crossfade/fade and restore full volume.
    cancelCrossfade();
    cancelFade();
    fadingOut = false;
    mixGain = 1;
    crossfadeFailedForLoad = -1;
    crossfadeAttemptedToken = -1;
    plannedNext = null;
    // Scrubbing back (or replaying a trimmed section) must be able to trigger
    // the end handler again.
    endHandledForLoad = false;
    if (audio && audio.getAttribute('src') && audio.readyState > 0) {
      pendingSeek = { target: t, token: loadToken, at: performance.now() };
      try {
        const fastAudio = audio as HTMLAudioElement & { fastSeek?: (time: number) => void };
        if (!exact && typeof fastAudio.fastSeek === 'function') fastAudio.fastSeek(t);
        else audio.currentTime = t;
      } catch {
        pendingSeek = null;
      }
    } else {
      pendingSeek = null;
      pendingResume = t;
    }
    applyVolume();
    // A manual scrub takes over from "Play the Best Part" (previews keep it).
    if (!keepRange) suppressAutoBestPartForTrackId = currentOf(st)?.id || null;
    set(keepRange ? { progress: t } : { progress: t, playRange: null });
    syncMediaSessionPosition(t, dur, true);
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
    stabilizePlaybackForQueueChange();
    set({ shuffle });
    persistNow();
  },

  cycleRepeat: () => {
    const cur = get().repeat;
    const nextMode: RepeatMode = cur === 'off' ? 'all' : cur === 'all' ? 'one' : 'off';
    stabilizePlaybackForQueueChange();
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
      stabilizePlaybackForQueueChange();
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
      if (crossfade) {
        // Let an already-running blend settle quickly instead of jumping tracks.
        const xf = crossfade;
        const elapsed = Math.max(0, (xf.pausedAt || performance.now()) - xf.startedAt);
        const p0 = clampUnit(elapsed / Math.max(1, xf.durationMs));
        xf.durationMs = elapsed + 220;
        if (webAudioReady && !xf.pausedAt) {
          scheduleCrossfadeCurves(xf, p0, 220);
          if (!xf.raf) xf.raf = requestAnimationFrame(tickCrossfade);
        }
      } else {
        cancelCrossfade();
        invalidatePreload();
        cancelFade();
        fadingOut = false;
        mixGain = 1;
        applyVolume();
      }
    } else {
      crossfadeFailedForLoad = -1;
      crossfadeAttemptedToken = -1;
      plannedNext = null;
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
        if (crossfade) finishCrossfade();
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
    suppressAutoBestPartForTrackId = null;
    const targetAuto = autoRangeForTrack(st.queue[i]);
    set({ index: i, error: null, playRange: targetAuto });
    persistNow();
    void loadAndPlay(targetAuto ? targetAuto.start : 0);
  },

  addToQueue: (track) => {
    if (!track || !track.id) return;
    const st = get();
    if (!st.queue.length) {
      st.playQueue([track], 0, { type: 'queue', name: 'Queue' });
      return;
    }
    stabilizePlaybackForQueueChange();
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
    stabilizePlaybackForQueueChange();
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
    stabilizePlaybackForQueueChange();
    const p = st.index + 1;
    const q = [...st.queue];
    q.splice(p, 0, { ...track });
    set({ queue: q, autoStart: st.autoStart >= 0 && p <= st.autoStart ? st.autoStart + 1 : st.autoStart });
    persistNow();
  },

  removeFromQueue: (i) => {
    const st = get();
    if (i < 0 || i >= st.queue.length) return;
    stabilizePlaybackForQueueChange();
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
      suppressAutoBestPartForTrackId = null;
      const targetAuto = autoRangeForTrack(q[ni]);
      set({ queue: q, index: ni, autoStart, playRange: targetAuto });
      persistNow();
      void loadAndPlay(targetAuto ? targetAuto.start : 0);
    } else {
      set({ queue: q, index: i < st.index ? st.index - 1 : st.index, autoStart });
      persistNow();
    }
  },

  moveInQueue: (from, to) => {
    const st = get();
    if (from === to || from < 0 || to < 0 || from >= st.queue.length || to >= st.queue.length) return;
    stabilizePlaybackForQueueChange();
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
    stabilizePlaybackForQueueChange();
    set({ queue: st.queue.slice(0, st.index + 1), autoStart: -1 });
    persistNow();
    ensureAutoplayInternal();
  },

  stop: () => {
    stopEngine();
    set({ isPlaying: false, isLoading: false, isBuffering: false, progress: 0, playRange: null });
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
