<p align="center">
  <img src="web/assets/m-logo.png" alt="Mob" width="240">
</p>

<h1 align="center">
  Mob
  <a href="https://discord.gg/Ymfn99CrvM"><img src="https://img.shields.io/badge/Discord-join%20the%20Mob-5865F2?logo=discord&logoColor=white" alt="Discord"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
</h1>

## Fuck it, push to main

Mob is a merge gate for agent swarms, built around a checker that runs your code. Point a swarm at one repo and let it push straight to main: no pull requests, code review or CI queue. Mob checks every push against a recording of what your code does today, and lands it only if the recorded behavior stays exactly the same (and, if you choose, only if it gets faster). It removes the friction for swarms without giving up correctness, and without a human checking every diff. Bring your own model keys and agents. Mob is not an orchestrator, planner or harness.

## Why

Pull requests, code review and CI queues were built for a few humans making a few careful changes a day. Agents now write code faster than developers can review it. Review is now the bottleneck.

We think the answer isn't better review, but no review. Write down once what "correct" means, in a form a machine can check in seconds, and let that check decide. Every push is judged by running the code, never by a model's opinion or a human reviewing the diff. Wrong changes can't land unnoticed on anything you recorded, so agents can work in parallel, push straight to main, and fail cheaply.

In the swarm era, progress should be a function of tokens, ambition and the quality of the check. Mob is the check, and it lets developers set their swarms free. Its answer key is a recording of what your code does today, and Mob tests that answer key before trusting it. It plants bugs in your code and reports which ones your recording would miss, so you know how much it covers. Humans stop reading diffs and do the one job left: choosing the goal.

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

Mob never asks a model to judge code. It only runs the program and compares results. Bring your own agents and your own keys.

## Try it

Requires Node 22.13+ and git, and on Linux bubblewrap (`sudo apt install bubblewrap`). macOS needs nothing extra.

```sh
git clone https://github.com/knownquantity/Mob ~/Mob
npm install -g ~/Mob          # installs the `mob` command
cp -r ~/Mob/examples/wordfreq /tmp/wordfreq && cd /tmp/wordfreq
git init -q -b main && git add -A && git commit -qm wordfreq
mob init
```

`npm install -g ~/Mob` links to the clone, so keep `~/Mob` in place (`git -C ~/Mob pull` updates it). Without `npm install -g`, run `node ~/Mob/bin/mob.mjs` wherever these steps say `mob`. If `mob` is not found after installing, npm put it in a folder that is not on your PATH: `ln -s "$(npm prefix -g)/bin/mob" ~/.local/bin/mob` fixes that when `~/.local/bin` is on your PATH.

Then, as an agent would:

```sh
git clone -q -o mob .mob/gate.git ../agent && cd ../agent
# make topWords faster, commit, then:
git push mob HEAD:main
```

Landed changes live in the gate. In the original repo, `mob status` shows progress and `git pull mob main` brings them in.

## Use it on your own project

Using a coding agent? Have it read [`SKILL.md`](SKILL.md), the setup guide written for agents, and tell it your goal. In Amp: `amp skill add knownquantity/Mob`.

1. Run `mob init`. It writes `mob.config.mjs` and a section in `AGENTS.md` telling agents how to land changes.
2. Fill in `mob.config.mjs`: the module to load, the goal (`faster` or `same`), the inputs to record, and how to run one.
3. Commit both files and run `mob init` again. Mob records the outputs and turns on the gate.
   It also tests your inputs. It plants a small bug at every place in your code where one fits, one at a time, and checks whether the recorded outputs notice. For each bug they miss, it searches for an input that shows it. `mob init --fix` adds those inputs and records again. On js-yaml, starting from hand-written inputs that had let a real bug through, it found 175 missing inputs on its own, and the same bug is now refused ([details](results/js-yaml-trial.md)).
4. Point your swarm at it. `mob status` shows what landed and why the rest was refused. `mob check HEAD` tries a commit without landing it.

Agents cannot change `mob.config.mjs` or `.mob/`; the gate refuses those commits.

Agent code runs in an operating-system sandbox: no network, no writes outside the check's own files, no view of your home folder, and none of your environment variables, so API keys in your shell never reach it. Linux uses bubblewrap; macOS uses its built-in `sandbox-exec`.

Today Mob handles JavaScript, TypeScript and Python code with deterministic output. For Python, set `language: 'python'` and name the function to call (see [`examples/wordfreq-py`](examples/wordfreq-py)). Code that must be compiled first, such as a Rust extension module, names a `build` command in `mob.config.mjs`: Mob runs it in the sandbox for each push before checking outputs, and refuses a push that does not build ([`experiments/chardet`](experiments/chardet) uses it).

## Results

### commonmark.js speed-up

Two swarms of 20 agents, one per model, each pushed to its own private copy of [commonmark.js](https://github.com/commonmark/commonmark.js). No humans reviewed the diffs. The 699 official tests and the 10,013 real documents (GitHub READMEs, the Rust book, Vue docs, tldr pages) were hidden from both swarms and used only at the end.

| | DeepSeek V4.1 Flash | GLM-5.3 |
|---|---|---|
| Active hours | 7.8 | 5.0 (cancelled) |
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

Full reports, with each run's speed-over-time chart, are in [`results/commonmark-speedup/`](results/commonmark-speedup/): DeepSeek ([data](results/commonmark-speedup/deepseek-v4.1-flash.json), [chart](results/commonmark-speedup/deepseek-v4.1-flash.svg)), GLM-5.3 ([data](results/commonmark-speedup/glm-5.3.json), [chart](results/commonmark-speedup/glm-5.3.svg)), and the [analysis](results/commonmark-speedup/analysis.md).

The DeepSeek code: [`mob-speedup`](https://github.com/knownquantity/commonmark.js/tree/mob-speedup), the original 0.31.2 plus the 41 landed changes, one commit each, as the gate let them in.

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
├── experiments/
│   ├── commonmark/             # The 20-agent commonmark.js run
│   ├── prettier/               # Prettier speed-up harness (next run)
│   ├── stockfish/              # Plan for a Stockfish-to-TypeScript port
│   ├── chardet/                # chardet (Python) to Rust port: setup and judge
│   └── provider.mjs            # Calls the model API for experiment swarms
├── results/
│   ├── commonmark-speedup/     # DeepSeek and GLM-5.3 runs: data, charts, analysis
│   ├── prettier-speedup/       # Setup now; results after the run
│   ├── chardet-rewrite/        # How good the chardet port's inputs are
│   ├── stockfish-rewrite/      # Results after the run
│   ├── js-yaml-trial.md        # Mob on js-yaml, a library not built for it
│   └── pdfminer-trial.md       # Mob on pdfminer.six, the first Python library
├── SKILL.md                    # Setup guide for coding agents
└── web/
    ├── index.html              # mob.computer
    ├── llms.txt                # mob.computer/llms.txt: what agents read
    ├── assets/                 # Logo, favicons, social cards
    └── font/                   # Geist Mono
```

## License

Mob is MIT-licensed.
