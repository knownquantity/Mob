# Mob on Mob

Results of the 2-agent trial and the 5-agent full run. In the trial, two coding agents refactored a private copy of Mob behind Mob's own gate (goal `same`). Setup and contract: [`experiments/mob-on-mob/`](../../experiments/mob-on-mob/README.md).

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

## Full run (5 agents)

Five agents (Amp subagents, Opus 5.5), one area each, on the 52-scenario contract. Stop rules: 6 hours, or 2 hours with no landing, or out of ideas. Every agent stopped because it ran out of ideas, between 10 and 17 minutes after the start (18:29 to 18:46 UTC).

| | Full run |
|---|---|
| Changes landed | 50 (44 code, 6 docs), plus the AGENTS.md section |
| · `bin/mob.mjs` | 15 |
| · `src/gate.mjs` + `src/worker.mjs` | 13 |
| · `src/selftest.mjs` + `src/runner.py` | 9 |
| · `src/sandbox.mjs` | 7 |
| · `README.md` + `SKILL.md` | 6 |
| Pushes refused | 65, all stale (another agent landed first; each landed after a rebase) |
| Refused for changed output | 0 |
| Code changed | 8 files, +337 −128 lines |
| Hidden tests on final main | 14 pass, 0 fail, 1 skipped (needs Rust) |

The changes pull repeated code into small helpers, split long functions (`validateConfig`, `createGate`, the init lock), and add JSDoc and comments.

Notes:
- **No change was refused for its output.** Agents ran `mob check HEAD` before each push and dropped what it would refuse; those tries are not in the gate's log. So the log shows the gate let nothing wrong through, but not how often agents tried something wrong.
- **Untested code landed.** Two `src/sandbox.mjs` changes edit the macOS branch, which neither the scenarios nor the hidden tests run on this Linux orb. The agent checked them by reading only.
- **Files agents left alone because the scenarios pin them:** `src/config-template.mjs` and `src/agents-section.md` are copied byte for byte into users' repos, so any edit changes a recorded output.

### Mac check

The original Mob and the final main were both run on a cloud Mac (macOS 27, Node 26.13, with Rust), so the macOS-only sandbox code was exercised:

- **52 scenarios:** identical between original and final (0 of 52 differ).
- **Mob's own tests:** the same 12 pass and 3 fail in both versions, for the same reasons. The swarm broke nothing.
- **The 3 failures are existing Mac bugs in Mob, not from this run.** (1) On macOS the temp folder sits under `/var`, a link to `/private/var`; the gate's worker is not allowed to read `/var`, so a check or push in a repo under the temp folder crashes with `ERR_ACCESS_DENIED`. Five scenarios that push through a prepared gate hit the same error on the Mac. (2) Projects with a `build` step fail on macOS: the sandbox does not allow running `sh` (`sandbox-exec: execvp() of 'sh' failed`).

Both bugs are now fixed in Mob's main branch. After the fix, all 15 of Mob's tests pass on the Mac, and the 52 scenarios print exactly the same on the Mac as on Linux. On Linux the fix changes none of the 52.

The 50 landed changes (all but the AGENTS.md section, which belonged to the test copy) were applied to Mob's own main, one commit each; the resulting code is byte-identical to the gate's final main.

Files: [`full-run/gate-log.jsonl`](full-run/gate-log.jsonl), [`full-run/status.json`](full-run/status.json), [`full-run/landed/`](full-run/landed/) (one patch per change), [`full-run/hidden-tests.txt`](full-run/hidden-tests.txt).
