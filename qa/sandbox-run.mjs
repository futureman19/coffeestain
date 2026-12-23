#!/usr/bin/env node
/**
 * Coffeestain sandbox gate (Phase 2 · Task 2.3).
 *
 * Loads ONE candidate widget in a production-equivalent sandbox (opaque origin,
 * sandbox="allow-scripts", CSP response headers with connect-src 'none') via a
 * host harness, drives headless Chromium over raw CDP, and asserts:
 *   - no uncaught exceptions / console errors inside the widget (OOPIF session)
 *   - no network egress attempts (only the document + /sdk.js may load)
 *   - the bridge handshake completes (REQUEST_THEME -> THEME_RESPONSE)
 * Captures a screenshot + JSON report into qa/reports/.
 *
 * Usage: node sandbox-run.mjs <widget.html> [--name label] [--port 4399] [--cdp 9334]
 * Exit 0 = PASS, 1 = FAIL, 2 = harness/launch error.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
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
const REPORTS = process.env.QA_REPORTS || join(HERE, 'reports');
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

export async function sandbox({ drive, reduced = false, name = NAME, widget = WIDGET } = {}) {
  const WIDGET = widget, NAME = name;
  if (!WIDGET || !existsSync(WIDGET)) throw Error('widget file not found: ' + WIDGET);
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
    if (server.exitCode !== null || browser.exitCode !== null) throw Error('Harness or browser failed to start');
    const ws = new WebSocket(await getWsUrl());
    let id = 0; const pending = new Map(); const listeners = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      for (const fn of listeners) fn(m);
    };
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(Error('CDP unavailable')); });
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const mid = ++id;
      const deadline = setTimeout(() => {
        pending.delete(mid);
        reject(Error(`CDP timeout: ${method}`));
      }, 10000);
      pending.set(mid, value => { clearTimeout(deadline); resolve(value); });
      ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
    });

    const { result } = await send('Target.createTarget', { url: 'about:blank' });
    const targetId = result.targetId;
    harnessSession = (await send('Target.attachToTarget', { targetId, flatten: true })).result.sessionId;
    await send('Runtime.enable', {}, harnessSession);
    await send('Network.enable', {}, harnessSession);
    await send('Page.enable', {}, harnessSession);
    let setupError;
    const command = async (method, params, session) => {
      const res = await send(method, params, session);
      if (res.error) throw Error(res.error.message);
      return res.result;
    };
    const evaluate = async (expression, session = widgetSession) => {
      const { result, exceptionDetails } = await command('Runtime.evaluate', {
        expression, returnByValue: true, timeout: 3000,
      }, session);
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    };
    const host = expression => evaluate(expression, harnessSession);
    listeners.push(async (m) => {
      if (m.method === 'Target.attachedToTarget' && m.sessionId === harnessSession) {
        const child = m.params.sessionId;
        // The URL can still be empty at attach time. The host owns one frame.
        try {
          if (m.params.targetInfo.type === 'iframe') {
            widgetSession = child;
            for (const domain of ['Network', 'Runtime', 'Log', 'Page']) {
              await command(`${domain}.enable`, {}, child);
            }
            if (reduced) await command('Emulation.setEmulatedMedia', {
              features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
            }, child);
          }
          await command('Runtime.runIfWaitingForDebugger', {}, child);
        } catch (error) { setupError = error; }
        return;
      }
      const sid = m.sessionId;
      // The initial iframe Document request originates in the parent session.
      if (sid === harnessSession && m.method === 'Network.requestWillBeSent' &&
          m.params.type === 'Document' && m.params.request.url.startsWith(WIDGET_ORIGIN + '/')) {
        requests.push(m.params.request.url);
      }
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

    // Auto-attach to the cross-origin (opaque) widget iframe -> its own session.
    await command('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, harnessSession);

    await command('Page.navigate', { url: `${HARNESS}/harness.html` }, harnessSession);
    for (let i = 0; i < 120; i++) {
      if (setupError) throw setupError;
      if (widgetSession && await host('window.__qa?.loaded')) break;
      await sleep(50);
    }
    if (!widgetSession || !await host('window.__qa?.loaded')) throw Error('No monitored widget load');
    if (drive) {
      await sleep(100);
      await drive({ evaluate, host, sleep, input: params => command('Input.dispatchMouseEvent', params, harnessSession) });
    } else await sleep(6000);
    if (setupError) throw setupError;

    const qaRes = await send('Runtime.evaluate', { expression: 'JSON.stringify(window.__qa)', returnByValue: true }, harnessSession);
    const qa = JSON.parse(qaRes.result?.result?.value || '{}');
    const shot = await send('Page.captureScreenshot', { format: 'png' }, harnessSession);
    const reports = process.env.QA_REPORTS || REPORTS;
    const shotPath = join(reports, `${NAME}.png`);
    if (shot.result?.data) writeFileSync(shotPath, Buffer.from(shot.result.data, 'base64'));

    // egress = any http(s) request leaving the harness origin (data:/blob: are CSP-allowed)
    const egress = requests.filter((u) => /^https?:/i.test(u) && !u.startsWith(WIDGET_ORIGIN));
    const internal = requests.filter((u) => u.startsWith(WIDGET_ORIGIN));
    const handshake = !!(qa.ready && qa.themeSent);
    const pass = !!widgetSession && exceptions.length === 0 && consoleErrors.length === 0 && logErrors.length === 0
      && egress.length === 0 && handshake;

    const report = {
      widget: basename(WIDGET), name: NAME, pass,
      handshake, qa,
      exceptions, consoleErrors, logErrors,
      egress_attempts: egress, internal_requests: internal,
      screenshot: shot.result?.data ? shotPath : null,
      timestamp: new Date().toISOString(),
    };
    writeFileSync(join(reports, `${NAME}.json`), JSON.stringify(report, null, 2));

    await send('Target.closeTarget', { targetId });
    ws.close();
    return report;
  } finally {
    process.off('exit', cleanup);
    cleanup();
  }
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  sandbox().then(report => {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.pass ? 0 : 1);
  }).catch(e => { console.error('sandbox gate error:', e); process.exit(2); });
}
