// A scripted stand-in for the model, to test run.mjs without model calls:
//   node experiments/chardet/run.mjs --fake=experiments/chardet/fake-model.mjs --agents=8 ...
// It works on any main, fresh or far into the port. Each agent's first reply
// is fixed, and they all arrive at about the same moment:
//   agents 1-4: each adds its own rust/src/fake_probe_<n>.rs with a private
//               #[pyfunction] (no answer changes): all four should land and
//               be counted, one after another, with lib.rs written by the runner
//   agent 5:    edits rust/src/lib.rs (refused: bad-edit, lib.rs is generated)
//   agent 6:    a #[pyfunction] named like an existing one (refused: bad-edit)
//   agent 7:    a block with a stray ======= line (refused: bad-edit)
//   agent 8:    Rust that does not compile, in its own file (refused: build-failed)
// After that every call fails, so the run pauses after 20 in a row; its
// hourly test call fails twice and then works, and from then on every reply
// is malformed (no edits), so nothing more lands and the stop rule ends the run.
const calls = new Map()
let pings = 0
let recovered = false

const block = (file, search, replace) => `<<<<<<< SEARCH ${file}\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`
const probe = (n) => `SUMMARY: Add probe ${n}\n${block(`rust/src/fake_probe_${n}.rs`, '', `use pyo3::prelude::*;

/// A probe for the runner's test; nothing calls it.
#[pyfunction]
fn fake_probe_${n}() -> u32 {
    ${n}
}`)}`
const FIRST = {
  1: probe(1),
  2: probe(2),
  3: probe(3),
  4: probe(4),
  5: `SUMMARY: Edit lib.rs\n${block('rust/src/lib.rs', 'use pyo3::prelude::*;', 'use pyo3::prelude::*;\n// edited')}`,
  6: `SUMMARY: A second detect_ascii\n${block('rust/src/fake_twin.rs', '', 'use pyo3::prelude::*;\n\n#[pyfunction]\nfn detect_ascii() -> u32 {\n    0\n}')}`,
  7: `SUMMARY: Nested markers\n<<<<<<< SEARCH rust/src/fake_nested.rs\n\n=======\n// one\n=======\n// two\n>>>>>>> REPLACE`,
  8: `SUMMARY: Broken Rust\n${block('rust/src/fake_broken.rs', '', 'fn broken( {}')}`
}

export async function chat(messages, options, agent) {
  await new Promise((r) => setTimeout(r, 200))
  const usage = { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 }
  if (agent === 0) {
    pings += 1
    if (pings <= 2) throw new Error('fake provider HTTP 503: still down')
    recovered = true
    return { text: 'ready', usage }
  }
  const n = (calls.get(agent) ?? 0) + 1
  calls.set(agent, n)
  if (n === 1 && FIRST[agent]) {
    // The prompt must carry the role and name the agent's own new Rust file.
    if (!/Your assignment: port `/.test(messages.at(-1).content)) throw new Error('fake: the prompt has no assignment')
    if (!/Put your Rust in the new file rust\/src\/\w+\.rs/.test(messages.at(-1).content)) throw new Error('fake: the prompt names no Rust file')
    return { text: FIRST[agent], usage }
  }
  if (!recovered) throw new Error('fake provider HTTP 503: down')
  return { text: 'I could not find anything to port.', usage }
}
