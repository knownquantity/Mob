#!/bin/sh
# Builds nanocode-zstd and Mob's Python module over it (nzstd.abi3.so), then
# checks the crate for WASM with clippy, as nanocode requires every crate to
# build for WASM too. Mob runs this in every pushed tree, inside its sandbox:
# no network, writes only inside the tree. .cargo/config.toml points cargo at
# the vendored crates (pyo3 is the only one), and Cargo.lock is fixed, so a new
# dependency fails the build.
set -e
export CARGO_HOME="$PWD/.cargo-home"
cargo build --release --locked --offline -p mob-nzstd
cp target/release/libnzstd.so nzstd.abi3.so
cargo clippy --release --locked --offline -p nanocode-zstd --target wasm32-unknown-unknown -- -D warnings
