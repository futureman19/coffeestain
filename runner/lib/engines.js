// Task 5.2 · one-shot engine execution. Detects installed donor CLIs and runs
// them headlessly on a batch prompt, capturing stdout for envelope parsing.
//   codex    → `codex exec "<prompt>"`
//   claude   → `claude -p "<prompt>"`
//   copilot  → `copilot -p "<prompt>"`  (best-effort; flag shape varies)
//   mock     → deterministic local engine for tests (no CLI, no quota)
// A `mock` engine is always available so the connect loop is testable without
// burning real inference quota; select it with COFFEESTAIN_ENGINE=mock.
import { spawn } from 'node:child_process';
import { once } from 'node:events';

export const ENGINE_CMDS = {
  // Prompt goes through STDIN on every engine (never argv): prompts are multi-KB
  // and full of quotes/newlines — unsafe through cmd.exe, and argv has limits.
  codex: () => ({ cmd: 'codex', args: ['exec', '--skip-git-repo-check', '-'] }), // "-" = read prompt from stdin
  claude: () => ({ cmd: 'claude', args: ['-p'] }),                                // --print reads stdin
  copilot: () => ({ cmd: 'copilot', args: ['-p'] }),
};

/** Is a CLI on PATH? (which/where via spawn, cached.) */
const whichCache = new Map();
export async function which(cmd) {
  if (whichCache.has(cmd)) return whichCache.get(cmd);
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const p = spawn(finder, [cmd], { stdio: ['ignore', 'ignore', 'ignore'] });
  const [code] = await once(p, 'exit');
  const ok = code === 0;
  whichCache.set(cmd, ok);
  return ok;
}

export async function detectEngines() {
  const found = [];
  for (const name of Object.keys(ENGINE_CMDS)) {
    if (await which(name)) found.push(name);
  }
  return found; // order = preference: codex, claude, copilot
}

/** Run a real CLI engine one-shot (prompt piped via stdin). Resolves { stdout, stderr, exitCode }. */
export function runCli(engine, prompt, { timeoutMs = 20 * 60_000, cwd } = {}) {
  const spec = ENGINE_CMDS[engine];
  if (!spec) throw new Error(`unknown engine: ${engine}`);
  const { cmd, args } = spec();
  return new Promise((resolve) => {
    // Windows: npm CLI shims are .cmd files — Node refuses to spawn them without
    // a shell (CVE-2024-27980). Args are static flags only, so shell:true is safe
    // (the prompt travels through stdin, never the command line).
    const child = spawn(cmd, args, { cwd, env: process.env, shell: process.platform === 'win32' });
    let stdout = '', stderr = '', done = false;
    const finish = (exitCode) => { if (done) return; done = true; clearTimeout(timer); resolve({ stdout, stderr, exitCode }); };
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(-1); }, timeoutMs);
    child.stdout?.on('data', (d) => { stdout += d; });
    child.stderr?.on('data', (d) => { stderr += d; });
    child.stdin?.on('error', () => { /* EPIPE if the engine exits early */ });
    child.stdin?.end(prompt);
    child.on('error', (e) => { stderr += String(e.message); finish(-2); });
    child.on('close', (code) => finish(code ?? -3));
  });
}

/**
 * Mock engine for tests. Behavior is driven by env so the acceptance harness can
 * exercise the taxonomy without a real CLI:
 *   MOCK_FAIL_TIMES  – fail (nonzero) this many calls first, then succeed
 *   MOCK_FAIL_KIND   – 'quota' | 'network' | 'crash'  (what the failures look like)
 *   MOCK_RESET_HINT  – reset text embedded in a quota failure (e.g. "resets in 2s")
 * State (call count) persists in a module global keyed by prompt hash.
 */
const mockState = new Map();
export function resetMock() { mockState.clear(); }
export async function runMock(prompt) {
  const key = String(prompt).slice(0, 40);
  const n = (mockState.get(key) || 0) + 1;
  mockState.set(key, n);
  const failTimes = parseInt(process.env.MOCK_FAIL_TIMES || '0', 10);
  const kind = process.env.MOCK_FAIL_KIND || 'quota';
  if (n <= failTimes) {
    if (kind === 'quota') {
      const hint = process.env.MOCK_RESET_HINT || 'resets in 2s';
      return { stdout: '', stderr: `Error 429: rate limit exceeded — ${hint}`, exitCode: 1 };
    }
    if (kind === 'network') return { stdout: '', stderr: 'fetch failed: ECONNRESET', exitCode: 1 };
    return { stdout: '', stderr: 'segfault / unknown crash', exitCode: 139 };
  }
  // success: emit a minimal valid widget per requested ticket id in the prompt
  const ids = [...prompt.matchAll(/TICKET\s+([A-Za-z0-9._-]+)\s+·/g)].map((m) => m[1]);
  const want = ids.length ? ids : ['CS-000'];
  const blocks = want.map((id) => `<contribution id="${id}">\n${mockWidget(id)}\n</contribution>`).join('\n');
  return { stdout: blocks + '\nDONE\n', stderr: '', exitCode: 0 };
}

function mockWidget(id) {
  // A minimal widget that passes the AST scan (only /sdk.js, __stain bridge,
  // no network/storage/eval/postMessage) and the sandbox handshake.
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${id}</title>
<style>:root{color-scheme:light dark}body{margin:0;font:14px system-ui;display:grid;place-items:center;min-height:100vh;background:transparent;color:#e8dcc8}
.ring{width:64px;height:64px;border-radius:50%;border:6px solid rgba(200,132,42,.7);border-bottom-color:transparent;animation:spin 2.4s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){.ring{animation:none}}</style>
</head><body>
<div class="ring" id="r" role="img" aria-label="${id} runner widget"></div>
<script src="/sdk.js"></script>
<script>
(function(){
  var n=0;
  window.__stain.onTheme(function(t){ document.body.style.color = t.theme==='dark' ? '#e8dcc8' : '#2a1d10'; });
  window.__stain.log('info','${id} mock widget ready');
  window.__stain.requestTheme();
})();
</script>
</body></html>`;
}

/** Unified run: dispatch to mock or a real CLI. */
export async function runEngine(engine, prompt, opts) {
  if (engine === 'local') {
    const { runLocal } = await import('./local.js');
    return runLocal(prompt, opts);
  }
  if (engine === 'mock') return runMock(prompt);
  return runCli(engine, prompt, opts);
}
