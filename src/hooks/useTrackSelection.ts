import { useCallback, useMemo, useState } from 'react';
import type { Track } from '../types';

/** Selection state for bulk multi-select actions in library song lists. */
export function useTrackSelection(tracks: Track[]) {
  const [active, setActive] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = useState(false);

  const selectedTracks = useMemo(() => tracks.filter((t) => selected.has(t.id)), [tracks, selected]);
  const allSelected = tracks.length > 0 && selectedTracks.length >= tracks.length;

  const toggle = useCallback((track: Track) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(track.id)) next.delete(track.id);
      else next.add(track.id);
      return next;
    });
  }, []);

  const toggleActive = useCallback(() => {
    setActive((prev) => {
      if (prev) setSelected(new Set());
      setSubmitting(false);
      return !prev;
    });
  }, []);

  const selectAll = useCallback(() => {
    setSelected(() => (allSelected ? new Set() : new Set(tracks.map((t) => t.id))));
  }, [allSelected, tracks]);

  const clear = useCallback(() => setSelected(new Set()), []);

  const finish = useCallback(() => {
    setActive(false);
    setSelected(new Set());
    setSubmitting(false);
  }, []);

  return {
    active,
    selected,
    selectedTracks,
    allSelected,
    total: tracks.length,
    count: selectedTracks.length,
    submitting,
    setSubmitting,
    toggle,
    toggleActive,
    selectAll,
    clear,
    finish,
  };
}

export type TrackSelection = ReturnType<typeof useTrackSelection>;
