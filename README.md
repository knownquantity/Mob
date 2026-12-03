<p align="center">
  <img src="web/assets/m-logo.png" alt="Mob" width="240">
</p>

<h1 align="center">
  Mob
  <a href="https://discord.gg/Ymfn99CrvM"><img src="https://img.shields.io/badge/Discord-join%20the%20Mob-5865F2?logo=discord&logoColor=white" alt="Discord"></a>
  <a href="https://x.com/mobcomputing"><img src="https://img.shields.io/badge/X-@mobcomputing-000000?logo=x&logoColor=white" alt="X: @mobcomputing"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
</h1>

## Mob

Mob is a merge gate for agent swarms, built around a checker that runs your code. Point a swarm at one repo and let it push straight to main: no pull requests, code review or CI queue. Mob checks every push against a recording of what your code does today, and lands it only if the recorded behavior stays exactly the same (and, if you choose, only if it gets faster). It removes the friction for swarms without giving up correctness, and without a human checking every diff. Bring your own model keys and agents. Mob is not an orchestrator, planner or harness.

Agents now write code faster than developers can review it. We think the answer to the review bottleneck isn't better review, but no review. Write down once what "correct" means, in a form a machine can check in seconds, and let that check decide. Every push is judged by running the code, never by a model's opinion or a human reviewing the diff. Wrong changes can't land unnoticed on anything you recorded, so agents can work in parallel, push straight to main, and fail cheaply.

## Use cases

Mob is intended for large, ambitious projects where many agents attack one codebase at once, and where "correct" can be checked by running the code:

- **Speed-ups.** "Make this 10× faster without changing a single output." The swarm tries thousands of ideas, and only the real wins land.
- **Rewrites and ports.** Move a library to new internals, a new language target or a new architecture. The old version's outputs are the spec the new one must match.
- **Refactors and cleanups at scale.** Remove a dependency, split a module or modernize a codebase, with `goal: 'same'` guaranteeing behavior doesn't move.
- **Anything with a clear answer key.** Parsers, formatters, compilers, engines, converters, data pipelines: code where the same input should always give the same output.

It is NOT for work where "correct" is a matter of taste, such as UI design or product copy. It also doesn't fit code whose output changes from run to run.

## How it works

1. `mob init` runs your code on many inputs and records every output. It then runs them again, in the opposite order, to make sure the unchanged code repeats itself; code whose output depends on what ran before it is stopped here, with the input that shows it.
2. Agents push with `git push mob HEAD:main`.
3. For each push, Mob checks that nothing protected changed, that every recorded output is byte-identical, and, for goal `faster`, that the change is faster than main in two independent paired timing runs (95% lower bound ≥ 1.0).
4. The change lands, or the push is refused with the reason and the first differing input.

## Try it

Five minutes on a tiny example project, with you playing the swarm.

**Requirements:** Node 22.13+ and git. On Linux, also bubblewrap (`sudo apt install bubblewrap`); macOS needs nothing extra. Python projects also need `python3`.

**1. Install Mob.**

```sh
npm install -g @mobcomputing/mob
mob --help
```

Run the same command again to update Mob. If `mob` is not found, npm put it in a folder that is not on your PATH: run `ln -s "$(npm prefix -g)/bin/mob" ~/.local/bin/mob` (if `~/.local/bin` is on your PATH), or use `npx @mobcomputing/mob` wherever these steps say `mob`.

**2. Turn on the gate for the example.**

```sh
cp -r "$(npm root -g)/@mobcomputing/mob/examples/wordfreq" /tmp/wordfreq && cd /tmp/wordfreq
git init -q -b main && git add -A && git commit -qm wordfreq
mob init
```

The example already has its contract (`mob.config.mjs`), so `mob init` records 305 outputs, runs the self-test, and turns on the gate. It also writes a Mob section into `AGENTS.md` for agents to read, and leaves it uncommitted. Land it through the gate, the same way every change will land from now on:

```sh
git add AGENTS.md && git commit -qm "Add Mob section to AGENTS.md"
git push mob HEAD:main
```

