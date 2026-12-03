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
| `prettier` | Prettier 3.10.1 | faster | | | to do |
| `markdown` | Python-Markdown 3.11.4 | faster | 3,228 | 313 of 400 planted bugs refused (78%) | key ready |
| `html5lib` | html5lib 1.1 | faster | 6,072 | 307 of 400 planted bugs refused (77%) | key ready |
| `pygments` | Pygments 2.21.0 | faster | 4,976 | 307 of 400 planted bugs refused (77%) | key ready |
| `tomli` | tomli 2.5.0 (pure Python) | faster | 3,987 | 299 of 342 planted bugs refused (87%) | key ready |
| `chardet` | chardet 7.7.0 → Rust | port | | | to do |

## Layout

```text
bench/
├── keys/<task>/        One task: task.json (pins, goal, files, fingerprints, target,
│                       a wrong change the gate must refuse), mob.config.mjs (the
│                       contract), key.mjs (makeHoldout and officialTests)
├── runner/             prepare.mjs (fresh workspace from task.json), judge.mjs (final
│                       checks), score.mjs, pytest.mjs (official Python tests),
│                       check-key.mjs (the gate refuses a wrong change and an edit
│                       to the contract, and lands a docs change), util.mjs
└── results/            Results of verified runs (none yet)
```

## Hidden holdouts

Each task's holdout is made by `makeHoldout` in its `key.mjs` from secret seeds, which live in a private store, never in this repo or a model's workspace. On the machine that judges runs, they are copied to `$MOB_BENCH_HOLDOUT` (default `~/.mobbench-holdout`), and the hidden inputs are rebuilt from them; `task.json` records each holdout's size and sha256, so a rebuilt holdout can be checked against it. A run without it is a **practice** run: it is judged on the official tests and the recorded inputs only. Only runs Mob makes on its own machine, with the holdout, go on the leaderboard.

## Requirements

Node 22.13+, git, bubblewrap (Linux), and for the Python tasks python3. The runner uses this checkout's own `mob` (`bin/mob.mjs`), not the npm package.
