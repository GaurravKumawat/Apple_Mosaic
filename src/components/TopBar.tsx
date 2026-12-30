import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import {
  EyeOff, Home, LayoutGrid, Library, ListMusic, Menu, Settings, User, X, type LucideIcon,
} from 'lucide-react';
import { BrandMark } from './Logo';
import { SearchBox } from './SearchBox';
import { useUIStore } from '../store/ui';
import { useAuthStore } from '../store/auth';
import { usePrivacyStore } from '../store/privacy';
import { accountDisplayName, accountInitial } from '../lib/user';
import { cn } from '../lib/format';

function DrawerLink({
  to,
  icon: Icon,
  label,
  onClick,
  end,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  end?: boolean;
}) {
  const { pathname } = useLocation();
  const active = end ? pathname === to : pathname === to || pathname.startsWith(`${to}/`);
  return (
    <Link
      to={to}
      onClick={onClick}
      className={cn(
        'flex h-9 items-center gap-3 rounded-md px-2 text-[15px] transition-colors',
        active ? 'bg-white/[0.09] font-medium text-white' : 'text-white/85 hover:bg-white/[0.05]',
      )}
    >
      <Icon className="h-[19px] w-[19px] shrink-0" strokeWidth={active ? 2.1 : 1.8} />
      <span className="truncate">{label}</span>
    </Link>
  );
}

