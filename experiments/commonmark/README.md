# commonmark.js: let your swarm push to main

The harness behind [the published run](../../results/commonmark-speedup/analysis.md): a swarm of agents pushes speed-ups straight to `main` of a private copy of commonmark.js 0.31.2. A change lands only if all 24,376 recorded outputs (6,094 generated documents × 4 option modes) stay byte-identical and two paired timing runs show it is faster than main. At the end, the official tests the swarm never saw and 10,013 real-world documents judge the result.

This harness predates the `mob` command and has its own copy of the gate (`worker.mjs`, `run.mjs`), with the same rules.

## Rerun it

Needs Node 22.13+, git, `taskset` (Linux), the `gh` CLI signed in (for the holdout), and an OpenAI-compatible model API. Written for 8 cores: timing on 6–7, output checks on 0–4, the orchestrator on 0–5.

```sh
node experiments/commonmark/setup.mjs        # download 0.31.2, hide its tests, make the private target repo
node experiments/commonmark/record.mjs       # generate the corpus and record the original's outputs
taskset -c 0-4 node experiments/commonmark/collect-holdout.mjs   # 10,013 real documents, never shown to the swarm

MOB_MODEL_BASE_URL=https://opencode.ai/inference/go/openai/v1 \
MOB_MODEL_API_KEY=... MOB_MODEL_NAME=deepseek-v4.1-flash \
taskset -c 0-5 node experiments/commonmark/run.mjs
```

`run.mjs` checkpoints after every landed change, so restarting resumes. When it stops (4 hours without a landing at least 3% faster, or 16 hours in all), it runs `finish.mjs`, which re-times the curve, runs the hidden tests and the holdout once, and writes `results/commonmark-speedup/<model>.json` and `.svg`.

| Setting | Default |
|---|---|
| `PUSHMAIN_DIR` | `experiments/.work/commonmark` (git-ignored) |
| `PUSHMAIN_AGENTS` | 20 |
| `PUSHMAIN_BENCH_CORES` / `PUSHMAIN_CHECK_CORES` | `6,7` / `0-4` |
| `PUSHMAIN_STALL_HOURS` / `PUSHMAIN_RESET_MIN` | 4 / 1.03 |

## Other scripts

- `fresh.mjs --model=<name>`: a second run for another model, from the original code, with the same recording, hidden tests and holdout (the GLM-5.3 run).
- `interim.mjs`: mid-run holdout check; reports only, feeds nothing back.
- `analysis-tests.mjs`: would the official tests have caught the changes Mob refused?
- `analysis-speed.mjs`, `analysis-mdit.mjs`: speed next to markdown-it and marked. `analysis-mdit.mjs` also needs markdown-it's repository (tag 15.0.3) in `<work dir>/mdit-repo/src` and markdown-it 14.3.3 installed in `<work dir>/mdit-old/v14.3.3`.
- `graph.mjs`: redraws the graph from `results/commonmark-speedup/deepseek-v4.1-flash.json`.
- `selftest.mjs`: reruns `mob init`'s self-test on the run's exact inputs ([results](../../results/commonmark-speedup/selftest.md)), using `mob.config.mjs` here. After `setup.mjs` and `record.mjs`. Takes about 26 minutes on 4 cores; `--bugs=40` gives a quick sample.

## Checked

`setup.mjs` followed by `record.mjs` on a clean machine reproduces the published inputs: the same 111,439-byte release tarball, the same 6,094 documents, and the original passing 652/652 spec, 15/15 smart punctuation and 32/32 regression tests.
