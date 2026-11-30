---
name: mob
description: "Sets up Mob (https://mob.computer), a merge gate that lets an agent swarm push straight to main and refuses any change that alters recorded outputs, then briefs the swarm and tracks its progress. Use when asked to set up Mob, guard a repo with Mob, run a swarm on a speed-up, rewrite, port or refactor, or read `mob status`."
license: MIT
---

# Using Mob

Mob records what a repo's code outputs today on a set of inputs. After that, a push to main lands only if every recorded output stays byte-identical, and, for goal `faster`, the code is measurably faster. Every check runs the code in an OS sandbox; no model judges anything.

You do the setup once. The swarm agents only need `git push mob HEAD:main`.

## 1. Check that Mob fits

Mob fits when the same input always gives the same output: parsers, formatters, compilers, converters, engines, data transforms, pure library functions. It does not fit when "correct" is a matter of taste (UI, copy), or when output depends on time, randomness, the network or the machine. If only part of the code is deterministic, guard that part and tell the user what stays unchecked.

Today Mob runs JavaScript, TypeScript (through its JavaScript output) and Python functions.

## 2. Install

Needs Node 22.13+ and git. On Linux it also needs bubblewrap (`sudo apt install bubblewrap`); macOS needs nothing extra. Python projects need `python3`.

```sh
npm install -g @mobcomputing/mob
mob --help
```

Run the same command again to update Mob. On Linux, install bubblewrap before `mob init`; init stops with the install command if it is missing.

If `mob` is not found, npm installed it in a folder that is not on PATH. Run `ln -s "$(npm prefix -g)/bin/mob" ~/.local/bin/mob` if `~/.local/bin` is on PATH, or use `npx @mobcomputing/mob` in place of `mob`.

## 3. Write the contract

In the repo, on `main`, with a clean worktree:

