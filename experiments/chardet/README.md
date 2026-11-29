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
```

`judge.mjs [rev] [--set=hidden|holdout]` builds and runs any commit of the target, writes `<work dir>/data/judge-<commit>.json`, and also reports how many test files each version labels right by chardet's own rule, and how many Python statements are left. Answers are cached per commit, so the original runs once.

The work directory is `experiments/.work/chardet` (git-ignored; `PUSHMAIN_DIR` overrides it). It holds the downloads, `original/` (the wheel's code, used only by the scripts), `target/` (the swarm's repo, with `.mob/` after init), and `hidden/` and `holdout/`, which no gate job can read: the sandbox shows a job only its own folder, the toolchain and the vendored crates.

The swarm driver is not written yet (PLAN.md, section 7). Agents work in clones of `target/.mob/gate.git` and push with `git push mob HEAD:main`.

## Files

- `setup.mjs`, `paths.mjs`: downloads and pins; makes the target repo.
- `corpus.py`: writes the practice and holdout inputs from the downloads (seeded; the same files on every rerun).
- `pin-wikipedia.mjs`: picked the 145 Wikipedia revisions in `wikipedia-pins.json` (run once, 2026-11-29).
- `template/`: what the target repo starts with: `mob.config.mjs`, `mob_entry.py` (the four answers), `build.sh`, the empty crate in `rust/`, and `AGENTS.md`, the porting guide.
- `starter.mjs`: the first pushes through the gate.
- `judge.mjs`: the final judgement.

## Checked

On an 8-core orb, 2026-11-29:

- `setup.mjs` from an empty work directory (run twice) downloads the pinned files (all sha256-checked) and writes 3,817 practice inputs (4,570,283 bytes; `corpus.json` sha256 `38f5087f…50dcc6f`), 3,138 hidden test files and 2,658 holdout inputs (3,209,413 bytes; `holdout.json` sha256 `9f153aef…249f2b`). `corpus.py` run again on the same downloads writes byte-identical files.
- chardet 7.7.0's pure-Python wheel and its compiled wheel (mypyc + Cython, CPython 3.13) give identical answers on all 3,138 test files for `detect`, `detect_all` and an era-filtered `detect`, so exact answers do not depend on how the code runs, which is what a port needs.
- `mob init --fix` on the original: builds the empty crate in the sandbox, records the 3,817 answers (none throw), and the unchanged code repeats them in both orders without `isolate`. Self-test: 1,486 of 2,202 planted bugs refused; the search exposed 13 more, `--fix` added 7 inputs (3,824 recorded in all) and all 13 are now refused: 1,499 of 2,202 (68%). Details: [results/chardet-rewrite/selftest.md](../../results/chardet-rewrite/selftest.md).
- `starter.mjs`: a push whose Rust does not compile is refused as `build-failed` with the compiler's error; the ASCII check ported to Rust lands with all 3,824 answers identical.
- A deliberately wrong port of the same check (NUL bytes allowed up to 50% instead of 5%) is refused: 4 recorded answers differ. The same wrong port gives the original's answers on all 3,138 hidden files and all 2,658 holdout inputs, so only the practice set's edge cases catch it.
- `judge.mjs` on main after `starter.mjs`: 3,138 of 3,138 hidden files and 2,658 of 2,658 holdout inputs identical. Both versions label 3,128 of the 3,138 test files right by chardet's own rule (99.7%, as chardet's README says). Python statements: 2,747 in the original, 2,736 after the first piece.
