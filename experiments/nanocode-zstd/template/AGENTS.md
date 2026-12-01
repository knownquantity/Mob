# nanocode-zstd

This repo holds nanocode's zstd crate at its own path, `crates/core/zstd`, so a
commit that lands here applies to nanocode unchanged. It also holds Mob's gate:
a push to `main` lands only if the crate builds (native and WASM), every
recorded answer stays byte-identical, and it is measurably faster.

## Work

- Change only `crates/core/zstd/src`. `corpus/`, `mob/`, `build.sh`,
  `mob_entry.py`, `Cargo.toml`, `Cargo.lock` and the crate's `Cargo.toml` are
  protected: the gate refuses any commit that touches them.
- Build and check with `sh build.sh`. It compiles the crate and Mob's Python
  module, then runs clippy on the crate for WASM with warnings as errors.
- `python3 mob/try.py` runs every recorded input against the build and compares
  it with the answers the original crate gave (`corpus/expected.json`). Use it
  before pushing: the gate refuses a push that changes any answer.
- `python3 mob/compare.py` times this build against the gate's main on the
  inputs the gate times, alternating rounds. The gate refuses anything that is
  not measurably faster than main, so check this before pushing.

## Rules

nanocode's rules apply here unchanged:

- Keep code simple and changes small. Match the surrounding code and preserve
  unrelated work.
- No code comments, doc comments, tests or Cargo features.
- No magic constants or arbitrary caps: a limit comes from a protocol, a
  measurement or caller policy. Surface invalid states, never hide them with
  silent truncation, clamping or fallbacks.
- Make invalid states unrepresentable: model a lifecycle as one enum whose
  variants carry only what that phase has.
- Lock-free: no Mutex, RwLock or Condvar.
- Every crate builds for native and WASM with parity.
- Preserve public APIs.
- `TIGER_STYLE.md` is how we apply TigerStyle; this file wins where they differ.
- No `unsafe` code. Encode invariants in types instead of `unwrap`, `expect`,
  slicing or `panic!`. Use `get`, pattern matching and `let` chains.
- Fix every finding of clippy's default and pedantic lints. Suppress a lint with
  `#[expect(lint, reason = "...")]`, never `#[allow]`.
- Do not commit build output, credentials or personal data.

## Commits

- `perf(zstd): summary` for a speed-up, `fix(zstd): summary` for a bug, in
  nanocode's format: a subject of 100 characters or fewer, starting lowercase,
  ending without a period, then a blank line and a body wrapped at 100 columns.
- The body says why, and carries the before and after timings with the command
  that produced them.
- One small change per commit. Push it with `git push mob HEAD:main`.
