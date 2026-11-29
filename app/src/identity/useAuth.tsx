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
  signIn: (email: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  registerHandle: (handle: string) => Promise<{ error?: string }>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);

  const fetchMe = useCallback(async (t: string | null) => {
    if (!t) { setMe(null); return; }
    try {
      const auth = ['B', 'earer ', t].join('');
      const r = await fetch('/api/me', { headers: { Authorization: auth } });
      if (r.ok) setMe(await r.json());
      else setMe(null);
    } catch { setMe(null); }
  }, []);

  useEffect(() => {
    if (!supabase) { setReady(true); return; }
    let disposed = false;
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (disposed) return;
      const t = data.session?.access_token ?? null;
      setToken(t ?? null);
      await fetchMe(t);
      setReady(true);
    })();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const t = session?.access_token ?? null;
      setToken(t);
      void fetchMe(t);
    });
    return () => { disposed = true; sub.subscription.unsubscribe(); };
  }, [fetchMe]);

  const signIn = useCallback(async (email: string) => {
    if (!supabase) return { error: 'auth not configured' };
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin + window.location.pathname + window.location.hash },
    });
    return error ? { error: error.message } : {};
  }, []);

  const signOut = useCallback(async () => {
    if (supabase) await supabase.auth.signOut();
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

  return <Ctx.Provider value={{ ready, token, me, signIn, signOut, registerHandle, refresh }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
  return v;
}
