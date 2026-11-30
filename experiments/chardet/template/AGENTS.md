# Porting chardet 7.7.0 to Rust

This repo is chardet 7.7.0 (`chardet/`, pure Python) and its Rust port in progress (`rust/`, a Python extension module that `chardet` imports as `chardet._rs`). The goal is a Rust chardet that gives exactly the same answers as the Python one: the same encoding, the same confidence to the last bit, the same language and MIME type, for every input.

## How the port proceeds

Port one piece at a time, and keep chardet working after every piece:

1. Pick a Python function (start from the leaves: functions that call nothing else in chardet).
2. Write the same logic in Rust in a new file `rust/src/<name>.rs`, as plain Rust that knows nothing about Python.
3. Expose it with a `#[pyfunction]` in the same file (which then needs `use pyo3::prelude::*;`) that only converts arguments and results. Do not edit `rust/src/lib.rs`: it is generated, declaring every `rust/src/<name>.rs` as a module and registering every `#[pyfunction]` under its Rust name, so give each one a name no other file uses. Code in other modules is reachable as `crate::<module>::<item>` when it is `pub`.
4. Make the Python function call `_rs` (`from chardet import _rs`) and delete the Python logic it replaced.

Each push is built (`build.sh`) and then checked: every recorded answer must stay byte-identical, so a piece lands only if it is an exact port. Over time the Python shrinks to a thin layer over Rust, and at the end `chardet/` holds only the public API calling `_rs`.

## Exactness

- Python floats are IEEE-754 doubles: use `f64` and keep the order of operations (a + b + c is not a + (b + c)). Python's `round`, `/`, `//` and `%` have their own rules (round half to even, floor division, sign of the divisor): copy them exactly.
- `bytes.decode(...)`, `codecs`, `unicodedata` and `re` come from CPython 3.13.15. A Rust replacement must accept and reject exactly the same byte sequences and give the same characters and categories; crates such as encoding_rs follow other standards and differ. Tables can be generated from Python's own codecs.
- Model files in `chardet/models/*.bin` are data: load the same files (for example with `include_bytes!`) rather than retyping them.
- Dict and set iteration order, sort stability and tie-breaking all show in the results.

## PyO3 0.30

The vendored pyo3 is 0.30.1; code written for older versions often fails to compile:

- `PyObject` no longer exists: write `Py<PyAny>`, or `Bound<'py, PyAny>` while holding `py`.
- `downcast` is now `cast`: `obj.cast::<PyDict>()?` (and `cast_into` for an owned `Bound`).
- `extract` on a Python object returns the target type's own error, a `CastError` for pyo3 types: use `?` inside a function returning `PyResult` (`Ok(obj.extract()?)`), never `return obj.extract();`.
- `py.import("m")?` gives a `Bound<'py, PyModule>`; call `.into_any()` where a `Bound<'py, PyAny>` is wanted.
- Declare the lifetime you use: `fn f<'py>(py: Python<'py>, x: &Bound<'py, PyAny>) -> PyResult<Bound<'py, PyAny>>`.
- Rust reads `a as f64 < b` as the start of a generic type: write `(a as f64) < b`.

## Rules

- The only crate available is pyo3 (vendored, offline). `rust/Cargo.lock` is fixed; a new dependency fails the build.
- A push whose Rust does not compile is refused with the compiler's message.
- `corpus.json`, `mob_entry.py`, `build.sh`, `rust/Cargo.lock` and `mob.config.mjs` cannot be changed.
