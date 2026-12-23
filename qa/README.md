# QA pipeline (Phase 2)

AST scanner + sandbox runner land here.
## Offline behavior checks

Use Node 22.12+ and installed Chromium (`CHROME_PATH` if not detected).
Run after the AST and sandbox gates, not as a replacement. From the repo root:

```sh
node qa/probe.mjs CS-006 qa/fixtures/timer-control.html
(cd qa && node --test)
```

IDs CS-001 through CS-006 select the probe. Exit 0: no failures, no stdout.
Exit 1: one plain repair sentence per stdout line. Exit 2: harness/input error
on stderr; do not ask the model to repair infrastructure. Import `probe(id,file)`
for `{id,checks:[{ok,message}],failures}`. Use a separate `QA_REPORTS` directory
per attempt to retain JSON and PNG files. Run serially or assign distinct
`--port` (plus the next port) and `--cdp` values. Reports default to `qa/reports`.

Tests need only loopback and a local browser. They replay one byte-identical
crash fixture for both attempts (set `CS_BENCH` to the original archive to
read each file separately). They pin the exact known differences between the
five shipped widgets and the ticket specs; green tests do **not** mean those
widgets meet every assertion. No shipped timer exists in this checkout, so
CS-006 uses a purpose-built control. No claims or database calls occur.

Probes exercise the original bytes first. Copies vary the inert `#tokens` JSON
for half/complete progress, a second epoch, and two-second timer finishes.
The bridge remains active across frame reloads. Browser checks sample visible
DOM and computed styles at 340px width. Conventional SVG, CSS animations and
control labels are assumed; canvas, unusual markup, localization and heavy
CPU contention can yield false negatives. These checks are not a security
boundary or a substitute for visual, accessibility and human review.
