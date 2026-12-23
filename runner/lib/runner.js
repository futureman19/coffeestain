// The connect loop (Tasks 5.1–5.3). Authenticates (device-code enroll or saved
// token), then: consume the SSE feed for offers, heartbeat every 30s, claim
// open tickets, drive the engine with a continue-nudge loop (max 3 per ticket),
// classify failures (quota→sleep until reset, network→backoff, crash→restart),
// and submit passing envelopes. Resilient: the whole loop is wrapped so an
// unexpected throw restarts it after a backoff rather than killing the runner.
import { api, NetworkError, ApiError } from './api.js';
import { parseReply, buildEnvelope, missingIds } from './envelope.js';
import { classify, backoffMs, KIND, DEFAULT_QUOTA_RESET_MS } from './quota.js';
import { detectEngines, runEngine } from './engines.js';
import { loadConfig, saveConfig } from './config.js';

const MAX_NUDGES = 3;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function sleep(ms, signal) {
  return new Promise((res) => {
    const t = setTimeout(res, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true });
  });
}

export async function enroll(server, { onCode, signal } = {}) {
  const { code, verify_url } = await api.enroll(server, { signal });
  onCode?.({ code, verify_url });
  log(`\n  Open ${verify_url} in a browser, sign in, and approve this runner.\n  Waiting for approval…`);
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('aborted');
    let res;
    try { res = await api.poll(server, code, { signal }); }
    catch (e) { if (e instanceof NetworkError) { await sleep(3000, signal); continue; } throw e; }
    if (res.status === 'approved' && res.runner_token) return res;
    if (res.status === 'expired') throw new Error('enrollment expired — run connect again');
    await sleep(3000, signal);
  }
  throw new Error('enrollment timed out (10m) — run connect again');
}

async function processBatch(server, token, batch, engine, signal, local, job) {
  const wanted = batch.claimed.map((t) => t.id);
  let prompt = batch.prompt;
  let collected = [];
  let nudges = 0;

  for (;;) {
    if (signal?.aborted) return { submitted: false, reason: 'aborted' };
    log(`engine ${engine}: generating for [${wanted.join(', ')}]${nudges ? ` (nudge ${nudges})` : ''}`);
    const out = await runEngine(engine, prompt, { signal, local, job });
    const verdict = classify({ stdout: out.stdout, stderr: out.stderr, exitCode: out.exitCode });

    if (verdict.kind === KIND.AUTH) {
      return { submitted: false, reason: 'auth', detail: verdict.detail, wanted };
    }
    if (verdict.kind === KIND.QUOTA) {
      const wait = Math.min(verdict.resetMs || DEFAULT_QUOTA_RESET_MS, 6 * 3600_000);
      log(`⏸  quota/rate-limit — brewing paused for ${Math.round(wait / 1000)}s (${verdict.detail})`);
      await sleep(wait, signal);
      continue; // same batch, no nudge consumed
    }
    if (verdict.kind === KIND.NETWORK) {
      const wait = backoffMs(1);
      log(`network hiccup — backing off ${wait}ms (${verdict.detail})`);
      await sleep(wait, signal);
      continue;
    }
    if (verdict.kind === KIND.CRASH) {
      return { submitted: false, reason: 'crash', detail: verdict.detail, wanted };
    }

    const { blocks, sentinel } = parseReply(out.stdout);
    for (const b of blocks) if (!collected.some((c) => c.id === b.id)) collected.push(b);
    const still = missingIds(wanted, collected);
    if (!still.length || sentinel === 'DONE' || nudges >= MAX_NUDGES) {
      if (still.length && nudges >= MAX_NUDGES) {
        log(`giving up on [${still.join(', ')}] after ${MAX_NUDGES} nudges — releasing`);
        try { await api.release(server, token, still, `runner(${engine}) stalled after ${MAX_NUDGES} continue-nudges`, { signal }); } catch {}
      }
      break;
    }
    // nudge: ask only for the missing ids
    nudges++;
    prompt = `${batch.prompt}\n\nNOTE: your previous reply was missing complete <contribution> blocks for: ${still.join(', ')}. Reply with ONLY those blocks, then DONE.`;
  }

  const good = collected.filter((b) => wanted.includes(b.id) && b.body.length >= 32);
  if (!good.length) return { submitted: false, reason: 'no valid blocks', wanted };

  const payload = {
    stain_text: buildEnvelope(good, 'DONE'),
    model_name: `${engine}-runner`,
    summary: `runner(${engine}) batch ${batch.batch_id}`,
    batch_id: batch.batch_id,
  };
  job?.check();
  const res = await api.submit(server, token, payload, { signal });
  const okc = (res.results || []).filter((r) => r.ok).length;
  log(`✓ submitted ${okc}/${good.length} contribution(s)`);
  return { submitted: true, results: res.results, ok: okc };
}

