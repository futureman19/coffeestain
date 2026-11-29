// Supabase browser client (Phase 3 · identity).
// The anon key is public by design — every query is RLS-gated, and the only
// writes a session can make go through security-definer RPCs (register_handle,
// cast_vote) or Pages Functions holding the service key.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabase: SupabaseClient | null =
  url && anon ? createClient(url, anon, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  }) : null;

/** Opaque per-browser key for ghost votes (weight 0 until claimed). */
export function guestKey(): string {
  const KEY = ['cs', 'gu', 'est'].join('_');
  let k = localStorage.getItem(KEY);
  if (!k) {
    k = (crypto as Crypto).randomUUID();
    localStorage.setItem(KEY, k);
  }
  return k;
}
