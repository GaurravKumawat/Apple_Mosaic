import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, Lock, LogOut, Mail, ShieldCheck, User, X,
  type LucideIcon,
} from 'lucide-react';
import { useUIStore } from '../store/ui';
import { useAuthStore } from '../store/auth';
import { accountDisplayName, accountInitial } from '../lib/user';
import { cn } from '../lib/format';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function Field({
  id,
  label,
  icon: Icon,
  children,
}: {
  id: string;
  label: string;
  icon: LucideIcon;
  children: React.ReactNode;
}) {
  return (
    <label htmlFor={id} className="block">
      <span className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-white/55">
        <Icon className="h-[13px] w-[13px]" strokeWidth={2} />
        {label}
      </span>
      {children}
    </label>
  );
}

const inputClass =
  'h-11 w-full rounded-[11px] border border-white/[0.1] bg-white/[0.06] px-3 text-[15px] text-white placeholder:text-white/30 transition-colors focus:border-white/25 focus:bg-white/[0.08] focus:outline-none focus:ring-2 focus:ring-white/[0.12]';

export function AuthModal() {
  const open = useUIStore((s) => s.authOpen);
  const mode = useUIStore((s) => s.authMode);
  const openAuth = useUIStore((s) => s.openAuth);
  const closeAuth = useUIStore((s) => s.closeAuth);

  const user = useAuthStore((s) => s.user);
  const busy = useAuthStore((s) => s.busy);
  const error = useAuthStore((s) => s.error);
  const signIn = useAuthStore((s) => s.signIn);
  const signUp = useAuthStore((s) => s.signUp);
  const signOut = useAuthStore((s) => s.signOut);
  const clearError = useAuthStore((s) => s.clearError);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (!open) return;
    clearError();
    setLocalError('');
    setShowPassword(false);
  }, [open, mode, clearError]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAuth();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, closeAuth]);

  useEffect(() => {
    if (open && user) {
      setName('');
      setEmail('');
      setPassword('');
      setShowPassword(false);
      setLocalError('');
      clearError();
    }
  }, [open, user, clearError]);

  if (!open) return null;

  const dialogLabel = user ? 'Account' : mode === 'signup' ? 'Create Account' : 'Sign In';
  const shownError = localError || error;

  const switchMode = (next: 'signin' | 'signup') => {
    if (next === mode) return;
    clearError();
    setLocalError('');
    setPassword('');
    setShowPassword(false);
    openAuth(next);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setLocalError('');
    clearError();
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setLocalError('Email is required.');
      return;
    }
    if (!EMAIL_RE.test(trimmedEmail)) {
      setLocalError('Enter a valid email address.');
      return;
    }
    if (!password) {
      setLocalError('Password is required.');
      return;
    }
    if (mode === 'signup' && password.length < 8) {
      setLocalError('Password must be at least 8 characters.');
      return;
    }
    const ok =
      mode === 'signup'
        ? await signUp({ name, email: trimmedEmail, password })
        : await signIn({ email: trimmedEmail, password });
    if (ok) {
      setName('');
      setEmail('');
      setPassword('');
      setShowPassword(false);
      closeAuth();
    }
  };

  const handleSignOut = async () => {
    await signOut();
    closeAuth();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-end justify-center sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={dialogLabel}
    >
      <div className="absolute inset-0 bg-black/60 backdrop-blur-xl animate-fade-in" onClick={closeAuth} />
      <div className="glass-pop relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[20px] pb-[calc(var(--safe-bottom)+16px)] animate-fade-in sm:max-w-[420px] sm:rounded-[20px] sm:pb-0 sm:animate-scale-in">
        <div className="flex shrink-0 items-center justify-between px-5 pb-2 pt-4 sm:px-6 sm:pb-3 sm:pt-5">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-white/[0.08] text-white/85">
              <User className="h-[16px] w-[16px]" strokeWidth={2.1} />
            </span>
            <h1 className="text-[18px] font-bold tracking-[-0.015em] text-white sm:text-[19px]">
              {user ? 'Account' : mode === 'signup' ? 'Create Account' : 'Sign In'}
            </h1>
          </div>
          <button
            type="button"
            aria-label="Close account"
            onClick={closeAuth}
            className="ios-glass grid h-8 w-8 place-items-center rounded-full text-white/75 transition-all duration-150 hover:text-white active:scale-90"
          >
            <X className="h-[16px] w-[16px]" />
          </button>
        </div>

        <div className="scroll-area min-h-0 overflow-y-auto overscroll-contain px-5 pb-2 pt-1 sm:px-6 sm:pb-6">
          {user ? (
            <div className="pt-1">
              <div className="flex flex-col items-center py-3 text-center">
                <span className="grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-white/25 to-white/[0.08] text-[30px] font-bold text-white shadow-[0_10px_30px_rgba(0,0,0,0.35)] ring-1 ring-white/15">
                  {accountInitial(user)}
                </span>
                <p className="mt-3.5 max-w-full truncate text-[19px] font-bold tracking-[-0.01em] text-white">
                  {accountDisplayName(user)}
                </p>
                <p className="mt-0.5 max-w-full truncate text-[13px] text-white/50">{user.email}</p>
                <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-300/15 bg-emerald-400/[0.08] px-3 py-1 text-[11.5px] font-medium text-emerald-200/90">
                  <CheckCircle2 className="h-[13px] w-[13px]" strokeWidth={2.2} />
                  Signed in · Library synced
                </div>
              </div>

              <div className="mt-2 rounded-[12px] border border-white/[0.08] bg-white/[0.035] px-3.5 py-3">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-[1px] h-[15px] w-[15px] shrink-0 text-white/55" />
                  <p className="text-[12.5px] leading-relaxed text-white/60">
                    Your liked songs, playlists, recently played tracks and search history sync across every device
                    signed in to this account. Downloads stay on each device.
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-2">
                <button
                  type="button"
                  onClick={closeAuth}
                  className="flex h-11 w-full items-center justify-center rounded-full bg-white text-[15px] font-semibold text-black transition-colors hover:bg-white/90 active:scale-[0.99]"
                >
                  Done
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  disabled={busy}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.05] text-[14.5px] font-medium text-white/80 transition-colors hover:bg-white/[0.1] hover:text-white active:scale-[0.99] disabled:opacity-50"
                >
                  <LogOut className="h-[15px] w-[15px]" strokeWidth={2} />
                  Sign Out
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="mb-4 flex rounded-full border border-white/[0.08] bg-white/[0.04] p-1" role="tablist" aria-label="Account mode">
                {(['signin', 'signup'] as const).map((id) => {
                  const active = mode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => switchMode(id)}
                      className={cn(
                        'h-8 flex-1 rounded-full text-[13px] font-semibold transition-colors',
                        active ? 'bg-white text-black shadow-[0_2px_8px_rgba(0,0,0,0.3)]' : 'text-white/65 hover:text-white',
                      )}
                    >
                      {id === 'signin' ? 'Sign In' : 'Create Account'}
                    </button>
                  );
                })}
              </div>

              <p className="mb-4 text-[13px] leading-relaxed text-white/55">
                {mode === 'signup'
                  ? 'Create an account to keep your liked songs, playlists and search history in sync across your devices.'
                  : 'Sign in to pick up your library, playlists and recent searches on any device.'}
              </p>

              {shownError && (
                <div
                  role="alert"
                  className="mb-3.5 flex items-start gap-2 rounded-[11px] border border-red-400/20 bg-red-500/10 px-3 py-2.5 text-[12.5px] leading-relaxed text-red-200"
                >
                  <AlertCircle className="mt-[1px] h-[14px] w-[14px] shrink-0" />
                  <span>{shownError}</span>
                </div>
              )}

              <form onSubmit={submit} noValidate className="space-y-3.5">
                {mode === 'signup' && (
                  <Field id="auth-name" label="Name" icon={User}>
                    <input
                      id="auth-name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name (optional)"
                      maxLength={60}
                      disabled={busy}
                      className={inputClass}
                    />
                  </Field>
                )}

                <Field id="auth-email" label="Email" icon={Mail}>
                  <input
                    id="auth-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    maxLength={254}
                    disabled={busy}
                    autoFocus
                    className={inputClass}
                  />
                </Field>

                <Field id="auth-password" label="Password" icon={Lock}>
                  <div className="relative">
                    <input
                      id="auth-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
                      maxLength={200}
                      disabled={busy}
                      className={cn(inputClass, 'pr-11')}
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((v) => !v)}
                      tabIndex={-1}
                      className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-white/45 transition-colors hover:bg-white/[0.08] hover:text-white"
                    >
                      {showPassword ? <EyeOff className="h-[16px] w-[16px]" /> : <Eye className="h-[16px] w-[16px]" />}
                    </button>
                  </div>
                </Field>

                <button
                  type="submit"
                  disabled={busy}
                  className="mt-1 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-white text-[15px] font-semibold text-black transition-all hover:bg-white/90 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60"
                >
                  {busy && <Loader2 className="h-[16px] w-[16px] animate-spin" />}
                  {busy
                    ? mode === 'signup'
                      ? 'Creating account…'
                      : 'Signing in…'
                    : mode === 'signup'
                      ? 'Create Account'
                      : 'Sign In'}
                </button>
              </form>

              <p className="mt-3.5 text-center text-[12.5px] text-white/45">
                {mode === 'signup' ? 'Already have an account?' : 'New to Apple Music Web?'}{' '}
                <button
                  type="button"
                  onClick={() => switchMode(mode === 'signup' ? 'signin' : 'signup')}
                  className="font-semibold text-white/85 underline-offset-2 transition-colors hover:text-white hover:underline"
                >
                  {mode === 'signup' ? 'Sign In' : 'Create Account'}
                </button>
              </p>
              <p className="mt-2 text-center text-[11.5px] leading-relaxed text-white/30">
                This is an Apple Mosaic account, not an Apple ID. Sign-in is secured by Supabase; your password is never stored by this app.
              </p>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
