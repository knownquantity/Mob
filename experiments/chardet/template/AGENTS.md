# Porting chardet 7.7.0 to Rust

This repo is chardet 7.7.0 (`chardet/`, pure Python) and its Rust port in progress (`rust/`, a Python extension module that `chardet` imports as `chardet._rs`). The goal is a Rust chardet that gives exactly the same answers as the Python one: the same encoding, the same confidence to the last bit, the same language and MIME type, for every input.

## How the port proceeds

Port one piece at a time, and keep chardet working after every piece:

1. Pick a Python function (start from the leaves: functions that call nothing else in chardet).
2. Write the same logic in Rust under `rust/src/`, as plain Rust that knows nothing about Python.
3. Expose it in `rust/src/lib.rs` with a `#[pyfunction]` that only converts arguments and results.
4. Make the Python function call `_rs` (`from chardet import _rs`) and delete the Python logic it replaced.

Each push is built (`build.sh`) and then checked: every recorded answer must stay byte-identical, so a piece lands only if it is an exact port. Over time the Python shrinks to a thin layer over Rust, and at the end `chardet/` holds only the public API calling `_rs`.

## Exactness

- Python floats are IEEE-754 doubles: use `f64` and keep the order of operations (a + b + c is not a + (b + c)). Python's `round`, `/`, `//` and `%` have their own rules (round half to even, floor division, sign of the divisor): copy them exactly.
- `bytes.decode(...)`, `codecs`, `unicodedata` and `re` come from CPython 3.13.15. A Rust replacement must accept and reject exactly the same byte sequences and give the same characters and categories; crates such as encoding_rs follow other standards and differ. Tables can be generated from Python's own codecs.
- Model files in `chardet/models/*.bin` are data: load the same files (for example with `include_bytes!`) rather than retyping them.
- Dict and set iteration order, sort stability and tie-breaking all show in the results.

## Rules

- The only crate available is pyo3 (vendored, offline). `rust/Cargo.lock` is fixed; a new dependency fails the build.
- A push whose Rust does not compile is refused with the compiler's message.
- `corpus.json`, `mob_entry.py`, `build.sh`, `rust/Cargo.lock` and `mob.config.mjs` cannot be changed.