export function TopBar() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const openAuth = useUIStore((s) => s.openAuth);
  const user = useAuthStore((s) => s.user);
  const privateListening = usePrivacyStore((s) => s.privateListening);

  useEffect(() => {
    const el = document.getElementById('main-scroll');
    if (!el) return;
    const onScroll = () => setScrolled(el.scrollTop > 8);
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  const close = () => setOpen(false);
  const signIn = () => {
    close();
    openAuth('signin');
  };
  const createAccount = () => {
    close();
    openAuth('signup');
  };
  const openSettings = () => {
    close();
    setSettingsOpen(true);
  };

  return (
    <>
      {/* Header glass lives on its own fixed sibling layer (not inside the
          <header>), so WebKit never rasterises the logo/buttons together with
          the backdrop-filter. iOS home-screen mode mis-composited glass that
          overlapped the translucent status bar; with the opaque `black` status
          bar the glass starts below the clock and renders cleanly again. */}
      <div
        aria-hidden="true"
        className={cn(
          'mobile-topbar mobile-topbar-glass pointer-events-none fixed inset-x-0 top-0 z-30 backdrop-blur-2xl backdrop-saturate-150 transition-all duration-200 lg:hidden',
          scrolled
            ? 'theme-panel border-b border-white/[0.09] shadow-[0_10px_30px_rgba(0,0,0,0.25)]'
            : 'theme-gradient-header',
        )}
      />
      <header className="mobile-topbar fixed inset-x-0 top-0 z-40 flex items-center justify-between px-4 lg:hidden">
        <button
          type="button"
          aria-label="Open menu"
          onClick={() => setOpen(true)}
          className="-ml-1 grid h-9 w-9 place-items-center rounded-md text-white/90 transition-colors active:bg-white/10"
        >
          <Menu className="h-[22px] w-[22px]" strokeWidth={2} />
        </button>

        <Link to="/" aria-label="Apple Music Home" className="absolute left-1/2 -translate-x-1/2">
          <BrandMark compact />
        </Link>

        <div className="flex items-center gap-2">
          {privateListening && (
            <span
              title="Private Listening on"
              aria-label="Private Listening on"
              className="grid h-7 w-7 place-items-center rounded-full border border-white/15 bg-black/35 text-accent-soft backdrop-blur-md"
            >
              <EyeOff className="h-[14px] w-[14px]" />
            </span>
          )}
          {user ? (
            <button
              type="button"
              aria-label="Account"
              onClick={signIn}
              className="grid h-7 w-7 place-items-center rounded-full bg-gradient-to-br from-white/40 to-white/15 text-[11px] font-bold text-white ring-1 ring-white/25 active:scale-95"
            >
              {accountInitial(user)}
            </button>
          ) : (
            <button
              type="button"
              onClick={signIn}
              className="flex h-7 items-center gap-1 rounded-full bg-white px-3 text-[13px] font-semibold text-black active:scale-95"
            >
              <User className="h-[12px] w-[12px]" strokeWidth={2.6} />
              Sign In
            </button>
          )}
        </div>
      </header>

      {open &&
        createPortal(
          <div className="fixed inset-0 z-[90] lg:hidden">
            <div className="absolute inset-0 bg-black/55 backdrop-blur-md animate-fade-in" onClick={close} />
            {/* Glass and drawer content animate as sibling layers: the blur
                only ever sits on the empty glass layer, never on a parent of
                the links/search/footer, so text stays crisp on iOS. */}
            <div
              aria-hidden="true"
              className="mobile-drawer-glass drawer-enter theme-panel-strong pointer-events-none absolute inset-y-0 left-0 w-[300px] border-r border-white/[0.1] shadow-[20px_0_60px_rgba(0,0,0,0.5)] backdrop-blur-2xl backdrop-saturate-150"
            />
            <aside className="drawer-enter absolute inset-y-0 left-0 w-[300px]">
              <div className="pt-safe relative z-10 flex h-full flex-col">
                <div className="flex h-[52px] shrink-0 items-center justify-between px-4">
                  <BrandMark compact />
                  <button
                    type="button"
                    aria-label="Close menu"
                    onClick={close}
                    className="grid h-8 w-8 place-items-center rounded-full bg-white/[0.08] text-white/80 active:scale-90"
                  >
                    <X className="h-[18px] w-[18px]" />
                  </button>
                </div>

                <div className="px-4 pb-2 pt-1">
                  <SearchBox variant="sidebar" onSubmitted={close} />
                </div>

                <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-3 pb-4">
                  <nav className="space-y-px pt-2">
                    <DrawerLink to="/" icon={Home} label="Home" onClick={close} end />
                    <DrawerLink to="/new" icon={LayoutGrid} label="New" onClick={close} />
                    <DrawerLink to="/playlists" icon={ListMusic} label="Playlists" onClick={close} />
                  </nav>

                  <div className="mt-5">
                    <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-white/40">Library</p>
                    <nav className="space-y-px">
                      <DrawerLink to="/library" icon={Library} label="Library" onClick={close} end />
                    </nav>
                  </div>
                </div>

                <div className="shrink-0 space-y-2 border-t border-white/[0.08] p-4 pb-[max(1rem,var(--safe-bottom))]">
                  {privateListening && (
                    <div className="flex items-center gap-2 rounded-[10px] border border-white/10 bg-black/25 px-3 py-2 text-[12px] text-accent-soft">
                      <EyeOff className="h-[14px] w-[14px]" />
                      Private Listening on · nothing is recorded
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={openSettings}
                    className="flex h-9 w-full items-center gap-3 rounded-md px-2 text-[15px] text-white/85 transition-colors active:bg-white/[0.07]"
                  >
                    <Settings className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} />
                    Settings
                  </button>
                  {user ? (
                    <button
                      type="button"
                      aria-label="Account"
                      onClick={signIn}
                      className="flex h-10 w-full items-center gap-2.5 rounded-full border border-white/[0.12] bg-white/[0.07] pl-1.5 pr-3.5 text-left active:scale-[0.98]"
                    >
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-white/35 to-white/15 text-[12px] font-bold text-white ring-1 ring-white/15">
                        {accountInitial(user)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-semibold leading-tight text-white">
                          {accountDisplayName(user)}
                        </span>
                        <span className="block truncate text-[11px] leading-tight text-white/45">{user.email}</span>
                      </span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={signIn}
                        className="flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-white text-[14px] font-semibold text-black active:scale-[0.98]"
                      >
                        <User className="h-[15px] w-[15px]" strokeWidth={2.4} />
                        Sign In
                      </button>
                      <button
                        type="button"
                        onClick={createAccount}
                        className="flex h-8 w-full items-center justify-center rounded-full text-[13px] font-medium text-white/60 active:bg-white/[0.06]"
                      >
                        Create Account
                      </button>
                    </>
                  )}
                </div>
              </div>
            </aside>
          </div>,
          document.body,
        )}
    </>
  );
}
