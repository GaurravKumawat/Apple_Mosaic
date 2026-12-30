/**
 * Account + synced-library API backed by Supabase Auth and Postgres (RLS).
 *
 * The browser talks directly to Supabase using the public project URL and
 * publishable/anon key. The Render/Docker backend is not involved in accounts.
 */
import type { Session, User as SupabaseUser } from '@supabase/supabase-js';
import type { LibrarySnapshot } from '../store/library';
import type { PlaybackHandoff } from '../types';
import {
  getSupabase,
  SUPABASE_ANON_KEY,
  SUPABASE_CONFIG_ERROR,
  SUPABASE_URL,
} from './supabase';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  createdAt: number;
}

export interface AuthSessionResponse {
  user: AuthUser;
  token: string;
  expiresAt: number;
}

export interface RemoteLibraryResponse {
  library: LibrarySnapshot | null;
  updatedAt: number;
}

export class AuthApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function mapSupabaseUser(user: SupabaseUser): AuthUser {
  const email = user.email || '';
  const rawName = user.user_metadata?.name ?? user.user_metadata?.full_name ?? '';
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  const createdAt = Date.parse(user.created_at || '') || 0;
  return { id: user.id, email, name, createdAt };
}

function mapSession(session: Session): AuthSessionResponse {
  return {
    user: mapSupabaseUser(session.user),
    token: session.access_token,
    expiresAt: (session.expires_at || 0) * 1000,
  };
}

function translateAuthError(error: unknown, fallback: string): AuthApiError {
  const e = error as { message?: string; name?: string; status?: number; code?: string } | null;
  const raw = (e?.message || '').trim();
  const msg = raw.toLowerCase();
  const status = Number(e?.status) || 0;

  if (e?.name === 'AuthSessionMissingError' || e?.name === 'AuthInvalidTokenResponseError') {
    return new AuthApiError('Session expired. Please sign in again.', 401);
  }
  if (msg.includes('invalid login credentials')) return new AuthApiError('Incorrect email or password.', 401);
  if (msg.includes('email not confirmed')) {
    return new AuthApiError('Please confirm your email address, then sign in.', 403);
  }
  if (
    msg.includes('already registered') ||
    msg.includes('already been registered') ||
    msg.includes('user already exists')
  ) {
    return new AuthApiError('An account with this email already exists. Try signing in.', 409);
  }
  if (msg.includes('password should be') || msg.includes('password is too short')) {
    return new AuthApiError('Password must be at least 8 characters.', 422);
  }
  if (msg.includes('unable to validate email') || msg.includes('invalid email') || msg.includes('email address is invalid')) {
    return new AuthApiError('Enter a valid email address.', 422);
  }
  if (msg.includes('signups not allowed') || msg.includes('signup is disabled')) {
    return new AuthApiError('New sign-ups are currently disabled.', 403);
  }
  if (status === 429 || msg.includes('rate limit') || msg.includes('too many')) {
    return new AuthApiError('Too many attempts. Please wait a few minutes and try again.', 429);
  }
  if (
    e?.name === 'AuthRetryableFetchError' ||
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('fetch failed') ||
    msg.includes('load failed')
  ) {
    return new AuthApiError('Network unavailable. Check your connection and try again.', 0);
  }
  if (
    status === 401 ||
    msg.includes('jwt expired') ||
    msg.includes('invalid jwt') ||
    msg.includes('session missing') ||
    msg.includes('session not found') ||
    msg.includes('refresh token')
  ) {
    return new AuthApiError('Session expired. Please sign in again.', 401);
  }
  return new AuthApiError(raw || fallback, status);
}

function requireClient() {
  const sb = getSupabase();
  if (!sb) throw new AuthApiError(SUPABASE_CONFIG_ERROR, 503);
  return sb;
}

function translateLibraryError(error: unknown): AuthApiError {
  const e = error as { message?: string; code?: string; status?: number } | null;
  const msg = (e?.message || '').toLowerCase();
  const status = Number(e?.status) || 0;
  if (
    status === 401 ||
    e?.code === 'PGRST301' ||
    e?.code === '42501' ||
    msg.includes('jwt') ||
    msg.includes('row-level security') ||
    msg.includes('permission denied') ||
    msg.includes('session')
  ) {
    return new AuthApiError('Session expired. Please sign in again.', 401);
  }
  if (
    msg.includes('failed to fetch') ||
    msg.includes('fetch failed') ||
    msg.includes('load failed') ||
    msg.includes('network')
  ) {
    return new AuthApiError('Network unavailable. Check your connection and try again.', 0);
  }
  return new AuthApiError(e?.message || 'Unable to sync your library right now.', status || 502);
}

