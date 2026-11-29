# chardet in Rust: decisions and plan

Date: 2026-11-29. Target: **chardet 7.7.0** (released 2026-10-18), the version `pip install chardet` gives today.

## Short answer

A swarm ports chardet to Rust one function at a time, inside chardet itself: the Rust is a Python extension module (`chardet._rs`, built with PyO3), and each landed change moves one piece of Python logic into Rust while every recorded answer stays byte-identical. Mob compiles each push in its sandbox first and refuses one that does not compile. When no Python logic is left, the result is a Rust chardet that gives exactly the original's encoding, confidence, language and MIME type, proven on 3,824 practice inputs, chardet's own 3,138 test files and 2,658 holdout inputs the swarm never saw. Speed comes after, as a second run with goal `faster`.

## 1. Version and license

| Version | License | Notes |
|---|---|---|
| ≤ 6.0.0 (Feb 2026) | LGPL-2.1-or-later | The classic Mozilla-style prober design; 6.0.0 detects about 9 files/s. |
| 7.0.0 – 7.2.0 (Mar 2026) | MIT | A ground-up rewrite by the maintainer, Dan Blanchard, made with an AI coding agent. |
| 7.3.0 – 7.7.0 | 0BSD | The current line; pure-Python and compiled (mypyc + Cython) wheels. |