// Read one offer snapshot. Never pass []/null to claim: that leases up to five.
async function firstOffer(server, token, signal) {
  const res = await api.feedRaw(server, token, AbortSignal.any([signal, AbortSignal.timeout(15000)]));
  if (!res.ok || !res.body) throw Error(`Local offer feed HTTP ${res.status}.`);
  let buf = '';
  for await (const text of res.body.pipeThrough(new TextDecoderStream())) {
    buf += text;
    if (buf.length > 65536) throw Error('Offer snapshot too large.');
    const events = buf.split(/\r?\n\r?\n/);
    buf = events.pop();
    for (const event of events) {
      if (!/^event: offers\s*$/m.test(event)) continue;
      const ids = JSON.parse(/^data: (.*)$/m.exec(event)?.[1]).tickets;
      return ids?.find(id => typeof id === 'string' && /^[\w.-]+$/.test(id));
    }
  }
}

async function localLoop(server, token, local, signal, once) {
  const { validate, state, available, withJob } = await import('./controls.js');
  validate(local);
  const initial = state();
  if (initial.paused) throw Error('Local donations paused.');
  if (!token) throw Error('Run coffeestain enroll before local connect.');
  const stopped = () => signal?.aborted || state().paused || state().epoch !== initial.epoch;
  while (!stopped()) {
    if (available(local)) {
      const result = await withJob(local, signal, undefined, async job => {
        const id = await firstOffer(server, token, job.signal);
        job.check(true);
        if (!id || stopped()) return false;
        const batch = await api.claim(server, token, [id], { signal: job.signal });
        if (!batch?.claimed?.length) return false;
        let submitted = false;
        const timer = setInterval(() => api.heartbeat(server, token, { signal: job.signal }).catch(() => {}), 30000);
        try {
          job.check();
          if (batch.claimed.length !== 1 || batch.claimed[0].id !== id) throw Error('Unexpected local lease.');
          const outcome = await processBatch(server, token, batch, 'local', job.signal, local, job);
          submitted = outcome.ok === 1;
          return submitted;
        } finally {
          clearInterval(timer);
          if (!submitted) {
            try { await api.release(server, token, batch.claimed.map(t => t.id), 'Local job stopped', { timeoutMs: 5000 }); }
            catch { log('Local lease release unconfirmed; awaiting expiry.'); }
          }
        }
      });
      if (once) return result;
    } else if (once) return false;
    for (let i = 0; i < 30 && !stopped(); i++) await sleep(1000);
  }
}