1. Run `mob init`. The first run writes two files and stops: `mob.config.mjs` (a commented template) and a Mob section in `AGENTS.md`.
2. Fill it in:
   - `entry`: the module Mob loads from each version of the code, relative to the repo root. The template's `'index.js'` is only a placeholder; for a package, `package.json`'s `main` is usually right.
   - `goal`: `'faster'` for speed-ups; `'same'` for refactors, cleanups, rewrites and dependency removal.
   - `inputs()`: returns the inputs to record, as an array that survives a JSON round trip unchanged (no `Infinity`, `NaN`, `undefined` or functions; `mob init` refuses them).
   - `run(lib, input)`: returns the output for one input. `lib` is the loaded entry module, so named exports are `lib.name` (the template's `lib.default` only fits a default export). A thrown error is recorded as an output too.
   - To guard several functions in one contract, make each input name its function, such as `['slugify', 'Hello World', '-']`, and use `run(lib, [fn, ...args]) { return lib[fn](...args) }`.
   - Python: `language: 'python'`, `entry: 'pkg/module.py'`, `function: 'name'` and no `run()`. A list input is passed as the function's arguments. Set `python` to an absolute path for a virtualenv. Set `isolate: true` if the code keeps state between calls.
   - Optional: `protect` (more files agents may not change, such as tests and fixtures) and `docs` (more files that count as documentation).
3. Commit both files (`git add mob.config.mjs AGENTS.md && git commit -m "Mob contract"`), then run `mob init` again. It records the outputs, checks that the code repeats them, times one pass, turns on the gate, and runs the self-test.

The inputs are the whole guarantee: a change that alters behavior only on inputs you did not record will land. Make them:

- **Broad:** every option and mode, edge cases (empty, huge, unicode, malformed), error paths, and the real range of use. Several thousand inputs is normal.
- **Deterministic:** generate them with a seeded random source, never `Math.random()` or the clock, or read them from committed sample files. Mob refuses inputs that change between runs.
- **Weighted for timing (goal `faster`):** include large inputs so one pass takes roughly 100 ms to a few seconds. Speed is measured on the recorded inputs, so it should match real use.
- **Finite:** every input must finish. An input the current code never finishes on makes `mob init` fail after 10 minutes, so test new inputs against the current code and leave out any that hang.
- **Clean per input:** `run()` must not depend on earlier inputs. `mob init` checks this, running the inputs forward and backward, and stops with the input that differs.

## 4. Read the self-test

The second `mob init` plants small bugs in the code, one at a time, and reports:

- **refused:** the recorded outputs caught it. Good.
- **got past, Mob found an input that shows it:** a real gap. Run `mob init --force --fix`. This adds those inputs to `mob.inputs.json`, commits them, and records again.
- **got past, no input shows a difference:** usually a change that does nothing, such as deleting a redundant line. Skim the list.
- **never run:** functions no input reaches. A swarm can break them freely. Add inputs that reach the ones that matter, commit, and run `mob init --force`.

On large codebases, `--bugs=300` plants a random sample instead of every possible bug, which is faster.

Sections with nothing to report are left out: no "never run" list means every function is reached. `mob status` repeats the summary.

Report the numbers to the user in one line ("the inputs caught 84% of planted bugs; 27 functions are never run"). This is how much the gate can be trusted.

## 5. Turn it on for agents

If you committed `AGENTS.md` in step 3 and the goal is `'faster'`, the second `mob init` says nothing about it and there is nothing to do here. If it says it added or changed the Mob section in `AGENTS.md` (it does when the repo already had a `mob.config.mjs` before the first run, or the goal is `'same'`), commit it and land it through the gate: `git add AGENTS.md && git commit -m "Add Mob section to AGENTS.md" && git push mob HEAD:main`. Changes that touch only documentation land without a speed test, so this is quick. From now on, main changes only through the gate.

The gate lives in `.mob/`, which `mob init` hides from git through `.git/info/exclude` (it is never committed).

Landed changes live in the gate, not in the repo's own `main`. Run `git pull mob main` in the repo to bring them in. To push every landed change on to the usual remote automatically, run init with `--forward=origin`.

## 6. Brief the swarm

Give each agent its own clone of the gate: `git clone -o mob <repo>/.mob/gate.git <dir>`. Then give them the same short brief:

```text
Goal: <make X faster | rewrite X in Y | remove dependency Z>, without changing any output.
Work in <dir>. Land each improvement with `git push mob HEAD:main`; read the AGENTS.md Mob section first.
A refused push prints why. Fix it or try another idea; never work around the gate.
If refused as stale, run `git pull --rebase mob main` and push again.
Keep pushing small improvements until you run out of ideas.
```

Mob does not start or manage agents. Use whatever runs them (Amp threads, Claude Code sessions, a script). Parallel pushes are safe: the gate judges them one at a time, against the current main.

## 7. Ride the swarm

Mob does not start or manage agents, but whoever runs the swarm (often you) should follow these practices:

- **Reasoning:** keep it modest. Each push is one small change; high reasoning slows every attempt and can use up a reply before it contains code. If agents return empty replies, lower it.
- **Roles:** profile the code and spread agents across its slowest or most important parts instead of giving everyone the same task. When small wins dry up, move a few agents to larger structural rewrites.
- **Brief:** keep the brief from step 6 short. Add the agent's role and, for goal `faster`, a fresh profile of current main. Do not restate rules the gate enforces.
- **Stop rules (long runs):** agree them with the user before starting: for example, stop after a few hours with no landing that gains a meaningful amount (such as 4 hours without one at least 3% faster), or at a total time limit. Do not count paused time, such as a usage limit, toward either.
- **Hands off:** do not edit the code yourself mid-run. Adjust the swarm (roles, brief, reasoning) instead, and note each adjustment for the final report.
- **Reference:** `experiments/commonmark/` in the Mob repo is a working runner with roles, briefs, stop rules, and final checks on hidden tests and unseen inputs.

## 8. Track progress

- `mob status`: speed against the original, landed and refused counts, refusal reasons, and recent pushes. Add `--json` for a machine-readable version.
- `mob check <rev>`: runs the gate on a commit without landing it.
- `git pull mob main` in the repo: brings landed changes into the repo's own `main`, which does not move by itself. Do this before reporting results to the user.

Escalate to the user only when a run stalls (no landings for hours), the goal is reached, or the self-test shows gaps you cannot close.

## Rules

- Never edit `mob.config.mjs` or `.mob/` after setup. The gate refuses those commits. Changing the contract means a new `mob init --force`, and that is the user's decision.
- Never set `sandbox: false` for code agents write.
- `mob init --force` clears the gate and its history. Do not run it while a swarm is pushing.

## Running the swarm in Hermes

Do steps 1 to 5 yourself, then run the swarm as `delegate_task` children. Mob's steps and rules above all still apply.

1. **Config, before the session starts** (`hermes config set <key> <value>`, then `/new`):
   - `delegation.max_concurrent_children`: the swarm size. The default is 10.
   - `delegation.oneshot_max_children`: the swarm size too, for a one-shot run (`hermes chat -q`). The default is 2.
   - `delegation.model` (and `delegation.provider`): an inexpensive model for the children; your own session can stay on a stronger one.
   - `delegation.worktree_isolation`: leave it `false`. Each child works in its own clone of the gate instead.
   - `lsp.enabled`: `false` for more than a few children; each child's folder otherwise gets its own TypeScript server, which can run the machine out of memory.
2. **Clones:** one per child, outside the repo: `git clone -q -o mob <repo>/.mob/gate.git <repo>-agents/<n>`.
3. **Dispatch:** one `delegate_task` call with a `tasks` list, one task per child. Children know nothing of this conversation, so each task's `context` holds the full brief from step 6, the absolute path of its clone, its role, and for goal `faster` a fresh profile of current main. Tell each child to run every command in its clone and to keep pushing until it runs out of ideas.
4. **Ride it:** end your turn while the children work; results come back as a new message. Then call the `mob_status` tool (with `repo` set to the repo where `mob init` ran), check the stop rules, and dispatch the next round: re-brief children that ran out of ideas, and move roles where the wins are. Before a new round, each clone runs `git pull --rebase mob main`.
5. **Hands off:** never write or push code yourself, during the run or after it, including changes a child left unpushed. Give them to a child in the next round instead.
6. **Finish:** `git pull mob main` in the repo, then report `mob status` to the user.

`/mob status` shows the same summary to the user.
