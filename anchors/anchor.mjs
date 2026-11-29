// Task 4.2 — anchor transaction.
// OP_FALSE OP_RETURN (006a — provably unspendable post-Genesis; bare 6a is
// dust-spendable and rejected by peers) carrying:
//   <"CSN1"> <epoch ascii> <32-byte SHA-256 of canonical manifest>
//
// DRY-RUN builds + signs with a throwaway key and a synthetic funding input and
// NEVER broadcasts. BROADCAST is gated behind explicit flags + a funded WIF and
// is the only path that touches mainnet.
import { Transaction, PrivateKey, P2PKH, Script, ARC, Utils } from '@bsv/sdk'
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { hexToBytes } from './util.mjs'
import { buildManifest, writeManifest } from './manifest.mjs'
import { fetchStains, setAnchorTxids } from './ledger.mjs'

export const MARKER = 'CSN1'
const utf8 = (s) => Array.from(new TextEncoder().encode(s))

export function opReturnScript(epoch, manifestHashHex) {
  const s = new Script()
  s.writeOpCode(0x00) // OP_FALSE
  s.writeOpCode(0x6a) // OP_RETURN
  s.writeBin(utf8(MARKER))
  s.writeBin(utf8(String(epoch)))
  s.writeBin(hexToBytes(manifestHashHex))
  return s
}

// funding: { txid, vout, satoshis, sourceTx }
export async function buildAnchorTx({ epoch, manifestHash, privateKey, funding, feeRate = 0.5 }) {
  const tx = new Transaction()
  tx.addInput({
    sourceTXID: funding.txid,
    sourceOutputIndex: funding.vout,
    sourceTransaction: funding.sourceTx,
    unlockingScriptTemplate: new P2PKH().unlock(privateKey),
    sequence: 0xffffffff,
  })
  tx.addOutput({ lockingScript: opReturnScript(epoch, manifestHash), satoshis: 0 })
  tx.addOutput({ lockingScript: new P2PKH().lock(privateKey.toAddress()), satoshis: funding.satoshis })
  await tx.sign()
  const fee = Math.ceil((tx.toHex().length / 2) * feeRate) + 10
  const change = funding.satoshis - fee
  if (change < 0) throw new Error('funding does not cover the fee')
  if (change > 546) {
    tx.outputs[1].satoshis = change
  } else {
    tx.outputs.pop() // sub-dust change folded into the fee
  }
  await tx.sign()
  return { tx, fee, change: change > 546 ? change : 0 }
}

function syntheticFunding(key, satoshis = 50000) {
  const parent = new Transaction()
  parent.addOutput({ lockingScript: new P2PKH().lock(key.toAddress()), satoshis })
  return { txid: parent.id('hex'), vout: 0, satoshis, sourceTx: parent }
}

async function dryRun(epoch, prev) {
  const rows = await fetchStains(epoch)
  if (!rows.length) throw new Error(`no stains for epoch ${epoch}`)
  const { manifest, hash } = buildManifest({ epoch, prev, rows })
  const key = new PrivateKey() // throwaway — unfunded, never broadcast
  const { tx, fee } = await buildAnchorTx({
    epoch, manifestHash: hash, privateKey: key, funding: syntheticFunding(key),
  })
  const dir = new URL('./out/', import.meta.url)
  mkdirSync(dir, { recursive: true })
  writeManifest(epoch, manifest)
  const hexFile = new URL(`anchor-${epoch}.dryrun.hex`, dir)
  writeFileSync(hexFile, tx.toHex())
  console.log(`DRY-RUN epoch ${epoch} (no broadcast)`)
  console.log(`  stains:   ${rows.length}`)
  console.log(`  manifest: ${hash}`)
  console.log(`  txid:     ${tx.id('hex')}`)
  console.log(`  fee:      ${fee} sats (synthetic 50000-sat input)`)
  console.log(`  opreturn: ${tx.outputs[0].lockingScript.toASM()}`)
  console.log(`  hex:      ${hexFile.pathname}`)
  return { manifest, hash, tx }
}

// MAINNET path — requires explicit authorization. Never invoked by dry-run.
async function broadcast(epoch, { wifFile, fundingSpec, arcUrl, prev }) {
  if (process.env.ANCHOR_ALLOW_BROADCAST !== '1' || !process.argv.includes('--i-authorize-mainnet')) {
    throw new Error('broadcast gated: set ANCHOR_ALLOW_BROADCAST=1 and pass --i-authorize-mainnet')
  }
  const wif = readFileSync(wifFile, 'utf8').trim() // in-process only, never logged
  const key = PrivateKey.fromWif(wif)
  const [txid, voutStr, satsStr] = fundingSpec.split(':')
  const net = process.env.ANCHOR_NETWORK === 'test' ? 'test' : 'main'
  const parentHex = await (await fetch(`https://api.whatsonchain.com/v1/bsv/${net}/tx/${txid}/hex`)).text()
  const sourceTx = Transaction.fromHex(parentHex.trim())
  const vout = parseInt(voutStr, 10)
  const satoshis = satsStr ? parseInt(satsStr, 10) : sourceTx.outputs[vout].satoshis
  const rows = await fetchStains(epoch)
  const { manifest, hash } = buildManifest({ epoch, prev, rows })
  const { tx } = await buildAnchorTx({ epoch, manifestHash: hash, privateKey: key, funding: { txid, vout, satoshis, sourceTx } })
  const result = await arcBroadcast(tx, arcUrl || 'https://arc.gorillapool.io')
  const anchorTxid = result.txid || tx.id('hex')
  writeManifest(epoch, manifest)
  await setAnchorTxids(rows.map((r) => r.id), anchorTxid)
  console.log(`ANCHORED epoch ${epoch} -> ${anchorTxid} (${result.txStatus || 'submitted'})`)
  return anchorTxid
}

// ARC's bundled HttpClient fails in plain Node ("No method available to
// perform HTTP request"), so submit the signed tx via fetch to the REST API.
async function arcBroadcast(tx, url) {
  let rawTx
  try { rawTx = tx.toHexEF() } catch { rawTx = tx.toHex() }
  const r = await fetch(url.replace(/\/$/, '') + '/v1/tx', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rawTx }),
  })
  const j = await r.json().catch(() => ({}))
  // 409 = already known → treat as success.
  if (r.status === 200 || r.status === 409 || j.txid) {
    return { txid: j.txid || tx.id('hex'), txStatus: j.txStatus || j.status, raw: j }
  }
  throw new Error(`ARC ${r.status}: ${JSON.stringify(j)}`)
}

async function main() {
  const args = process.argv.slice(2)
  const get = (flag, dflt) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : dflt }
  const epoch = parseInt(get('--epoch', '0'), 10)
  const prev = get('--prev', null)
  if (args.includes('--broadcast')) {
    await broadcast(epoch, {
      wifFile: get('--wif-file'), fundingSpec: get('--funding'), arcUrl: get('--arc'), prev,
    })
  } else {
    await dryRun(epoch, prev)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1) })
}
