// GET /api/anchor?txid=<64hex> — relay the raw anchor transaction from
// WhatsOnChain so the browser can verify it without CORS/rate-limit friction.
//
// Trust model: this function ONLY fetches chain bytes. It does NOT verify
// anything. The visitor's browser independently recomputes the manifest hash
// (Web Crypto SHA-256 over canonical JSON) and parses the OP_RETURN, then
// compares. The txid is public; anyone can cross-check the same tx on any
// explorer. "Proof, not assertion" — the server is a dumb relay, not an oracle.
import { json, checkRate } from '../lib/stain.mjs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export async function onRequest({ request, env }) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `anchor:${ip}`, 120, 60_000)) {
    return json({ error: 'rate limited' }, { status: 429 });
  }

  const txid = (new URL(request.url).searchParams.get('txid') || '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(txid)) {
    return json({ error: 'txid must be 64 hex characters' }, { status: 400 });
  }

  try {
    const r = await fetch(`https://api.whatsonchain.com/v1/bsv/main/tx/${txid.toLowerCase()}`, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
    });
    if (r.status === 429) {
      return json({ error: 'chain explorer is rate-limited; retry in a few seconds' }, { status: 503 });
    }
    if (r.status === 404) {
      return json({ error: 'transaction not found on chain' }, { status: 404 });
    }
    if (!r.ok) {
      return json({ error: `explorer returned HTTP ${r.status}` }, { status: 502 });
    }
    const tx = await r.json();
    // Relay only what the verifier needs; vout carries the OP_RETURN script hex.
    return json(
      {
        txid: tx.txid ?? txid.toLowerCase(),
        blockheight: tx.blockheight ?? null,
        blockhash: tx.blockhash ?? null,
        confirmations: tx.confirmations ?? 0,
        blocktime: tx.blocktime ?? null,
        time: tx.time ?? null,
        vout: tx.vout ?? [],
        source: 'whatsonchain',
      },
      // The anchor tx is immutable once mined — safe to edge-cache briefly.
      { headers: { 'Cache-Control': 'public, max-age=120' } }
    );
  } catch (e) {
    return json({ error: String(e?.message || e).slice(0, 200) }, { status: 502 });
  }
}
