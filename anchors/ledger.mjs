// Read the stains ledger from Supabase (service key, in-process only).
import { readDevVars } from './util.mjs'

function headers(env) {
  return { apikey: env.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + env.SUPABASE_SERVICE_KEY }
}

export async function fetchStains(epoch) {
  const env = readDevVars()
  const base = env.SUPABASE_URL.replace(/\/$/, '')
  const url = `${base}/rest/v1/stains?select=*&epoch=eq.${epoch}&order=created_at.asc`
  const res = await fetch(url, { headers: headers(env) })
  if (!res.ok) throw new Error(`stains fetch failed: ${res.status}`)
  return res.json()
}

export async function setAnchorTxids(ids, txid) {
  const env = readDevVars()
  const base = env.SUPABASE_URL.replace(/\/$/, '')
  const url = `${base}/rest/v1/stains?id=in.(${ids.join(',')})`
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { ...headers(env), 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({ anchor_txid: txid }),
  })
  if (!res.ok) throw new Error(`anchor_txid update failed: ${res.status}`)
  return res.json()
}
