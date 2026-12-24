import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus, X } from 'lucide-react';
import { Artwork } from './Artwork';
import { PlaylistGlyph } from './Sidebar';
import { artworkQueryForTrack } from '../lib/artwork';
import { artistNames, cn } from '../lib/format';
import { navigateTo } from '../lib/nav';
import { useLibraryStore } from '../store/library';
import { useUIStore } from '../store/ui';

function ModalShell({ children, onClose, className }: { children: React.ReactNode; onClose: () => void; className?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-xl animate-fade-in" onClick={onClose} />
      <div className={cn('glass-pop relative w-full max-w-[430px] rounded-[18px] p-5 animate-scale-in', className)}>{children}</div>
    </div>,
    document.body,
  );
}

/** Modal shown when "Add to Playlist…" is chosen from a track menu. */
export function AddToPlaylistModal() {
  const track = useUIStore((s) => s.addToPlaylistTrack);
  const setTrack = useUIStore((s) => s.setAddToPlaylistTrack);
  const playlists = useLibraryStore((s) => s.playlists);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!track) {
      setCreating(false);
      setName('');
    }
  }, [track]);

  useEffect(() => {
    if (creating) window.setTimeout(() => inputRef.current?.focus(), 60);
  }, [creating]);

  if (!track) return null;
  const close = () => setTrack(null);

  const createAndAdd = () => {
    const n = name.trim();
    if (!n) return;
    useLibraryStore.getState().createPlaylist(n, '', [track]);
    close();
  };

  return (
    <ModalShell onClose={close}>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-[19px] font-bold tracking-[-0.01em] text-white">Add to Playlist</h2>
        <button type="button" aria-label="Close" onClick={close} className="icon-btn h-8 w-8 bg-white/[0.07]">
          <X className="h-[17px] w-[17px]" />
        </button>
      </div>

      {/* track preview */}
      <div className="mb-4 flex items-center gap-3 rounded-[8px] bg-white/[0.05] p-2.5">
        <Artwork
          src={track.thumbnail}
          query={artworkQueryForTrack(track)}
          alt={track.title}
          rounded="rounded-[4px]"
          className="h-11 w-11 shrink-0"
        />
        <div className="min-w-0">
          <p className="truncate text-[14px] font-semibold text-white">{track.title}</p>
          <p className="truncate text-[12.5px] text-secondary">{artistNames(track.artists)}</p>
        </div>
      </div>

      {creating ? (
        <div className="mb-3 flex items-center gap-2">
          <input
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') createAndAdd();
            }}
            placeholder="Playlist name"
            maxLength={60}
            className="h-9 min-w-0 flex-1 rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[14px] text-white placeholder:text-white/35 focus:border-white/25 focus:outline-none"
          />
          <button type="button" onClick={createAndAdd} disabled={!name.trim()} className="btn-primary h-9 px-4 text-[14px]">
            Create
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="mb-3 flex w-full items-center gap-3 rounded-[8px] border border-dashed border-white/15 px-3 py-2.5 text-left text-[14px] font-medium text-white/90 transition-colors hover:border-white/30 hover:bg-white/[0.05]"
        >
          <span className="grid h-8 w-8 place-items-center rounded-[6px] bg-white text-black">
            <Plus className="h-[18px] w-[18px]" />
          </span>
          New Playlist
        </button>
      )}

      <div className="scroll-area -mx-1 max-h-[280px] space-y-0.5 overflow-y-auto px-1">
        {playlists.length === 0 ? (
          <p className="px-2 py-4 text-center text-[13px] text-white/40">You don’t have any playlists yet.</p>
        ) : (
          playlists.map((p) => {
            const has = p.tracks.some((t) => t.id === track.id);
            return (
              <button
                key={p.id}
                type="button"
                disabled={has}
                onClick={() => {
                  useLibraryStore.getState().addToPlaylist(p.id, track);
                  close();
                }}
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors',
                  has ? 'cursor-default opacity-70' : 'hover:bg-white/[0.07]',
                )}
              >
                <PlaylistGlyph name={p.name} className="h-9 w-9" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium text-white">{p.name}</span>
                  <span className="block truncate text-[12px] text-secondary">
                    {p.tracks.length} {p.tracks.length === 1 ? 'song' : 'songs'}
                  </span>
                </span>
                {has && <Check className="h-[18px] w-[18px] shrink-0 text-accent-soft" />}
              </button>
            );
          })
        )}
      </div>
    </ModalShell>
  );
}

interface PlaylistFormProps {
  open: boolean;
  title: string;
  initialName?: string;
  initialDescription?: string;
  submitLabel?: string;
  onSubmit: (name: string, description: string) => void;
  onClose: () => void;
}

export function PlaylistFormModal({
  open,
  title,
  initialName = '',
  initialDescription = '',
  submitLabel = 'Create',
  onSubmit,
  onClose,
}: PlaylistFormProps) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setName(initialName);
      setDescription(initialDescription);
      window.setTimeout(() => inputRef.current?.focus(), 80);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const submit = () => {
    const n = name.trim();
    if (!n) return;
    onSubmit(n, description.trim());
    onClose();
  };

  return (
    <ModalShell onClose={onClose} className="max-w-[440px]">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-[19px] font-bold tracking-[-0.01em] text-white">{title}</h2>
        <button type="button" aria-label="Close" onClick={onClose} className="icon-btn h-8 w-8 bg-white/[0.07]">
          <X className="h-[17px] w-[17px]" />
        </button>
      </div>
      <div className="space-y-3">
        <div>
          <label className="eyebrow mb-1.5 block">Name</label>
          <input
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
            placeholder="My Playlist"
            maxLength={60}
            className="h-9 w-full rounded-lg border border-white/10 bg-white/[0.06] px-3 text-[14px] text-white placeholder:text-white/35 focus:border-white/25 focus:outline-none"
          />
        </div>
        <div>
          <label className="eyebrow mb-1.5 block">Description</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Add an optional description"
            rows={3}
            maxLength={240}
            className="w-full resize-none rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2.5 text-[14px] text-white placeholder:text-white/35 focus:border-white/25 focus:outline-none"
          />
        </div>
      </div>
      <div className="mt-5 flex items-center justify-end gap-2.5">
        <button type="button" onClick={onClose} className="btn-ghost">
          Cancel
        </button>
        <button type="button" onClick={submit} disabled={!name.trim()} className="btn-primary h-9 px-5 text-[14px]">
          {submitLabel}
        </button>
      </div>
    </ModalShell>
  );
}

/** Create-playlist modal wired to the global UI store. */
export function CreatePlaylistModal() {
  const open = useUIStore((s) => s.createPlaylistOpen);
  const setOpen = useUIStore((s) => s.setCreatePlaylistOpen);
  return (
    <PlaylistFormModal
      open={open}
      title="New Playlist"
      submitLabel="Create"
      onClose={() => setOpen(false)}
      onSubmit={(name, description) => {
        const pl = useLibraryStore.getState().createPlaylist(name, description);
        navigateTo(`/library/playlist/${pl.id}`);
      }}
    />
  );
}
