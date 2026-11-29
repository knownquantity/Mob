// The Rust port of chardet 7.7.0. Python's chardet package (../chardet) calls
// into this module as `chardet._rs`. Port one piece at a time: move a Python
// function's logic here, expose it below, and make the Python call it. Keep
// the logic in plain Rust (no pyo3 types) so it can become a Rust crate of its
// own; the #[pyfunction] wrappers only convert arguments and results.
use pyo3::prelude::*;

#[pymodule]
fn _rs(_m: &Bound<'_, PyModule>) -> PyResult<()> {
    Ok(())
}
