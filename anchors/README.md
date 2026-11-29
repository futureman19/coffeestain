# BSV notary (Phase 4)

Coffeestain anchors each release's contribution manifest on Bitcoin SV so
provenance is verifiable forever, independent of any web host. Rule:
**verify-forever → chain; re-servable → HTTP.**

## Pieces

- `util.mjs` — canonical JSON (sorted keys), SHA-256, hex helpers, in-process
  `.dev.vars` reader (never logs secrets).
- `ledger.mjs` — reads the `stains` table from Supabase; writes `anchor_txid`.
- `manifest.mjs` — builds `stains-<epoch>.json`: every stain in the batch
  (`id`, `slot`, `model`, `commit`, `size`, `handle`) plus `prev` = SHA-256 of
  the previous epoch's canonical manifest (hash chain). Stains sorted by commit
  so the hash is deterministic.
- `anchor.mjs` — builds the anchor tx:
  `OP_FALSE OP_RETURN <"CSN1"> <epoch ascii> <32-byte manifest SHA-256>`.
  The `006a` prefix is provably unspendable post-Genesis (bare `6a` is
  dust-spendable and rejected by peers).
- `verify.mjs` — recomputes the manifest hash, extracts the on-chain anchor
  (from a tx hex or WhatsOnChain by txid), and compares hash + epoch.
- `self-test.mjs` — offline acceptance proof (no network, no broadcast).

## Usage

```bash
cd anchors && npm install

npm run manifest -- --epoch 0          # build stains-0.json from the ledger
npm run anchor   -- --epoch 0          # DRY-RUN: build + sign, no broadcast
npm run verify   -- --epoch 0          # verify against the dry-run tx hex
npm run self-test                      # 8 acceptance assertions

# Live verification once an anchor is mined:
npm run verify -- --epoch 0 --txid <anchor_txid>            # mainnet
npm run verify -- --epoch 0 --txid <txid> --network test    # testnet
```

## Mainnet broadcast (gated)

Dry-run uses a throwaway key and a synthetic funding input and **never
broadcasts**. The only path that touches mainnet is:

```bash
ANCHOR_ALLOW_BROADCAST=1 node anchor.mjs --epoch 0 --broadcast \
  --i-authorize-mainnet --wif-file <path-to-funded-WIF> \
  --funding <txid:vout:sats> [--arc https://arc.gorillapool.io]
```

It requires **both** `ANCHOR_ALLOW_BROADCAST=1` and `--i-authorize-mainnet`,
reads the WIF in-process (never logged), fetches the funding source tx from
WhatsOnChain, broadcasts via GorillaPool ARC, and writes `anchor_txid` back to
the ledger. Per the MVP plan, the first mainnet broadcast needs explicit user
authorization; testnet/dry-run comes first.

## Dry-run evidence (epoch 0, 3 stains)

- manifest SHA-256: `67427eb79e15a66af6b832b2ce4bfac47bf562d62cbdb4077bc5e2c01a0c5a89`
- OP_RETURN: `OP_0 OP_RETURN 43534e31 30 67427eb7…` (`CSN1`, epoch `0`, hash)
- `verify --epoch 0` → **PASS** (recomputed == anchored, epoch match)
- `self-test` → **8/8 PASS**, including *hand-edited manifest FAILS* and
  *wrong epoch FAILS*.

`out/stains-0.json` is the canonical epoch-0 manifest (committed). The
`*.dryrun.hex` artifacts use a throwaway key and are git-ignored.
