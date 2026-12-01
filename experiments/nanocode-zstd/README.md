# nanocode-zstd: a nanocode swarm through Mob

A swarm of [nanocode](https://github.com/nanocodexyz/nanocode) agents makes
nanocode's own zstd crate faster, pushing straight to `main` through Mob. Each
agent is a real `nc exec` session in its own clone of the gate: it reads the
code, edits it, builds, and pushes. No human reviews a diff; a push lands only
if the crate still builds (native and for WASM), every recorded answer stays
byte-identical, and the change is measurably faster.

The crate is `crates/core/zstd` of nanocode at `e7258609` (about 5,700 lines of
safe Rust, no dependencies), kept at the same path so a landed commit applies
to nanocode unchanged.

## What the gate records

`corpus.py` builds the corpus from a fixed seed and the pinned crate:

- **Data nanocode compresses:** source code (12 MB), session JSONL (9 MB), an
  OpenAI request body, store pages, docs, a binary, random bytes and zeros.
- **Frames to decode:** those sources compressed by C zstd 1.5.7 at levels 1,
  3, 9 and 19, with and without a checksum and a content size, plus frames from
  nanocode's own encoder at levels 1 to 3, with and without nanocode's two
  session dictionaries. Multi-frame, skippable-frame and garbage-suffixed
  inputs are included.
- **Inputs:** 3,936 of them. Each is `[op, file, options]`, where `op` is
  `decode` (with a chunk size and an output-drain mode, so streaming paths
  run), `compress`, or `header`. Decoder options cover the window and output
  limits, the checksum, single-frame mode, and the dictionary. An option an
  input leaves out comes from `DecoderOptions::default()`, so nanocode's
  defaults are recorded too.
- **Errors are outputs:** about 28% of inputs fail on purpose (truncated
  frames, bit flips, bad magic, wrong dictionary, limits). The recorded answer
  is the `nanocode_zstd::Error` variant, not its message text.

The answer for an input is the length and SHA-256 of the result (`ok <len>
<sha256>`) or the error kind (`error <Variant>`). The corpus files load once at
import, so timing measures the zstd work only.

The inputs are ordered so the gate's timing sample (every 8th input) covers the
large work and adds up to about 150 ms, which is one timing pass.

## The self-test

`mob init --bugs=300` plants small bugs one at a time and asks whether the
recorded answers notice: **146 of 232 plugged bugs refused** (141 of 228 in
Rust; 68 more did not compile and are not counted), and one bug that got past
was caught by an input Mob found, which `--fix` added. Every function is
reached. The ones that still get past are mostly in encoder paths the recorded
inputs never run (for example writing a custom FSE table description), which no
speed-up can come from either.

## Running it

```sh
node experiments/nanocode-zstd/setup.mjs          # nanocode, toolchain, corpus, target repo
cd experiments/.work/nanocode-zstd/target
MOB_BENCH_CORES=14,15 node <Mob>/bin/mob.mjs init --force --bugs=300 --fix
node <Mob>/experiments/nanocode-zstd/swarm.mjs --agents=10 --hours=12
node <Mob>/experiments/nanocode-zstd/judge.mjs --frames=200000
```

On a 16-core machine the agents share cores 0 to 13 and the gate times on 14
and 15 (`MOB_BENCH_CORES`, stored in the gate's meta), so agent builds never
land on the timing cores. Each agent gets `CARGO_BUILD_JOBS=2`.

The driver restarts a session with `nc exec -c` when it ends, and stops on
either rule: 4 active hours without a landing at least 3% faster, or 12 active
hours in all. Paused time counts for neither. Weekday double-price hours of
OpenCode Go (01:00 to 04:00 and 06:00 to 10:00 UTC) pause the swarm: no
session starts in them, and a running session is left to finish its turn.

Setup needs Node 22.13+, git, bubblewrap, `zstd` 1.5.7, `uv`, and `rustup`.
`nc` is built from the pinned nanocode clone; the model is
`opencode-go/deepseek-v4.1-flash` at `low` thinking, with `MOB_API_KEY` passed
to `nc` as `OPENCODE_API_KEY`.

## The checks after the run

`judge.mjs` measures what the gate could not:

- **Hidden corpus:** 40 pieces of other nanocode files (up to 12 MB), compressed
  by C zstd, decoded and encoded by the original and the final crate in
  alternating rounds.
- **Differential:** 200,000 random and corrupted frames through both builds,
  one answer each (error kind or SHA-256); any difference is a bug.
- **Replay:** the landed commits replayed onto current nanocode master, then
  nanocode's own `scripts/check` and `uphill --compare origin/master`.

`publish.mjs` replays the same commits as the `mob-speedup` branch of the fork
(`knownquantity/nanocode`), one commit each, authored by the swarm. Push it
with `--push` when the run is over.

## Files

| File | What it does |
|---|---|
| `setup.mjs` | clones nanocode at the pin, writes the target repo, vendors pyo3, builds, makes the corpus |
| `corpus.py` | builds the corpus files, the frame pack and `inputs.json`, and measures each input |
| `template/` | the target's contract, wrapper, build script, `mob/try.py`, `AGENTS.md` rules |
| `swarm.mjs` | the agent driver: roles, restarts, stop rules, quiet hours |
| `judge.mjs` | the checks after the run |
| `publish.mjs` | replays the landed commits onto nanocode master as `mob-speedup` |

`template/mob/wrapper/` is the only Rust Mob adds: three `#[pyfunction]`s that
hand nanocode-zstd a slice of a corpus file and return the result, so no input
is copied before the crate sees it.
