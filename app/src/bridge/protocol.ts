/**
 * Coffeestain bridge protocol — the ONLY sanctioned channel between a slot
 * widget (opaque-origin iframe) and the shell.
 *
 * Threat model: every slot is untrusted AI-generated code. Slots run with
 * sandbox="allow-scripts" (NO allow-same-origin → opaque origin) and a CSP
 * with connect-src 'none' served from a separate origin. All slots share the
 * same opaque origin, so event.origin cannot distinguish them — every message
 * MUST carry the per-slot nonce the shell issued at frame load (via URL
 * fragment, which never reaches server logs). Messages with unknown or
 * missing nonces are dropped silently.
 */

export const BRIDGE_VERSION = 1;

/** Shell -> slot */
export type ShellMessage =
  | { type: 'THEME_RESPONSE'; payload: { theme: 'light' | 'dark'; tokens: Record<string, string> } }
  | { type: 'STATE_RESPONSE'; payload: { state: string | null } }
  | { type: 'CONTEXT_UPDATE'; payload: { data: Record<string, unknown> } }
  | { type: 'ACK'; payload: { ref: string; ok: boolean; error?: string } };

/** Slot -> shell (widget-facing API) */
export type WidgetMessage =
  | { type: 'REQUEST_THEME' }
  | { type: 'REQUEST_CONTEXT' }
  | { type: 'SAVE_SLOT_STATE'; payload: { state: string } } // opaque JSON string, size-capped by host
  | { type: 'LOAD_SLOT_STATE' }
  | { type: 'LOG'; payload: { level: 'info' | 'warn' | 'error'; message: string } };

export type BridgeMessage =
  | { v: typeof BRIDGE_VERSION; nonce: string; dir: 'slot'; ref?: string; msg: WidgetMessage }
  | { v: typeof BRIDGE_VERSION; nonce: string; dir: 'shell'; ref?: string; msg: ShellMessage };

export const MAX_STATE_BYTES = 4096;
export const MAX_MESSAGE_BYTES = 8192;

export function isBridgeMessage(data: unknown): data is BridgeMessage {
  if (typeof data !== 'object' || data === null) return false;
  const m = data as Record<string, unknown>;
  return m.v === BRIDGE_VERSION && typeof m.nonce === 'string' && (m.dir === 'slot' || m.dir === 'shell') && typeof m.msg === 'object' && m.msg !== null;
}
