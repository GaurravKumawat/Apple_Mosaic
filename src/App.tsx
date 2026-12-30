import { useEffect } from 'react';
import { Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { RightPanel } from './components/RightPanel';
import { PlayerDock } from './components/PlayerDock';
import { MiniPlayer } from './components/MiniPlayer';
import { FullscreenPlayer } from './components/FullscreenPlayer';
import { ContextMenu } from './components/ContextMenu';
import { TrackTray } from './components/TrackTray';
import { DownloadPromo } from './components/DownloadPromo';
import { Toasts } from './components/Toasts';
import { AddToPlaylistModal, CreatePlaylistModal } from './components/Modals';
import { SettingsModal } from './components/SettingsModal';
import { AuthModal } from './components/AuthModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { BestPartModal } from './components/BestPartModal';
import { BestPartDownloadDialog } from './components/BestPartDownloadDialog';
import { DesktopNowPlaying } from './components/DesktopNowPlaying';
import { HandoffPrompt } from './components/HandoffPrompt';
import { RewrappedModal } from './components/RewrappedModal';
import { Home } from './pages/Home';
import { New } from './pages/New';
import { Playlists } from './pages/Playlists';
import { Mood } from './pages/Mood';
import { Search } from './pages/Search';
import { Album } from './pages/Album';
import { Playlist } from './pages/Playlist';
import { Artist } from './pages/Artist';
import { Library } from './pages/Library';
import { LikedSongs } from './pages/LikedSongs';
import { Recent } from './pages/Recent';
import { UserPlaylist } from './pages/UserPlaylist';
import { NotFound } from './pages/NotFound';
import { Downloads } from './pages/Downloads';
import { setNavigator } from './lib/nav';
import { cn } from './lib/format';
import { usePlayerStore } from './store/player';
import { useUIStore } from './store/ui';
import { useDownloadsStore } from './store/downloads';
import { useOfflineStore } from './store/offline';
import { useAuthStore } from './store/auth';
import { initLibrarySync } from './lib/librarySync';
import { initPlaybackSync } from './lib/playbackSync';
import { initStatsTracker } from './lib/statsTracker';
import { installImageCache } from './lib/imageCache';

function NavigationBridge() {
  const navigate = useNavigate();
  useEffect(() => {
    setNavigator((to, opts) => {
      if (typeof to === 'number') navigate(to);
      else navigate(to, opts);
    });
  }, [navigate]);
  return null;
}

function ScrollReset() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    document.getElementById('main-scroll')?.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname, search]);
  return null;
}

function Shortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const ui = useUIStore.getState();
      const modalOpen = !!ui.menu || !!ui.addToPlaylistTrack || ui.createPlaylistOpen || !!ui.trayTrack || ui.settingsOpen || ui.rewrappedOpen || ui.nowPlayingOpen || ui.authOpen || !!ui.confirmDialog || !!ui.bestPartTrack || !!ui.downloadPrompt;

      if (e.key === 'Escape') {
        // Overlays (menus, tray, settings, dialogs) close themselves first.
        if (ui.menu || ui.trayTrack || ui.addToPlaylistTrack || ui.createPlaylistOpen || ui.settingsOpen || ui.rewrappedOpen || ui.authOpen || ui.confirmDialog || ui.bestPartTrack || ui.downloadPrompt) return;
        if (ui.nowPlayingOpen) {
          ui.setNowPlayingOpen(false);
          return;
        }
        if (ui.fullscreen) {
          ui.setFullscreen(false, 'now');
          return;
        }
        if (ui.panel !== 'none') {
          ui.setPanel('none');
          return;
        }
      }

      if (typing || modalOpen) return;

      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const input = document.querySelector<HTMLInputElement>('input[type="search"]');
        if (input) {
          e.preventDefault();
          input.focus();
        }
        return;
      }

      const player = usePlayerStore.getState();
      if (e.code === 'Space' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (!player.queue.length) return;
        e.preventDefault();
        player.toggle();
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowRight') {
        e.preventDefault();
        player.next();
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowLeft') {
        e.preventDefault();
        player.prev();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return null;
}

export default function App() {
  const location = useLocation();
  const hasTrack = usePlayerStore((s) => s.queue.length > 0);

  // Restore offline downloads (IndexedDB) and wire up connectivity + service worker.
  useEffect(() => {
    void useDownloadsStore.getState().hydrate();
    useOfflineStore.getState().init();
    void useAuthStore.getState().hydrate();
    initLibrarySync();
    initPlaybackSync();
    initStatsTracker();
  }, []);

  // Persistently cache every artwork image as it loads.
  useEffect(() => installImageCache(), []);

  return (
    <div className="relative h-full">
      <Sidebar />
      <TopBar />

      <div className="h-full transition-[padding] duration-300 ease-apple-out lg:pl-[252px]">
        <main
          id="main-scroll"
          className={cn(
            'scroll-area mobile-main-top h-full overflow-y-auto overflow-x-hidden transition-[padding] duration-300',
            hasTrack ? 'pb-[calc(var(--safe-bottom)+84px)] lg:pb-[104px]' : 'pb-[calc(var(--safe-bottom)+24px)]',
          )}
        >
          <div key={location.pathname} className="page-enter min-h-full">
            <Routes location={location}>
              <Route path="/" element={<Home />} />
              <Route path="/new" element={<New />} />
              <Route path="/playlists" element={<Playlists />} />
              <Route path="/mood" element={<Mood />} />
              <Route path="/search" element={<Search />} />
              <Route path="/album/:id" element={<Album />} />
              <Route path="/playlist/:id" element={<Playlist />} />
              <Route path="/artist/:id" element={<Artist />} />
              <Route path="/library" element={<Library />} />
              <Route path="/library/liked" element={<LikedSongs />} />
              <Route path="/library/recent" element={<Recent />} />
              <Route path="/library/downloads" element={<Downloads />} />
              <Route path="/library/playlist/:id" element={<UserPlaylist />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </div>
        </main>
      </div>

      <RightPanel />
      <PlayerDock />
      <MiniPlayer />
      <FullscreenPlayer />
      <DesktopNowPlaying />

      <ContextMenu />
      <TrackTray />
      <DownloadPromo />
      <Toasts />
      <AddToPlaylistModal />
      <CreatePlaylistModal />
      <AuthModal />
      <SettingsModal />
      <RewrappedModal />
      <BestPartModal />
      <BestPartDownloadDialog />
      <HandoffPrompt />
      <ConfirmDialog />

      <NavigationBridge />
      <ScrollReset />
      <Shortcuts />
    </div>
  );
}
