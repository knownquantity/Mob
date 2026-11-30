// Mob's contract for this repo. `mob init` records what the code does now on
// these inputs; after that, a commit lands on main only if every output stays
// byte-identical (and, for goal 'faster', it is measurably faster).
// Commit this file before running `mob init` again. Agents cannot change it:
// the gate refuses any commit that touches it.
export default {
  // The module Mob loads from each version of the code, relative to the repo root.
  entry: 'index.js',

  // For a Python project: language: 'python', entry: 'package/module.py',
  // function: 'name' (the function each input is passed to; a list input is
  // passed as its arguments), and no run(). Mob runs python3, or the python
  // named by `python`, an absolute path (for example a virtualenv's).
  // isolate: true runs each input in a fresh process, for code that carries
  // state from one input to the next.

  // 'faster': identical outputs and measurably faster than main.
  // 'same':   identical outputs only (refactors, cleanups, removing dependencies).
  goal: 'faster',

  // The inputs to record. Must be JSON-serializable. Cover the real range of
  // use: edge cases, large inputs, unusual characters. More is better.
  inputs() {
    return ['hello world', '', 'Ünïcödé text']
  },

  // Produce the output for one input. Return a string or any JSON value.
  // Exceptions count as outputs, so they must stay the same too.
  run(lib, input) {
    return lib.default(input)
  },

  // Optional: more files or folders (ending in /) agents may not change, such
  // as tests or fixtures.
  protect: [],

  // Optional, for code that must be compiled first (for example a Rust
  // extension module): a command run in each version's folder, inside the
  // sandbox, before its outputs are read. A version that does not build is
  // refused with the build's last lines. `reads` are the toolchain folders
  // it may read, `env` its environment, `cache` folders copied from main's
  // built folder first so builds are incremental.
  // build: { command: ['sh', 'build.sh'], reads: [], env: {}, cache: [], timeoutMs: 900000 },

  // Agent code runs in an operating-system sandbox: no network, no writes, no
  // view of your home folder, and no API keys from your environment. It needs
  // bubblewrap on Linux (built in on macOS). sandbox: false turns it off; do
  // that only for code you trust.

  // A change to code that no recorded input runs is refused, because no
  // recorded output could show it is wrong. unrun: 'allow' turns that off.
  // (Only for the project's own language: Rust and other built code have no
  // coverage, so they are not checked this way.)

  // Optional: more files or folders (ending in /) that are documentation.
  // Commits that change only documentation land without a speed test.
  // Markdown, .txt, LICENSE and CHANGELOG files always count.
  docs: []
}
