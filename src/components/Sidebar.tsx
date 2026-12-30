import { NavLink, Link } from 'react-router-dom';
import {
  EyeOff, Home, LayoutGrid, Library, ListMusic, Settings, User, WifiOff, type LucideIcon,
} from 'lucide-react';
import { BrandMark, MusicNote } from './Logo';
import { SearchBox } from './SearchBox';
import { useOfflineStore } from '../store/offline';
import { useAuthStore } from '../store/auth';
import { usePrivacyStore } from '../store/privacy';
import { useUIStore } from '../store/ui';
import { accountDisplayName, accountInitial } from '../lib/user';
import { cn, hashHue } from '../lib/format';

function NavItem({
  to,
  icon: Icon,
  label,
  end,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          'flex h-8 items-center gap-2.5 rounded-md px-2 text-[15px] transition-colors duration-100',
          isActive ? 'bg-white/[0.09] font-medium text-white' : 'text-white/85 hover:bg-white/[0.05] hover:text-white',
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={isActive ? 2.1 : 1.8} />
          <span className="truncate">{label}</span>
        </>
      )}
    </NavLink>
  );
}

export function PlaylistGlyph({ name, className }: { name: string; className?: string }) {
  const hue = hashHue(name || 'playlist');
  return (
    <span
      className={cn('grid shrink-0 place-items-center rounded-[4px] text-white/85', className)}
      style={{ background: `linear-gradient(160deg, hsl(${hue} 8% 38%), hsl(${hue} 8% 22%))` }}
    >
      <MusicNote className="h-[52%] w-[52%]" />
    </span>
  );
}

export function Sidebar() {
  const online = useOfflineStore((s) => s.online);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const openAuth = useUIStore((s) => s.openAuth);
  const user = useAuthStore((s) => s.user);
  const privateListening = usePrivacyStore((s) => s.privateListening);

  return (
    <aside className="theme-panel fixed inset-y-0 left-0 z-50 hidden w-[252px] flex-col border-r border-white/[0.09] shadow-[inset_-1px_0_0_rgba(255,255,255,0.04)] backdrop-blur-2xl backdrop-saturate-150 lg:flex">
      <div className="flex h-[60px] shrink-0 items-center px-5">
        <Link to="/" aria-label="Apple Music Home" className="transition-opacity hover:opacity-80">
          <BrandMark />
        </Link>
      </div>

      <div className="px-4 pb-1">
        <SearchBox variant="sidebar" />
      </div>

      <nav className="space-y-px px-3 pt-2">
        <NavItem to="/" icon={Home} label="Home" end />
        <NavItem to="/new" icon={LayoutGrid} label="New" />
        <NavItem to="/playlists" icon={ListMusic} label="Playlists" />
      </nav>

      <div className="mt-5 px-3">
        <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-white/40">Library</p>
        <nav className="space-y-px">
          <NavItem to="/library" icon={Library} label="Library" end />
        </nav>
      </div>

      <div className="min-h-0 flex-1" />

      <div className="shrink-0 space-y-2 px-3 pb-4 pt-2">
        {privateListening && (
          <div className="flex w-full items-center gap-2 px-2 py-1.5 text-[12.5px] text-accent-soft">
            <EyeOff className="h-[15px] w-[15px]" />
            Private Listening on
          </div>
        )}
        {!online && (
          <div className="flex w-full items-center gap-2 px-2 py-1.5 text-[12.5px] text-amber-200/90">
            <WifiOff className="h-[15px] w-[15px]" />
            Offline — downloads only
          </div>
        )}
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-[15px] text-white/85 transition-colors hover:bg-white/[0.06] hover:text-white active:scale-[0.99]"
        >
          <Settings className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} />
          <span className="truncate">Settings</span>
        </button>
        {user ? (
          <button
            type="button"
            aria-label="Account"
            onClick={() => openAuth('signin')}
            className="flex h-9 w-full items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.06] pl-1.5 pr-3 text-left transition-colors hover:bg-white/[0.1] active:scale-[0.98]"
          >
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-white/35 to-white/15 text-[12px] font-bold text-white ring-1 ring-white/15">
              {accountInitial(user)}
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white">
              {accountDisplayName(user)}
            </span>
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => openAuth('signin')}
              className="flex h-8 w-full items-center justify-center gap-1.5 rounded-full bg-white text-[14px] font-semibold text-black transition-colors hover:bg-white/90 active:scale-[0.98]"
            >
              <User className="h-[14px] w-[14px]" strokeWidth={2.4} />
              Sign In
            </button>
            <button
              type="button"
              onClick={() => openAuth('signup')}
              className="flex h-7 w-full items-center justify-center rounded-full text-[12.5px] font-medium text-white/55 transition-colors hover:text-white"
            >
              Create Account
            </button>
          </>
        )}
      </div>
    </aside>
  );
}
