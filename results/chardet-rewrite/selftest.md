# Self-test of the chardet experiment's inputs

How good is the answer key the chardet-to-Rust swarm will be checked against? This is `mob init`'s self-test on chardet 7.7.0 (pure Python, unchanged) with the experiment's practice inputs: 3,817 byte strings from [`experiments/chardet/corpus.py`](../../experiments/chardet/corpus.py), each answered four ways (`detect`, `detect_all` with every candidate, `detect` for modern web encodings, and the streaming detector). To rerun it: `setup.mjs`, then `mob init --fix` in the target repo ([README](../../experiments/chardet/README.md)).

49 minutes on 8 cores, 2026-11-29.

| | Count |
|---|---|
| Places a bug was planted (every place one fits) | 2,202 |
| Refused by the 3,817 practice inputs | 1,486 (67%) |
| Got past them, and the search found an input that shows it | 13 |
| … refused after `--fix` added the 7 inputs it found | 13 of 13 |
| **Refused in total** | **1,499 (68%)** |
| Got past them, and no input Mob tried shows any difference | 703 |
| … of those, in code no input runs | 272 |
| Functions no input runs | 15 |

The unchanged code repeats all its answers in both orders, so the gate runs without `isolate`.

Where the 703 unnoticed bugs are:

- 272 are in code no input runs. Most of it is code a detection never reaches: model-file readers and writers used when training (`models/_format.py`: 104 places), a packed scoring kernel only the compiled wheel uses (`_kernel.py`), the version file, and functions nothing calls (`detect_utf8`, `_analyze_big5`, `resolve_by_category_voting`, `is_multibyte`). Two are reachable and worth inputs later: `confusion_pair_winner` (a classic-Mac tie-break) and `UniversalDetector.reset`.
- 431 are in code that ran, mostly operator swaps at boundaries no byte string reaches (a `<` that becomes `<=` where the two sides are never equal) and deleted statements whose effect a later step repeats. The structural, escape-sequence, confusion and post-processing stages have the most (84, 66, 54 and 53): their thresholds are where a port can go subtly wrong, so the hidden tests and the holdout matter most there.

An earlier version of the inputs, without real ZIP documents, media containers and classic Mac text, refused 1,443 of the same 2,202 (66%), with 20 more exposed by the search, and never ran the ZIP classifier; those inputs were added before this run.

What it says: two thirds of all possible small bugs in chardet are refused outright, every bug the search could expose is now refused too, and what remains is concentrated in code detection does not use and in exact boundary values. It also shows why the practice set needs its edge cases: a wrong Rust port of the ASCII check (NUL bytes allowed up to 50% instead of 5%) is refused by 4 practice inputs but gives the original's answer on every one of chardet's 3,138 test files and all 2,658 holdout inputs.

The full list is in the `.mob/selftest.json` the run writes.

## Rerun with Rust (2026-11-30)

The self-test now plants bugs in Rust files too, when the project has a build step: operator swaps, `&&`/`||`, `true`/`false` and deleted statements, each compiled before it is checked. [`experiments/chardet/selftest.mjs`](../../experiments/chardet/selftest.mjs) ran it on the gate's main after `starter.mjs`: the original Python, with the ASCII check (`pipeline/ascii.py`) moved to `rust/src/ascii.rs`, and the 3,824 recorded inputs (no `--fix`). 53 minutes on 8 cores.

| | Python | Rust |
|---|---:|---:|
| Places a bug was planted | 2,195 | 12 |
| Did not compile (not counted) | — | 1 |
| Refused by the recorded inputs | 1,506 | 9 of 11 |
| Got past them, and the search found an input that shows it | 4 | 1 |
| Got past them, and no input Mob tried shows any difference | 685 | 1 |

- The Rust bug the search found: counting bytes that are *not* NUL instead of NUL bytes (`b == 0` → `b != 0`) only changes the answer for ASCII text with a few NULs, which the practice set has only alongside other non-text bytes. `mob init --fix` would add the input it found (`"\u0000auwin kamimakgtayaw"`).
- The one that got past: `data.is_empty() || !data.is_ascii()` → `&&`. For any non-empty input both give the same answer, and chardet never calls this check on empty input, so it changes nothing.
- The one that did not compile: `<=` → `<` in `nulls as f64 / data.len() as f64 <= …`, which Rust reads as the start of a generic type.
- The Python numbers moved a little from the first run because `ascii.py` is now a thin wrapper (2,195 places instead of 2,202), and the 7 inputs `--fix` added are now part of the recording; the 4 Python bugs the search found this time are three in the CJK structural checks (`structural.py`) and one in post-processing (`postprocess.py`).
