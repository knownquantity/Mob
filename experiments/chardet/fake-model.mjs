// A scripted stand-in for the model, to test run.mjs without model calls:
//   node experiments/chardet/run.mjs --fake=experiments/chardet/fake-model.mjs --agents=4 ...
// Each agent's first reply is fixed:
//   agent 1: a correct port of _utils.count_deleted to Rust (should land)
//   agent 2: Rust that does not compile (refused: build-failed)
//   agent 3: a Python change that changes answers (refused: changed-output)
//   agent 4: a SEARCH that matches nothing (refused: bad-edit)
// After that every call fails, so the run pauses after 20 in a row; its
// hourly test call fails twice and then works, and from then on every reply
// is malformed (no edits), so nothing more lands and the stop rule ends the run.
import fs from 'node:fs'
import path from 'node:path'
import { ORIGINAL } from './paths.mjs'

// The body of chardet's _utils.count_deleted, read from the downloaded
// original (chardet's code stays out of this repo): the lines after its
// docstring, up to the blank line that ends the function.
function countDeletedBody() {
  const lines = fs.readFileSync(path.join(ORIGINAL, 'chardet/_utils.py'), 'utf8').split('\n')
  const def = lines.findIndex((l) => l.startsWith('def count_deleted('))
  let i = def + 1
  while (!lines[i].trim().startsWith('"""')) i++
  i++
  while (!lines[i].includes('"""')) i++
  const body = []
  for (i++; lines[i].trim() !== ''; i++) body.push(lines[i])
  return body.join('\n')
}

const calls = new Map()
let pings = 0
let recovered = false

const block = (file, search, replace) => `<<<<<<< SEARCH ${file}\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`
const FIRST = {
  1: `SUMMARY: Port _utils.count_deleted to Rust
${block('rust/src/utils.rs', '', `// chardet/_utils.py count_deleted: how many bytes of data are in table.
pub fn count_deleted(data: &[u8], table: &[u8]) -> usize {
    let mut member = [false; 256];
    for &b in table {
        member[b as usize] = true;
    }
    data.iter().filter(|&&b| member[b as usize]).count()
}`)}
${block('rust/src/lib.rs', 'mod ascii;', 'mod ascii;\nmod utils;')}
${block('rust/src/lib.rs', '#[pymodule]', `/// chardet._utils.count_deleted.
#[pyfunction]
fn count_deleted(data: &[u8], table: &[u8]) -> usize {
    utils::count_deleted(data, table)
}

#[pymodule]`)}
${block('rust/src/lib.rs', '    m.add_function(wrap_pyfunction!(detect_ascii, m)?)?;', '    m.add_function(wrap_pyfunction!(detect_ascii, m)?)?;\n    m.add_function(wrap_pyfunction!(count_deleted, m)?)?;')}
${block('chardet/_utils.py', 'import codecs\nimport warnings', 'import codecs\nimport warnings\n\nfrom chardet import _rs')}
${block('chardet/_utils.py', countDeletedBody(), '    return _rs.count_deleted(data, table)')}`,
  2: `SUMMARY: Broken Rust\n${block('rust/src/lib.rs', '#[pymodule]', 'fn broken( {}\n\n#[pymodule]')}`,
  3: `SUMMARY: Loosen the binary threshold\n${block('chardet/pipeline/binary.py', '_BINARY_THRESHOLD = 0.01', '_BINARY_THRESHOLD = 0.5')}`,
  4: `SUMMARY: Edit text that is not there\n${block('chardet/_utils.py', 'this line is not in the file', 'nor this')}`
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
    // The prompt must carry the role and, for agent 1's later prompts, the gate's answer.
    if (!/Your assignment: port `/.test(messages.at(-1).content)) throw new Error('fake: the prompt has no assignment')
    return { text: FIRST[agent], usage }
  }
  if (!recovered) throw new Error('fake provider HTTP 503: down')
  return { text: 'I could not find anything to port.', usage }
}
