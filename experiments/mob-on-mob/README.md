# Mob on Mob

Mob gating changes to Mob itself: a small swarm refactors a private copy of Mob (goal `same`), and the gate decides what lands.

## The answer key

- **52 recorded CLI scenarios** ([`contract/scenarios.mjs`](contract/scenarios.mjs)). Each one runs the candidate's own `bin/mob.mjs` in a fresh temp folder and records the exit code, stdout and stderr. They cover help and unknown commands; errors outside a repo or before setup; first `init` (template, AGENTS.md); `init` refusing bad setups (no commits, wrong branch, uncommitted contract, bad goal or language, missing `run`, empty inputs, `.gitignore`, order-dependent outputs, existing gate); successful `init` (JS, `--branch`, `--force`, self-test, Python); `status`/`status --json`; `check` (refactor, wrong output, protected file, does not load, crash, stale, from an agent clone); real pushes through the hooks (land, refuse, protected, docs-only, behind main, wrong branch); and goal `faster` (init with timing noise, a 10× speed-up that lands, a 3× slow-down that is refused).
- **Mob's own end-to-end tests** (`test/`), moved out of the target and run only at the end.

Volatile text is normalized before comparing: temp paths, SHAs, timestamps, clock times, durations, PIDs, the Node version and measured speeds (`1.234×`). `status --json` keeps only goal, inputs, counts, reasons, whether speedup is above 1, selftest and the event/reason/subject of recent entries. Fixture commits use fixed names and dates. Three builds at different parallelism gave byte-identical results.

## How it is wired

- `mob.config.mjs` (copied to the target root) has `entry: 'mob-contract/entry.mjs'` and one input per scenario name.
- The gate's worker runs under Node's permission model, which blocks child processes, so `run()` cannot start the CLI itself. Instead a `build` step ([`contract/build.mjs`](contract/build.mjs)) runs every scenario against the candidate tree once and writes `.mob-out/results.json`; `run()` reads one scenario's result back. A full build takes about 10 seconds (the three timing scenarios take most of it).
- Fixtures (a small JS project, the same project with a prepared gate, a small Python project, a small goal-`faster` project with a cost knob) are built once by [`make-fixtures.mjs`](make-fixtures.mjs) with the original CLI and committed into the target as `mob-contract/fixtures.tar`. No scenario runs a slow `mob init`; the one self-test scenario plants 6 bugs.
- The gate's hooks run a frozen copy of the original CLI (`<work>/gate-cli`), so what lands cannot change the judge.

The timing scenarios use clear-cut changes (10× faster, 3× slower) so their outcome never depends on timing noise. Checked before the full run ([log](../../results/mob-on-mob/verify-faster-gate-log.jsonl)): sabotaging the speed decision (refuse only slow-downs worse than 5×) and dropping the second timing run were both refused; renaming `median` in the worker landed. A sabotage that changes behavior only between those two points (say, refusing only slow-downs worse than 2×) would land: the scenarios check two points, not the whole rule.

## Settings that differ from a normal Mob setup

- **`sandbox: false`.** The candidate is Mob's own CLI, which starts bubblewrap itself, and bubblewrap cannot run inside bubblewrap. This is our own code, so the outer sandbox is off. Agents' code runs unsandboxed on the orb.
- **`unrun: 'allow'`.** The CLI runs in other processes, so V8 coverage cannot see which lines ran. A change to code no scenario reaches can land; the hidden tests are the only check on it.
- **Protected:** `mob.config.mjs`, `mob.inputs.json`, `.mob/` (always), plus `mob-contract/` and `test/`.

## Running it

```sh
node experiments/mob-on-mob/setup.mjs /home/user/mob-on-mob       # target, gate, hidden tests (~6 s)
MINUTES=40 node experiments/mob-on-mob/run.mjs prepare /home/user/mob-on-mob 2   # clones + briefs
# start one coding agent per brief in <work>/briefs/
node experiments/mob-on-mob/run.mjs report /home/user/mob-on-mob results/mob-on-mob
```

Agents are coding agents (Amp subagents on the orb), one role each from `run.mjs` (`ROLES`), with a fixed brief: one small change per push, read refusals, never edit the contract or tests, never work around the gate.
