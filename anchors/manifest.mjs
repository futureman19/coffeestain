// Task 4.1 — hash-chained stains manifest.
// stains-<epoch>.json: every stain in the batch (handle, slot, model, commit,
// size) plus `prev` = SHA-256 of the previous epoch's canonical manifest.
import { writeFileSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { canonicalJson, sha256hex } from './util.mjs'
import { fetchStains } from './ledger.mjs'

export function buildManifest({ app = 'coffeestain', epoch, prev = null, rows }) {
  const stains = rows
    .map((r) => ({
      id: r.id,
      slot: r.slot_path,
      model: r.model_name ?? null,
      commit: r.commit_hash,
      size: r.size_score,
      handle: r.profile_id ?? null,
    }))
    .sort((a, b) => (a.commit < b.commit ? -1 : a.commit > b.commit ? 1 : 0))
  const manifest = { v: 1, app, epoch, prev, stains }
  const cj = canonicalJson(manifest)
  return { manifest, canonical: cj, hash: sha256hex(cj) }
}

export function writeManifest(epoch, manifest, dir = new URL('./out/', import.meta.url)) {
  mkdirSync(dir, { recursive: true })
  const file = new URL(`stains-${epoch}.json`, dir)
  writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n')
  return file
}

async function main() {
  const args = process.argv.slice(2)
  const get = (flag, dflt) => {
    const i = args.indexOf(flag)
    return i >= 0 ? args[i + 1] : dflt
  }
  const epoch = parseInt(get('--epoch', '0'), 10)
  const prev = get('--prev', null)
  const rows = await fetchStains(epoch)
  if (!rows.length) throw new Error(`no stains found for epoch ${epoch}`)
  const { manifest, hash } = buildManifest({ epoch, prev, rows })
  const file = writeManifest(epoch, manifest)
  console.log(`epoch ${epoch}: ${rows.length} stains`)
  console.log(`manifest: ${file.pathname}`)
  console.log(`sha256:   ${hash}`)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1) })
}
