// Parse a model reply into <contribution id="..."> blocks + a DONE/CONTINUE
// sentinel. Mirrors the server parser (functions/lib/stain.mjs) so the runner
// can pre-validate and know whether to nudge for more. Accepts the legacy
// <stain id="..."> tag too.
const BLOCK_RE = /<(contribution|stain)\s+id\s*=\s*"([^"]+)"\s*>([\s\S]*?)<\/\1>/gi;

export function parseReply(text) {
  const blocks = [];
  let m;
  BLOCK_RE.lastIndex = 0;
  while ((m = BLOCK_RE.exec(text)) !== null) {
    blocks.push({ id: m[2].trim(), body: m[3].replace(/^\s*\n|\n\s*$/g, '') });
  }
  const tail = text.slice(BLOCK_RE.lastIndex);
  let sentinel = null;
  if (/\bDONE\b/.test(tail)) sentinel = 'DONE';
  else if (/\bCONTINUE\b/.test(tail)) sentinel = 'CONTINUE';
  else if (/\bDONE\b/.test(text)) sentinel = 'DONE';
  return { blocks, sentinel };
}

/** Build the exact wire envelope the server expects (strict tag grammar). */
export function buildEnvelope(blocks, sentinel = 'DONE') {
  const parts = blocks.map((b) => `<contribution id="${b.id}">\n${b.body}\n</contribution>`);
  if (sentinel) parts.push(sentinel);
  return parts.join('\n');
}

/** Which requested ticket ids are still missing from the parsed blocks? */
export function missingIds(wanted, blocks) {
  const have = new Set(blocks.map((b) => b.id.toUpperCase()));
  return wanted.filter((id) => !have.has(String(id).toUpperCase()));
}
