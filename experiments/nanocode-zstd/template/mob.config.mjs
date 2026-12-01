// Mob's contract for nanocode's zstd crate. `mob init` records what the crate
// answers today on every input in corpus/inputs.json; after that, a push lands
// only if the crate builds (native and WASM) and every answer stays
// byte-identical, and it is measurably faster than main. setup.mjs fills in
// this machine's paths. Agents cannot change this file.
import fs from 'node:fs'
const here = new URL('.', import.meta.url).pathname
export default {
  language: 'python',
  python: '{{python}}',
  entry: 'mob_entry.py',
  function: 'check',
  goal: 'faster',
  inputs: () => JSON.parse(fs.readFileSync(here + 'corpus/inputs.json', 'utf8')),
  // The crate is compiled in the sandbox before any answer is read, so a push
  // that does not build, or does not build for WASM, is refused. Each build
  // starts from a copy of main's compiled crates (target/), so only changed
  // code is compiled again.
  build: {
    command: ['sh', 'build.sh'],
    reads: ['{{toolchain}}', '{{vendor}}'],
    env: { PATH: '{{toolchain}}/bin:/usr/bin:/bin', NZSTD_VENDOR: '{{vendor}}', PYO3_PYTHON: '{{python}}' },
    cache: ['target'],
    timeoutMs: 900000
  },
  // The corpus is the spec, the wrapper is how it is read, and the manifests
  // fix the crate, its lints and its dependencies.
  protect: [
    'corpus/',
    'mob/',
    'build.sh',
    'mob_entry.py',
    'Cargo.toml',
    'Cargo.lock',
    'crates/core/zstd/Cargo.toml',
    'crates/core/zstd/UPSTREAM.json',
    'AGENTS.md',
    'TIGER_STYLE.md'
  ]
}
