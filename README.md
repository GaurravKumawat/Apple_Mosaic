# Apple Music Web

A production-quality Apple Music web clone: Apple Music-style dark interface with extensive frosted-glass surfaces (252px blurred sidebar with Apple Music wordmark and search, editorial Home/New feeds, 4-column song rows, floating frosted player pill with hover volume slider, frosted Up Next / Lyrics side panel, mobile header + frosted bottom player + full-screen player), monochrome Playlists, album/artist/playlist pages and synced lyrics.

Interface details:

- **Sidebar**: just Home, New, Playlists and Library, plus **Settings** and **Sign In / Create Account** (or your account chip when signed in). Liked Songs, Recently Played, Downloads and your playlists all live inside **Library**.
- **Logos**: the Apple Music wordmark (`public/logo.png`) is tinted with CSS mask for the sidebar/mobile header, and the app icon (`public/Apple Music.png`) is used for the favicon, Apple touch icon and PWA manifest.
- **Search menu**: typing in a search field opens an Apple Music-style dark dropdown — plain text suggestions followed by rich rows with square artwork, title and a “Song/Video · Artist” / “Album · Artist” / “Artist · monthly audience” subtitle. `⌘`/`↑`/`↓`/`Enter` navigate it, and no “Search for …” footer or heading is shown.
- **Search page**: *Recently Searched* (Clear + rich artwork cards remembering the top result of each query) and a coloured *Browse Categories* tile grid. Results separate audio **Songs** from **Videos** using YouTube Music’s media type (`ATV` = song, `OMV`/`UGC` = video); videos carry a **Video** badge in rows/grids. Playback remains audio-only.
- **Media types**: every track carries `mediaType: 'song' | 'video'` and `videoType` (`ATV`, `OMV`, `UGC`, …) from YouTube Music. Audio songs stay in song lists and Trending/Best New Songs, while music videos are labelled and shown in their own sections; Clean Mode filters both by the same artist audience rules. Tracks also carry a hidden numeric `viewCount` (normalised from YouTube Music’s `9.2B views` / `11B plays` text) and the raw `plays` text; counts are not shown in the UI.
- **Settings**: a frosted modal opened from the sidebar (desktop and mobile drawer) with **Appearance** (5 themes, 6 accent colours, Reduce motion, reset), **Content** (Clean Mode + Remove videos), **Offline & Storage** (site cache status, Cache/Refresh/Clear site cache, *Auto-cache the whole site*, artwork cache stats/clear, *Cache artwork as it loads*, downloaded music summary) and **About** (shortcuts).
- **Clean Mode**: Settings → Content filters out `@handle` channels, fake covers, duplicates and random user playlists from search, suggestions and the YouTube Music playlists shown on Home / New / Playlists. Four modes: **Off** (no artist/channel/playlist filtering, but a 1M total play/view floor), **Light** (hide `@handle`/no-audience profiles and random user playlists, keep genuine smaller artists), **Medium (Recommended)** (50K+ monthly audience **or** subscribers), and **Heavy** (100K+). Separately from monthly audience, a hidden lifetime-total floor applies to every mode whenever YouTube Music supplies a track's actual play/view count: **1M (Off), 1.5M (Light), 2M (Medium), 3M (Heavy)**. Low-play covers and spam uploads are dropped even when the artist passes; tracks without a known count are kept. YouTube Music’s own editorial playlists always stay, and your Library/downloads are untouched. Artist cards, artist pages and suggestions show monthly audience/subscriber counts.
- **Remove videos**: an independent Settings → Content toggle that strips music videos from search (including the Videos section), suggestions, Home, New, artist pages, album/playlist tracks, Recently Searched video cards and autoplay (`hideVideos=1`). It works alongside any Clean Mode, leaves audio songs/playback intact, and never deletes saved library items or downloads.
- **Accounts & library sync**: **Sign In** and **Create Account** open an Apple Music-style account sheet (also from the mobile header / drawer). Accounts use **Supabase Auth** (email + password, hashed by Supabase and never sent to our own servers), and each user's library is stored in Supabase Postgres (`public.user_libraries`) protected by Row Level Security. Sessions use Supabase's refreshable bearer tokens and survive reloads. Signing in merges local + remote libraries (liked songs, playlists, recently played, search history and highlights) and syncs changes across every device signed in to that account; downloads stay on each device, and signed-out use still works entirely from localStorage. **Delete Account** uses a two-step confirmation (warning, then re-typing the account email) and calls the `delete_my_account()` RPC to permanently remove the auth user and synced library while leaving device-local downloads intact.
- **Artwork cache**: every cover image that loads is stored in the `am-images-v1` Cache Storage bucket (shared with the service worker's cache-first image handler), so artwork is downloaded once and then appears instantly — online or offline. Cached images that are already complete when React mounts are detected synchronously by `Artwork`, so they paint on the first frame instead of waiting behind a placeholder. Covers are trimmed to keep storage bounded.
- **Clean feeds**: YouTube Music “Radio” stations are filtered out of the hero, mixes and topic sections, so no radio banner or racy collage art appears on Home / New / Playlists.
- **Now Playing (mobile + PC)**: tapping the desktop player pill (or swiping the mobile now-playing pill up) opens the new Now Playing experience. On phones it's an iOS-style tray with a grabber: big artwork, title/favourite(★)/more(•••) row (no “Playing from” header, no download button, no volume slider), scrubber with time + **Dolby Atmos** badge, bold transport controls and a Lyrics / Audio / Queue toolbar. Swipe down (or drag the grabber) to dismiss with a springy tray animation. On PC the same structure opens as a landscape overlay: large artwork on the left, controls on the right; the toolbar swaps the right side between Now Playing, Lyrics, Audio and Queue.
- **Queue & AutoPlay**: the Queue screen shows the up-next list, *Add Songs to Queue*, and an **AutoPlay** (∞) section with similar songs. When the queue ends with ∞ on, the app keeps fetching similar-song radio continuations from the last track and plays forever; with no queued songs it shows *Continue Playing · AutoPlaying similar music*. The four pills are Shuffle, Repeat, Autoplay (∞) and Spatial Automix (crossfade on/off).
- **Audio options**: the middle toolbar button opens Spatial Audio & Automix, **Audio Quality** (Standard / High / Lossless — used for downloads; YouTube Music sources top out at 256 kbps AAC so true ALAC is not available) and **Sleep Timer** (5/15/30/45/60 min, End of Track, countdown + gentle fade-out pause).
- **Smooth crossfade**: the Spatial Automix pill toggles a real overlapping crossfade between tracks using two fixed persistent audio decks. On the initial Play gesture the Web Audio context is created/resumed and Safari’s audio session is set to `playback` (so the same decks keep playing and crossfading in the background/lock screen on supported iOS). The next track is preloaded on the spare deck, then both play together through a smoothstep equal-power 6-second curve (shorter for very short tracks). No extra audio elements are created mid-playback, keeping the system Now Playing session/scrubber attached to the active deck; Media Session position state is reported with the track’s metadata duration to avoid iOS’s doubled-duration display. The Queue screen shows *Crossfading…* during the blend; pausing mid-blend freezes both decks and resumes cleanly, blend completion is timer/event driven even when `requestAnimationFrame` is paused, and seeking or skipping cancels it without glitches.
- **Word-by-word lyrics**: lyrics are fetched from **Lastwave Lyrics** (`clashgram.org/v1/lyrics`), which provides TTML-based per-word timings. The active line fills each word smoothly from dim to bright in real time using the live audio clock (requestAnimationFrame), with background-vocal lines shown smaller/dimmer. Tracks without word timing use line-synced lyrics (Lastwave line sync or LRCLIB as fallback), and tracks absent from Lastwave fall back to LRCLIB.
- **Player pill**: fully rounded frosted pill; hovering the speaker icon slides out the frosted volume slider.
- **Mobile action tray**: the `•••` button on the mobile mini player slides up a frosted bottom sheet with every track action; drag the handle down (or tap outside) to dismiss. The full-screen player’s `•••` opens the same tray.
- **Download promo**: 10 seconds after opening the site, a one-time Apple Music-style sheet appears (built around `public/downloadpopup.png` with the collage hero, wordmark, “Download Feature is now available” headline, a short description and a blue **Start Listening** button). The **X** button (or Esc / backdrop) closes it; **Start Listening** closes it, goes to Home and starts playing if nothing is queued. It is shown only once per browser.
- **Quiet actions**: liking, queueing, downloading, copying links and similar actions happen without success toasts — only errors show a small frosted alert.

Audio metadata and recommendations come from YouTube Music (via public proxy APIs), artwork from the iTunes / Apple Music catalogue, word-synced lyrics from **Lastwave Lyrics** (with LRCLIB line-synced fallback), and full-track downloads are produced on the server by **yt-dlp**.

## Run it

```bash
npm install
npm run build      # tsc + vite build + injects the PWA precache manifest into dist/sw.js
npm start          # serves the production build on http://localhost:8787
```

- Desktop: `http://localhost:8787`
- Phone on the same Wi-Fi: `http://<your-lan-ip>:8787` (e.g. `http://192.168.0.106:8787`)
- Dev mode: `npm run dev` (API on `:8787`, Vite on `:5173`). The service worker is only registered in production builds.

## Deploy (Vercel frontend + serverless metadata + Docker backend)

Vercel serves the static Vite build and the same-origin metadata API (`api/gateway.mjs`): editorial feeds, search/suggestions, detail pages, stream candidate resolution, lyrics, artwork and the image proxy. The Docker backend (Render in production) is kept for yt-dlp `.m4a` downloads, long-running bulk ZIP jobs and the `/api/audio` relay fallback. Accounts and library sync go straight from the browser to Supabase (Auth + Postgres), so sign-in and sync stay responsive even when Render is cold. The repo includes `Dockerfile`, `docker-compose.yml` and `Caddyfile` for the backend.

### 1. Deploy the backend (VPS with Docker Compose)

On a Linux server with Docker + Compose and a DNS record pointing at it:

```bash
cp .env.example .env
# Edit .env: set BACKEND_DOMAIN=api.yourdomain.com
# and CORS_ORIGINS=https://apple-mosaic.vercel.app
docker compose --profile https up -d --build
```

- `https://BACKEND_DOMAIN/api/health` should return `{"ok":true,...}`. Caddy obtains and renews the HTTPS certificate automatically; ports 80 and 443 must be open.
- Downloaded/tagged files are stored in the `am-cache` volume (`/app/.cache`): downloads/tagged audio in `/app/.cache/downloads` + `/app/.cache/tagged`, so rebuilds and restarts keep them.
- For a local or plain-HTTP run, `docker compose up -d --build` exposes `http://localhost:8787`.
- The same `Dockerfile` works on managed Docker hosts (Railway, Render, Fly.io): set `CORS_ORIGINS` to the Vercel URL, attach a persistent volume/disk at `/app/.cache` to keep cached downloads across deploys, and use the HTTPS URL those platforms provide. A VPS is preferable for bulk ZIP downloads because it has no PaaS request timeout and no idle spin-down.
- The image bundles Linux `yt-dlp` and `ffmpeg`. Optional YouTube cookies can be mounted at `/app/bin/cookies.txt` (see the commented line in `docker-compose.yml`).
- Datacenter IPs may be challenged by YouTube more often than a home connection; downloads fall back to the relay chain automatically, and cookies/residential IPs make direct yt-dlp downloads more reliable.
- On hosts whose egress IP is blocked by YouTube (for example Render's free tier), the browser plays and downloads from the direct Invidious companion candidates using the listener's own connection, with `/api/audio` and `/api/download` as fallbacks. Bulk downloads use the same browser connection too: each selected track is fetched by the browser and uploaded one at a time for server-side tagging and ZIP assembly, so bulk jobs work even when the backend itself is blocked. Search falls back to the public YouTube Music search page when the InnerTube search API is blocked.

### 2. Configure Supabase (accounts + library sync)

Accounts and synced libraries live in Supabase, not on Render. In your Supabase project:

1. **Authentication → Providers → Email**: keep **Email** enabled. Turn **Confirm email** off for instant sign-up (turn it on later with custom SMTP for verified email).
2. **Authentication → URL Configuration**: set the **Site URL** to `https://apple-mosaic.vercel.app` and add redirect URLs `https://apple-mosaic.vercel.app/**`, `http://localhost:8787/**` and `http://localhost:5173/**`.
3. **SQL Editor → New query**: run this once to create the synced-library table and Row Level Security policies:

```sql
create table if not exists public.user_libraries (
  user_id uuid primary key references auth.users(id) on delete cascade,
  library jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_libraries enable row level security;

create policy "Users can read own library"
  on public.user_libraries for select
  using (auth.uid() = user_id);

create policy "Users can insert own library"
  on public.user_libraries for insert
  with check (auth.uid() = user_id);

create policy "Users can update own library"
  on public.user_libraries for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete own library"
  on public.user_libraries for delete
  using (auth.uid() = user_id);
```

4. **Account deletion**: run [`scripts/supabase-delete-account.sql`](scripts/supabase-delete-account.sql) once in **SQL Editor → New query**. It creates a `security definer` RPC, `public.delete_my_account()`, granted only to `authenticated`; it deletes `auth.users` for `auth.uid()` (and cascades `public.user_libraries`) so the browser can permanently delete only the signed-in user without any `service_role` key.
   - **Cross-device handoff**: also run [`scripts/supabase-playback.sql`](scripts/supabase-playback.sql) once to create `public.user_playback` with per-user RLS. Signed-in browsers then sync queue, track, position and active Best Part state and offer “Continue from iPhone at 2:14” on another device. If the table is missing the app silently keeps working without handoff.
   - **Private Listening**: the Account/profile sheet has an incognito-style toggle (session-scoped). It skips Recently Played, Mosaic Rewrapped stats, Best Part auto-start counts, handoff sync and player localStorage persistence, with a discreet indicator in the sidebar/header.
   - **Data & Backup**: Settings → Data exports site-owned CSV backups (Liked Songs, Playlists, Best Parts) and imports only CSVs carrying the Apple Mosaic magic/version header and exact column schema; unknown or edited CSVs are rejected.
   - **Crossfade Studio / Lyrics translation**: Settings → Playback has a 0–12s crossfade slider with presets. The Lyrics view has a Translate button with a language picker, backed by `/api/translate` (same Express and Vercel gateway routes).
   - **Auto Best Part**: playing the same saved Best Part 3 times enables automatic trimmed starts for that song on normal playback (with a menu option to disable it).
   - **Mosaic Rewrapped**: local-only listening stats (time, plays, streak, top artists, longest queue, most-replayed Best Parts) are available from the Account/profile sheet and never uploaded.
5. Copy the **Project URL** and **Publishable key** (or legacy `anon` key) from **Project Settings → API**. Never expose the `secret` / `service_role` key in a `VITE_*` variable.

### 3. Point Vercel at the backend and Supabase

In the Vercel project, open **Settings → Environment Variables** and add (for Production and Preview):

- `VITE_API_BASE_URL` = `https://api.yourdomain.com` (no `/api` suffix; use `http://localhost:8787` only for local split testing)
- `VITE_SUPABASE_URL` = `https://<project-ref>.supabase.co`
- `VITE_SUPABASE_ANON_KEY` = your Supabase publishable/anon key

Then redeploy the project. Vite bakes these values in at build time. Downloads (`/api/download/:id`, `/api/download/bulk`) and the `/api/audio/:id` relay fallback use `VITE_API_BASE_URL`; browsing, search, lyrics, artwork, images and `/api/stream` stay same-origin and are served by Vercel Functions. For local development, put the two `VITE_SUPABASE_*` values in `.env` and leave `VITE_API_BASE_URL` unset (Vite proxy / same-origin Express).

On `*.vercel.app` hosts the app routes Supabase Auth/PostgREST through the same-origin `/sb/*` rewrite in `vercel.json`, which Vercel proxies to the Supabase project. That keeps sign-in and library sync working even on networks/ISPs where `*.supabase.co` is blocked or resolved incorrectly (the browser only needs to reach Vercel). On other origins the configured `VITE_SUPABASE_URL` is used directly. If you fork the project and point `vercel.json` at your own Supabase project, update the `/sb/:path*` destination there too.

`vercel.json` rewrites `/api/:path*` to the single `api/gateway.mjs` function (configured for the `bom1` region, 30 s max duration) and app routes such as `/library` and `/search` to `index.html`, so deep links and reloads work while static assets (including `/sw.js`) are still served directly. Metadata responses are cached at Vercel's edge with `s-maxage` + `stale-while-revalidate`.

## Downloads & offline listening

Every track's `•••` menu (song rows, album/playlist pages, right-click, player dock, mobile mini-player tray, mobile full-screen player) has two download options:

| Option | What it does |
| --- | --- |
| **Download .m4a File** | Saves the full AAC (itag 140) `.m4a` as a browser file download (`Artist - Title.m4a`). The browser first tries the direct companion candidates from `/api/stream` so it works even when the backend egress is blocked, then falls back to `/api/download/:id` (Range supported). |
| **Save for Offline** | Fetches the same `.m4a` and stores it (plus metadata and cover thumbnail) as Blobs in IndexedDB (`am-offline`), so the track plays with **zero network**. |

How the server produces files (`server/download.mjs`):

1. **yt-dlp** (bundled at `bin/yt-dlp.exe`, or `YTDLP_PATH`, or `yt-dlp` on `PATH`) extracts format 140 directly as `.m4a`.
2. If yt-dlp is missing or YouTube rejects the request, it falls back to the same proxy relay chain used for streaming (`server/stream.mjs`).
3. Finished files are cached on disk in `.cache/downloads` (or `DOWNLOAD_CACHE_DIR`) for 7 days, so repeat downloads are instant. At most two yt-dlp processes run at once.

To update yt-dlp later: `bin\yt-dlp.exe -U` or replace `bin/yt-dlp.exe` with a newer release.

Manage saved tracks in **Library → Downloads**: play/shuffle the collection, see sizes and total storage, remove individual downloads, or right-click / `•••` for queue options.

### Bulk library download (multiple tagged `.m4a` files)

In **Liked Songs**, **Recently Played** and your **user playlists**, press **Select** to enter multi-select mode, tick songs (or **Select All**), then press **Download .m4a (N)** in the floating action bar.

- The browser fetches each selected track sequentially using the same working path as individual `.m4a` downloads, uploads it one at a time to the server for tagging, then the server streams a single ZIP (`<list name> - N songs.zip`) containing one `.m4a` per selected track. The floating bar shows preparation progress and the pacing countdown; direct server-side fetching remains available for plain API calls when the host can reach YouTube.
- Every file is tagged for Apple Music compatibility:
  - `title`, `artist`, `album`, `album artist`, `date` (year) and `track` number (from the album details when available),
  - high-resolution Apple Music artwork from the iTunes catalogue embedded directly as the front cover (`attached_pic`, MJPEG),
  - plain lyrics from LRCLIB embedded as the lyrics tag.
- Audio is copied without re-encoding (`-c:a copy`). Tagged files are cached in `.cache/tagged` (override with `TAGGED_CACHE_DIR`), and ffmpeg is bundled through `@ffmpeg-installer/ffmpeg` (override with `FFMPEG_PATH`).
- Any track that fails is skipped and listed in `Failed downloads.txt` inside the ZIP instead of aborting the whole download.
- **Gentle randomised pacing**: tracks are processed strictly one at a time with human-like random intervals so bulk jobs don’t trip YouTube / iTunes / LRCLIB rate limits:
  - between prepared tracks: the server returns a random **8–20 s** gap for the browser to wait before fetching the next song,
  - every **5** tracks: an extra random **30–55 s** cooldown pause,
  - final ZIP assembly from prepared tagged files uses a tiny **0.25–0.9 s** jitter (no network is touched).
  - All values are configurable with the `BULK_*` environment variables listed below.

## Offline site

The app is a PWA-style offline shell:

- `public/sw.js` is a service worker that precaches the app shell (from a build-time manifest injected into `dist/sw.js` by `scripts/inject-sw.mjs`) and caches static assets at runtime. Navigations are network-first with the cached shell as fallback; artwork images (`/api/img`, mzstatic, ytimg, googleusercontent) are served cache-first from `am-images-v1`; other `/api/*` is never intercepted.
- `src/store/offline.ts` tracks connectivity and cache status. All site-cache controls live in **Settings → Offline & Storage** (there is no offline banner on Library or Downloads): status with progress, **Cache Site / Refresh Cache**, **Clear Site Cache**, and **Auto-cache the whole site**. When auto-cache is on, the whole app shell is saved in the background on first load and whenever it is missing. While disconnected, the desktop sidebar shows an *"Offline — downloads only"* indicator.
- **Artwork cache**: `src/lib/imageCache.ts` observes every `<img>` load (plus the service worker's image handler) and stores covers in `am-images-v1`; stats and **Clear Artwork Cache** are in Settings, and the *Cache artwork as it loads* toggle can disable it.
- When offline:
  - The app opens from the service worker cache (reload / reopen works).
  - Saved downloads play from IndexedDB Blobs; liked songs, recently played, user playlists and the download list keep working.
  - Pages that need fresh data (Home, New, Playlists, Search, editorial pages) show a friendly *"You're offline"* state with a shortcut to Downloads.
  - Non-downloaded tracks show *"You're offline — only downloaded music can be played."*
- Downloaded music and the site cache are per browser/device — each phone or computer keeps its own copies.
- The offline site feature requires the production build (`npm run build && npm start`), since the service worker is skipped in Vite dev mode. Browsers also require `localhost` or HTTPS (or a LAN HTTP origin, which Chrome allows for service workers on private IPs in most cases — if a phone browser refuses to register the SW on plain HTTP, offline downloads still work; only the offline app shell needs the SW).

## Project layout

```
api/
  gateway.mjs    Vercel Function: metadata, search, stream candidates, lyrics, artwork, image proxy
server/
  index.mjs      Express API + static dist serving (SPA fallback)
  ytmusic.mjs    InnerTube metadata, curated editorial feeds, search
  stream.mjs     Invidious companion race → Cobalt → same-origin relay
  download.mjs   yt-dlp download engine + disk cache + relay fallback
  tagger.mjs     Embeds metadata, iTunes artwork and plain lyrics into .m4a via ffmpeg
  bulk.mjs       Streaming ZIP writer for bulk library downloads
  media.mjs      Artwork (iTunes + Apple Music page fallback) & lyrics (Lastwave word sync + LRCLIB fallback)
  imgproxy.mjs   Same-origin image proxy for YouTube/Google artwork hosts
  cache.mjs      TTL cache + fetch helpers
src/
  store/player.ts      Audio engine, queue, offline blob playback, Media Session
  store/downloads.ts   IndexedDB offline downloads
  store/offline.ts     Connectivity + site cache state
  store/settings.ts    Persisted theme / accent / caching preferences
  store/library.ts     Liked songs, recent, user playlists, search history + highlight cards (localStorage)
  lib/imageCache.ts    Persistent artwork cache (Cache Storage) + stats/clear
  components/SettingsModal.tsx
  pages/Downloads.tsx  Library → Downloads UI
public/
  sw.js, manifest.webmanifest, logo.png (wordmark), Apple Music.png (app icon), favicon.svg
scripts/inject-sw.mjs   Post-build SW manifest/cache-version injection
bin/yt-dlp.exe          Bundled yt-dlp binary (Windows)
```

## API quick reference

In split hosting, Vercel Functions (`api/gateway.mjs`) serve every route below except `GET /api/download/:id`, `POST /api/download/bulk`, `POST /api/download/bulk/prepare` and `GET /api/audio/:id`, which run on the Docker backend. Accounts and library sync are not on this API at all — the frontend calls Supabase Auth (`/auth/v1/*`) and PostgREST (`/rest/v1/user_libraries`) directly. The Express server exposes all `/api` routes for local development and combined hosting.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/download/:id?title=&artist=&quality=` | Download full `.m4a` (yt-dlp → relay fallback, Range supported, `X-Download-Source` header; `quality=standard\|high\|lossless`) |
| `POST /api/download/bulk/prepare?job=&quality=&meta=` | Browser-assisted bulk preparation: raw audio body plus base64url track metadata; tags the track into the job cache and returns the next pacing delay |
| `POST /api/download/bulk` | Bulk download ZIP of tagged `.m4a` files. Body (JSON or form): `tracks` = array of track objects, `name` = archive/list name, `quality`, optional `job` + `prepErrors` from browser preparation |
| `GET /api/audio/:id` | Range-aware streaming relay |
| `GET /api/stream/:id` | Stream candidate list |
| `GET /api/autoplay/:id` | Endless Autoplay / Continue Playing radio (`{ tracks }`) seeded from a video id (`&hideVideos=1` filters videos) |
| `GET /api/home`, `/api/new`, `/api/playlists`, `/api/mood` | Editorial feeds (`&clean=light\|medium\|heavy` filters playlists to YouTube Music editorial/verified owners; `&hideVideos=1` removes video sections/tracks) |
| `GET /api/search?q=` | Search (top, songs, videos, albums, artists, playlists; `&clean=light\|medium\|heavy` applies Clean Mode filtering including hidden view thresholds; `&hideVideos=1` removes music videos; tracks include `mediaType`/`videoType`/`viewCount`) |
| `GET /api/suggest?q=` | Live suggestions: `{ suggestions: string[], items: rich song/album/artist/playlist rows }` (`&clean=` and `&hideVideos=1` supported) |
| `GET /api/album/:id`, `/api/playlist/:id`, `/api/artist/:id` | Detail pages (`&hideVideos=1` filters video tracks) |
| `GET /api/artwork?kind=song\|album\|artist&title=&artist=&album=` | Official artwork |
| `GET /api/lyrics?title=&artist=&album=&duration=&id=` | Word/line-synced lyrics from Lastwave Lyrics (using `yt_id` when `id` is given), falling back to LRCLIB |
| `GET /api/img?u=` | Same-origin image proxy (YouTube/Google thumbnails) |
| `GET /api/health` | Health probe used for connectivity detection |

## Environment variables

- `PORT` (default `8787`)
- `VITE_SUPABASE_URL` — Supabase project URL (e.g. `https://<project-ref>.supabase.co`) used by the frontend for accounts and library sync.
- `VITE_SUPABASE_ANON_KEY` — Supabase **publishable** key (or legacy `anon` public key). Public by design; access is enforced by Supabase Auth and Row Level Security. Never use the `secret` / `service_role` key here.
- `VITE_API_BASE_URL` — frontend build-time Docker backend origin for split hosting (e.g. `https://api.yourdomain.com`, no `/api` suffix). Used for downloads, bulk ZIP downloads and the `/api/audio` relay fallback; metadata, search, lyrics, artwork, images and `/api/stream` are same-origin Vercel Functions. Empty means same-origin / Vite dev proxy.
- `CORS_ORIGINS` — comma-separated list of frontend origins allowed to call the API (default `*`). Set to `https://apple-mosaic.vercel.app` in production, plus any preview URLs you use. Needed when the Vercel frontend calls downloads/audio on the Docker backend.
- `YTDLP_PATH` — custom yt-dlp executable
- `YTDLP_COOKIES` — optional Netscape-format `cookies.txt` file for an authenticated (Premium) YouTube session. This unlocks genuine 256 kbps AAC (itag 141) downloads where YouTube offers them. Alternatively save the file as `bin/cookies.txt` or `cookies.txt` in the project root. Without cookies, YouTube anonymously serves at most ~130 kbps AAC (itag 140); nothing is ever transcoded/upscaled, audio is copied as-is (`-c:a copy`).
- `DOWNLOAD_CACHE_DIR` — where downloaded `.m4a` files are cached
- `INVIDIOUS_INSTANCES`, `COBALT_INSTANCES` — override proxy lists for streaming/download fallback
- `LASTWAVE_API_BASE` — override the Lastwave Lyrics API base URL (default `https://clashgram.org`)
- `TAGGED_CACHE_DIR` — where bulk-download tagged `.m4a` files are cached (default `.cache/tagged`)
- `FFMPEG_PATH` — custom ffmpeg executable for embedding metadata/artwork/lyrics (defaults to the bundled `@ffmpeg-installer/ffmpeg` binary)
- Bulk pacing: `BULK_MIN_INTERVAL_MS` (8000), `BULK_MAX_INTERVAL_MS` (20000), `BULK_PAUSE_EVERY` (5), `BULK_PAUSE_MIN_MS` (30000), `BULK_PAUSE_MAX_MS` (55000), `BULK_CACHED_MIN_MS` (250), `BULK_CACHED_MAX_MS` (900)

## Credits

- Word-synced lyrics: [Lastwave Lyrics](https://clashgram.org) ([source](https://github.com/Clash-Projects/LastWaveLyricsAPI)), with line-synced fallback from [LRCLIB](https://lrclib.net). Lyrics belong to their respective owners.
