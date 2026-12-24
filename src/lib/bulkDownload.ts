import type { Track } from '../types';
import { useSettingsStore } from '../store/settings';
import { apiUrl } from './apiBase';

const MAX_TRACKS = 150;

/**
 * Kick off a bulk library download. Submits a hidden POST form into a hidden
 * iframe so the browser handles the streaming ZIP download natively (progress
 * in the browser's download manager, no large blob kept in page memory).
 */
export function startBulkDownload(tracks: Track[], name = 'Apple Music'): boolean {
  const list = tracks.filter((t) => t && t.id).slice(0, MAX_TRACKS);
  if (!list.length) return false;

  const payload = JSON.stringify(
    list.map((t) => ({
      id: t.id,
      title: t.title || '',
      artists: (t.artists || []).slice(0, 6).map((a) => ({ name: a.name, id: a.id })),
      album: t.album ? { name: t.album.name, id: t.album.id } : undefined,
      duration: t.duration || 0,
      thumbnail: t.thumbnail || '',
    })),
  );

  let iframe = document.getElementById('am-bulk-dl-frame') as HTMLIFrameElement | null;
  if (!iframe) {
    iframe = document.createElement('iframe');
    iframe.id = 'am-bulk-dl-frame';
    iframe.name = 'am-bulk-dl-frame';
    iframe.title = 'Bulk download';
    iframe.style.display = 'none';
    document.body.appendChild(iframe);
  }

  const prev = document.getElementById('am-bulk-dl-form');
  if (prev) prev.remove();

  const form = document.createElement('form');
  form.id = 'am-bulk-dl-form';
  form.method = 'POST';
  form.action = apiUrl('/api/download/bulk');
  form.target = 'am-bulk-dl-frame';
  form.style.display = 'none';

  const add = (key: string, value: string) => {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = key;
    input.value = value;
    form.appendChild(input);
  };
  add('tracks', payload);
  add('name', name || 'Apple Music');
  add('quality', useSettingsStore.getState().quality);

  document.body.appendChild(form);
  form.submit();
  window.setTimeout(() => form.remove(), 8000);
  return true;
}