async function currentSession() {
  const sb = requireClient();
  let result;
  try {
    result = await sb.auth.getSession();
  } catch (err) {
    throw translateAuthError(err, 'Session expired. Please sign in again.');
  }
  if (result.error) throw translateAuthError(result.error, 'Session expired. Please sign in again.');
  if (!result.data.session) throw new AuthApiError('Session expired. Please sign in again.', 401);
  return result.data.session;
}

export const authApi = {
  getSession: async (): Promise<AuthSessionResponse | null> => {
    const sb = getSupabase();
    if (!sb) return null;
    const { data, error } = await sb.auth.getSession();
    if (error) throw translateAuthError(error, 'Unable to restore your session.');
    return data.session ? mapSession(data.session) : null;
  },

  signUp: async (payload: { name?: string; email: string; password: string }): Promise<AuthSessionResponse> => {
    const sb = requireClient();
    const name = payload.name?.trim();
    let result;
    try {
      result = await sb.auth.signUp({
        email: payload.email.trim(),
        password: payload.password,
        options: name ? { data: { name } } : undefined,
      });
    } catch (err) {
      throw translateAuthError(err, 'Unable to create your account. Please try again.');
    }
    if (result.error) throw translateAuthError(result.error, 'Unable to create your account. Please try again.');
    if (!result.data.session || !result.data.user) {
      // Happens only when "Confirm email" is enabled in Supabase Auth settings.
      throw new AuthApiError('Check your email to confirm your account, then sign in.', 202);
    }
    return mapSession(result.data.session);
  },

  signIn: async (payload: { email: string; password: string }): Promise<AuthSessionResponse> => {
    const sb = requireClient();
    let result;
    try {
      result = await sb.auth.signInWithPassword({ email: payload.email.trim(), password: payload.password });
    } catch (err) {
      throw translateAuthError(err, 'Unable to sign in. Please try again.');
    }
    if (result.error) throw translateAuthError(result.error, 'Unable to sign in. Please try again.');
    if (!result.data.session || !result.data.user) {
      throw new AuthApiError('Unable to sign in. Please try again.', 0);
    }
    return mapSession(result.data.session);
  },

  /** Validate the current session against Supabase Auth. */
  me: async (): Promise<{ user: AuthUser }> => {
    const sb = requireClient();
    let result;
    try {
      result = await sb.auth.getUser();
    } catch (err) {
      throw translateAuthError(err, 'Unable to restore your session.');
    }
    if (result.error) throw translateAuthError(result.error, 'Unable to restore your session.');
    if (!result.data.user) throw new AuthApiError('Session expired. Please sign in again.', 401);
    return { user: mapSupabaseUser(result.data.user) };
  },

  /**
   * Permanently delete the signed-in account. Uses the `delete_my_account`
   * security-definer RPC so only `auth.uid()` can delete itself and the
   * service_role key never reaches the browser.
   */
  deleteAccount: async (): Promise<void> => {
    const sb = requireClient();
    try {
      await currentSession();
    } catch (err) {
      if (err instanceof AuthApiError) throw err;
      throw new AuthApiError('Session expired. Please sign in again.', 401);
    }
    let result;
    try {
      result = await sb.rpc('delete_my_account');
    } catch (err) {
      throw translateAuthError(err, 'Unable to delete your account. Please try again.');
    }
    if (result.error) {
      const e = result.error as { code?: string; message?: string; details?: string; status?: number };
      const raw = `${e.message || ''} ${e.details || ''}`.trim();
      if (e.code === 'PGRST202' || /could not find the function|schema cache/i.test(raw)) {
        throw new AuthApiError(
          'Account deletion is not enabled on the server yet. Run the delete_my_account SQL setup once in Supabase, then try again.',
          503,
        );
      }
      if (e.code === '42501' || /not authenticated|permission denied|jwt|session/i.test(raw)) {
        throw new AuthApiError('Session expired. Please sign in again.', 401);
      }
      throw translateAuthError(e, 'Unable to delete your account. Please try again.');
    }
  },

  /** Best-effort server-side revocation of one session (refresh token). */
  signOut: async (accessToken: string): Promise<void> => {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !accessToken) return;
    try {
      await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${accessToken}`,
        },
        keepalive: true,
      });
    } catch {
      /* local sign-out already succeeded */
    }
  },
};

export interface RemotePlaybackRow {
  deviceId: string;
  deviceName: string;
  state: PlaybackHandoff | null;
  updatedAt: number;
}

export function isMissingPlaybackTableError(error: unknown): boolean {
  const e = error as { code?: string; message?: string; details?: string; status?: number } | null;
  const raw = `${e?.message || ''} ${e?.details || ''}`.toLowerCase();
  return (
    e?.code === '42P01' ||
    e?.code === 'PGRST205' ||
    /user_playback.*(does not exist|schema cache)|could not find the table.*user_playback/i.test(raw)
  );
}

/** Cross-device playback handoff rows (`public.user_playback`, RLS per user). */
export const playbackApi = {
  list: async (): Promise<RemotePlaybackRow[]> => {
    const sb = requireClient();
    let session;
    try {
      session = await currentSession();
    } catch (err) {
      if (err instanceof AuthApiError) throw err;
      throw new AuthApiError('Session expired. Please sign in again.', 401);
    }
    let result;
    try {
      result = await sb
        .from('user_playback')
        .select('device_id, device_name, state, updated_at')
        .eq('user_id', session.user.id)
        .order('updated_at', { ascending: false })
        .limit(12);
    } catch (err) {
      throw translateLibraryError(err);
    }
    if (result.error) throw translateLibraryError(result.error);
    const rows = Array.isArray(result.data) ? result.data : [];
    return rows.map((row: any) => ({
      deviceId: String(row.device_id || ''),
      deviceName: String(row.device_name || ''),
      state: (row.state as PlaybackHandoff | null) || null,
      updatedAt: Date.parse(row.updated_at || '') || Number(row.state?.savedAt) || 0,
    }));
  },

  put: async (deviceId: string, deviceName: string, state: PlaybackHandoff): Promise<void> => {
    const sb = requireClient();
    let session;
    try {
      session = await currentSession();
    } catch (err) {
      if (err instanceof AuthApiError) throw err;
      throw new AuthApiError('Session expired. Please sign in again.', 401);
    }
    const updatedAt = new Date().toISOString();
    let result;
    try {
      result = await sb.from('user_playback').upsert(
        {
          user_id: session.user.id,
          device_id: deviceId,
          device_name: deviceName,
          state,
          updated_at: updatedAt,
        },
        { onConflict: 'user_id,device_id' },
      );
    } catch (err) {
      throw translateLibraryError(err);
    }
    if (result.error) throw translateLibraryError(result.error);
  },
};

export const libraryApi = {
  get: async (): Promise<RemoteLibraryResponse> => {
    const sb = requireClient();
    let session;
    try {
      session = await currentSession();
    } catch (err) {
      if (err instanceof AuthApiError) throw err;
      throw new AuthApiError('Session expired. Please sign in again.', 401);
    }
    let result;
    try {
      result = await sb
        .from('user_libraries')
        .select('library, updated_at')
        .eq('user_id', session.user.id)
        .maybeSingle();
    } catch (err) {
      throw translateLibraryError(err);
    }
    if (result.error) throw translateLibraryError(result.error);
    const row = result.data as { library?: unknown; updated_at?: string } | null;
    if (!row) return { library: null, updatedAt: 0 };
    return {
      library: (row.library as LibrarySnapshot | null) ?? null,
      updatedAt: Date.parse(row.updated_at || '') || 0,
    };
  },

  put: async (library: LibrarySnapshot): Promise<{ ok: true; updatedAt: number }> => {
    const sb = requireClient();
    let session;
    try {
      session = await currentSession();
    } catch (err) {
      if (err instanceof AuthApiError) throw err;
      throw new AuthApiError('Session expired. Please sign in again.', 401);
    }
    const updatedAt = new Date().toISOString();
    let result;
    try {
      result = await sb
        .from('user_libraries')
        .upsert(
          { user_id: session.user.id, library, updated_at: updatedAt },
          { onConflict: 'user_id' },
        );
    } catch (err) {
      throw translateLibraryError(err);
    }
    if (result.error) throw translateLibraryError(result.error);
    return { ok: true, updatedAt: Date.parse(updatedAt) || Date.now() };
  },
};
