import { confirmAction } from '../store/ui';

/** Shared confirmation prompts for destructive actions across the app. */

export const confirmClearSearch = () =>
  confirmAction({
    title: 'Clear search history?',
    message: 'This removes all recently searched items and their artwork from this device and your synced library.',
    confirmLabel: 'Clear History',
    destructive: true,
  });

export const confirmRemoveRecentSearch = (query: string) =>
  confirmAction({
    title: 'Remove recent search?',
    message: `Remove “${query}” from your recent searches?`,
    confirmLabel: 'Remove',
    destructive: true,
  });

export const confirmDeleteBestPart = (title: string) =>
  confirmAction({
    title: 'Delete Best Part?',
    message: `Remove the saved Best Part for “${title}”? The full song stays unchanged.`,
    confirmLabel: 'Delete',
    destructive: true,
  });

export const confirmClearQueue = () =>
  confirmAction({
    title: 'Clear queue?',
    message: 'All upcoming songs, including autoplay suggestions, will be removed. The current song keeps playing.',
    confirmLabel: 'Clear Queue',
    destructive: true,
  });

export const confirmRemoveFromQueue = (title: string) =>
  confirmAction({
    title: 'Remove from queue?',
    message: `Remove “${title}” from the upcoming queue?`,
    confirmLabel: 'Remove',
    destructive: true,
  });

export const confirmDeletePlaylist = (name: string) =>
  confirmAction({
    title: 'Delete playlist?',
    message: `“${name}” will be permanently deleted from this device and your synced library. This cannot be undone.`,
    confirmLabel: 'Delete Playlist',
    destructive: true,
  });

export const confirmRemoveFromPlaylist = (title: string) =>
  confirmAction({
    title: 'Remove from playlist?',
    message: `Remove “${title}” from this playlist?`,
    confirmLabel: 'Remove',
    destructive: true,
  });

export const confirmRemoveDownload = (title: string) =>
  confirmAction({
    title: 'Remove offline download?',
    message: `“${title}” will be removed from this device’s offline downloads.`,
    confirmLabel: 'Remove Download',
    destructive: true,
  });

export const confirmClearSiteCache = () =>
  confirmAction({
    title: 'Clear site cache?',
    message: 'The offline app shell will be removed from this device and will need to cache again before the site can open offline.',
    confirmLabel: 'Clear Site Cache',
    destructive: true,
  });

export const confirmClearArtworkCache = () =>
  confirmAction({
    title: 'Clear artwork cache?',
    message: 'Cached cover art and thumbnails will be removed from this device and downloaded again as you browse.',
    confirmLabel: 'Clear Artwork Cache',
    destructive: true,
  });

export const confirmResetSettings = () =>
  confirmAction({
    title: 'Reset settings to defaults?',
    message: 'Appearance, content filters and all other preferences will be reset to their defaults.',
    confirmLabel: 'Reset Settings',
    destructive: true,
  });

export const confirmDeleteAccount = (email: string) =>
  confirmAction({
    title: 'Delete account permanently?',
    message: `This will permanently delete ${email} and everything synced to it, including liked songs, playlists, recently played and search history. This cannot be undone. Downloads on this device are not affected.`,
    confirmLabel: 'Continue',
    cancelLabel: 'Cancel',
    destructive: true,
  });
