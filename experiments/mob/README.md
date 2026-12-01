# Mob, refactored behind its own gate

Planned. The harness for using Mob to change Mob: a copy of this repo is the
project, and the answer key is recorded `mob` CLI behavior plus Mob's own tests,
kept hidden and run only at the end. The contract, fixtures and runner are not
built yet.

The contract records, for each input, the exit code and the normalized stdout
and stderr of `node bin/mob.mjs <args>` on prepared fixture gates: `--help`,
`status --json`, a refused `check`, a landed `check`, `init` on a tiny fixture,
and the error cases. Paths, SHAs, timestamps and versions are normalized so they
never cause a false difference.

Two settings differ from a normal project:

- `sandbox: false`: the candidate is Mob's CLI, which starts its own sandbox, so
  nesting the gate's sandbox around it fails.
- `unrun: 'allow'`: the contract runs the CLI as a subprocess, so V8 coverage
  cannot see the candidate's code.

When built, the setup and runner live here; results go in
`results/mob-refactor/`.
