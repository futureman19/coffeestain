// Acceptance self-test for the notary pipeline (no network, no broadcast).
import { PrivateKey, Transaction, P2PKH } from '@bsv/sdk'
import { buildManifest } from './manifest.mjs'
import { buildAnchorTx, MARKER } from './anchor.mjs'
import { extractAnchor, verifyManifest } from './verify.mjs'
import { canonicalJson, sha256hex } from './util.mjs'

const rows = [
  { id: 'a', slot_path: 'widgets/x/index.html', model_name: 'm', commit_hash: 'aaa', size_score: 10, profile_id: null },
  { id: 'b', slot_path: 'widgets/y/index.html', model_name: null, commit_hash: 'bbb', size_score: 20, profile_id: null },
]
let pass = 0, fail = 0
const check = (name, cond) => { console.log((cond ? 'PASS' : 'FAIL') + '  ' + name); cond ? pass++ : fail++ }

const { manifest, hash } = buildManifest({ epoch: 0, prev: null, rows })
const key = new PrivateKey()
const parent = new Transaction()
parent.addOutput({ lockingScript: new P2PKH().lock(key.toAddress()), satoshis: 50000 })
const { tx } = await buildAnchorTx({
  epoch: 0, manifestHash: hash, privateKey: key,
  funding: { txid: parent.id('hex'), vout: 0, satoshis: 50000, sourceTx: parent },
})
const anchor = extractAnchor(tx.toHex())

check('anchor extracted (CSN1, epoch 0)', !!anchor && anchor.marker === MARKER && anchor.epoch === 0)
check('clean manifest verifies', verifyManifest(manifest, anchor).ok)

const tampered = JSON.parse(JSON.stringify(manifest))
tampered.stains[0].commit = 'deadbeef'
check('hand-edited manifest FAILS', !verifyManifest(tampered, anchor).ok)

check('wrong epoch FAILS', !verifyManifest({ ...manifest, epoch: 1 }, anchor).ok)

const reordered = { stains: manifest.stains, prev: manifest.prev, epoch: manifest.epoch, app: manifest.app, v: manifest.v }
check('hash independent of key order', sha256hex(canonicalJson(reordered)) === hash)

const m1 = buildManifest({ epoch: 1, prev: hash, rows })
check('epoch 1 hash-chains prev', m1.manifest.prev === hash && m1.hash !== hash)

check('OP_RETURN is 006a (unspendable)', tx.outputs[0].lockingScript.toHex().startsWith('006a'))
check('anchor hash equals manifest hash', anchor.hash === hash)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
