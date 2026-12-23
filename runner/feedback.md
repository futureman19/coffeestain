# Offline local QA

Use a trusted repository checkout, Node 22.12+ (built-in WebSocket and parseEnv), `npm ci --prefix qa`, installed Chrome and an installed local GGUF. Leave harness ports 4399, 4400 and 9334 free. Run from the repository root. Supply explicit donor caps or use existing local settings for `local`.

```sh
node runner/bin/coffeestain.js local --file prompt.txt --out evidence/job --attempts 4 --model NAME --threads 6 --layers 16 --ram 9 --disk 5 --idle false
```

`--out` enables gate feedback on an offline server batch prompt. Without it `local` retains the raw one-shot interface. This does not change enrolled `connect` or token engines. The output folder must be fresh. Use 1 for a gated one-shot, default 6, maximum 8. One job lock and time/RAM guard span all attempts. The original request stays first; each repair includes only the most recent response and failing diagnostics to bound context. Model context limits still apply. Raw final stdout is **not** approval: check exit status. A failed batch exits nonzero; infrastructure errors stop rather than asking a model to fix the machine.

Each numbered attempt contains reply.txt, numbered temporary HTML retained for review, sandbox captures and result.json (first-token, generation and full minutes, sampled host RAM growth and final runner RSS, category, reports and any repair instruction). Treat these files as private and untrusted. Never open raw HTML outside the sandbox. For CS-001 through CS-006, scan the whole batch, then sandbox, then run each ticket’s behavior probe. A failed stage stops later stages (null); only its diagnostics are returned. Invalid envelopes receive format feedback. Unsupported probes stop the job. A pass still needs human review.

## Six-spec benchmark

```sh
node runner/benchmark.mjs snapshot evidence/run /path/to/checkout-with-dev-vars
node runner/benchmark.mjs run evidence/run --model NAME --threads 6 --layers 16 --ram 9 --disk 5 --idle false
```

Snapshot only GETs public project and ticket fields (CS-001 through CS-006, regardless of status). It checks the project URL from `.dev.vars` against the app and uses SUPABASE_ANON_KEY or the public app anon key, never service authorization. One local UUID per ticket substitutes for a live claim. Run processes saved buildBatchPrompt inputs serially, one feedback loop per ticket, up to six attempts each. It appends each attempt to `rows.jsonl` (null = not run). The first consecutive byte-identical reply by SHA-256 counts as a failed plateau and ends that spec without repeating checks. This stop rule is benchmark-only. No claims or submissions. Keep evidence outside the checkout. Sample GPU and host RAM externally and enforce host affinity, priority and headroom separately: runtime layer/thread settings are not hard OS limits.
