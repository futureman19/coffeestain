// Task 4.3 — verifier. Recompute the manifest hash, extract the on-chain anchor
// (from a tx hex or WhatsOnChain by txid), and compare. A hand-edited manifest
// or a mismatched epoch fails.
import { Transaction, Script, Utils } from '@bsv/sdk'
import { readFileSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { canonicalJson, sha256hex } from './util.mjs'
import { MARKER } from './anchor.mjs'

const decode = (data) => new TextDecoder().decode(Uint8Array.from(data))

export function extractAnchor(txHex) {
  const tx = Transaction.fromHex(txHex.trim())
  for (const out of tx.outputs) {
    const c = out.lockingScript.chunks
    // OP_FALSE OP_RETURN; the parser folds the trailing pushes into one data
    // blob, so re-parse that blob as a pushdata stream to recover the fields.
    if (c.length >= 2 && c[0].op === 0x00 && c[1].op === 0x6a && c[1].data) {
      const dataScript = Script.fromHex(Utils.toHex(c[1].data))
      const pushes = dataScript.chunks.filter((x) => x.data && x.data.length).map((x) => x.data)
      if (pushes.length >= 3 && decode(pushes[0]) === MARKER) {
        return {
          marker: MARKER,
          epoch: parseInt(decode(pushes[1]), 10),
          hash: Utils.toHex(pushes[2]),
          txid: tx.id('hex'),
        }
      }
    }
  }
  return null
}

export function verifyManifest(manifestObj, anchor) {
  const recomputed = sha256hex(canonicalJson(manifestObj))
  const hashMatch = recomputed === anchor.hash
  const epochMatch = manifestObj.epoch === anchor.epoch
  return { ok: hashMatch && epochMatch, hashMatch, epochMatch, recomputed, anchored: anchor.hash }
}

async function fetchTxHex(txid, net = 'main') {
  const res = await fetch(`https://api.whatsonchain.com/v1/bsv/${net}/tx/${txid}/hex`)
  if (!res.ok) throw new Error(`WhatsOnChain fetch failed: ${res.status}`)
  return (await res.text()).trim()
}

async function main() {
  const args = process.argv.slice(2)
  const get = (flag, dflt) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : dflt }
  const epoch = parseInt(get('--epoch', '0'), 10)
  const manifestPath = get('--manifest', fileURLToPath(new URL(`./out/stains-${epoch}.json`, import.meta.url)))
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

  let txHex
  const txid = get('--txid', null)
  if (txid) txHex = await fetchTxHex(txid, get('--network', 'main'))
  else txHex = readFileSync(get('--tx', fileURLToPath(new URL(`./out/anchor-${epoch}.dryrun.hex`, import.meta.url))), 'utf8')

  const anchor = extractAnchor(txHex)
  if (!anchor) { console.error('FAIL: no CSN1 anchor output found in tx'); process.exit(1) }
  const v = verifyManifest(manifest, anchor)
  console.log(`epoch ${epoch}  anchor txid ${anchor.txid}`)
  console.log(`  recomputed: ${v.recomputed}`)
  console.log(`  anchored:   ${v.anchored}`)
  console.log(`  hash match: ${v.hashMatch}   epoch match: ${v.epochMatch}`)
  console.log(v.ok ? 'PASS' : 'FAIL')
  // Let fetch sockets finish closing before exit (Windows libuv teardown crash otherwise).
  await new Promise((r) => setTimeout(r, 200))
  process.exit(v.ok ? 0 : 1)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1) })
}
