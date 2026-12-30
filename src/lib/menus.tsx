import type { ReactNode } from 'react';
import {
  Play, ListPlus, ListEnd, Heart, HeartOff, Disc3, User, Trash2, Copy, FolderPlus, Shuffle, ExternalLink, Music2,
  Download, HardDriveDownload, Loader2, CheckCircle2, Moon, Scissors, Sparkles,
} from 'lucide-react';
import type { AlbumCard, ArtistCard, PlaylistCard, Track } from '../types';
import { usePlayerStore, type SleepMode } from '../store/player';
import { useLibraryStore } from '../store/library';
import { useDownloadsStore } from '../store/downloads';
import { useBestPartStore } from '../store/bestPart';
import { openMenu, useUIStore, type MenuItem } from '../store/ui';
import { navigateTo } from './nav';
import { formatTime } from './format';
import {
  confirmDeleteBestPart, confirmRemoveDownload, confirmRemoveFromPlaylist, confirmRemoveFromQueue,
} from './confirm';

const ic = (node: ReactNode) => <span className="[&>svg]:h-[17px] [&>svg]:w-[17px]">{node}</span>;

const SLEEP_TIMER_OPTIONS: { label: string; mode: SleepMode; minutes?: number }[] = [
  { label: 'Off', mode: 'off' },
  { label: '5 minutes', mode: 'timed', minutes: 5 },
  { label: '15 minutes', mode: 'timed', minutes: 15 },
  { label: '30 minutes', mode: 'timed', minutes: 30 },
  { label: '45 minutes', mode: 'timed', minutes: 45 },
  { label: '60 minutes', mode: 'timed', minutes: 60 },
  { label: 'End of track', mode: 'end' },
];

function sleepTimerHint(): string {
  const { sleepMode, sleepRemaining, sleepMinutes } = usePlayerStore.getState();
  if (sleepMode === 'end') return 'End of track';
  if (sleepMode === 'timed') {
    return `${formatTime(Math.ceil(sleepRemaining / 1000))}${sleepMinutes ? ` (${sleepMinutes} min)` : ''}`;
  }
  return 'Off';
}

export function sleepTimerMenuItems(): MenuItem[] {
  const { sleepMode, sleepMinutes } = usePlayerStore.getState();
  return SLEEP_TIMER_OPTIONS.map((o) => {
    const checked =
      o.mode === 'off'
        ? sleepMode === 'off'
        : o.mode === 'end'
          ? sleepMode === 'end'
          : sleepMode === 'timed' && sleepMinutes === o.minutes;
    return {
      label: o.label,
      checked,
      onSelect: () => usePlayerStore.getState().setSleepTimer(o.mode, o.minutes),
    };
  });
}

export function appendSleepTimerItem(items: MenuItem[]): MenuItem[] {
  items.push({ separator: true });
  items.push({
    label: 'Sleep Timer',
    icon: ic(<Moon />),
    hint: sleepTimerHint(),
    submenu: sleepTimerMenuItems(),
  });
  return items;
}

export interface TrackMenuOptions {
  onRemove?: () => void;
  removeLabel?: string;
  hideGoTo?: boolean;
  playlistId?: string;
}

