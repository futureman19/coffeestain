// Task 3.1/3.4 · auth context: Supabase magic-link session + profile state.
// Session lives in supabase-js (localStorage, auto-refresh). The profile
// (handle, counts) comes from GET /api/me with the session bearer.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';

export interface Profile {
  id: string;
  handle: string | null;
  avatar_seed: string | null;
  created_at?: string;
}
interface Me {
  id: string;
  profile: Profile | null;
  has_handle: boolean;
  stains: number;
  apps: number;
}

interface AuthState {
  ready: boolean;          // initial session check done
  token: string | null;    // access token for Pages Function calls
  me: Me | null;
  /** Why a magic-link callback failed (expired / already used link) — shown once, dismissible. */
  authError: string | null;
  clearAuthError: () => void;
  signIn: (email: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  registerHandle: (handle: string) => Promise<{ error?: string }>;
  refresh: () => Promise<void>;
}

/** Set while a magic link is out; consumed by whichever tab completes the callback. */
const PENDING_KEY = 'cs.auth.pending';
/** Page fragment to return to after the callback (never sent to the auth server — see signIn). */
const RETURN_HASH_KEY = 'cs.auth.return_hash';

const Ctx = createContext<AuthState | null>(null);

/** If the auth provider bounced us back with `#error=…`, surface it as a readable message and clean the URL. */
function popAuthErrorFromUrl(): string | null {
  if (!window.location.hash) return null;
  const p = new URLSearchParams(window.location.hash.slice(1));
  if (!p.has('error') && !p.has('error_description')) return null;
  const msg = p.get('error_description') || p.get('error') || 'Sign-in link failed';
  const code = p.get('error_code') || '';
  history.replaceState(history.state, '', window.location.pathname + window.location.search);
  return code === 'otp_expired' || /expired|invalid/i.test(msg)
    ? 'That sign-in link is invalid or has expired. Request a fresh one — each link is single-use and lasts one hour.'
    : msg;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const fetchMe = useCallback(async (t: string | null): Promise<Me | null> => {
    if (!t) { setMe(null); return null; }
    try {
      const auth = ['B', 'earer ', t].join('');
      const r = await fetch('/api/me', { headers: { Authorization: auth } });
      if (r.ok) { const m = (await r.json()) as Me; setMe(m); return m; }
      setMe(null);
    } catch { setMe(null); }
    return null;
  }, []);

  /** After the magic-link callback: land where the user was, and open the handle picker if they still need one. */
  const finishPendingSignIn = useCallback(async (t: string) => {
    if (sessionStorage.getItem(PENDING_KEY) !== '1') return;
    sessionStorage.removeItem(PENDING_KEY);
    const h = sessionStorage.getItem(RETURN_HASH_KEY);
    sessionStorage.removeItem(RETURN_HASH_KEY);
    if (h && h.length > 1) {
      history.replaceState(history.state, '', window.location.pathname + window.location.search + h);
      requestAnimationFrame(() => document.getElementById(h.slice(1))?.scrollIntoView({ behavior: 'instant', block: 'start' }));
    }
    const m = await fetchMe(t);
    if (m && !m.has_handle) window.dispatchEvent(new Event('cs-auth-open'));
  }, [fetchMe]);

  const adoptSession = useCallback((t: string | null) => {
    setToken(t);
    void fetchMe(t).then((m) => { if (t && m && !m.has_handle) void finishPendingSignIn(t); });
  }, [fetchMe, finishPendingSignIn]);

  useEffect(() => {
    // Idempotent: the URL error is consumed on first run (and StrictMode re-runs effects in dev).
    const urlError = popAuthErrorFromUrl();
    if (urlError) setAuthError(urlError);
    if (!supabase) { setReady(true); return; }
    let disposed = false;
    (async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (disposed) return;
        if (error) setAuthError((e) => e ?? error.message);
        const t = data.session?.access_token ?? null;
        setToken(t);
        await fetchMe(t);
        if (t) void finishPendingSignIn(t);
      } catch (e) {
        setAuthError((x) => x ?? (e instanceof Error ? e.message : 'Could not restore your session'));
      } finally {
        if (!disposed) setReady(true);
      }
    })();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => adoptSession(session?.access_token ?? null));
    // The magic link opens in ANOTHER tab. When that tab stores a session, this tab adopts it too,
    // so the page the user is looking at signs in without a reload.
    const sb = supabase;
    const onStorage = (e: StorageEvent) => {
      if (!e.key || !e.key.startsWith('sb-')) return;
      void sb.auth.getSession().then(({ data }) => adoptSession(data.session?.access_token ?? null));
    };
    window.addEventListener('storage', onStorage);
    return () => {
      disposed = true;
      sub.subscription.unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
  }, [fetchMe, finishPendingSignIn, adoptSession]);

  const signIn = useCallback(async (email: string) => {
    if (!supabase) return { error: 'auth not configured' };
    // Never put the page fragment in emailRedirectTo: Supabase appends `#access_token=…` to it and a
    // second `#` makes the callback unparseable (a silent login failure). Remember where to land instead.
    sessionStorage.setItem(PENDING_KEY, '1');
    if (window.location.hash.length > 1) sessionStorage.setItem(RETURN_HASH_KEY, window.location.hash);
    else sessionStorage.removeItem(RETURN_HASH_KEY);
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin + window.location.pathname },
    });
    if (error) sessionStorage.removeItem(PENDING_KEY);
    return error ? { error: error.message } : {};
  }, []);

  const signOut = useCallback(async () => {
    if (supabase) await supabase.auth.signOut();
    sessionStorage.removeItem(PENDING_KEY);
    sessionStorage.removeItem(RETURN_HASH_KEY);
    setToken(null);
    setMe(null);
  }, []);

  const registerHandle = useCallback(async (handle: string) => {
    if (!supabase) return { error: 'auth not configured' };
    const { data, error } = await supabase.rpc('register_handle', { p_handle: handle });
    if (error) return { error: error.message.replace(/^.*?message:\s*/i, '') || error.message };
    if (data) {
      setMe((m) => m ? { ...m, has_handle: true, profile: { ...m.profile!, handle: (data as Profile).handle } } : m);
    }
    return {};
  }, []);

  const refresh = useCallback(async () => { await fetchMe(token); }, [fetchMe, token]);
  const clearAuthError = useCallback(() => setAuthError(null), []);

  return (
    <Ctx.Provider value={{ ready, token, me, authError, clearAuthError, signIn, signOut, registerHandle, refresh }}>
      {children}
    </Ctx.Provider>
  );
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
  return v;
}
