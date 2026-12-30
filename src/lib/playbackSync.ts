/**
 * Signed-in cross-device playback handoff.
 *
 * Each device periodically upserts its queue / active track / position / Best
 * Part state into Supabase (`public.user_playback`, RLS per user). Other
 * devices poll the latest row and offer "Continue from <device> at m:ss".
 * Private Listening pauses all pushes and handoff offers.
 */
import type { PlaybackHandoff, Track } from '../types';
import { activePlayRange } from './bestPart';
import { useAuthStore } from '../store/auth';
import { usePlayerStore } from '../store/player';
import { usePrivacyStore } from '../store/privacy';
import { useHandoffStore } from '../store/handoff';
import {
  AuthApiError, isMissingPlaybackTableError, playbackApi, type RemotePlaybackRow,
} from './authApi';

const DEVICE_ID_KEY = 'am-device-id-v1';
const MAX_QUEUE = 150;
const PUSH_PROGRESS_MS = 4000;
const PUSH_IDLE_MS = 1400;
const POLL_MS = 20_000;
const RETRY_MS = 15_000;

let deviceIdCache = '';
export function getDeviceId(): string {
  if (deviceIdCache) return deviceIdCache;
  try {
    const saved = localStorage.getItem(DEVICE_ID_KEY);
    if (saved && /^[\w-]{6,80}$/.test(saved)) {
      deviceIdCache = saved;
      return saved;
    }
    const fresh =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, fresh);
    deviceIdCache = fresh;
    return fresh;
  } catch {
    if (!deviceIdCache) deviceIdCache = `dev-${Math.random().toString(36).slice(2, 12)}`;
    return deviceIdCache;
  }
}

export function getDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Device';
  const ua = navigator.userAgent || '';
  let device = 'Device';
  if (/iPhone/i.test(ua)) device = 'iPhone';
  else if (/iPad/i.test(ua)) device = 'iPad';
  else if (/Android/i.test(ua)) device = 'Android';
  else if (/Macintosh|Mac OS X/i.test(ua)) device = 'Mac';
  else if (/Windows/i.test(ua)) device = 'Windows PC';
  else if (/Linux/i.test(ua)) device = 'Linux';
  let browser = '';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/CriOS|Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = /iPhone|iPad/i.test(ua) ? 'Chrome' : 'Chrome';
  else if (/FxiOS|Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  return browser ? `${device} · ${browser}` : device;
}

function currentTrackOf(queue: Track[], index: number): Track | null {
  return queue[index] || null;
}

export function buildHandoffSnapshot(): PlaybackHandoff | null {
  const s = usePlayerStore.getState();
  if (!s.queue.length) return null;
  const cur = currentTrackOf(s.queue, s.index);
  if (!cur) return null;
  const range = activePlayRange(s.playRange, cur.id);
  const fullDur = cur.duration > 0 ? cur.duration : s.duration || 0;
  return {
    trackId: cur.id,
    trackTitle: cur.title,
    trackArtist: (cur.artists || []).map((a) => a.name).filter(Boolean).join(', '),
    thumbnail: cur.thumbnail || '',
    progress: Math.max(0, Number(s.progress) || 0),
    duration: fullDur,
    playRange: range ? { trackId: range.trackId, start: range.start, end: range.end } : null,
    queue: s.queue.slice(0, MAX_QUEUE).map((t) => ({ ...t })),
    index: Math.min(s.index, MAX_QUEUE - 1),
    shuffle: !!s.shuffle,
    repeat: s.repeat,
    autoplay: s.autoplay,
    spatialMix: s.spatialMix,
    context: s.context || null,
    autoStart: s.autoStart,
    isPlaying: !!s.isPlaying,
    savedAt: Date.now(),
  };
}

function snapshotKey(row: RemotePlaybackRow): string {
  return `${row.deviceId}:${row.updatedAt || row.state?.savedAt || 0}`;
}

let started = false;

