// Mob's contract for the chardet port. `mob init` records chardet 7.7.0's
// answers (pure Python) on every input in corpus.json; after that, a push
// lands only if it builds and every answer stays byte-identical. setup.mjs
// fills in this machine's paths.
import fs from 'node:fs'
const here = new URL('.', import.meta.url).pathname
export default {
  language: 'python',
  python: '{{python}}',
  entry: 'mob_entry.py',
  function: 'check',
  // Porting: identical answers. Once the port is done, the speed phase
  // records again with goal 'faster'.
  goal: 'same',
  inputs: () => JSON.parse(fs.readFileSync(here + 'corpus.json', 'utf8')),
  // The Rust is compiled in the sandbox before any answer is checked; a push
  // that does not compile is refused. Each build starts from a copy of main's
  // compiled crates (rust/target), so only changed code is compiled again.
  build: {
    command: ['sh', 'build.sh'],
    reads: ['{{toolchain}}', '{{vendor}}'],
    env: { PATH: '{{toolchain}}/bin:/usr/bin:/bin', CHARDET_VENDOR: '{{vendor}}', PYO3_PYTHON: '{{python}}' },
    cache: ['rust/target'],
    timeoutMs: 600000
  },
  protect: ['corpus.json', 'mob_entry.py', 'build.sh', 'rust/Cargo.lock']
}
