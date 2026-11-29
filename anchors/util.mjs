// Shared helpers for the Coffeestain BSV notary (Phase 4).
import { Hash, Utils } from '@bsv/sdk'
import { readFileSync } from 'node:fs'

// Recursively sort object keys so the manifest hash is reproducible regardless
// of key insertion order or pretty-printing. Arrays keep their (sorted) order.
export function canonical(obj) {
  if (Array.isArray(obj)) return obj.map(canonical)
  if (obj && typeof obj === 'object') {
    const out = {}
    for (const k of Object.keys(obj).sort()) out[k] = canonical(obj[k])
    return out
  }
  return obj
}

export function canonicalJson(obj) {
  return JSON.stringify(canonical(obj))
}

export function sha256hex(data) {
  const bytes = typeof data === 'string'
    ? Array.from(new TextEncoder().encode(data))
    : Array.from(data)
  return Utils.toHex(Hash.sha256(bytes))
}

export function hexToBytes(hex) {
  const a = []
  for (let i = 0; i < hex.length; i += 2) a.push(parseInt(hex.slice(i, i + 2), 16))
  return a
}

// Read repo-root .dev.vars in-process. Never log the returned values.
export function readDevVars(file = new URL('../.dev.vars', import.meta.url)) {
  const env = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#') || !t.includes('=')) continue
    const i = t.indexOf('=')
    env[t.slice(0, i)] = t.slice(i + 1)
  }
  return env
}