export function initPlaybackSync() {
  if (started) return;
  started = true;

  let activeUserId: string | null = null;
  let deviceId = getDeviceId();
  let disabledForSession = false;
  let pushTimer: number | undefined;
  let retryTimer: number | undefined;
  let pollTimer: number | undefined;
  let pushing = false;
  let dirty = false;
  let lastPushAt = 0;
  let lastQueuedAt = 0;
  let polling = false;

  const clearTimer = (id: number | undefined) => {
    if (id) window.clearTimeout(id);
  };

  function canSync(): boolean {
    return !!activeUserId && !disabledForSession && !usePrivacyStore.getState().privateListening;
  }

  function schedulePush(delay: number) {
    if (!canSync()) return;
    if (pushTimer) return;
    pushTimer = window.setTimeout(() => {
      pushTimer = undefined;
      void push();
    }, delay);
  }

  function scheduleRetry() {
    if (!canSync() || retryTimer) return;
    retryTimer = window.setTimeout(() => {
      retryTimer = undefined;
      void push();
    }, RETRY_MS);
  }

  async function push() {
    if (!canSync()) return;
    if (pushing) {
      dirty = true;
      return;
    }
    const snap = buildHandoffSnapshot();
    if (!snap) return;
    if (!snap.queue.length) return;
    pushing = true;
    useHandoffStore.getState().setSyncing(true);
    try {
      await playbackApi.put(deviceId, getDeviceName(), snap);
      lastPushAt = Date.now();
      dirty = false;
      useHandoffStore.getState().setAvailable(true);
      useHandoffStore.getState().markSynced();
    } catch (err) {
      if (err instanceof AuthApiError && (err.status === 401 || err.status === 403)) {
        useAuthStore.getState().expireSession();
        return;
      }
      if (isMissingPlaybackTableError(err)) {
        disabledForSession = true;
        useHandoffStore.getState().setAvailable(false);
        return;
      }
      // Offline / transient error: retry quietly.
      scheduleRetry();
    } finally {
      pushing = false;
      useHandoffStore.getState().setSyncing(false);
      if (dirty && canSync()) {
        dirty = false;
        schedulePush(400);
      }
    }
  }

  async function poll() {
    if (!activeUserId || polling || disabledForSession) return;
    if (usePrivacyStore.getState().privateListening) return;
    polling = true;
    try {
      const rows = await playbackApi.list();
      useHandoffStore.getState().setAvailable(true);
      const other = rows.find(
        (r) => r.deviceId && r.deviceId !== deviceId && r.state && Array.isArray(r.state.queue) && r.state.queue.length > 0,
      );
      if (!other || !other.state) return;
      // Ignore very old handoff states (> 14 days).
      if (Date.now() - (other.updatedAt || other.state.savedAt || 0) > 14 * 86400000) return;
      useHandoffStore.getState().offer({
        key: snapshotKey(other),
        deviceId: other.deviceId,
        deviceName: other.deviceName || 'another device',
        state: other.state,
        updatedAt: other.updatedAt,
      });
      useHandoffStore.getState().markSynced();
    } catch (err) {
      if (err instanceof AuthApiError && (err.status === 401 || err.status === 403)) {
        useAuthStore.getState().expireSession();
        return;
      }
      if (isMissingPlaybackTableError(err)) {
        disabledForSession = true;
        useHandoffStore.getState().setAvailable(false);
      }
    } finally {
      polling = false;
    }
  }

  function startPolling() {
    if (pollTimer) window.clearInterval(pollTimer);
    pollTimer = window.setInterval(() => void poll(), POLL_MS);
  }

  function stopForSignOut() {
    clearTimer(pushTimer);
    clearTimer(retryTimer);
    pushTimer = undefined;
    retryTimer = undefined;
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = undefined;
    }
  }

  function onAuthChange() {
    const userId = useAuthStore.getState().user?.id ?? null;
    if (userId === activeUserId) return;
    activeUserId = userId;
    stopForSignOut();
    if (!userId) return;
    disabledForSession = false;
    deviceId = getDeviceId();
    // Pull what other devices have, and publish local state if it has a queue.
    void poll();
    startPolling();
    const local = usePlayerStore.getState();
    if (local.queue.length > 0) schedulePush(900);
  }

  useAuthStore.subscribe(onAuthChange);
  usePrivacyStore.subscribe((state, prev) => {
    if (state.privateListening === prev.privateListening) return;
    if (state.privateListening) {
      clearTimer(pushTimer);
      pushTimer = undefined;
      useHandoffStore.getState().dismiss();
    } else if (activeUserId) {
      void poll();
      schedulePush(600);
    }
  });

  usePlayerStore.subscribe((s, prev) => {
    if (!canSync()) return;
    const curId = s.queue[s.index]?.id || '';
    const prevCurId = prev.queue[prev.index]?.id || '';
    const discrete =
      s.queue !== prev.queue ||
      s.index !== prev.index ||
      curId !== prevCurId ||
      s.playRange !== prev.playRange ||
      s.shuffle !== prev.shuffle ||
      s.repeat !== prev.repeat ||
      s.autoplay !== prev.autoplay ||
      s.spatialMix !== prev.spatialMix ||
      s.context !== prev.context ||
      s.autoStart !== prev.autoStart ||
      s.isPlaying !== prev.isPlaying;
    if (discrete) {
      lastQueuedAt = Date.now();
      schedulePush(s.isPlaying ? PUSH_IDLE_MS : 500);
    } else if (s.progress !== prev.progress && s.isPlaying) {
      const now = Date.now();
      if (now - lastPushAt >= PUSH_PROGRESS_MS && now - lastQueuedAt >= PUSH_IDLE_MS) {
        lastQueuedAt = now;
        schedulePush(0);
      }
    }
  });

  if (typeof window !== 'undefined') {
    window.addEventListener('focus', () => {
      if (activeUserId && !usePrivacyStore.getState().privateListening) void poll();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && activeUserId && !usePrivacyStore.getState().privateListening) {
        void poll();
      }
      if (document.visibilityState === 'hidden' && canSync()) void push();
    });
    window.addEventListener('online', () => {
      if (activeUserId && canSync()) schedulePush(500);
    });
  }

  onAuthChange();
}
