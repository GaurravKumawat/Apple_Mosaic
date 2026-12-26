import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import { api } from '../lib/api';
import { useLibraryStore } from '../store/library';
import { usePlayerStore } from '../store/player';
import { useSettingsStore } from '../store/settings';
import { imgUrl } from '../lib/img';
import { artistNames, cn, trackMediaLabel } from '../lib/format';
import { openCard } from '../lib/play';
import type { RecentSearchHighlight, SearchEntity } from '../types';

interface SearchBoxProps {
  variant?: 'sidebar' | 'bar' | 'hero';
  autoFocus?: boolean;
  className?: string;
  initialValue?: string;
  onSubmitted?: () => void;
  /** Show a "Cancel" button next to the field (mobile search). */
  onCancel?: () => void;
  /** Override the floating suggestion panel's positioning classes. */
  popoverClassName?: string;
}

export function searchKindLabel(kind: SearchEntity['kind']): string {
  return kind === 'song' ? 'Song' : kind === 'album' ? 'Album' : kind === 'artist' ? 'Artist' : 'Playlist';
}

export function highlightFromItem(item: SearchEntity, query: string): RecentSearchHighlight {
  if (item.kind === 'song') {
    return {
      query,
      kind: 'song',
      ...(item.mediaType ? { mediaType: item.mediaType } : {}),
      id: item.id,
      title: item.title,
      subtitle: artistNames(item.artists),
      thumbnail: item.thumbnail,
    };
  }
  if (item.kind === 'album') {
    return { query, kind: 'album', id: item.id, title: item.title, subtitle: artistNames(item.artists), thumbnail: item.thumbnail };
  }
  if (item.kind === 'artist') {
    return { query, kind: 'artist', id: item.id, title: item.name, subtitle: item.subtitle || 'Artist', thumbnail: item.thumbnail };
  }
  return { query, kind: 'playlist', id: item.id, title: item.title, subtitle: item.author || 'Playlist', thumbnail: item.thumbnail };
}

function suggestionSubtitle(item: SearchEntity): string {
  if (item.kind === 'song') return `${trackMediaLabel(item)} · ${artistNames(item.artists)}`;
  if (item.kind === 'album') return `Album · ${artistNames(item.artists)}`;
  if (item.kind === 'artist') return item.subtitle ? `Artist · ${item.subtitle}` : 'Artist';
  return `Playlist · ${item.author || 'Playlist'}`;
}

