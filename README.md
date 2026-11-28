<p align="center">
  <img src="web/assets/m-logo.png" alt="Mob" width="240">
</p>

<h1 align="center">
  Mob
  <a href="https://discord.gg/Ymfn99CrvM"><img src="https://img.shields.io/badge/Discord-join%20the%20Mob-5865F2?logo=discord&logoColor=white" alt="Discord"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
</h1>

**"Fuck it, push to main."**

Mob is a merge gate for agent swarms. Your agents push straight to main: no code review, no pull requests, no CI queue. Mob runs every change against a recording of what your code does today and lands it only if every output stays byte-identical (and, if you asked for speed, only if it is measurably faster). Everything else is refused, with the reason sent back to the agent.

## The first result

20 agents running a cheap model (DeepSeek V4.1 Flash) pushed to a private copy of [commonmark.js](https://github.com/commonmark/commonmark.js) for 8 hours. Nobody read the code.

- **2.45× faster** than the original, after careful re-timing.
- **0 of 699 official tests broken.** The tests were hidden from the swarm and run once, at the end.
- **0 differences on 10,013 real documents** the swarm never saw (GitHub READMEs, the Rust book, Vue docs, tldr pages): 40,052 comparisons.
- **41 changes landed, 1,463 refused.** 122 of the refused changes would have changed the output.
- **29 of those 122 passed every official test.** Without Mob, they would have reached main. Examples from real READMEs: `<proto` rendered as raw `<`, bullet lists rendered as plain text, quotes left unescaped.

A second run with GLM-5.3 reached about 2.48× with 0 differences on the same holdout. It is paused until its model allowance resets.

![commonmark.js speed while the swarm pushed to main](results/pushmain.svg)

Full report: [`results/pushmain.json`](results/pushmain.json), [`results/pushmain.svg`](results/pushmain.svg), [`results/pushmain-analysis.md`](results/pushmain-analysis.md).

## How it works

1. `mob init` runs your code on many inputs and records every output.
2. Agents push with `git push mob HEAD:main`.
3. For each push, Mob checks that nothing protected changed, that every recorded output is byte-identical, and, for goal `faster`, that the change is faster than main in two independent paired timing runs (95% lower bound ≥ 1.0).
4. The change lands, or the push is refused with the reason and the first differing input.

Mob never asks a model to judge code. It only runs the program and compares results. Bring your own agents and your own keys.

## Try it

Requires Node 22.13+ and git.

```sh
git clone https://github.com/knownquantity/Mob && cd Mob
cp -r examples/wordfreq /tmp/wordfreq && cd /tmp/wordfreq
git init -q -b main && git add -A && git commit -qm wordfreq
node ~/Mob/bin/mob.mjs init
```

Then, as an agent would:

```sh
git clone -q -o mob .mob/gate.git ../agent && cd ../agent
# make topWords faster, commit, then:
git push mob HEAD:main
```

## Using it on your project

1. Run `mob init`. It writes `mob.config.mjs` and a section in `AGENTS.md` telling agents how to land changes.
2. Fill in `mob.config.mjs`: the module to load, the goal (`faster` or `same`), the inputs to record, and how to run one.
3. Commit both files and run `mob init` again. Mob records the outputs and turns on the gate.
   It also tests your inputs. It plants small bugs, one at a time, in the code your inputs run, and checks whether the recorded outputs notice each one. It then lists every bug that slipped through, with its file and line, and every function no input ran. Add inputs for those, commit, and run `mob init --force`. On js-yaml, this pointed at the exact line where a real bug had slipped through. One added input made Mob refuse that bug ([details](results/js-yaml-trial.md)).
4. Point your swarm at it. `mob status` shows what landed and why the rest was refused. `mob check HEAD` tries a commit without landing it.

Agents cannot change `mob.config.mjs` or `.mob/`; the gate refuses those commits.

Today Mob handles JavaScript and TypeScript modules with deterministic output.

## Repository

- `bin/`, `src/`: the `mob` command and the gate.
- `examples/wordfreq/`: a small project to try it on.
- `experiments/`: the harnesses behind the published runs (commonmark.js, Prettier, and the Stockfish-to-TypeScript plan).
- `results/`: the reports.
- `web/`: the mob.computer page (static: open `web/index.html`).

The earlier language-based version of Mob lives at [knownquantity/Mob-Lang](https://github.com/knownquantity/Mob-Lang).

## License

MIT
