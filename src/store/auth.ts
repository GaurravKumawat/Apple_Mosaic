import { create } from 'zustand';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { authApi, AuthApiError, mapSupabaseUser, type AuthUser } from '../lib/authApi';
import { getSupabase, isSupabaseConfigured } from '../lib/supabase';

/** Legacy Render-backend session key from earlier development builds. */
const LEGACY_LS_KEY = 'am-auth-v1';

interface AuthState {
  user: AuthUser | null;
  token: string | null;
  /** True once the saved Supabase session has been loaded at least once. */
  hydrated: boolean;
  busy: boolean;
  error: string | null;
  hydrate: () => Promise<void>;
  signIn: (input: { email: string; password: string }) => Promise<boolean>;
  signUp: (input: { name?: string; email: string; password: string }) => Promise<boolean>;
  signOut: () => Promise<void>;
  /** Permanently delete the account + synced library, then clear the local session. */
  deleteAccount: () => Promise<boolean>;
  /** Drop an expired/revoked session locally (e.g. after a 401 from the library API). */
  expireSession: () => void;
  clearError: () => void;
}

let hydrateStarted = false;
let localSignOut = false;

function clearLegacyStorage() {
  try {
    localStorage.removeItem(LEGACY_LS_KEY);
  } catch {
    /* storage unavailable */
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  token: null,
  hydrated: false,
  busy: false,
  error: null,

  hydrate: async () => {
    if (hydrateStarted) return;
    hydrateStarted = true;
    clearLegacyStorage();

    const sb = getSupabase();
    if (!sb || !isSupabaseConfigured) {
      set({ hydrated: true });
      return;
    }

    const onAuthEvent = (event: AuthChangeEvent, session: Session | null) => {
      const prev = get();
      if (session?.user) {
        const user = mapSupabaseUser(session.user);
        set({ user, token: session.access_token });
        return;
      }
      // No session: sign-out, revoked refresh token or expired session.
      if (prev.user || prev.token) {
        set({
          user: null,
          token: null,
          error:
            localSignOut || event === 'INITIAL_SESSION'
              ? null
              : prev.error || 'Session expired. Please sign in again.',
        });
      }
    };

    // Register before reading the session so refreshes are never missed.
    sb.auth.onAuthStateChange((event, session) => {
      onAuthEvent(event, session);
    });

    let initialToken: string | null = null;
    try {
      const session = await authApi.getSession();
      if (session) {
        initialToken = session.token;
        set({ user: session.user, token: session.token });
      }
    } catch {
      /* offline / storage failure: treat as signed out without blocking the app */
    } finally {
      set({ hydrated: true });
    }

    // Validate the restored session with Supabase Auth. A network failure keeps
    // the cached user usable offline; an auth failure drops the dead session.
    if (initialToken && get().token === initialToken) {
      try {
        const { user } = await authApi.me();
        if (get().token === initialToken && get().user?.id === user.id) {
          set({ user });
        }
      } catch (err) {
        if (
          err instanceof AuthApiError &&
          (err.status === 401 || err.status === 403) &&
          get().token === initialToken
        ) {
          localSignOut = false;
          try {
            await sb.auth.signOut({ scope: 'local' });
          } catch {
            /* ignore */
          }
          set({ user: null, token: null, error: 'Session expired. Please sign in again.' });
        }
      }
    }
  },

  signIn: async ({ email, password }) => {
    if (get().busy) return false;
    set({ busy: true, error: null });
    try {
      const res = await authApi.signIn({ email: email.trim(), password });
      set({ user: res.user, token: res.token, busy: false, error: null, hydrated: true });
      return true;
    } catch (err) {
      set({
        busy: false,
        error: err instanceof Error ? err.message : 'Unable to sign in. Please try again.',
      });
      return false;
    }
  },

  signUp: async ({ name, email, password }) => {
    if (get().busy) return false;
    set({ busy: true, error: null });
    try {
      const res = await authApi.signUp({ name: name?.trim() || undefined, email: email.trim(), password });
      set({ user: res.user, token: res.token, busy: false, error: null, hydrated: true });
      return true;
    } catch (err) {
      set({
        busy: false,
        error: err instanceof Error ? err.message : 'Unable to create your account. Please try again.',
      });
      return false;
    }
  },

  signOut: async () => {
    const sb = getSupabase();
    const token = get().token;
    localSignOut = true;
    try {
      if (sb) await sb.auth.signOut({ scope: 'local' });
    } catch {
      /* local state is cleared below regardless */
    }
    // Best-effort server-side revocation of this device's refresh token.
    if (token) void authApi.signOut(token);
    set({ user: null, token: null, busy: false, error: null, hydrated: true });
    localSignOut = false;
  },

  deleteAccount: async () => {
    if (get().busy) return false;
    set({ busy: true, error: null });
    try {
      await authApi.deleteAccount();
      const sb = getSupabase();
      localSignOut = true;
      try {
        if (sb) await sb.auth.signOut({ scope: 'local' });
      } catch {
        /* local state is cleared below regardless */
      }
      localSignOut = false;
      set({ user: null, token: null, busy: false, error: null, hydrated: true });
      return true;
    } catch (err) {
      localSignOut = false;
      set({
        busy: false,
        error: err instanceof Error ? err.message : 'Unable to delete your account. Please try again.',
      });
      return false;
    }
  },

  expireSession: () => {
    if (!get().user && !get().token) return;
    const sb = getSupabase();
    localSignOut = true;
    if (sb) {
      void sb.auth.signOut({ scope: 'local' }).catch(() => {});
    }
    set({ user: null, token: null, error: 'Session expired. Please sign in again.' });
    localSignOut = false;
  },

  clearError: () => set({ error: null }),
}));