The relicensing is disputed. Mark Pilgrim, chardet's original author, says the maintainers have no right to relicense, because a rewrite by people who knew the LGPL code is not a clean-room implementation (issue [#327](https://github.com/chardet/chardet/issues/327), 245 comments, locked and closed). The maintainer closed it citing a comment by one of the LGPLv3's authors that he saw no basis for requiring the LGPL ([#334](https://github.com/chardet/chardet/issues/334)); that author later wrote it was "not a definitive legal conclusion" ([#355](https://github.com/chardet/chardet/issues/355)). No court or settlement has decided it.

**Choice: port 7.7.0.** It is the current chardet, its logic is about 8,900 lines of Python plus 0.8 MB of binary model files the port can load as they are (6.0.0 is 10,600 lines of logic plus 283,000 lines of model tables), and it is the fast one, so a faster Rust port means something.

**What that means for the port.** The Rust port is a translation of 7.7.0, so it carries 7.7.0's license question with it:

- If 7.7.0 is 0BSD, the port may use any license.
- If Pilgrim is right, 7.7.0 is LGPL-2.1-or-later in substance, and so is the port.

Licensing the port **LGPL-2.1-or-later, in its own repository** (like the Stockfish plan's GPL port) is valid in both cases, since 0BSD allows it; 0BSD for the port is simpler for users but bets that the dispute goes the maintainer's way. **Decided (Nov 29): 0BSD**, the same license as chardet 7.7.0 and the other Rust port, in its own repository: [knownquantity/chardet-exact](https://github.com/knownquantity/chardet-exact). This accepts the bet above. Either way:

- The port lives in its own repo, never in Mob. The target repo `setup.mjs` makes contains chardet's code and keeps chardet's LICENSE.
- Mob stays MIT. Mob only runs the code as a separate program in its sandbox. This folder holds only Mob's own scripts and pins (URLs, hashes, Wikipedia revision numbers); every piece of chardet code and test data is downloaded by `setup.mjs`.
- This is the usual reading of these licenses, not legal advice.

## 2. The judge

**Same `detect()` on both sides, compared exactly.** Mob's Python runner loads one version of chardet per process and calls `mob_entry.check(input)`, which returns four answers: `detect()`, `detect_all(ignore_threshold=True)` (every candidate with its confidence), `detect()` restricted to modern web encodings with superset names, and the streaming `UniversalDetector` fed in three pieces with a 4,096-byte window. Confidences are Python floats; Mob compares their JSON text, which is the shortest exact representation, so equal text means bit-equal doubles.

**Why PyO3 is the right wrapper (and the challenge considered).** The alternative was a stand-alone Rust program talking over stdin/stdout, as the Stockfish plan does over UCI. PyO3 wins here for three reasons:

1. **It allows an incremental port.** With a separate program, nothing can land until the whole detector matches, and a byte-identical gate gives no partial credit: an empty crate fails every input. With an extension module, the Python package can call Rust for one function while keeping the rest, so each port of one function is a complete, checkable change. This fits single-reply agents (each reply is one SEARCH/REPLACE edit) and needs no new "score" rules in Mob.
2. **The end product is what users want**: a `chardet` package whose answers are the same, backed by Rust.
3. **Speed is measured the way users feel it**, as the time of a `detect()` call from Python.

The cost: the Python layer stays until the end, and Mob lands any change that keeps the answers identical, including one that ports nothing. The swarm driver must therefore hand each agent an unported function and track progress as "Python statements left" (`judge.mjs` reports it: 2,747 in the original).

## 3. The build step (now in Mob)

`mob.config.mjs` may name a `build` command (`src/gate.mjs`, `buildTree`):

- It runs in each pushed version's own folder, **inside the sandbox**: no network, writes only inside that folder and an empty `/tmp`, reads only that folder, the toolchain and the vendored crates (`build.reads`), and the pinned Python. Its environment is only what the config names.
- It runs once per version, before any output is read; main's built folder is reused for timing.
- **Incremental:** folders in `build.cache` (here `rust/target`) are copied from main's built folder first, so PyO3 is compiled once (about 9 s) and a push recompiles only the crate (under 1 s for the empty crate).
- Every pushed version is built from its source: a committed "already built" marker is removed before the build, and `build.sh` overwrites any committed `_rs.abi3.so`.
- **A failed or timed-out build is refused** as `build-failed`, with the compiler's last 15 lines in the push output (the folder name shows as `<tree>`). `mob init` stops if the original does not build.
- Here, `build.sh` runs `cargo build --release --offline --locked` with the crates vendored by `setup.mjs` (PyO3 0.30.1 and its 13 dependencies), and copies the library to `chardet/_rs.abi3.so`. Agents cannot add a crate: `Cargo.lock` is protected and there is no network.

Tested in `test/gate.test.mjs` (a push with a syntax error is refused as `build-failed`; the fixed push lands), and on the real target: see the README's "Checked" section.

## 4. The three input sets

| Set | Who sees it | What | Size | Source and license |
|---|---|---|---|---|
| Practice | the swarm (recorded by `mob init`) | UDHR text in 475 language versions, cut to 32–3,000 bytes and encoded in every chardet encoding that fits the language, plus the Unicode encodings and 2–3 others; escape encodings; every single byte; byte order marks; every binary signature chardet knows, real ZIP-based documents and other containers it looks inside; classic Mac text with bare CR line endings; random bytes; NUL-separated and mixed text; HTML/XML/Python charset declarations, true and false; inputs past the 200,000-byte window | 3,817 inputs, 4.6 MB, plus 7 the self-test found | [UDHR in XML](https://github.com/eric-muller/udhr) at commit `e6a1b6f`. The repo states no license; the texts are UN translations of the Declaration. Downloaded at setup, never committed. |
| Hidden | the final judge only | chardet's own test files: [chardet/test-data](https://github.com/chardet/test-data) at the 7.7.0 tag (commit `b0c0d20`), each cut to 1,000,000 bytes | 3,138 files, 84 MB, 89 encodings | No license: "each test file is copyright its respective publisher" (web pages, feeds, CulturaX web text, other detectors' suites). Testing only; never committed or redistributed. |
| Holdout | the final judge only | 145 Wikipedia articles (wikitext at pinned revisions) in chardet's 49 languages, cut to 80–4,000 bytes and encoded like the practice set; CPython's CJK codec test texts | 2,658 inputs, 3.2 MB | Wikipedia: CC BY-SA 4.0 (only revision numbers and hashes are committed, in `wikipedia-pins.json`). CPython `Lib/test/cjkencodings` at v3.13.15: PSF License. |

The practice set is deliberately stronger at the edges than the other two. The worked check in the README shows why it matters: a wrong port of the ASCII check (allowing 50% NUL bytes instead of 5%) gives the original's answers on every hidden and holdout input, and only the practice set refuses it.

## 5. Starting point

The swarm starts from **chardet 7.7.0 as published, an empty PyO3 crate, and one worked example**:

- `setup.mjs` makes the target repo: `chardet/` from the pure-Python wheel, `rust/` (an empty `_rs` module), `build.sh`, `mob_entry.py`, `corpus.json`, `mob.config.mjs`, and `AGENTS.md`, a porting guide (the pattern, exactness traps, rules). `mob init` records the original's answers from this commit.
- `starter.mjs` then lands, through the gate: the Mob section of `AGENTS.md`; a push with broken Rust (refused, as a check); and the first real piece, chardet's ASCII check moved to `rust/src/ascii.rs`, as the example agents copy.

An empty crate alone would also work, but one landed example shows agents the exact shape of a change that passes.

## 6. Milestones

It will not fit in one night. Estimate: **3–6 nights** for 20 agents on a cheap model; a rough range, not a measurement.

| # | Milestone | Done when |
|---|---|---|
| M0 | Setup: crate, wrapper, build step, recording, self-test, first piece | Done (this setup) |
| M1 | Leaf stages: BOM, binary, ASCII, UTF-8 / UTF-16 / UTF-32 checks, escape sequences, MIME signatures, markup charset declarations (hand-written matching: no regex crate) | These modules call only `_rs` |
| M2 | Python-exact codecs: for each of the 86 encodings, the same accept/reject and characters as CPython 3.13.15 (single-byte tables, Shift_JIS 2004, CP932, EUC-JIS-2004, EUC-KR, CP949, Johab, GB18030, Big5-HKSCS, HZ, ISO-2022, UTF-7), and `unicodedata.category` | No `bytes.decode` / `codecs` / `unicodedata` call left on the detection path |
| M3 | Models and scoring: load `models.bin` and the other model files, the statistical kernel, language scoring, structural analysis, confusion resolution | All scoring in Rust |
| M4 | Orchestrator, post-processing, names, `detect`/`detect_all`/`UniversalDetector` in Rust; `chardet/` becomes a thin API shim | Hidden and holdout identical; Python statements down to the shim |
| M5 | Speed: record the finished port again with goal `faster` | Faster than compiled chardet 7.7.0 (its README: 3,125 files/s) |

**Biggest risk: M2.** chardet decides what an encoding is partly by asking CPython's codecs whether the bytes decode. CPython's CJK codecs are thousands of lines of C with their own edge cases, and Rust crates such as `encoding_rs` follow the WHATWG standard instead, which differs. The tables can be generated from Python itself (by a `build.rs` that runs the pinned Python inside the sandbox, or by an agent), but the multi-byte and stateful ones need care. If M2 stalls, the fallback showcase is "everything in Rust except the codec checks, which still call Python", which is still proven identical.

## 7. Not ready yet

- **The swarm driver.** `run.mjs` for the commonmark.js and Prettier runs has its own copy of the gate. For chardet the gate is Mob itself (`git push mob HEAD:main`), so the driver needs to: give each of 20 agents one unported function (from the Python statements left), ask the model for SEARCH/REPLACE edits in `chardet/` and `rust/`, commit and push to the gate, return the refusal reason (compiler errors included) to the agent, and stop on stall. It reuses `experiments/provider.mjs` and `MOB_API_KEY`.
- **Speed phase settings** (M5), decided once the port is done.
