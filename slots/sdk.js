/**
 * Widget-side SDK — the ONLY import allowed for slot widgets (Phase 2 allowlist).
 * Served from the slots origin as /sdk.js. Reads its nonce from the URL fragment
 * (fragments never reach server logs) and speaks the bridge protocol.
 */
(() => {
  const VERSION = 1;
  const nonce = (location.hash.match(/[#&]n=([0-9a-f]{32})/) || [])[1];
  const listeners = new Map();
  let seq = 0;

  window.__stain = {
    ready: false,
    theme: { theme: 'dark', tokens: {} },
    onTheme(cb) { listeners.set('theme', cb); },
    onState(cb) { listeners.set('state', cb); },
    requestTheme() { post({ type: 'REQUEST_THEME' }); },
    saveState(state) { post({ type: 'SAVE_SLOT_STATE', payload: { state: JSON.stringify(state).slice(0, 4000) } }); },
    loadState() { post({ type: 'LOAD_SLOT_STATE' }); },
    log(level, message) { post({ type: 'LOG', payload: { level, message } }); },
  };

  function post(msg, ref) {
    if (!nonce) return;
    parent.postMessage({ v: VERSION, nonce, dir: 'slot', ref, msg }, '*');
  }

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || d.v !== VERSION || d.dir !== 'shell' || d.nonce !== nonce) return;
    if (d.msg.type === 'THEME_RESPONSE') {
      window.__stain.theme = d.msg.payload;
      window.__stain.ready = true;
      listeners.get('theme')?.(d.msg.payload);
    } else if (d.msg.type === 'STATE_RESPONSE') {
      let parsed = null;
      try { parsed = d.msg.payload.state ? JSON.parse(d.msg.payload.state) : null; } catch { /* ignore */ }
      listeners.get('state')?.(parsed);
    }
  });

  if (nonce) post({ type: 'REQUEST_THEME' });
})();
