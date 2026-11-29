/**
 * Client-side proof verification — the browser is the verifier, not the server.
 *
 * Mirrors anchors/{util,manifest,verify}.mjs exactly:
 *   canonical JSON (recursively sorted object keys) -> UTF-8 -> SHA-256 -> hex
 *   anchor script = OP_FALSE OP_RETURN <"CSN1"> <epoch ascii> <32-byte hash>
 *
 * The /api/anchor function only relays raw chain bytes; every cryptographic
 * check below runs in the visitor's own browser. Tamper with the manifest and
 * the recomputed hash diverges from the anchored hash -> FAIL. Proof, not assertion.
 */

/** Exactly the anchored schema from anchors/manifest.mjs — do not add fields:
 * the manifest bytes are hashed as-is and any drift breaks the proof. */
export interface Stain {
  id: string;
  slot: string;
  model: string | null;
  commit: string;
  size: number;
  handle: string | null;
}

export interface Manifest {
  v: number;
  app: string;
  epoch: number;
  prev: string | null;
  stains: Stain[];
}

export interface AnchorData {
  marker: string;
  epoch: number;
  hash: string;
}

export interface ChainTx {
  txid: string;
  blockheight: number | null;
  blockhash: string | null;
  confirmations: number;
  blocktime: number | null;
  time: number | null;
  vout: { value?: number; n?: number; scriptPubKey?: { hex?: string; asm?: string; type?: string } }[];
  source: string;
}

export interface EpochEntry {
  epoch: number;
  txid: string;
  block: number;
  anchoredAt: string;
  count: number;
  manifestHash: string;
  manifest: string;
}

export interface VerifyResult {
  recomputed: string;
  anchored: AnchorData | null;
  pass: boolean;
  hashMatch: boolean;
  epochMatch: boolean;
  markerOk: boolean;
}

/* ---------- canonical JSON (identical to anchors/util.mjs) ---------- */
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return Object.keys(obj)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        acc[k] = canonical(obj[k]);
        return acc;
      }, {});
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonical(value));
}

/* ---------- SHA-256 via Web Crypto ---------- */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return bytesToHex(new Uint8Array(digest));
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 ? '0' + hex : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function ascii(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}

/* ---------- OP_RETURN pushdata parse (no SDK needed in the browser) ---------- */
/**
 * Parse a scriptPubKey hex that begins with OP_FALSE OP_RETURN (006a).
 * The SDK folds trailing pushes into one data blob; we re-parse the pushdata
 * stream: [1..75]=direct push, 0x4c=PUSHDATA1, 0x4d=PUSHDATA2, 0x4e=PUSHDATA4.
 */
export function parseAnchorScript(hex: string): AnchorData | null {
  if (!hex || !hex.toLowerCase().startsWith('006a')) return null;
  const bytes = hexToBytes(hex);
  const pushes: Uint8Array[] = [];
  let i = 2; // skip OP_FALSE OP_RETURN
  while (i < bytes.length) {
    const op = bytes[i++];
    let len: number;
    if (op >= 1 && op <= 75) {
      len = op;
    } else if (op === 0x4c) {
      if (i >= bytes.length) return null;
      len = bytes[i++];
    } else if (op === 0x4d) {
      if (i + 2 > bytes.length) return null;
      len = bytes[i] | (bytes[i + 1] << 8);
      i += 2;
    } else if (op === 0x4e) {
      if (i + 4 > bytes.length) return null;
      len = (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0;
      i += 4;
    } else {
      return null; // not a push opcode — not our anchor format
    }
    if (i + len > bytes.length) return null;
    pushes.push(bytes.slice(i, i + len));
    i += len;
  }
  if (pushes.length < 3) return null;
  const marker = ascii(pushes[0]);
  const epoch = parseInt(ascii(pushes[1]), 10);
  const hash = bytesToHex(pushes[2]);
  if (marker !== 'CSN1' || pushes[2].length !== 32 || !Number.isInteger(epoch)) return null;
  return { marker, epoch, hash };
}

/** Find the CSN1 anchor output among a transaction's vout list. */
export function findAnchor(vout: ChainTx['vout']): { anchor: AnchorData; hex: string } | null {
  for (const out of vout ?? []) {
    const hex = out?.scriptPubKey?.hex;
    if (!hex) continue;
    const anchor = parseAnchorScript(hex);
    if (anchor) return { anchor, hex };
  }
  return null;
}

/* ---------- the verdict ---------- */
export async function verifyManifest(manifest: Manifest, tx: ChainTx): Promise<VerifyResult> {
  const recomputed = await sha256Hex(canonicalJson(manifest));
  const found = findAnchor(tx.vout);
  const anchored = found?.anchor ?? null;
  const hashMatch = !!anchored && recomputed === anchored.hash;
  const epochMatch = !!anchored && manifest.epoch === anchored.epoch;
  const markerOk = !!anchored && anchored.marker === 'CSN1';
  return { recomputed, anchored, hashMatch, epochMatch, markerOk, pass: hashMatch && epochMatch && markerOk };
}

/** Flip one character of the canonical manifest to demonstrate a real FAIL. */
export function tamperManifest(manifest: Manifest): Manifest {
  const clone: Manifest = JSON.parse(JSON.stringify(manifest));
  if (clone.stains?.length) {
    // Perturb a contribution slot path — any byte change breaks the hash.
    clone.stains[0].slot = clone.stains[0].slot + ' (tampered)';
  } else {
    clone.epoch = (clone.epoch ?? 0) + 1;
  }
  return clone;
}
