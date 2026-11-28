-- Coffeestain Phase 1 seed — App #1 (dogfood: Coffeestain's own front page)
-- plus the first batch of ≤5 real tickets for the Normie paste loop.
-- Idempotent: safe to re-run.

insert into public.apps (name, description, status, votes)
values (
  'coffeestain-front',
  'Coffeestain''s own front page — the first hull on the slipway. Widgets live in slots/widgets/* and reach the shell ONLY through the nonce-authenticated bridge SDK (/sdk.js). No network, no storage, no parent DOM: the sandbox guarantees it.',
  'active',
  1
)
on conflict (name) do nothing;

insert into public.tickets (id, app_id, slot_path, spec_md, design_tokens, status)
values
(
  'CS-001',
  (select id from public.apps where name = 'coffeestain-front'),
  'widgets/stain-ticker/index.html',
  $spec$## Stain Ticker

A horizontal ticker that rotates through recent stain entries (who stained what, on which app).

**Data**: use the `stains` array from your design tokens (provided below). Do NOT fetch — network is blocked by CSP (`connect-src 'none'`).

**Behavior**
- Rotate one entry every 4s, cross-fade.
- Each entry: `HANDLE · SLOT_PATH · MODEL` with a small ring glyph whose saturation reflects `size_score` (0–100).
- Pause rotation on hover; resume on leave.
- Respect `prefers-reduced-motion: reduce` → no auto-rotation, static list.

**Bridge**: call `__stain.onTheme(t => …)` and apply `t.tokens['--accent']` / `t.tokens['--green']` as the ring + name colors. Log `info` once on first theme receipt.

**Style**: transparent background, inherit-friendly fonts (`system-ui`), max height 2.5rem, overflow hidden.$spec$,
  '{
    "--accent": "#c8842a",
    "--green": "#7fb069",
    "stains": [
      {"handle": "ghost-0001", "slot_path": "widgets/stain-ticker", "model": "gpt-5", "size_score": 62},
      {"handle": "qwen-lane",  "slot_path": "app/src/App.tsx",       "model": "qwen3.8-max", "size_score": 88},
      {"handle": "ghost-0002", "slot_path": "demo/index.html",       "model": "claude", "size_score": 41}
    ]
  }'::jsonb,
  'open'
),
(
  'CS-002',
  (select id from public.apps where name = 'coffeestain-front'),
  'widgets/ring-gallery/index.html',
  $spec$## Ring Gallery

A responsive grid of contributor "mug ring" cards — the Handle is the person, the Stain is the contribution.

**Data**: use the `rings` array from your design tokens (below). No network access is available.

**Behavior**
- Grid: `repeat(auto-fill, minmax(7rem, 1fr))`, gap 0.75rem.
- Each card: SVG ring (stroke saturation = `size_score`%, GitHub-green grammar), handle under it in mono 11px.
- Click a card → it gets an accent outline; persist the selected handle across reloads with `__stain.saveState({selected})` and restore via `__stain.loadState()`.

**Bridge**: apply theme tokens via `__stain.onTheme`; log each state save as `info`.

**Style**: cards on transparent background with 1px border using color-mix of currentColor; squircle corners if supported (`corner-shape: squircle`).$spec$,
  '{
    "--accent": "#c8842a",
    "--green": "#7fb069",
    "rings": [
      {"handle": "ghost-0001", "size_score": 62},
      {"handle": "qwen-lane",  "size_score": 88},
      {"handle": "ghost-0002", "size_score": 41},
      {"handle": "kimi-lane",  "size_score": 55},
      {"handle": "codex-lane", "size_score": 73}
    ]
  }'::jsonb,
  'open'
),
(
  'CS-003',
  (select id from public.apps where name = 'coffeestain-front'),
  'widgets/ship-progress/index.html',
  $spec$## Ship Progress Dial

A radial progress dial showing how far the current app is from shipping.

**Data**: design tokens below carry `merged`, `target`, and `app_name` — the batch generator refreshes these numbers from the live queue each time this ticket is re-issued.

**Behavior**
- SVG circle, r=42 in a 100×100 viewBox; stroke-dasharray progress = merged/target; rounded linecap.
- Center text: `merged/target` in mono, `app_name` beneath in 10px uppercase tracked.
- Animate the dash offset once on load (0.8s ease-out); skip under `prefers-reduced-motion: reduce`.
- When merged >= target, switch the ring to the green token and show `READY TO SHIP`.

**Bridge**: `__stain.onTheme` → use `t.tokens['--accent']` for the incomplete arc and `t.tokens['--green']` for complete; log `info` on handshake.$spec$,
  '{
    "--accent": "#c8842a",
    "--green": "#7fb069",
    "merged": 0,
    "target": 12,
    "app_name": "coffeestain-front"
  }'::jsonb,
  'open'
)
on conflict (id) do nothing;