**3. Be an agent.** Each agent works in its own clone of the gate:

```sh
git clone -q -o mob /tmp/wordfreq/.mob/gate.git /tmp/agent && cd /tmp/agent
```

Make `topWords` in `index.js` faster (for example, count words with a `Map` instead of `indexOf`), then:

```sh
git commit -qam "topWords: count with a Map"
git push mob HEAD:main
```

The push prints `LANDED` with the speed-up, or `REFUSED` with the reason and the first input whose output changed. Try changing what `topWords` returns to see a refusal.

**4. Check progress.**

```sh
cd /tmp/wordfreq
mob status          # speed vs the original, what landed, what was refused and why
git pull mob main   # landed changes live in the gate; this brings them into the repo
```

## Use it on your own project

**Using a coding agent?** Tell it to set up Mob and give it your goal. It follows [`SKILL.md`](SKILL.md), the step-by-step guide written for agents, which matches the steps below. In Amp, `amp skill add mobcomputing/Mob` installs that guide as a skill. Any other agent can read `SKILL.md` or [mob.computer/llms.txt](https://mob.computer/llms.txt).

**Doing it yourself?** Mob works on JavaScript, TypeScript and Python code whose output is the same every time for the same input. Same requirements as above. In your repo, on `main`, with your work committed:

1. **Run `mob init`.** The first run writes two files and stops: `mob.config.mjs`, the contract, and a Mob section in `AGENTS.md`.
2. **Fill in `mob.config.mjs`.** The file explains each field:
   - `entry`: the module Mob loads.
   - `goal`: `'faster'` for speed-ups, or `'same'` for rewrites, refactors and cleanups.
   - `inputs()`: the inputs to record. These are the whole guarantee: a change that breaks only inputs you didn't record will land. Cover every option, edge cases, errors and large inputs; several thousand is normal.
   - `run(lib, input)`: how to get the output for one input.
   - Python: `language: 'python'`, `entry: 'pkg/module.py'`, `function: 'name'` and no `run()` (see [`examples/wordfreq-py`](examples/wordfreq-py)).
   - Code that must be compiled first, such as a Rust extension: a `build` command (see [`experiments/chardet`](experiments/chardet)).
3. **Commit both files:** `git add mob.config.mjs AGENTS.md && git commit -m "Mob contract"`.
4. **Run `mob init` again.** It records every output, checks that the code repeats them, and turns on the gate.
5. **Read the self-test.** `mob init` then plants small bugs in your code, one at a time, and reports how many the recorded outputs caught. This tells you how far to trust the gate. With a `build` command it plants bugs in Rust files too, compiles each one, and leaves out those that no longer compile.
   - **Good result:** most planted bugs refused, and no line saying Mob found inputs that show a bug.
   - **If Mob found inputs that show a bug,** run `mob init --force --fix`. It adds those inputs, commits them, and records again. On js-yaml this found 175 missing inputs, and a real bug that had slipped through is now refused ([details](results/js-yaml-trial.md)).
   - **"Never run" functions** are ones no input reaches, so the swarm could break them unnoticed. Add inputs that reach them, commit, and run `mob init --force`.
6. **If `mob init` says it changed `AGENTS.md`,** commit it and land it: `git push mob HEAD:main`. From now on, main changes only through the gate.
7. **Start your swarm.** Mob doesn't run agents; use whatever you already use. Give each agent its own clone, `git clone -o mob <your repo>/.mob/gate.git <folder>`, and the same brief:

   ```text
   Goal: <make X faster | rewrite X in Y | remove dependency Z>, without changing any output.
   Work in <folder>. Land each improvement with `git push mob HEAD:main`; read the Mob section of AGENTS.md first.
   A refused push prints why. Fix it or try another idea; never work around the gate.
   If refused as stale, run `git pull --rebase mob main` and push again.
   If refused as not-run, the change touched code no recorded input runs; change only code the inputs run.
   Keep pushing small improvements until you run out of ideas.
   ```

8. **Watch it.** In your repo, `mob status` shows the speed, what landed and why the rest was refused. `git pull mob main` brings landed changes into your repo, or run init with `--forward=origin` to push each landed change on to your usual remote automatically.

**Rules agents can't break:** they cannot change `mob.config.mjs`, `.mob/` or the files listed in `protect` (the gate refuses those commits), and their code runs in an operating-system sandbox with no network, no writes outside the check's own files, no view of your home folder, and none of your environment variables, so API keys in your shell never reach it. Linux uses bubblewrap; macOS uses its built-in `sandbox-exec`.

`mob init --force` clears the gate and its history, so don't run it while a swarm is pushing.

## Swarm riding

Mob doesn't run your agents, so how you run the swarm is up to you. These habits worked well in our runs.

- **Keep reasoning modest.** Each push is one small, checkable change, so agents rarely need deep thinking. High reasoning settings slow each attempt and can use up a reply before any code is written.
- **Give agents roles.** Profile the code and split agents across its slowest or most important parts, so they don't all chase the same idea and clash. Once small wins dry up, move a few agents to bigger structural rewrites.
- **Keep the brief short and strict.** One small change per push, read the refusal and try again, never work around the gate. The gate already says what "correct" means, so the brief only needs the goal.
- **Set stop rules for long runs.** Decide ahead of time when the run ends, such as a few hours with no meaningful gain (our runs: 4 hours without a landing at least 3% faster) or a total time limit. Pauses, such as a hit usage limit, shouldn't count toward either. `mob status` shows what you need to decide.
- **Don't touch the run.** Changing code by hand mid-run muddies the result. Change the swarm, not the code.
- **Start from a working example.** [`experiments/commonmark/`](experiments/commonmark/) is the runner behind our results: roles, briefs, stop rules, and the final checks on hidden tests and unseen inputs.

## Results

### commonmark.js speed-up

Two swarms of 20 agents, each pushed to its own private copy of [commonmark.js](https://github.com/commonmark/commonmark.js). No humans reviewed the diffs. The 699 official tests and the 10,013 real documents (GitHub READMEs, the Rust book, Vue docs, tldr pages) were hidden from both swarms and used only at the end.

| | Swarm A | Swarm B |
|---|---|---|
| Active hours | 7.8 | 5.0 |
| Agents | 20 | 20 |
| Speed vs the original, recorded documents | **2.45×** | **2.46×** |
| Speed vs the original, 10,013 unseen documents | 2.14× | 1.59× |
| Reached 2× | after 3.6 hours (change 35) | after 4.3 hours (change 55) |
| Official tests broken (of 699) | **0** | **0** |
| Differences on unseen documents (of 40,052 comparisons) | **0** | **0** |
| Changes landed | 41 | 69 |
| Changes refused | 1,463 | 1,240 |
| · not faster | 1,155 | 831 |
| · changed the output | 120 | 197 |
| · clashed with a newer main | 36 | 83 |
| · malformed | 100 | 8 |
| · edit could not be applied | 12 | 55 |
| · crashed | 6 | 23 |
| · speed-up not reproducible | 26 | 41 |
| · timed out | 1 | 2 |
| · touched forbidden files | 7 | 0 |
| Wrong-output changes that passed every official test | 29 | 39 |
| Model calls | 3,144 | 1,395 |
| Failed calls | 0 | 51 |
| Empty replies | 1,635 | 35 |
| Tokens | 100.9M | 24.6M |
| · input | 38.4M | 15.9M |
| · output (thinking) | 62.5M (60.8M) | 8.7M (7.1M) |

Without Mob, the wrong-output changes that passed every official test would have reached main. Examples from real READMEs: `<proto` rendered as raw `<`, bullet lists rendered as plain text, quotes left unescaped.

Full reports, with each run's speed-over-time chart, are in [`results/commonmark-speedup/`](results/commonmark-speedup/): Swarm A ([data](results/commonmark-speedup/swarm-a.json), [chart](results/commonmark-speedup/swarm-a.svg)), Swarm B ([data](results/commonmark-speedup/swarm-b.json), [chart](results/commonmark-speedup/swarm-b.svg)), and the [analysis](results/commonmark-speedup/analysis.md).

The Swarm A code: [`mob-speedup`](https://github.com/knownquantity/commonmark.js/tree/mob-speedup), the original 0.31.2 plus the 41 landed changes, one commit each, as the gate let them in.

### Prettier speed-up

20 agents (Swarm A) pushed to a private copy of [Prettier](https://github.com/prettier/prettier) 3.10.1, under rules fixed before the start. Prettier's 36,796 tests and 1,153 real files from 11 repositories were hidden from the swarm and used only at the end. The owner cancelled the run after 2.7 active hours, when it was clear no real gain was coming.

| | Swarm A |
|---|---|
| Active hours | 2.7 (cancelled) |
| Agents | 20 (5 on structural rewrites) |
| Speed vs the original, recorded files | 0.99× (within timing noise) |
| Speed vs the original, 1,153 unseen files | 1.01× (within timing noise) |
| Official tests broken (of 36,796) | **0** |
| Differences on unseen files (of 2,306 comparisons) | **0** |
| Changes landed | 1 |
| Changes refused | 177 |
| · not faster | 149 |
| · malformed | 13 |
| · changed the output | 11 |
| · clashed with a newer main | 2 |
| · speed-up not reproducible | 1 |
| · crashed | 1 |
| Model calls | 224 |
| Failed calls | 0 |
| Empty replies | 42 |
| Tokens | 4.3M |

The swarm found no real speed-up: its one landing measured 1.026× during the run, and within noise in the final re-timing. The gate still did its job: all 11 changes that altered Prettier's output were refused, and nothing broke.

Full report in [`results/prettier-speedup/`](results/prettier-speedup/): [data](results/prettier-speedup/swarm-a.json), [chart](results/prettier-speedup/swarm-a.svg), [setup and fixed rules](results/prettier-speedup/setup.md).

### semver speed-up

10 [Hermes Agent](https://github.com/NousResearch/hermes-agent) sub-agents (Swarm A), driven by Mob's [Hermes plugin](hermes/), pushed to a private copy of [semver](https://github.com/npm/node-semver) 7.8.6. Hermes was asked once, in one sentence, to run the swarm; it set everything up itself. semver's official tests and 47,760 unseen inputs were hidden from the swarm and used only at the end.

| | Swarm A |
|---|---|
| Active time | 36 minutes |
| Agents | 10 Hermes sub-agents, 2 rounds |
| Speed vs the original, recorded inputs | **2.29×** |
| Official tests broken (of 23,452 checks) | **0** |
| Differences on unseen inputs (of 47,760) | **0** |
| Changes landed | 4 |
| Changes refused | 9 |
| · not faster | 8 |
| · speed-up not reproducible | 1 |
| · changed the output | 0 |
| Model calls | 1,300 (160 in a first attempt that ran out of memory) |
| Tokens | 62.3M (61.6M input, 59.6M of it cached; 0.74M output) |
| Machine | 2 cores, 3.9 GB memory |

The four landings cache parsed versions and ranges so semver stops redoing the same work. The run also found two setup problems, both now handled: Mob's own `mob init` missed a `.gitignore` that hid its config, and Hermes needed `lsp.enabled: false` to fit 10 agents in memory (the plugin now says so).

Full report in [`results/semver-hermes/`](results/semver-hermes/README.md): [the landed changes](results/semver-hermes/landed.patch), [setup and scripts](experiments/semver-hermes/).

### nanocode zstd speed-up

Seven [nanocode](https://github.com/nanocodexyz/nanocode) agents (Swarm A) pushed to a private copy of nanocode's `crates/core/zstd` for twelve active hours. 100 commits landed (71 code, 29 hotspot docs); 1,099 pushes were refused. The hidden checks used 42 files the swarm never saw, built to match nanocode's real use.

| | Swarm A |
|---|---:|
| Speed vs the original, 380 hidden tasks | **1.41×** |
| · decode, C zstd frames | 1.35× |
| · decode, nanocode's own frames | 1.50× |
| · encode | 1.41× |
| · encode with the session dictionary | 1.27× |
| Hidden outputs that differ (of 380) | **0** |
| Fuzz differences (of 200,000) | **0** |
| Landed commits replayed onto current master | 100 of 100 |
| `scripts/check` | green |
| `uphill --compare origin/master` | not run (tool not installed) |

The gate's recorded score was 1.55–1.59×. Those are the inputs the swarm optimized against, so that is an upper bound; **1.41×** is the number on files it never saw. Full report in [`results/nanocode-zstd/`](results/nanocode-zstd/README.md); the code is the [`mob-speedup`](https://github.com/knownquantity/nanocode/tree/mob-speedup) branch.

### Mob on Mob refactor

Swarm refactoring of a private copy of Mob itself, behind Mob's own gate, with goal `same`. The gate replayed 52 recorded runs of the Mob command-line tool (help, errors, `init`, `status`, `check`, real pushes, speed-ups and slow-downs) and required every one to print exactly the same. Mob's own tests were hidden from the swarm and used only at the end.

| | Swarm A |
|---|---|
| Changes landed | 50 (44 code, 6 docs) |
| Changes refused | 65 |
| · clashed with a newer main | 65 |
| · changed the output | 0 |
| Mob's own tests broken (of 14) | **0** |

The changes move repeated code into shared helpers, split long functions and add comments. Agents tested each change with `mob check` before pushing, so attempts that would have been refused never reached the gate. Two changes touch macOS-only code that neither the gate nor the tests ran. To nest Mob inside its own gate, the outer sandbox was off.

Full report in [`results/mob-on-mob/`](results/mob-on-mob/README.md).

## Layout

```text
Mob/
├── bin/
│   └── mob.mjs                 # The `mob` command: init, status, check
├── src/
│   ├── gate.mjs                # Decides whether one push lands
│   ├── worker.mjs              # Runs agent code and compares or times its outputs
│   ├── sandbox.mjs             # The OS sandbox every check runs in
│   ├── runner.py               # Runs Python code for the gate
│   ├── selftest.mjs            # Plants bugs to test your recorded inputs
│   ├── config-template.mjs     # Starting mob.config.mjs written by `mob init`
│   └── agents-section.md       # Instructions `mob init` adds to AGENTS.md
├── test/
│   └── gate.test.mjs           # End-to-end tests of init and the gate
├── examples/
│   ├── wordfreq/               # A small project to try Mob on
│   └── wordfreq-py/            # The same, in Python
├── bench/
│   ├── README.md               # What MobBench is, how to run it
│   ├── keys/                   # One folder per library: config, inputs, self-test
│   ├── runner/                 # One-agent runner, scoring, report
│   └── results/                # v0.json, leaderboard, charts
├── experiments/
│   ├── commonmark/             # The 20-agent commonmark.js runs: runner, briefs, checks
│   ├── prettier/               # Prettier speed-up harness
│   ├── semver-hermes/          # 10 Hermes sub-agents on semver: setup and checks
│   ├── nanocode-zstd/          # The nanocode zstd speed-up harness
│   ├── mob-on-mob/             # Mob refactored behind its own gate: contract, fixtures, runner
│   └── provider.mjs            # Calls the model API for experiment swarms
├── results/
│   ├── commonmark-speedup/     # 2.14x on unseen files, 0/699 tests broken, 41 landed, 1,463 refused
│   ├── prettier-speedup/       # 1.01x on unseen files, 0/36,796 tests broken, 1 landed, 177 refused
│   ├── semver-hermes/          # 0/47,760 unseen differ, 0/23,452 tests broken, 4 landed, 9 refused
│   ├── nanocode-zstd/          # 1.41x on unseen files, 0/380 breaks in hidden tests and 0/200k fuzz differ, 100 landed, 1,099 refused
│   ├── mob-on-mob/             # 0/52 scenarios differ, 0 tests broken, 50 landed, 65 refused (all stale)
│   └── js-yaml-trial.md        # Mob on js-yaml, a library not built for it
└── hermes/                     # Plugin for Hermes Agent (in progress)
```

## License

Mob is MIT-licensed.