export function trackMenuItems(track: Track, opts: TrackMenuOptions = {}): MenuItem[] {
  const player = usePlayerStore.getState();
  const lib = useLibraryStore.getState();
  const items: MenuItem[] = [
    {
      label: 'Play',
      icon: ic(<Play />),
      onSelect: () => player.playTrack(track, { type: 'single', name: track.title }),
    },
    { label: 'Play Next', icon: ic(<ListEnd />), onSelect: () => player.playNext(track) },
    { label: 'Add to Queue', icon: ic(<ListPlus />), onSelect: () => player.addToQueue(track) },
    { separator: true },
  ];

  // Best Part: trim a song to its favourite section, then replay just that part.
  const bestPartState = useBestPartStore.getState();
  const bestPart = bestPartState.parts[track.id];
  const autoBestPart = !!bestPartState.habits[track.id]?.auto;
  if (bestPart) {
    items.push({
      label: 'Play the Best Part',
      icon: ic(<Sparkles />),
      hint: `${formatTime(bestPart.start)}–${formatTime(bestPart.end)}`,
      onSelect: () => player.playBestPart(track, { start: bestPart.start, end: bestPart.end }),
    });
    if (autoBestPart) {
      items.push({
        label: 'Disable Auto Best Part',
        icon: ic(<Sparkles />),
        hint: 'Starts trimmed automatically',
        onSelect: () => useBestPartStore.getState().disableAuto(track.id),
      });
    }
    items.push({
      label: 'Edit Best Part…',
      icon: ic(<Scissors />),
      onSelect: () => useUIStore.getState().openBestPart(track),
    });
    items.push({
      label: 'Delete Best Part',
      icon: ic(<Trash2 />),
      danger: true,
      onSelect: () => {
        void confirmDeleteBestPart(track.title).then((ok) => {
          if (ok) useBestPartStore.getState().removePart(track.id);
        });
      },
    });
  } else {
    items.push({
      label: 'Set Best Part…',
      icon: ic(<Scissors />),
      onSelect: () => useUIStore.getState().openBestPart(track),
    });
  }

  items.push({ separator: true });
  items.push({
    label: 'Add to Playlist…',
    icon: ic(<FolderPlus />),
    onSelect: () => useUIStore.getState().setAddToPlaylistTrack(track),
  });
  const liked = lib.isLiked(track.id);
  items.push({
    label: liked ? 'Remove from Liked Songs' : 'Add to Liked Songs',
    icon: ic(liked ? <HeartOff /> : <Heart />),
    onSelect: () => lib.toggleLike(track),
  });

  // Offline downloads
  const downloads = useDownloadsStore.getState();
  const downloaded = downloads.items.some((i) => i.id === track.id);
  const dlStatus = downloads.status[track.id];
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  items.push({ separator: true });
  if (dlStatus === 'downloading') {
    items.push({
      label: 'Saving for Offline…',
      icon: ic(<Loader2 className="animate-spin" />),
      disabled: true,
    });
  } else if (downloaded) {
    items.push({
      label: 'Remove Offline Download',
      icon: ic(<Trash2 />),
      danger: true,
      onSelect: () => {
        void confirmRemoveDownload(track.title).then((ok) => {
          if (ok) void useDownloadsStore.getState().removeDownload(track.id);
        });
      },
    });
  } else {
    items.push({
      label: dlStatus === 'error' ? 'Retry Save for Offline' : 'Save for Offline',
      icon: ic(<HardDriveDownload />),
      hint: 'in browser',
      disabled: offline,
      onSelect: () => void useDownloadsStore.getState().saveTrack(track),
    });
  }
  items.push({
    label: 'Download .m4a File',
    icon: ic(<Download />),
    disabled: offline,
    onSelect: () => useDownloadsStore.getState().downloadFile(track),
  });

  if (!opts.hideGoTo) {
    const albumId = track.album?.id;
    const artist = (track.artists || []).find((a) => a.id);
    if (albumId || artist?.id) items.push({ separator: true });
    if (albumId) {
      items.push({ label: 'Go to Album', icon: ic(<Disc3 />), onSelect: () => navigateTo(`/album/${albumId}`) });
    }
    if (artist?.id) {
      items.push({ label: 'Go to Artist', icon: ic(<User />), onSelect: () => navigateTo(`/artist/${artist.id}`) });
    }
  }

  if (opts.onRemove) {
    const removeLabel = opts.removeLabel || 'Remove from Playlist';
    items.push({ separator: true });
    items.push({
      label: removeLabel,
      icon: ic(<Trash2 />),
      danger: true,
      onSelect: () => {
        const ask = /queue/i.test(removeLabel)
          ? confirmRemoveFromQueue(track.title)
          : /download|offline/i.test(removeLabel)
            ? confirmRemoveDownload(track.title)
            : confirmRemoveFromPlaylist(track.title);
        void ask.then((ok) => {
          if (ok) opts.onRemove?.();
        });
      },
    });
  }

  appendSleepTimerItem(items);

  items.push({ separator: true });
  items.push({
    label: 'Share',
    icon: ic(<Copy />),
    onSelect: async () => {
      const url = `https://music.youtube.com/watch?v=${track.id}`;
      try {
        if (navigator.share) {
          await navigator.share({ title: `${track.title} — ${(track.artists || []).map((a) => a.name).join(', ')}`, url });
        } else {
          await navigator.clipboard.writeText(url);
        }
      } catch {
        /* user cancelled */
      }
    },
  });
  return items;
}

export function openTrackMenu(
  e: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void },
  track: Track,
  opts: TrackMenuOptions = {},
) {
  e.preventDefault?.();
  e.stopPropagation?.();
  openMenu(e.clientX, e.clientY, trackMenuItems(track, opts));
}

export interface CardMenuOptions {
  onPlay?: () => void;
  onShuffle?: () => void;
  onAdd?: () => void;
  extra?: MenuItem[];
}

export function openCardMenu(
  e: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void },
  card: AlbumCard | PlaylistCard | ArtistCard,
  opts: CardMenuOptions = {},
) {
  e.preventDefault?.();
  e.stopPropagation?.();
  const items: MenuItem[] = [];
  const path =
    card.kind === 'album' ? `/album/${card.id}` : card.kind === 'playlist' ? `/playlist/${card.id}` : `/artist/${card.id}`;
  const label = card.kind === 'artist' ? card.name : card.title;
  if (opts.onPlay) items.push({ label: 'Play', icon: ic(<Play />), onSelect: opts.onPlay });
  if (opts.onShuffle) items.push({ label: 'Shuffle', icon: ic(<Shuffle />), onSelect: opts.onShuffle });
  if (items.length) items.push({ separator: true });
  items.push({
    label: card.kind === 'album' ? 'Go to Album' : card.kind === 'playlist' ? 'Go to Playlist' : 'Go to Artist',
    icon: ic(<ExternalLink />),
    onSelect: () => navigateTo(path),
  });
  if (opts.extra?.length) {
    items.push({ separator: true }, ...opts.extra);
  }
  openMenu(e.clientX, e.clientY, items);
  return label;
}

export const menuIcons = { Music2, Disc3, User, Play };
