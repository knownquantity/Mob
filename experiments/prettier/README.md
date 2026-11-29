# Prettier: let your swarm push to main

The same experiment as [commonmark.js](../commonmark/README.md), on Prettier 3.10.1: a swarm pushes speed-ups straight to `main` of a private copy. A change lands only if all 5,670 recorded outputs (2,835 real source files from 18 popular repositories × 2 option sets) stay byte-identical and two paired timing runs show it is faster than main. At the end, Prettier's own format tests (36,796, never shown to the swarm) and 1,153 files from 11 other repositories judge the result.

The baseline is 3.10.1 with its debug-only checks turned off, as in the published npm package, so a speed-up cannot come from removing checks that users never run.

## Rerun it

Needs Node 22.13+, git, `taskset` (Linux), the `gh` CLI signed in, and an OpenAI-compatible model API. Written for 8 cores: timing on 6–7, output checks on 0–4.

```sh
node experiments/prettier/setup.mjs          # download 3.10.1 (sha256-checked), install deps, hide the tests, make the target repo and the baseline tag
taskset -c 0-4 node experiments/prettier/collect.mjs --set=corpus
taskset -c 0-4 node experiments/prettier/collect.mjs --set=holdout
taskset -c 0-4 node experiments/prettier/record.mjs
node experiments/prettier/judge.mjs <work dir>/original    # optional: the baseline passes all 36,796 official tests

MOB_API_KEY=... taskset -c 0-5 node experiments/prettier/run.mjs --model=deepseek-v4.1-flash
```

`collect.mjs` downloads each repository at its current commit and writes the pins to `<set>/sources.json`; a rerun on a later day gets newer files than the published run unless you start from that run's `sources.json`.

`run.mjs` stops after 4 active hours without a landing at least 3% faster, or 16 hours in all, then runs `finish.mjs`, which writes `results/prettier-speedup/<model>.json` and `.svg`. Settings are the same environment variables as the commonmark.js run, with the work directory defaulting to `experiments/.work/prettier`.
