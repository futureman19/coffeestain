// Supabase browser client (Phase 3 · identity).
// The anon key is public by design — every query is RLS-gated, and the only
// writes a session can make go through security-definer RPCs (register_handle,
// cast_vote) or Pages Functions holding the service key.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/**
 * Supabase's implicit-flow callback appends `#access_token=…` to whatever redirect URL it was
 * given. If that URL already carried a fragment (e.g. `https://www.coffeestain.app/#vote`) the
 * result is `#vote#access_token=…` — a double fragment the SDK cannot parse, so the login fails
 * silently even though the server recorded it. Normalise the URL BEFORE the client initialises:
 * keep only the provider's fragment. (The request side no longer sends fragments, but links
 * already in inboxes may still arrive like this.)
 */
function normaliseAuthFragment(): void {
  if (!window.location.hash) return;
  const rest = window.location.hash.slice(1);
  const i = rest.search(/#(access_token|error_description|error_code|error|code)=/);
  if (i <= 0) return;
  const clean = rest.slice(i); // e.g. "#access_token=…"
  history.replaceState(history.state, '', window.location.pathname + window.location.search + clean);
}
normaliseAuthFragment();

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
