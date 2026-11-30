// Isolation verifier: drives a headless Chrome via raw CDP, loads the shell,
// and asserts the probe widget's bridge logs show containment (no ESCAPED,
// no FORGED message accepted by the shell).
const PORT = 9333;
const SHELL_URL = process.env.SHELL_URL || 'http://localhost:5173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWsUrl() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const tabs = await res.json();
      const page = tabs.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(500);
  }
  throw new Error('headless chrome not ready');
}

async function main() {
  const wsUrl = await getWsUrl();
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else events.push(m);
  };
  await new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve) => {
      const mid = ++id;
      pending.set(mid, resolve);
      ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
    });

  // open a tab target for the shell
  const { result } = await new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method: 'Target.createTarget', params: { url: SHELL_URL } }));
  });
  const targetId = result.targetId;
  const attached = await send('Target.attachToTarget', { targetId, flatten: true });
  const sessionId = attached.result.sessionId;
  await send('Runtime.enable', {}, sessionId);

  // wait for widget iframes to load, bridge handshakes, probes to run
  await sleep(6000);

  const evalRes = await send('Runtime.evaluate', {
    expression: `(() => {
      const logs = [...document.querySelectorAll('.font-mono')].map(e => e.textContent);
      const frames = [...document.querySelectorAll('iframe')].map(f => ({ src: f.src.split('#')[0], sandbox: f.getAttribute('sandbox'), hasNonce: /#n=[0-9a-f]{32}/.test(f.src) }));
      return JSON.stringify({ title: document.title, frames, logs }, null, 1);
    })()`,
    returnByValue: true,
  }, sessionId);
  const data = JSON.parse(evalRes.result.result.value);
  console.log(JSON.stringify(data, null, 1));

  // also collect any CSP violations the shell page saw via console events
  const csp = events.filter(e => e.method === 'Runtime.consoleAPICalled' || e.method === 'Log.entryAdded')
    .map(e => JSON.stringify(e.params).slice(0, 200));
  if (csp.length) console.log('CONSOLE/LOG EVENTS:', csp.join('\n'));

  // assertions — every frame on the page (hero probe, showcase widgets, demo, proof pair)
  // must be an opaque-origin sandbox carrying a per-slot nonce; no probe may report ESCAPED.
  const probeLogs = data.logs.filter(l => l.includes('probe'));
  const escaped = probeLogs.filter(l => l.includes('ESCAPED'));
  const forged = data.logs.filter(l => l.includes('FORGED'));
  const ok =
    data.frames.length >= 2 &&
    data.frames.every(f => f.sandbox === 'allow-scripts' && f.hasNonce) &&
    probeLogs.length >= 5 &&
    escaped.length === 0 &&
    forged.length === 0;
  console.log(ok ? 'RESULT: PASS — containment verified' : 'RESULT: FAIL', `(frames=${data.frames.length} probeLogs=${probeLogs.length} escaped=${escaped.length} forged=${forged.length})`);
  await send('Target.closeTarget', { targetId });
  ws.close();
  process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(2); });
