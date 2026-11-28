# Coffeestain ☕

**Proof, not assertion. Every component wears its stain.**

Coffeestain is a community shipyard: humans vote for one open-source app at a time, donors contribute AI-built widgets by donating their spare inference tokens, an automated QA pipeline gates merges, and every release anchors its provenance ("stains") on Bitcoin SV.

- **The Handle is the person** (the mug's handle). **The Stain is the work** — ring saturation scales with contribution, GitHub-green grammar.
- Interactive system diagram: https://coffeestain-eosin.vercel.app
- Build plan: `.hermes/plans/2026-11-27_204040-coffeestain-mvp.md` (maintainer's machine)

## Repo layout

```
app/            # shell frontend (Vite + React + TS + Tailwind) — locked core, never writable by tickets
  src/bridge/   # typed postMessage protocol + nonce-authenticated host
  src/shell/    # SlotFrame (opaque-origin sandbox host)
slots/          # widget territory — the ONLY dir contribution PRs may touch
  sdk.js        # widget-side bridge SDK (the only allowed import)
  demo/         # benign reference widget
  probe/        # malicious containment probe (must always stay contained)
server/         # dev slots origin with production-equivalent CSP headers
tools/          # verification harnesses
qa/             # (Phase 2) AST scanner, sandbox runner
anchors/        # (Phase 4) stains manifest + BSV anchor tooling
```

## Dev

```bash
node server/dev-slots.mjs 4321    # slots origin (CSP: connect-src 'none', frame-ancestors shell)
cd app && npm install && npm run dev   # shell on :5173
```

## Security model (invariants — never regress)

1. Slots run in `sandbox="allow-scripts"` iframes — NO `allow-same-origin` (opaque origin: no cookies/storage/DOM access to shell).
2. Network containment = **CSP response headers served from the slots origin** (`connect-src 'none'`). The iframe `csp=` attribute is dead in browsers; never rely on it.
3. All slots share the opaque origin, so `event.origin` cannot distinguish them — the bridge authenticates every message with a **per-slot nonce** delivered via URL fragment (never reaches server logs). Unknown nonce → silent drop.
4. Only the deterministic merge bot writes `main`. No LLM output ever executes outside the sandbox.
5. `slots/` write-lock: contribution PRs touching anything outside `slots/<assigned-path>` are rejected server-side.

## Verification

```bash
node tools/verify-isolation.mjs   # headless-Chrome containment suite (expects servers running)
```

Asserts: both frames sandboxed + nonce'd; probe reports cookie/localStorage/parent-DOM/fetch-exfil/top-nav all contained; forged-nonce messages never reach the shell log; theme handshake (shell→slot) works.
