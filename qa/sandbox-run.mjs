#!/usr/bin/env node
/**
 * Coffeestain sandbox gate (Phase 2 · Task 2.3).
 *
 * Loads ONE candidate widget in a production-equivalent sandbox (opaque origin,
 * sandbox="allow-scripts", CSP response headers with connect-src 'none') via a
 * host harness, drives headless Chromium over raw CDP, and asserts:
 *   - no uncaught exceptions / console errors inside the widget (OOPIF session)
 *   - no network egress attempts (only the document + /sdk.js may load)
 *   - the bridge handshake completes (stain:ready -> theme forwarded)
 * Captures a screenshot + JSON report into qa/reports/.
 *
 * Usage: node sandbox-run.mjs <widget.html> [--name label] [--port 4399] [--cdp 9334]
 * Exit 0 = PASS, 1 = FAIL, 2 = harness/launch error.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = process.argv.slice(2);
const WIDGET = args.find((a) => !a.startsWith('--'));
const flag = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const NAME = flag('name', WIDGET ? basename(WIDGET).replace(/\.html$/, '') : 'widget');
const PORT = Number(flag('port', 4399));
const CDP = Number(flag('cdp', 9334));
const HARNESS = `http://localhost:${PORT}`;
const WIDGET_ORIGIN = `http://127.0.0.1:${PORT + 1}`;
const REPORTS = join(HERE, 'reports');
mkdirSync(REPORTS, { recursive: true });

function findChrome() {
  const c = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    (process.env.LOCALAPPDATA || '') + '/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = c.find((p) => existsSync(p));
  if (!found) throw new Error('no Chromium-family browser found (set CHROME_PATH)');
  return found;
}

async function getWsUrl() {
  for (let i = 0; i < 40; i++) {
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
      const page = tabs.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(400);
  }
  throw new Error('headless browser CDP not ready');
}

async function main() {
  if (!WIDGET || !existsSync(WIDGET)) { console.error('widget file not found:', WIDGET); process.exit(2); }
  const chrome = findChrome();
  const udir = join(HERE, '.chrome-profile-' + CDP);
  const server = spawn(process.execPath, [join(HERE, 'harness-server.mjs'), WIDGET, String(PORT)], { stdio: 'ignore' });
  const browser = spawn(chrome, [
    '--headless=new', `--remote-debugging-port=${CDP}`, '--remote-allow-origins=*',
    `--user-data-dir=${udir}`, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--hide-scrollbars', '--site-per-process', '--window-size=420,300',
    ...(process.env.CI || process.env.CHROME_NO_SANDBOX ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
    'about:blank',
  ], { stdio: 'ignore' });
  const cleanup = () => { try { browser.kill(); } catch {} try { server.kill(); } catch {} };
  process.on('exit', cleanup);

  const exceptions = [], consoleErrors = [], logErrors = [], requests = [];
  let widgetSession = null, harnessSession = null;

  try {
    await sleep(1200); // let harness server bind
    const ws = new WebSocket(await getWsUrl());
    let id = 0; const pending = new Map(); const listeners = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      for (const fn of listeners) fn(m);
    };
    await new Promise((r) => (ws.onopen = r));
    const send = (method, params = {}, sessionId) => new Promise((resolve) => {
      const mid = ++id; pending.set(mid, resolve);
      ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
    });

    const { result } = await send('Target.createTarget', { url: `${HARNESS}/harness.html` });
    const targetId = result.targetId;
    harnessSession = (await send('Target.attachToTarget', { targetId, flatten: true })).result.sessionId;
    await send('Runtime.enable', {}, harnessSession);
    await send('Page.enable', {}, harnessSession);
    // Auto-attach to the cross-origin (opaque) widget iframe -> its own session.
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, harnessSession);

    listeners.push(async (m) => {
      if (m.method === 'Target.attachedToTarget' && m.sessionId === harnessSession) {
        const child = m.params.sessionId;
        const url = m.params.targetInfo?.url || '';
        if (url.includes('/candidate/')) {
          widgetSession = child;
          await send('Runtime.enable', {}, child);
          await send('Network.enable', {}, child);
          await send('Log.enable', {}, child);
          await send('Runtime.runIfWaitingForDebugger', {}, child);
        } else {
          await send('Runtime.runIfWaitingForDebugger', {}, child);
        }
        return;
      }
      const sid = m.sessionId;
      if (sid !== widgetSession) return; // only judge the widget, not the harness
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        exceptions.push(d?.exception?.description || d?.text || 'exception');
      } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        consoleErrors.push((m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
      } else if (m.method === 'Log.entryAdded' && m.params.entry?.level === 'error') {
        logErrors.push(m.params.entry.text.slice(0, 300));
      } else if (m.method === 'Network.requestWillBeSent') {
        requests.push(m.params.request.url);
      }
    });

    await sleep(6000); // load + handshake + probes settle

    const qaRes = await send('Runtime.evaluate', { expression: 'JSON.stringify(window.__qa)', returnByValue: true }, harnessSession);
    const qa = JSON.parse(qaRes.result?.result?.value || '{}');
    const shot = await send('Page.captureScreenshot', { format: 'png' }, harnessSession);
    const shotPath = join(REPORTS, `${NAME}.png`);
    if (shot.result?.data) writeFileSync(shotPath, Buffer.from(shot.result.data, 'base64'));

    // egress = any http(s) request leaving the harness origin (data:/blob: are CSP-allowed)
    const egress = requests.filter((u) => /^https?:/i.test(u) && !u.startsWith(WIDGET_ORIGIN));
    const internal = requests.filter((u) => u.startsWith(WIDGET_ORIGIN));
    const handshake = !!(qa.ready && qa.themeSent);
    const pass = exceptions.length === 0 && consoleErrors.length === 0 && logErrors.length === 0
      && egress.length === 0 && handshake;

    const report = {
      widget: basename(WIDGET), name: NAME, pass,
      handshake, qa,
      exceptions, consoleErrors, logErrors,
      egress_attempts: egress, internal_requests: internal,
      screenshot: shot.result?.data ? shotPath : null,
      timestamp: new Date().toISOString(),
    };
    writeFileSync(join(REPORTS, `${NAME}.json`), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await send('Target.closeTarget', { targetId });
    ws.close();
    cleanup();
    process.exit(pass ? 0 : 1);
  } catch (e) {
    console.error('sandbox gate error:', e);
    cleanup();
    process.exit(2);
  }
}
main();
