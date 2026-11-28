/**
 * GitHub PR bot for stain submissions (Task 1.5).
 * Write-lock guarantee: the file path is constructed HERE from the ticket's
 * slot_path (a DB record), never from user input, and must stay inside slots/.
 * The submission body is the file content — one file per PR, nothing else.
 */

const OWNER = 'futureman19';
const REPO = 'coffeestain';

async function gh(env, path, { method = 'GET', body } = {}) {
  const res = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'coffeestain-shipyard-bot',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const msg = data?.message || String(data).slice(0, 200);
    throw new Error(`github ${method} ${path} -> ${res.status}: ${msg}`);
  }
  return data;
}

function toBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode(...bytes.subarray(i, i + CH));
  return btoa(bin);
}

/**
 * Open a PR adding one widget file at slots/<slotPath> on a fresh branch off main.
 * Returns { number, url, branch }. Throws on any GitHub failure (caller records it).
 */
export async function openStainPR(env, { ticketId, slotPath, content, submissionId, modelName, batchId }) {
  if (!env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN not configured');

  // slot write-lock: path comes from the ticket record; enforce slots/ prefix and no traversal
  const clean = String(slotPath).replace(/^\/+/, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(clean) || clean.includes('..')) {
    throw new Error(`slot write-lock: illegal slot_path '${slotPath}'`);
  }
  const filePath = `slots/${clean}`;

  const mainRef = await gh(env, '/git/ref/heads/main');
  const branch = `stain/${ticketId.toLowerCase()}-${submissionId.slice(0, 8)}`;
  await gh(env, '/git/refs', { method: 'POST', body: { ref: `refs/heads/${branch}`, sha: mainRef.object.sha } });

  await gh(env, `/contents/${filePath}`, {
    method: 'PUT',
    body: {
      message: `stain(${ticketId}): ${clean}`,
      content: toBase64(content),
      branch,
    },
  });

  const prBody = [
    `Automated stain PR — **do not merge by hand until the QA gate (Phase 2) lands; human review only until then.**`,
    ``,
    `| | |`,
    `|---|---|`,
    `| Ticket | \`${ticketId}\` |`,
    `| File | \`${filePath}\` |`,
    `| Submission | \`${submissionId}\` |`,
    `| Model | ${modelName ? `\`${modelName}\`` : '_not reported_'} |`,
    batchId ? `| Batch | \`${batchId}\` |` : null,
    ``,
    `Opened by the Coffeestain shipyard bot from a paste-console submission.`,
    `The file runs ONLY inside the slot sandbox (opaque origin, CSP connect-src 'none').`,
    `Provenance: the matching submission row carries the donor's claim token; the stain`,
    `manifest anchor (BSV) lands with the release (Phase 4).`,
  ].filter(Boolean).join('\n');

  const pr = await gh(env, '/pulls', {
    method: 'POST',
    body: {
      title: `stain(${ticketId}): ${clean}`,
      head: branch,
      base: 'main',
      body: prBody,
    },
  });
  return { number: pr.number, url: pr.html_url, branch };
}
