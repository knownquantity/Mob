# MobBench

A benchmark for coding models on Mob-style work: make a real library faster, or port it, without changing a single output. One model per task, one fixed budget, scored on inputs the model never saw.

**v0 is in progress. Nothing here is a result yet.** v0 is a public practice benchmark: its libraries are public, so models may have seen them.

## How a task works

1. A fresh copy of one pinned library gets Mob's gate (`mob init` with the task's contract). Its official tests are removed first.
2. The model sees the goal, a profile and the code, and sends one small change. The runner commits it and pushes it with `git push mob HEAD:main`; the gate lands it or refuses it, and the reason goes back to the model. This repeats until the budget (60 minutes) runs out or the model says it is done.
3. At the end, the official tests and a hidden holdout of unseen inputs judge the final code.

## Scoring

- **Speed tasks:** `100 × log2(S) / log2(T)`, capped to 0–100. `S` is the final speed against the original on the hidden inputs, `T` the task's target (2× for now; each target is fixed before leaderboard runs).
- **Port tasks:** the percent of the original's Python that no longer runs, with every answer identical.
- **Fail closed:** any hidden difference, or any official test that breaks, scores the task 0.
- **Overall:** the average of the task scores, shown with the cost of the run.

## Tasks

| Task | Library | Goal | Recorded inputs | Self-test | Status |
|---|---|---|---|---|---|
| `semver` | semver 7.8.6 | faster | 9,560 | 233 of 300 planted bugs refused (78%) | key ready |
| `commonmark` | commonmark.js 0.31.2 | faster | 6,094 | 980 of 1,168 planted bugs refused (84%) | key ready |
| `prettier` | Prettier 3.10.1 | faster | 8,096 | 232 of 400 planted bugs refused (58%)¹ | key ready |
| `markdown` | Python-Markdown 3.11.4 | faster | 3,228 | 313 of 400 planted bugs refused (78%) | key ready |
| `html5lib` | html5lib 1.1 | faster | 6,072 | 307 of 400 planted bugs refused (77%) | key ready |
| `pygments` | Pygments 2.21.0 | faster | 4,976 | 307 of 400 planted bugs refused (77%) | key ready |
| `tomli` | tomli 2.5.0 (pure Python) | faster | 3,987 | 299 of 342 planted bugs refused (87%) | key ready |
| `chardet` | chardet 7.7.0 → Rust | port | | | coming (not in v0) |

v0 has 7 tasks. chardet is coming later: its key lives on a parked machine and is not in the bench format yet.

¹ Prettier's planted-bug score is 58%, under the 75% the other tasks meet, and it stays in v0 as an exception: 214 of its functions (config file and editorconfig loading, `getFileInfo`, plugin loading, debug-only checks) cannot be reached by formatting text through its API, and 160 of the planted bugs not refused change no output at all.

## Running

```sh
node bench/run.mjs --task=semver              # one task, 60 minutes
node bench/run.mjs --tasks=all
node bench/run.mjs --resume=<run-id>          # after a crash or a kill
```

The model comes from `MOB_MODEL_BASE_URL`, `MOB_MODEL_API_KEY` and `MOB_MODEL_NAME` (any OpenAI-compatible endpoint). Each task, in order:

1. **Prepare:** a fresh workspace and gate; the recording must match `task.json`.
2. **Calibrate:** the original timed against itself must read 1.0× ± 2% (three tries), or the machine is too noisy and the task is not run.
3. **Loop:** every turn is a fresh prompt (the goal, progress, a profile of current main, the allowed files, up to 3 files' text in 60,000 characters, the last 10 attempts). A file that does not fit is shown as an outline of its functions and the functions the profile points to. The model replies with one change (SEARCH/REPLACE blocks), `OPEN: <file>` or `OPEN: <file>:<line>` (one function of a big file), or `DONE`, in at most 64,000 output tokens, reasoning included; a reply that is all reasoning is recorded as `out-of-tokens`. The clock counts model calls, profiling and pushes, not waiting out provider errors; a call is cut off after 15 minutes, or when the budget runs out during it; 5 failed calls in a row stop the task as incomplete, which is never scored as a normal result. Each task also has a dollar cap (`task.json` `budget.maxDollars`, $15): no call starts that could take the task past it, judging by its dearest call so far. Cost is what the provider reports at the model's list price (OpenCode's `list_cost`, OpenRouter's `cost`); a provider that reports none needs `--settings='{"pricePerMillion":{"input":…,"output":…}}'`, or the task stops unscored.
4. **Judge and score:** hidden holdout, official tests on the original and the final code, the final speed, and the original against itself once more (1.0× ± 2% within three tries, or the task is not scored).

State is saved after every step under `bench/.work/runs/<run-id>/`; a killed run resumes with the same clock, and a push whose result was not saved is looked up in the gate's own log, never counted twice. `node bench/runner/check-runner.mjs` checks all of this with a scripted fake model (no model calls).

**Timing.** Speeds are measured with Mob's paired timing job, on a balanced sample: an odd-sized sample of the inputs, then the same sample again, so each input runs once with each version first. Mob alternates which version runs first by input position, and the second run of an input is the faster one, so an unbalanced sample reads identical code as up to 9% faster or slower. Both sides are separate copies of the code. Mob's "current" side also runs first on even positions, and on some code that role is faster in itself (Prettier read 0.98× against itself), so every reading is two jobs with the sides swapped, and the role's advantage is divided out. Timing runs on cores 6 and 7 of an 8-core machine.

## Layout

```text
bench/
├── keys/<task>/        One task: task.json (pins, goal, files, fingerprints, target,
│                       a wrong change the gate must refuse), mob.config.mjs (the
│                       contract), key.mjs (makeHoldout and officialTests)
├── run.mjs             The command
├── runner/             loop.mjs (one task: prompt, reply, apply, push, checkpoint),
│                       prompt.mjs, edits.mjs, profile.mjs (inside Mob's sandbox),
│                       timing.mjs (calibration and final speed), finish.mjs (judge
│                       and score), prepare.mjs, judge.mjs, score.mjs, pytest.mjs,
│                       fake-provider.mjs and check-runner.mjs (runner tests),
│                       check-key.mjs (the gate refuses a wrong change and an edit
│                       to the contract, and lands a docs change), util.mjs
└── results/            Results of verified runs (none yet)
```

## Hidden holdouts

Each task's holdout is made by `makeHoldout` in its `key.mjs` from secret seeds or private pinned files (commonmark's real documents, Prettier's holdout files), which live in a private store, never in this repo or a model's workspace. On the machine that judges runs, they are copied to `$MOB_BENCH_HOLDOUT` (default `~/.mobbench-holdout`), and the hidden inputs are rebuilt from them; `task.json` records each holdout's size and sha256, so a rebuilt holdout can be checked against it. A run without it is a **practice** run: it is judged on the official tests and the recorded inputs only. Only runs Mob makes on its own machine, with the holdout, go on the leaderboard.

## Requirements

Node 22.13+, git, bubblewrap (Linux), and for the Python tasks python3. The runner uses this checkout's own `mob` (`bin/mob.mjs`), not the npm package.
