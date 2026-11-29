#!/bin/sh
# Builds the Rust port into chardet/_rs.abi3.so. Mob runs this in every pushed
# tree before checking its outputs, inside its sandbox: no network, writes only
# inside the tree. The crates it may use are the vendored ones (CHARDET_VENDOR);
# Cargo.lock is fixed, so a new dependency fails the build.
set -e
export CARGO_HOME="$PWD/.cargo-home"
cargo build --release --offline --locked --quiet --manifest-path rust/Cargo.toml \
  --config "source.crates-io.replace-with='vendored'" \
  --config "source.vendored.directory='$CHARDET_VENDOR'"
cp rust/target/release/lib_rs.so chardet/_rs.abi3.so
