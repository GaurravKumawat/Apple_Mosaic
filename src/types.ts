export interface ArtistRef {
  name: string;
  id?: string;
}

export interface Track {
  kind: 'song';
  /** Audio song/track vs YouTube music video. Older cached tracks may omit this. */
  mediaType?: 'song' | 'video';
  /** Raw YouTube Music video type without prefix (ATV, OMV, UGC, …). */
  videoType?: string;
  id: string;
  title: string;
  artists: ArtistRef[];
  album?: { name: string; id?: string };
  duration: number;
  thumbnail: string;
  explicit?: boolean;
  /** YouTube Music display text, e.g. "9.2B views" or "11B plays". */
  plays?: string;
  /** Normalised hidden play/view count used for Clean Mode quality filtering. */
  viewCount?: number;
}

export interface AlbumCard {
  kind: 'album';
  id: string;
  title: string;
  artists: ArtistRef[];
  year?: string;
  thumbnail: string;
  explicit?: boolean;
  subtitle?: string;
  topic?: string;
}

export interface PlaylistCard {
  kind: 'playlist';
  id: string;
  title: string;
  author?: string;
  trackCount?: string;
  thumbnail: string;
  subtitle?: string;
  topic?: string;
}

export interface ArtistCard {
  kind: 'artist';
  id: string;
  name: string;
  thumbnail: string;
  subtitle?: string;
}

export interface MoodTile {
  kind: 'mood';
  name: string;
  browseId?: string;
  params: string;
  color?: string;
}

export type MediaCard = AlbumCard | PlaylistCard | ArtistCard;

export type SectionLayout = 'cards' | 'songs' | 'circle' | 'moods';

export interface Section {
  title: string;
  subtitle?: string;
  layout: SectionLayout;
  items: any[];
  more?: string;
}

export interface HeroCard {
  eyebrow: string;
  title: string;
  subtitle: string;
  description: string;
  image: string;
  thumbnail: string;
  kind: 'album' | 'playlist' | 'artist' | 'song';
  id: string;
  topic?: string;
}

export interface HomeData {
  hero: HeroCard[];
  sections: Section[];
  moods: MoodTile[];
}

export interface NewData {
  hero: HeroCard[];
  bestNewSongs: Track[];
  newThisWeek: AlbumCard[];
  freshMixes: PlaylistCard[];
  sections: Section[];
  moods: MoodTile[];
}

export interface PlaylistsData {
  mixes: PlaylistCard[];
  moods: MoodTile[];
  charts: PlaylistCard[];
  fresh: AlbumCard[];
  topics: { key: string; title: string; subtitle: string }[];
}

export interface MoodData {
  name: string;
  playlists: (PlaylistCard | AlbumCard)[];
  total: number;
}

export interface SearchResults {
  query: string;
  top: Track | MediaCard | null;
  songs: Track[];
  videos: Track[];
  albums: AlbumCard[];
  artists: ArtistCard[];
  playlists: PlaylistCard[];
}

export type SearchEntity = Track | MediaCard;

export interface SuggestResponse {
  suggestions: string[];
  items: SearchEntity[];
}

/** Rich card shown under "Recently Searched" on the Search page. */
export interface RecentSearchHighlight {
  query: string;
  kind: 'song' | 'album' | 'artist' | 'playlist';
  mediaType?: 'song' | 'video';
  id: string;
  title: string;
  subtitle: string;
  thumbnail: string;
}

export interface AlbumDetail {
  kind: 'album';
  id: string;
  title: string;
  artists: ArtistRef[];
  year?: string;
  type: string;
  description: string;
  thumbnail: string;
  explicit?: boolean;
  tracks: Track[];
  totalSeconds: number;
  related: Section[];
}

export interface PlaylistDetail {
  kind: 'playlist';
  id: string;
  title: string;
  author: string;
  year?: string;
  description: string;
  thumbnail: string;
  trackCount: number;
  tracks: Track[];
  related: Section[];
}

export interface ArtistDetail {
  kind: 'artist';
  id: string;
  name: string;
  thumbnail: string;
  description: string;
  monthlyAudience?: string;
  subscriberCount?: string;
  topSongs: Track[];
  sections: Section[];
}

export interface StreamCandidate {
  url: string;
  type: 'invidious' | 'innertube' | 'cobalt' | 'relay' | 'offline';
  itag?: string;
  mime?: string;
  bitrate?: number;
  instance?: string;
}

export interface StreamInfo {
  videoId: string;
  title?: string;
  lengthSeconds?: number;
  candidates: StreamCandidate[];
}

export interface LyricWord {
  /** Word text — may end with whitespace that separates it from the next word. */
  text: string;
  /** Start time in seconds. */
  time: number;
  /** End time in seconds (derived from the next word / line end when absent). */
  end?: number;
}

export interface LyricLine {
  time: number;
  text: string;
  /** Line end time in seconds, when provided by the provider. */
  end?: number;
  /** Word-level timings for karaoke-style fill; absent on plain line-synced lyrics. */
  words?: LyricWord[];
  /** Background vocal line (shown smaller/dimmer). */
  bg?: boolean;
}

export interface LyricsResult {
  found: boolean;
  synced: boolean;
  /** True when lines carry per-word timings. */
  wordSynced?: boolean;
  lines: LyricLine[] | null;
  plain: string | null;
  instrumental?: boolean;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  source?: string;
}

export interface UserPlaylist {
  id: string;
  name: string;
  description: string;
  tracks: Track[];
  createdAt: number;
  updatedAt: number;
}

export type PlayContextType = 'album' | 'playlist' | 'artist' | 'search' | 'library' | 'single' | 'mood' | 'queue';

export interface PlayContext {
  type: PlayContextType;
  id?: string;
  name: string;
}

export interface Toast {
  id: number;
  message: string;
  icon?: 'heart' | 'plus' | 'check' | 'info' | 'alert' | 'queue';
}

/** Signed-in playback state shared between devices for "Continue from …". */
export interface PlaybackHandoff {
  trackId: string;
  trackTitle: string;
  trackArtist: string;
  thumbnail: string;
  progress: number;
  duration: number;
  playRange: { trackId: string; start: number; end: number } | null;
  queue: Track[];
  index: number;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  autoplay: boolean;
  spatialMix: boolean;
  context: PlayContext | null;
  autoStart: number;
  isPlaying: boolean;
  savedAt: number;
}
