# Mob on Mob: trial

Two coding agents refactored a private copy of Mob behind Mob's own gate (goal `same`). Setup and contract: [`experiments/mob-on-mob/`](../../experiments/mob-on-mob/README.md).

| | Trial |
|---|---|
| Date | 2026-12-02 |
| Agents | 2 (Amp subagents, Opus 5.5): `bin/mob.mjs`; `src/gate.mjs` + `src/worker.mjs` |
| Stop rule | 40 minutes or 3 landings |
| Time to stop | about 2 minutes (13:13 → 13:15 UTC) |
| Recorded scenarios | 49 |
| Changes landed | 5 (plus the AGENTS.md section) |
| Changes refused by the gate | 0 |
| Pushes git turned away as behind main | 2 (one rebased and landed; one left unpushed at the stop) |
| Hidden tests on final main | 14 pass, 0 fail, 1 skipped (needs Rust) |

## What landed

All five pull duplicated code into one small helper with a JSDoc comment, with no change in behavior ([patches](landed/)):

1. `firstDifference()`: the "first difference" message shared by `mob check` and the pre-receive hook.
2. `matchesAny()`: the file-rule match shared by `isDocs` and `isProtected`.
3. `gitIn()`: the git runner shared by `init` and `check`.
4. `doesNotLoad()`: the does-not-load refusal shared by the worker's check and bench.
5. `pythonFor()`: the choice of Python shared by `buildTree` and `runJob`.

## Refusals

The trial itself had none. Before it, a hand check with no model ([log](verify-gate-log.jsonl)) showed the gate refusing a one-word help-text change (changed-output, with the exact before/after text) and an edit to the contract (protected), and landing two pure refactors and a docs change.

## After the trial: timing scenarios

The trial's 49 scenarios never used goal `faster`, so Mob's timing code was unchecked. Three scenarios were added (52 total) before the full run. In a check with no model ([log](verify-faster-gate-log.jsonl)), sabotaging the speed decision and dropping the second timing run were both refused; a harmless rename landed.

## Files

- [`gate-log.jsonl`](gate-log.jsonl), [`status.json`](status.json): the trial gate's log and `mob status --json`
- [`landed/`](landed/): every landed change, one patch each
- [`hidden-tests.txt`](hidden-tests.txt): Mob's own tests on the final main
- [`verify-gate-log.jsonl`](verify-gate-log.jsonl): the hand check before the trial
- [`verify-faster-gate-log.jsonl`](verify-faster-gate-log.jsonl): the hand check of the timing scenarios
