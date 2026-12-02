// Mob's contract for Mob itself ("Mob on Mob"). Each input names a scenario
// in mob-contract/scenarios.mjs. The build step runs every scenario against
// this version's own CLI (bin/mob.mjs) and saves what it printed; run() reads
// that back. A commit lands only if every scenario prints exactly the same.
export default {
  entry: 'mob-contract/entry.mjs',
  goal: 'same',

  async inputs() {
    const { SCENARIOS } = await import('./mob-contract/scenarios.mjs')
    return SCENARIOS.map((s) => s.name)
  },

  run(lib, name) {
    return lib.result(name)
  },

  // Runs the scenarios. The gate's worker may not start processes, so the
  // CLI runs here, once per version of the code.
  build: { command: ['node', 'mob-contract/build.mjs'], timeoutMs: 900000 },

  // The candidate is Mob's own CLI, which starts bubblewrap itself; bubblewrap
  // cannot run inside bubblewrap. This is our own code, so the outer sandbox
  // is off.
  sandbox: false,

  // The CLI runs in other processes, so coverage cannot see which lines ran.
  unrun: 'allow',

  // The contract and its fixtures, and Mob's own tests (kept hidden).
  protect: ['mob-contract/', 'test/']
}
