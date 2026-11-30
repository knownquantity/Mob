# chardet in Rust: let your swarm push to main

The next experiment, set up but not yet run: a swarm ports [chardet](https://github.com/chardet/chardet) 7.7.0, the Python character-encoding detector, to Rust, pushing straight to `main` of a private copy. The Rust is a Python extension module (`chardet._rs`, PyO3) that chardet calls, so the port moves one function at a time. A change lands only if it compiles in Mob's sandbox and all 3,824 recorded answers stay byte-identical (encoding, confidence to the last bit, language and MIME type, from four different calls). At the end, chardet's own 3,138 test files and 2,658 holdout inputs the swarm never saw judge the result.

Decisions, license, milestones and what is not built yet: [PLAN.md](PLAN.md).

## Rerun it

Needs Node 22.13+, git, bubblewrap (`sudo apt install bubblewrap`), [uv](https://docs.astral.sh/uv/), [rustup](https://rustup.rs) on `PATH`, and a C linker (`cc`). Written for 8 cores.

```sh
node experiments/chardet/setup.mjs       # downloads (sha256-checked), Python 3.13.15, Rust 1.100.1, vendored crates, the three input sets, the target repo
cd experiments/.work/chardet/target
node ../../../../bin/mob.mjs init --fix   # build, record the original's answers, repeat check, self-test, add the inputs it finds (about 50 minutes; --bugs=200 for a sample)
cd -
node experiments/chardet/starter.mjs     # lands the AGENTS.md section and the first ported piece; checks broken Rust is refused
node experiments/chardet/judge.mjs        # hidden tests and holdout: the gate's main against the original
node experiments/chardet/timing.mjs       # speed: compiled chardet 7.7.0, the pure-Python original and the port, on all three sets

MOB_API_KEY=... node experiments/chardet/run.mjs --agents=8 --hours=1.5    # the swarm (the trial ran with these)
MOB_API_KEY=... node experiments/chardet/run.mjs --agents=10 --hours=16 --continue=overnight    # another leg of the stopped run
```

`run.mjs` gives each agent its own clone of the gate and a role: a different unported function, or a group of small ones in one file, whose chardet callees are already ported (leaves first; recomputed whenever main moves). Each agent asks the model (Swarm A's model on the OpenCode Go endpoint by default, thinking low; `--model`, `MOB_MODEL_BASE_URL`, `PUSHMAIN_THINKING` change them) for SEARCH/REPLACE edits in `chardet/` and `rust/src/`, commits them on the newest main and pushes with `git push mob HEAD:main`; a push that lost the race to another landing is applied again on the new main. A landing counts only once its commit is on the gate's main. Each assignment names a new `rust/src/<name>.rs` for the agent's Rust and its `#[pyfunction]` wrappers, and agents may not edit `rust/src/lib.rs`: the runner writes it on every commit, declaring each `rust/src/<name>.rs` as a module and registering every `#[pyfunction]` (the wrappers written before this rule stay in `lib.rs` as they are). In the trial, 69 of 92 refusals were agents' edits to that shared file colliding. The prompt shows `lib.rs` as the list of what `_rs` exposes rather than in full. The gate's answer (compiler errors, the first differing answer) goes back to the agent with its next prompt. Progress is Python statements left in `chardet/`. After 20 failed model calls in a row the run pauses with the clock frozen and tries one call every hour. It stops after 4 active hours without fewer Python statements than ever before, or the `--hours` limit (16 by default), then runs `judge.mjs` once and writes `<work dir>/data/run/final.json`. State is saved after every landing and every 15 seconds in `data/run/state.json`; restarting resumes. A stopped run stays stopped; `--continue=<name>` runs another leg of it, keeping its landings and counts: the stop rules start over, and `--hours` is the new limit on active hours, earlier legs included. Each name continues the run once, so a supervised service that restarts the runner after the leg stops does not start yet another one. The previous `final.json` is kept as `final-leg<n>.json`, and landings that are not on main (the trial's count included 15 such, from before the gate said LANDED only after main moved) move to `lost` in the state. Every refusal's full push output, crash details included, is kept in `data/run/events.jsonl`. `--fake=experiments/chardet/fake-model.mjs` replaces the model with a script, to test the runner without model calls.

`selftest.mjs` reruns `mob init`'s self-test on the gate's current main, Python and Rust, in a fresh copy (`<work dir>/selftest`), without touching the gate.

`judge.mjs [rev] [--set=hidden|holdout]` builds and runs any commit of the target, writes `<work dir>/data/judge-<commit>.json`, and also reports how many test files each version labels right by chardet's own rule, and how many Python statements are left. Answers are cached per commit, so the original runs once.

The work directory is `experiments/.work/chardet` (git-ignored; `PUSHMAIN_DIR` overrides it). It holds the downloads, `original/` (the wheel's code, used only by the scripts), `target/` (the swarm's repo, with `.mob/` after init), and `hidden/` and `holdout/`, which no gate job can read: the sandbox shows a job only its own folder, the toolchain and the vendored crates.


## Files

- `setup.mjs`, `paths.mjs`: downloads and pins; makes the target repo.
- `corpus.py`: writes the practice and holdout inputs from the downloads (seeded; the same files on every rerun).
- `pin-wikipedia.mjs`: picked the 145 Wikipedia revisions in `wikipedia-pins.json` (run once, 2026-11-29).
- `template/`: what the target repo starts with: `mob.config.mjs`, `mob_entry.py` (the four answers), `build.sh`, the empty crate in `rust/`, and `AGENTS.md`, the porting guide.
- `starter.mjs`: the first pushes through the gate.
- `judge.mjs`: the final judgement.
- `run.mjs`, `units.py`: the swarm, and the list of functions left to port with what each calls. `fake-model.mjs`: a scripted model for testing `run.mjs`.
- `selftest.mjs`: the self-test on the current main, Python and Rust.
- `timing.mjs`, `timing.py`: the speed target.

## Checked

On an 8-core orb, 2026-11-29:

- `setup.mjs` from an empty work directory (run twice) downloads the pinned files (all sha256-checked) and writes 3,817 practice inputs (4,570,283 bytes; `corpus.json` sha256 `38f5087f…50dcc6f`), 3,138 hidden test files and 2,658 holdout inputs (3,209,413 bytes; `holdout.json` sha256 `9f153aef…249f2b`). `corpus.py` run again on the same downloads writes byte-identical files.
- chardet 7.7.0's pure-Python wheel and its compiled wheel (mypyc + Cython, CPython 3.13) give identical answers on all 3,138 test files for `detect`, `detect_all` and an era-filtered `detect`, so exact answers do not depend on how the code runs, which is what a port needs.
- `mob init --fix` on the original: builds the empty crate in the sandbox, records the 3,817 answers (none throw), and the unchanged code repeats them in both orders without `isolate`. Self-test: 1,486 of 2,202 planted bugs refused; the search exposed 13 more, `--fix` added 7 inputs (3,824 recorded in all) and all 13 are now refused: 1,499 of 2,202 (68%). Details: [results/chardet-rewrite/selftest.md](../../results/chardet-rewrite/selftest.md).
- `starter.mjs`: a push whose Rust does not compile is refused as `build-failed` with the compiler's error; the ASCII check ported to Rust lands with all 3,824 answers identical.
- A deliberately wrong port of the same check (NUL bytes allowed up to 50% instead of 5%) is refused: 4 recorded answers differ. The same wrong port gives the original's answers on all 3,138 hidden files and all 2,658 holdout inputs, so only the practice set's edge cases catch it.
- `run.mjs` with `fake-model.mjs` and 4 agents on a copy of the gate (no model calls): agent 1's port of `_utils.count_deleted` landed (2,736 → 2,731 Python statements), and `judge.mjs` then found all hidden and holdout answers identical. Broken Rust was refused as `build-failed`, an answer-changing edit as `changed-output`, and an edit whose SEARCH matched nothing as `bad-edit`. After 20 failed calls in a row the run paused for 16 s with the clock frozen, then resumed when the test call worked. It stopped at its `--hours` limit. A second run, killed after 30 s and restarted, resumed from its saved state and stopped by the stall rule.
- On 2026-11-30, `run.mjs --continue` with the new `fake-model.mjs` and 8 agents, on a copy of the gate and the saved state after the 1.5-hour trial (no model calls): continuing moved the 15 trial landings that were not on main to `lost` (73 → 58 counted). Four agents added their own `rust/src/fake_probe_<n>.rs` at the same moment; the gate took them one at a time, three were sent back as stale and applied again on the new main, and all four landed and were counted (#59–#62), each on main, with `lib.rs` written by the runner (the four modules declared and registered, the wrappers made `pub`). An edit to `lib.rs`, a second `#[pyfunction]` named `detect_ascii`, and a block with a stray `=======` line were refused as `bad-edit` (the last one, which the first version of the check let through, was retested on its own); Rust that did not compile was refused as `build-failed`, with the whole push output kept in the events. Pause, resume and the stall rule worked as before; started again with the same `--continue` name, the run stayed stopped. `judge.mjs` on the result: 3,138 of 3,138 hidden files and 2,658 of 2,658 holdout inputs identical. With 2,008 lines of hand-written wrappers, `lib.rs` took 75,506 characters of every prompt; its list of exposed functions takes 7,709.
- `selftest.mjs` on main after `starter.mjs` (the first Rust self-test): Python 1,506 of 2,195 planted bugs refused; Rust 9 of 11 refused, 1 more shown by an input the search found, and 1 that did not compile and is not counted ([details](../../results/chardet-rewrite/selftest.md)).
- `timing.mjs` on main after `starter.mjs`, one core (`TIMING_CORES=7`), median of 3 passes of `detect()`: the compiled wheel does 2,215 / 1,191 / 1,516 inputs/s on the practice, hidden and holdout sets; the pure-Python original 646 / 290 / 391; the port 639 / 284 / 389. Compiled chardet is 3.4–4.1× faster than the original, and that is the target for the speed phase.
- `judge.mjs` on main after `starter.mjs`: 3,138 of 3,138 hidden files and 2,658 of 2,658 holdout inputs identical. Both versions label 3,128 of the 3,138 test files right by chardet's own rule (99.7%, as chardet's README says). Python statements: 2,747 in the original, 2,736 after the first piece.