function SuggestionArt({ item }: { item: SearchEntity }) {
  const [failed, setFailed] = useState(false);
  const src = imgUrl(item.thumbnail);
  const round = item.kind === 'artist' ? 'rounded-full' : 'rounded-[4px]';
  return (
    <span className={cn('relative grid h-[34px] w-[34px] shrink-0 place-items-center overflow-hidden bg-white/[0.08]', round)}>
      {src && !failed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="text-[13px] font-semibold text-white/45">
          {(item.kind === 'artist' ? item.name : item.title || '?').slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}

export function SearchBox({
  variant = 'bar',
  autoFocus,
  className,
  initialValue = '',
  onSubmitted,
  onCancel,
  popoverClassName,
}: SearchBoxProps) {
  const navigate = useNavigate();
  const cleanMode = useSettingsStore((s) => s.cleanMode);
  const hideVideos = useSettingsStore((s) => s.hideVideos);
  const [value, setValue] = useState(initialValue);
  const [focused, setFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [items, setItems] = useState<SearchEntity[]>([]);
  const [pending, setPending] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  useEffect(() => {
    if (autoFocus) {
      const t = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }
  }, [autoFocus]);

  useEffect(() => {
    const q = value.trim();
    if (!q) {
      setSuggestions([]);
      setItems([]);
      setPending(false);
      return;
    }
    const ctrl = new AbortController();
    setSuggestions([]);
    setItems([]);
    setPending(true);
    const t = window.setTimeout(() => {
      api
        .suggest(q, ctrl.signal)
        .then((r) => {
          setSuggestions((r.suggestions || []).slice(0, 5));
          setItems((r.items || []).slice(0, 8));
          setPending(false);
        })
        .catch((err) => {
          if (err?.name !== 'AbortError') setPending(false);
        });
    }, 170);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [value, cleanMode, hideVideos]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setFocused(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, []);

  const close = () => {
    setFocused(false);
    setHighlight(-1);
    inputRef.current?.blur();
  };

  const submit = (q: string) => {
    const query = q.trim();
    if (!query) return;
    useLibraryStore.getState().addSearch(query);
    close();
    onSubmitted?.();
    navigate(`/search?q=${encodeURIComponent(query)}`);
  };

  const selectItem = (item: SearchEntity) => {
    const query = value.trim() || (item.kind === 'artist' ? item.name : item.title);
    useLibraryStore.getState().addSearch(query, highlightFromItem(item, query));
    close();
    onSubmitted?.();
    if (item.kind === 'song') {
      usePlayerStore.getState().playTrack(item, { type: 'search', name: `Search: ${query}` });
    } else {
      openCard(item);
    }
  };

  const trimmed = value.trim();
  const hasContent = trimmed.length > 0;
  const flatCount = hasContent ? suggestions.length + items.length : 0;

  const activateHighlight = () => {
    if (highlight < 0) {
      submit(value);
      return;
    }
    if (highlight < suggestions.length) {
      submit(suggestions[highlight]);
    } else {
      const item = items[highlight - suggestions.length];
      if (item) selectItem(item);
    }
  };

  const height = variant === 'sidebar' ? 'h-8' : variant === 'hero' ? 'h-9' : 'h-8';
  const text = variant === 'hero' ? 'text-[15px]' : 'text-[14px]';
  const hasResults = suggestions.length > 0 || items.length > 0;
  const showPanel = focused && hasContent && (hasResults || !pending);
  const showRightIcons = focused || !!value;

  return (
    <div ref={wrapRef} className={cn('relative flex items-center gap-3', className)}>
      <div
        className={cn(
          'group flex w-full items-center gap-1.5 rounded-md bg-white/[0.08] px-2.5 backdrop-blur-xl transition-all duration-150 hover:bg-white/[0.12]',
          height,
          focused && 'bg-white/[0.14] ring-2 ring-[#0a84ff]/90',
        )}
        onClick={() => inputRef.current?.focus()}
      >
        {!showRightIcons && (
          <Search className="h-[15px] w-[15px] shrink-0 text-white/55" strokeWidth={2.2} />
        )}
        <input
          ref={inputRef}
          type="search"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setHighlight(-1);
          }}
          onFocus={() => setFocused(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setHighlight((h) => (flatCount ? Math.min(flatCount - 1, h + 1) : -1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHighlight((h) => Math.max(-1, h - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              activateHighlight();
            } else if (e.key === 'Escape') {
              close();
              onCancel?.();
            }
          }}
          placeholder="Search"
          aria-label="Search Apple Music"
          aria-expanded={showPanel}
          autoComplete="off"
          spellCheck={false}
          className={cn('min-w-0 flex-1 bg-transparent text-white placeholder:text-white/45 focus:outline-none', text)}
        />
        {value && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={(e) => {
              e.stopPropagation();
              setValue('');
              setSuggestions([]);
              setItems([]);
              setHighlight(-1);
              inputRef.current?.focus();
            }}
            className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-white/50 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-[14px] w-[14px]" strokeWidth={2.4} />
          </button>
        )}
        {showRightIcons && (
          <Search className="h-[15px] w-[15px] shrink-0 text-white/55" strokeWidth={2.2} />
        )}
      </div>

      {onCancel && (
        <button type="button" onClick={onCancel} className="shrink-0 text-[15px] text-accent">
          Cancel
        </button>
      )}

      {showPanel && (
        <div
          role="dialog"
          aria-label="Search suggestions"
          className={cn(
            'search-pop scroll-area ios-pop absolute top-[calc(100%+6px)] z-[70] max-h-[min(72vh,460px)] overflow-y-auto overscroll-contain rounded-[10px] py-1.5',
            popoverClassName || 'left-0 right-0',
          )}
        >
          {suggestions.map((s, i) => (
            <button
              key={`s-${s}`}
              type="button"
              onMouseEnter={() => setHighlight(i)}
              onClick={() => submit(s)}
              className={cn(
                'flex h-[30px] w-full items-center px-3 text-left text-[13.5px] transition-colors duration-75',
                highlight === i ? 'bg-white/[0.12] text-white' : 'text-white/90 hover:bg-white/[0.07]',
              )}
            >
              <span className="truncate">{s}</span>
            </button>
          ))}
          {suggestions.length > 0 && items.length > 0 && <div className="my-1 h-px bg-white/[0.07]" />}
          {items.map((item, idx) => {
            const i = suggestions.length + idx;
            const title = item.kind === 'artist' ? item.name : item.title;
            return (
              <button
                key={`i-${item.kind}-${item.id}-${idx}`}
                type="button"
                onMouseEnter={() => setHighlight(i)}
                onClick={() => selectItem(item)}
                className={cn(
                  'flex w-full items-center gap-2.5 px-2.5 py-[5px] text-left transition-colors duration-75',
                  highlight === i ? 'bg-white/[0.12]' : 'hover:bg-white/[0.07]',
                )}
              >
                <SuggestionArt item={item} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium leading-[1.35] text-white">{title}</span>
                  <span className="mt-[1px] block truncate text-[11.5px] leading-[1.35] text-white/50">
                    {suggestionSubtitle(item)}
                  </span>
                </span>
              </button>
            );
          })}
          {suggestions.length === 0 && items.length === 0 && !pending && (
            <p className="px-3 py-2 text-[13px] text-white/45">No results</p>
          )}
        </div>
      )}
    </div>
  );
}
