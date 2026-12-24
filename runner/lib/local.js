import { guide } from './coaching.js';
import { request } from 'node:http';
import { performance } from 'node:perf_hooks';

export function address({ base = 'http://127.0.0.1:11434', endpoint = '/api/chat' }) {
  if (!/^http:\/\/127\.0\.0\.1(?::\d{1,5})?\/?$/.test(base) || !/^\/[\w-]+(?:\/[\w-]+)*$/.test(endpoint)) {
    throw Error('Local inference requires HTTP on 127.0.0.1 and a plain endpoint path.');
  }
  const port = Number(base.replace(/\/$/, '').split(':')[2] ?? 80);
  if (port < 1 || port > 65535) throw Error('Use a valid port on 127.0.0.1.');
  return { port, endpoint };
}

// No proxy, redirects, ambient headers, model pulls or provider credentials.
async function exchange(local, path, body, signal, onLine, sse = false) {
  function line(value) {
    if (!value.trim()) return;
    if (!sse) return onLine(JSON.parse(value));
    if (value.startsWith(':') || value.startsWith('event:')) return;
    if (!value.startsWith('data:')) throw Error('Invalid local event.');
    const data = value.slice(5).trim();
    if (data === '[DONE]') return onLine(null);
    const part = JSON.parse(data);
    if (!part || typeof part !== 'object') throw Error('Invalid local event.');
    onLine(part);
  }
  signal.throwIfAborted();
  const { port } = address(local);
  const req = request({ hostname: '127.0.0.1', port, path, signal, agent: false,
    method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' } });
  try {
    const res = await new Promise((resolve, reject) => {
      req.on('error', reject).once('response', resolve);
      req.end(body && JSON.stringify(body));
    });
    if (res.statusCode !== 200) throw Error(`Local inference returned HTTP ${res.statusCode}.`);
    res.setEncoding('utf8');
    let buf = '', size = 0;
    for await (const chunk of res) {
      size += chunk.length;
      if (size > 8_000_000) throw Error('Local response exceeded the size limit.');
      buf += chunk;
      if (onLine) {
        const lines = buf.split('\n'); buf = lines.pop();
        for (const value of lines) line(value);
      }
    }
    if (!onLine) return JSON.parse(buf);
    line(buf);
  } catch (e) {
    signal.throwIfAborted();
    if (e.code) throw Error('Cannot reach the local model server on 127.0.0.1.');
    if (e instanceof SyntaxError) throw Error('Invalid local model response.');
    throw e;
  } finally { req.destroy(); }
}

export async function inspectModel(local, signal) {
  const { model } = local;
  const { models } = await exchange(local, '/api/tags', null, signal);
  const installed = models?.find(m => m.name === model || m.name === `${model}:latest`);
  if (!Number.isSafeInteger(installed?.size) || installed.size <= 0) throw Error('Select an installed local model with a known size.');
  if (installed.size > local.disk * 1e9) throw Error('Model exceeds the disk cap.');
  const info = await exchange(local, '/api/show', { model }, signal);
  if (info.remote_model || info.remote_host || installed.remote_model || installed.remote_host || info.details?.format !== 'gguf') {
    throw Error('Only local GGUF weights are allowed, not cloud models.');
  }
  return installed.size;
}

export async function runLocal(prompt, { local, signal, timeoutMs, feedback, job } = {}) {
  if (!job) {
    const { withJob } = await import('./controls.js');
    return withJob(local, signal, timeoutMs, active => runLocal(prompt, { local, feedback, job: active }));
  }
  job.check();
  const instruction = batchInstruction;
  const prefix = ['B', 'A+B'].includes(feedback?.coach) ? `${instruction}\n${guide}` : instruction;
  const generate = history => chat(local, `${prefix}\n\n${prompt}`, job.signal, history);
  const result = feedback ? await (await import('./feedback.js')).retry(prompt, generate, feedback, job) : await generate([]);
  job.check();
  return { ...result, ...job.metrics() };
}

// Offline single-defect benchmark: no batch preamble or conversation history.
export async function runEdit(prompt, local, timeoutMs) {
  const { withJob } = await import('./controls.js');
  return withJob(local, undefined, timeoutMs, async job => {
    const result = await chat(local, prompt, job.signal, [], { temperature: 0 });
    job.check();
    return result;
  });
}


const batchInstruction = 'Return only complete <contribution id="..."> blocks for the requested ticket IDs. Use plain single-file HTML and only the bridge SDK (/sdk.js). End with DONE on its own line. No Markdown.';

// Offline only: a chat endpoint cannot attest to a local GGUF or enforce
// donor resource limits. Never substitute this for inspectModel in connect.
export async function compatible({ baseUrl, model }, prompt, signal, { history = [], batch = false, maxTokens = 4096 } = {}) {
  const match = typeof baseUrl === 'string' && /^(http:\/\/127\.0\.0\.1(?::\d{1,5})?)((?:\/[\w-]+)*)\/?$/.exec(baseUrl);
  if (!match || !model || /cloud/i.test(model)) throw Error('Expected a local model and loopback base URL.');
  const local = { base: match[1], endpoint: `${match[2]}/chat/completions` };
  const start = performance.now();
  let firstMs = null, firstText = '', stdout = '', tokens = null, done = false, chunks = 0;
  await exchange(local, local.endpoint, {
    model, stream: true, stream_options: { include_usage: true }, max_tokens: maxTokens,
    temperature: 0, chat_template_kwargs: { enable_thinking: false },
    messages: [{ role: 'user', content: batch ? `${batchInstruction}\n\n${prompt}` : prompt }, ...history],
  }, signal, part => {
    if (done || part?.error) throw Error('Local generation failed.');
    if (part === null) { done = true; return; }
    if (part.usage) tokens = part.usage.completion_tokens;
    const text = part.choices?.[0]?.delta?.content;
    if (typeof text !== 'string' || !text) return;
    if (!chunks++) { firstMs = performance.now() - start; firstText = text; }
    stdout += text;
  }, true);
  if (!done || !stdout.trim()) throw Error('Incomplete local stream.');
  const elapsedMs = performance.now() - start;
  return { stdout, firstMs, firstText, chunks, tokens, elapsedMs };
}

async function chat(local, prompt, signal, history, sampling = {}) {
  const start = performance.now();
  let stdout = '', firstMs = null, done = false;
  await exchange(local, address(local).endpoint, {
    model: local.model, stream: true, keep_alive: 0, think: false,
    options: { num_gpu: local.layers, num_thread: local.threads, num_ctx: 8192, num_predict: 4096, ...sampling },
    messages: [{ role: 'user', content: prompt }, ...history],
  }, signal, part => {
    if (part.error || done) throw Error('Local generation failed.');
    const text = part.message?.content;
    if (typeof text === 'string' && text) {
      firstMs ??= Math.round(performance.now() - start);
      stdout += text;
    }
    done = part.done === true;
  });
  if (!done || !stdout.trim()) throw Error('Local generation returned no complete response.');
  return { stdout, stderr: '', exitCode: 0, firstMs };
}
