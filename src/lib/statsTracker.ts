import { activePlayRange } from './bestPart';
import { isPrivateListening } from '../store/privacy';
import { usePlayerStore } from '../store/player';
import { useStatsStore } from '../store/stats';

let started = false;

/** Wire the player store into the local-only Rewrapped stats (once per app). */
export function initStatsTracker() {
  if (started) return;
  started = true;

  let lastProgress = 0;
  let lastPlaying = false;
  let lastTrackId: string | null = null;
  let lastIndex = -1;
  let rangeKey = '';
  let wasCrossfading = false;

  const initial = usePlayerStore.getState();
  lastProgress = initial.progress || 0;
  lastPlaying = initial.isPlaying;
  const initialCur = initial.queue[initial.index];
  lastTrackId = initialCur?.id || null;
  lastIndex = initial.index;
  wasCrossfading = initial.isCrossfading;

  usePlayerStore.subscribe((s, prev) => {
    const cur = s.queue[s.index] || null;
    const id = cur?.id || null;
    const priv = isPrivateListening();

    if (s.queue.length > useStatsStore.getState().longestQueue) {
      useStatsStore.getState().recordQueueLength(s.queue.length);
    }

    if (priv) {
      lastProgress = s.progress || 0;
      lastPlaying = s.isPlaying;
      lastTrackId = id;
      lastIndex = s.index;
      wasCrossfading = s.isCrossfading;
      rangeKey = '';
      return;
    }

    if (cur && s.isPlaying) {
      const newPlayStart =
        id !== lastTrackId ||
        (!lastPlaying && (s.progress || 0) <= 0.15) ||
        (wasCrossfading && !s.isCrossfading && s.index === lastIndex);
      if (newPlayStart) useStatsStore.getState().recordPlay(cur);
    }

    if (cur && s.isPlaying && id === lastTrackId && lastPlaying) {
      const delta = (s.progress || 0) - lastProgress;
      if (delta > 0 && delta <= 2.5) useStatsStore.getState().recordListening(cur, delta);
    }

    const range = activePlayRange(s.playRange, id);
    if (cur && range && s.isPlaying) {
      const nextKey = `${id}|${range.start}|${range.end}`;
      const restartedByBlend = wasCrossfading && !s.isCrossfading && s.index === lastIndex;
      if (nextKey !== rangeKey) {
        useStatsStore.getState().recordBestPartPlay(cur, range.start, range.end);
        rangeKey = nextKey;
      } else if (restartedByBlend) {
        useStatsStore.getState().recordBestPartPlay(cur, range.start, range.end);
      }
    } else if (!range) {
      rangeKey = '';
    }

    lastProgress = s.progress || 0;
    lastPlaying = s.isPlaying;
    lastTrackId = id;
    lastIndex = s.index;
    wasCrossfading = s.isCrossfading;
  });
}
