# Offline coaching experiment

From the source checkout, add `--coach A`, `--coach B` or `--coach A+B` to
`coffeestain local --file <batch> --out <fresh-directory>` with explicit local
resource caps and an installed model. Use `--attempts 6` for the benchmark.
No connection or claim is needed. The normal local instruction and all-failures
feedback remain the control when the flag is omitted.

- A sends only the first failed check at the earliest failed stage, in ticket
  order. For the ticker, dial and timer it samples a fresh sandbox after a failed
  behavior probe. That sample is extra context, not part of the score. The
  original checks, their order and the pass requirements do not change.
- B adds a bridge guide and neutral example before the original batch. The SDK
  sends state via a callback; the example wraps initial readiness in a Promise.
- A+B combines them. Each coached run stops on any repeated full reply, including
  a nonconsecutive repeat. The duplicate counts as an unsuccessful attempt;
  skipped checks have no score. Keep all numbered directories and use the earliest
  highest behavior score for review. Only a full pass is a successful exit.
