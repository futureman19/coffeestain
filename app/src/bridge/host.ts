/**
 * Shell-side bridge host. One instance per mounted slot iframe.
 * Owns the nonce -> slot mapping, per-slot state blobs, and theme.
 */
import { BRIDGE_VERSION, MAX_MESSAGE_BYTES, MAX_STATE_BYTES, isBridgeMessage, type ShellMessage, type WidgetMessage } from './protocol';

export interface SlotHandle {
  slotId: string;
  nonce: string;
  post: (msg: ShellMessage, ref?: string) => void;
  destroy: () => void;
}

export interface HostHooks {
  /** `nonce` identifies the exact iframe the message came from (several frames may share a slotId). */
  onLog?: (slotId: string, level: string, message: string, nonce?: string) => void;
  onStateChange?: (slotId: string, state: string | null) => void;
}

export function makeNonce(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export class BridgeHost {
  private slots = new Map<string, { win: Window; slotId: string }>(); // nonce -> target
  private state = new Map<string, string>(); // slotId -> opaque state
  private theme: 'light' | 'dark' = 'dark';
  private tokens: Record<string, string> = {};
  private context: Record<string, unknown> = {};
  private hooks: HostHooks;

  constructor(hooks: HostHooks = {}) {
    this.hooks = hooks;
  }

  setTheme(theme: 'light' | 'dark', tokens: Record<string, string> = {}) {
    this.theme = theme;
    this.tokens = tokens;
    for (const { win, slotId } of this.slots.values()) {
      this.send(win, slotId, { type: 'THEME_RESPONSE', payload: { theme, tokens } });
    }
  }

  /** Broadcast read-only shell context (e.g. live project counts) to all attached slots. */
  setContext(data: Record<string, unknown>) {
    this.context = data;
    for (const { win, slotId } of this.slots.values()) {
      this.send(win, slotId, { type: 'CONTEXT_UPDATE', payload: { data } });
    }
  }

  attach(slotId: string, iframe: HTMLIFrameElement): SlotHandle {
    const nonce = makeNonce();
    const onMessage = (ev: MessageEvent) => {
      // Opaque-origin frames report origin "null" — nonce IS the auth.
      const entry = this.slots.get(nonce);
      if (!entry || ev.source !== entry.win) return;
      if (typeof ev.data === 'string' && ev.data.length > MAX_MESSAGE_BYTES) return;
      if (!isBridgeMessage(ev.data) || ev.data.dir !== 'slot' || ev.data.nonce !== nonce) return;
      this.handleWidgetMessage(slotId, nonce, ev.data.msg, ev.data.ref);
    };
    window.addEventListener('message', onMessage);
    const win = iframe.contentWindow!;
    this.slots.set(nonce, { win, slotId });
    return {
      slotId,
      nonce,
      post: (msg, ref) => this.send(win, slotId, msg, ref),
      destroy: () => {
        window.removeEventListener('message', onMessage);
        this.slots.delete(nonce);
      },
    };
  }

  private send(win: Window, _slotId: string, msg: ShellMessage, ref?: string, nonce?: string) {
    const n = nonce ?? [...this.slots.entries()].find(([, v]) => v.win === win)?.[0];
    if (!n) return;
    win.postMessage({ v: BRIDGE_VERSION, nonce: n, dir: 'shell', ref, msg }, '*');
  }

  private handleWidgetMessage(slotId: string, nonce: string, msg: WidgetMessage, ref?: string) {
    switch (msg.type) {
      case 'REQUEST_THEME':
        this.send(this.slots.get(nonce)!.win, slotId, { type: 'THEME_RESPONSE', payload: { theme: this.theme, tokens: this.tokens } }, ref, nonce);
        break;
      case 'REQUEST_CONTEXT':
        this.send(this.slots.get(nonce)!.win, slotId, { type: 'CONTEXT_UPDATE', payload: { data: this.context } }, ref, nonce);
        break;
      case 'SAVE_SLOT_STATE': {
        const s = typeof msg.payload?.state === 'string' ? msg.payload.state : '';
        if (s.length > MAX_STATE_BYTES) {
          this.send(this.slots.get(nonce)!.win, slotId, { type: 'ACK', payload: { ref: ref ?? '', ok: false, error: 'state too large' } }, ref, nonce);
          return;
        }
        this.state.set(slotId, s);
        this.hooks.onStateChange?.(slotId, s);
        this.send(this.slots.get(nonce)!.win, slotId, { type: 'ACK', payload: { ref: ref ?? '', ok: true } }, ref, nonce);
        break;
      }
      case 'LOAD_SLOT_STATE':
        this.send(this.slots.get(nonce)!.win, slotId, { type: 'STATE_RESPONSE', payload: { state: this.state.get(slotId) ?? null } }, ref, nonce);
        break;
      case 'LOG':
        this.hooks.onLog?.(slotId, msg.payload?.level ?? 'info', String(msg.payload?.message ?? '').slice(0, 500), nonce);
        break;
    }
  }
}
