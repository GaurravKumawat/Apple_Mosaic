import { api } from './api';
import { usePlayerStore } from '../store/player';
import { toast } from '../store/ui';
import type { AlbumCard, ArtistCard, PlaylistCard, Track } from '../types';
import { navigateTo } from './nav';

export async function playAlbum(id: string, title: string, shuffle = false) {
  try {
    const data = await api.album(id);
    const ctx = { type: 'album' as const, id, name: title || data.title };
    if (!data.tracks?.length) {
      toast('This album has no playable tracks', 'alert');
      return;
    }
    if (shuffle) usePlayerStore.getState().playShuffled(data.tracks, ctx);
    else usePlayerStore.getState().playQueue(data.tracks, 0, ctx);
  } catch {
    toast('Could not load this album right now', 'alert');
  }
}

export async function playPlaylist(id: string, title: string, shuffle = false) {
  try {
    const data = await api.playlist(id);
    const ctx = { type: 'playlist' as const, id, name: title || data.title };
    if (!data.tracks?.length) {
      toast('This playlist has no playable tracks', 'alert');
      return;
    }
    if (shuffle) usePlayerStore.getState().playShuffled(data.tracks, ctx);
    else usePlayerStore.getState().playQueue(data.tracks, 0, ctx);
  } catch {
    toast('Could not load this playlist right now', 'alert');
  }
}

export function playTracks(tracks: Track[], startIndex: number, contextName: string, type: 'search' | 'library' | 'queue' | 'mood' = 'queue') {
  if (!tracks.length) return;
  usePlayerStore.getState().playQueue(tracks, startIndex, { type, name: contextName });
}

export async function playCard(card: AlbumCard | PlaylistCard | ArtistCard | Track, shuffle = false) {
  if (!card) return;
  if (card.kind === 'song') {
    usePlayerStore.getState().playTrack(card, { type: 'single', name: card.title });
  } else if (card.kind === 'album') {
    await playAlbum(card.id, card.title, shuffle);
  } else if (card.kind === 'playlist') {
    await playPlaylist(card.id, card.title, shuffle);
  } else if (card.kind === 'artist') {
    navigateTo(`/artist/${card.id}`);
  }
}

export function openCard(card: AlbumCard | PlaylistCard | ArtistCard | Track) {
  if (!card) return;
  if (card.kind === 'song') {
    if (card.album?.id) navigateTo(`/album/${card.album.id}`);
    else navigateTo(`/search?q=${encodeURIComponent(card.title)}`);
  } else if (card.kind === 'album') navigateTo(`/album/${card.id}`);
  else if (card.kind === 'playlist') navigateTo(`/playlist/${card.id}`);
  else navigateTo(`/artist/${card.id}`);
}