export async function connect({ server, engine, signal, once = false, config, local } = {}) {
  const cfg = config || loadConfig();
  server = server || cfg.server;
  let token = cfg.token;
  if ((engine || process.env.COFFEESTAIN_ENGINE) === 'local') {
    return localLoop(server, token, local || cfg.local, signal, once);
  }

  if (!token) {
    const res = await enroll(server, { signal });
    token = res.runner_token;
    saveConfig({ ...cfg, server, token, runner_id: res.runner_id, name: res.name });
    log(`✓ enrolled as ${res.name} (${res.runner_id})`);
  }
  if (!engine) {
    const forced = process.env.COFFEESTAIN_ENGINE;
    if (forced) engine = forced;
    else { const found = await detectEngines(); engine = found[0] || 'mock'; if (!found.length) log('no donor CLI found — using mock engine'); }
  }
  log(`connected · engine=${engine} · server=${server}`);

  // heartbeat every 30s (independent of the feed)
  let hbBusy = false;
  const beat = async () => {
    if (hbBusy) return; hbBusy = true;
    try { await api.heartbeat(server, token, { signal }); }
    catch (e) { if (e instanceof ApiError && e.status === 401) log('heartbeat 401 — token revoked?'); }
    finally { hbBusy = false; }
  };
  await beat();
  const hbTimer = setInterval(beat, 30_000);

  let processing = false;
  let halted = false;
  let fallback = null;
  const tryClaim = async () => {
    if (processing || halted || signal?.aborted) return;
    processing = true;
    try {
      const batch = await api.claim(server, token, null, { signal });
      if (batch?.claimed?.length) {
        log(`claimed ${batch.claimed.length} ticket(s): ${batch.claimed.map((t) => t.id).join(', ')}`);
        const r = await processBatch(server, token, batch, engine, signal);
        if (r.reason === 'crash') { log(`engine crash: ${r.detail} — releasing [${r.wanted.join(', ')}]`); try { await api.release(server, token, r.wanted, `engine crash: ${r.detail}`, { signal }); } catch {} }
        if (r.reason === 'auth') {
          try { await api.release(server, token, r.wanted, `engine auth failure: ${r.detail}`, { signal }); } catch {}
          console.error(`\n✋ engine '${engine}' is not logged in (${r.detail}).\n   Log the CLI in (e.g. \`claude\` then /login, or \`codex login\`), then restart: coffeestain connect\n`);
          halted = true;
          clearInterval(hbTimer); clearInterval(fallback);
          return true;
        }
        if (once) { clearInterval(hbTimer); return true; }
      }
    } catch (e) {
      const v = classify({ err: e });
      if (v.kind === KIND.NETWORK) { const w = backoffMs(1); log(`claim network error — backoff ${w}ms`); await sleep(w, signal); }
      else if (e instanceof ApiError) log(`claim HTTP ${e.status}: ${JSON.stringify(e.body).slice(0, 120)}`);
      else log(`claim error: ${e.message}`);
    } finally { processing = false; }
    return false;
  };

  // SSE feed: react to offers; reconnect on close. Fallback poll every 60s.
  const feed = async () => {
    while (!signal?.aborted && !halted) {
      try {
        const res = await api.feedRaw(server, token, signal);
        if (!res.ok || !res.body) throw new NetworkError(`feed HTTP ${res.status}`);
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let idx;
          while ((idx = buf.indexOf('\n\n')) >= 0) {
            const chunk = buf.slice(0, idx); buf = buf.slice(idx + 2);
            const ev = /event:\s*(\w+)/.exec(chunk)?.[1];
            const data = JSON.parse(/data:\s*(.*)/.exec(chunk)?.[1] || '{}');
            if (ev === 'offers' && data.count > 0) await tryClaim();
            if (ev === 'reconnect') break;
          }
        }
      } catch (e) {
        if (signal?.aborted) break;
        const w = backoffMs(2); log(`feed dropped (${e.message}) — reconnect in ${w}ms`); await sleep(w, signal);
      }
    }
  };

  if (once) { const done = await tryClaim(); clearInterval(hbTimer); return done; }
  fallback = setInterval(() => { tryClaim(); }, 60_000);
  signal?.addEventListener('abort', () => { clearInterval(hbTimer); clearInterval(fallback); }, { once: true });
  await feed();
  clearInterval(hbTimer); clearInterval(fallback);
}
