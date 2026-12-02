# nanocode's zstd: 1.41× faster on files the swarm never saw

A swarm of seven [nanocode](https://github.com/nanocodexyz/nanocode) agents made
nanocode's own zstd crate (`crates/core/zstd`, about 5,700 lines of safe Rust,
no dependencies) faster, pushing straight to `main` through Mob for twelve
active hours. No human reviewed a diff. A push landed only if the crate still
built natively and for WASM, every recorded answer stayed byte-identical, and
two paired timing runs agreed it was faster.

## The result

Measured after the run, on an idle machine, on 42 files the swarm never saw
(40 pieces of other nanocode code and docs, a binary from a different build,
and a session archive), decoded and encoded in alternating rounds:

| | speed vs the original |
|---|---:|
| **All hidden work (380 timed tasks)** | **1.41×** |
| decode, C zstd's frames (levels 1, 3, 19) | 1.35× |
| decode, nanocode's own frames (levels 1, 2, 3, dictionary) | **1.50×** |
| encode, no dictionary (levels 1, 2, 3) | 1.41× |
| encode, session dictionary | 1.27× |

The outputs match exactly:

- **0 of 380** hidden tasks differ from the original, byte for byte.
- **0 of 200,000** random and corrupted frames differ (error kind or SHA-256).
- **100 of 100** landed commits replay onto current nanocode master; `scripts/check` is green. `uphill --compare origin/master` could not run: the tool is not installed in this environment.

On the recorded inputs, the gate itself reports 1.55–1.59×. That number is an
upper bound by construction, because those are the inputs the swarm optimized
against; it is not the result.

## What landed

100 commits, one small change each, every one passing the gate on its own:
71 code changes and 29 documentation updates (the hotspot list). The wins that
mattered:

- **Decoder output handling.** Reserving the frame output on the first take,
  compacting decoded output sooner, draining read output less often (1.062×,
  1.04× in single commits).
- **Decoder copying.** Wild-copy chunks by array assignment, 32-byte match
  strides, doubling small-offset matches instead of copying bytewise.
- **Decoder entropy.** Batching Huffman codes and buffering the bit writer
  (1.091×), replicating long matches by doubling the copied span, checking
  fast matches from tagged hash slots (1.021×).
- **Encoder.** Masking hash slots by the power-of-two table size (1.05×),
  packing DoubleFast positions and tags in one word, bounding match loops to
  the block end, writing paired Huffman symbols without a memcpy.

1099 pushes were refused: 1,002 because the change was not faster, 66 because
the speed-up did not reproduce on the second timing run, 30 because another
change landed first, and 1 because the build failed.

## What the gate could not see

The recorded set is 3,936 inputs: source, session JSONL, request bodies, store
pages, a binary, frames from C zstd at levels 1 to 19 and from nanocode's own
encoder, every decoder option, and about a quarter deliberately corrupt. Its
self-test plants small bugs: **146 of 232** were refused. The 86 that get
through sit mostly in encoder paths no recorded input runs (writing a custom
FSE table description, for example), so no speed-up can come from them either.

The gap between the recorded 1.55× and the unseen 1.41× is the honest measure
of overfitting: the last several hours of the run moved the recorded number
without moving the hidden one.

## Method

- **Gate:** `mob init` recorded 3,936 answers (length plus SHA-256, or the
  `nanocode_zstd::Error` variant). The crate is built in an OS sandbox from a
  fixed `Cargo.lock` and vendored pyo3; a push that breaks the native or WASM
  build is refused.
- **Agents:** seven `nc exec` sessions, one per clone of the gate, on
  `opencode-go/deepseek-v4.1-flash` at low thinking, 45-minute turns. Three
  agents worked on the decoder, three on the encoder (match finder, entropy
  coding, block assembly) and one profiled main and published `HOTSPOTS.md`,
  which the others read before each idea.
- **Stop rules:** 4 active hours without a landing at least 3% faster, or 12
  active hours in all. The stall rule was turned off by the owner for the last
  hour; the run stopped at the 12-hour cap.
- **Speed measurement:** the gate times decode and compress in alternating
  order against the current main, twice, and requires a 95% lower bound of at
  least 1.0 each time.

The harness lives in [`experiments/nanocode-zstd`](../../experiments/nanocode-zstd):
`setup.mjs`, `corpus.py`, the PyO3 wrapper, `swarm.mjs`, `judge.mjs` and
`score.mjs`. The landed commits are on the `mob-speedup` branch of
[knownquantity/nanocode](https://github.com/knownquantity/nanocode/tree/mob-speedup).

## What went wrong

- The orb paused for 8h20m on the first night: helper services inside an orb
  cannot wake it once it pauses. A plugin holding `amp.system.executor.keepAlive()`
  fixed it, and the run resumed where it stopped.
- A push cut short moves the gate's main without writing its log line, which
  made the driver undercount landings (25 commits, 12 logged) and would have
  made a stalled run look healthy. The driver now counts commits and lets only
  a measured 3%+ landing reset the stall clock.
- The profiler rewrote its hotspot file after every landing, and each rewrite
  moved main and forced six agents to rebase. It now refreshes at most twice an
  hour.
