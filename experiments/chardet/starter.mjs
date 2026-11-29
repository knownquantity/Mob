// The swarm's starting point, landed through the gate after `mob init`:
//   1. the Mob section mob init added to AGENTS.md (documentation only),
//   2. a push whose Rust does not compile, which must be refused,
//   3. the first ported piece, chardet's pure-ASCII check
//      (chardet/pipeline/ascii.py) moved to rust/src/ascii.rs, which must
//      land with every recorded answer identical. It is the worked example
//      of the pattern AGENTS.md describes.
// Usage: node experiments/chardet/starter.mjs   (after setup.mjs and mob init)
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { TARGET, WORK } from './paths.mjs'

const env = { ...process.env, GIT_AUTHOR_NAME: 'pushmain-setup', GIT_AUTHOR_EMAIL: 'setup@pushmain.local', GIT_COMMITTER_NAME: 'pushmain-setup', GIT_COMMITTER_EMAIL: 'setup@pushmain.local' }
const dir = path.join(WORK, 'starter')
const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env }).trim()
const push = () => { const r = spawnSync('git', ['-C', dir, 'push', 'mob', 'HEAD:main'], { encoding: 'utf8', env }); return { ok: r.status === 0, out: r.stderr.split('\n').filter((l) => l.includes('mob:')).join('\n') } }
const write = (file, text) => fs.writeFileSync(path.join(dir, file), text)

fs.rmSync(dir, { recursive: true, force: true })
execFileSync('git', ['clone', '-q', '-o', 'mob', path.join(TARGET, '.mob/gate.git'), dir])

fs.copyFileSync(path.join(TARGET, 'AGENTS.md'), path.join(dir, 'AGENTS.md'))
git('commit', '-qam', 'AGENTS.md: how to land changes through Mob')
let r = push()
console.log(`AGENTS.md: ${r.ok ? 'landed' : 'REFUSED'}\n${r.out}\n`)
if (!r.ok) process.exit(1)

write('rust/src/lib.rs', fs.readFileSync(path.join(dir, 'rust/src/lib.rs'), 'utf8') + '\nfn not_rust( {}\n')
git('commit', '-qam', 'A push that does not compile')
r = push()
console.log(`broken Rust: ${r.ok ? 'LANDED (wrong)' : 'refused'}\n${r.out}\n`)
if (r.ok || !r.out.includes('build-failed')) process.exit(1)
git('reset', '-q', '--hard', 'mob/main')

write('rust/src/ascii.rs', `// chardet/pipeline/ascii.py: is the data printable ASCII plus tab, LF and CR,
// allowing up to 5% NUL bytes (null-separated output such as find -print0)?
// Returns the confidence: 1.0, 0.99 when NULs were allowed, or None.

/// Maximum fraction of NUL bytes for data still to count as ASCII.
const MAX_NULL_FRACTION: f64 = 0.05;

fn allowed(b: u8) -> bool {
    b == 0x09 || b == 0x0A || b == 0x0D || (0x20..0x7F).contains(&b)
}

pub fn detect_ascii(data: &[u8]) -> Option<f64> {
    if data.is_empty() || !data.is_ascii() {
        return None;
    }
    let disallowed = data.iter().filter(|&&b| !allowed(b)).count();
    if disallowed == 0 {
        return Some(1.0);
    }
    let nulls = data.iter().filter(|&&b| b == 0).count();
    if disallowed != nulls {
        return None;
    }
    // Python: null_count / len(data) <= 0.05, both as doubles.
    if nulls as f64 / data.len() as f64 <= MAX_NULL_FRACTION { Some(0.99) } else { None }
}
`)
write('rust/src/lib.rs', `// The Rust port of chardet 7.7.0. Python's chardet package (../chardet) calls
// into this module as \`chardet._rs\`. Port one piece at a time: move a Python
// function's logic here, expose it below, and make the Python call it. Keep
// the logic in plain Rust (no pyo3 types) so it can become a Rust crate of its
// own; the #[pyfunction] wrappers only convert arguments and results.
use pyo3::prelude::*;

mod ascii;

/// chardet.pipeline.ascii.detect_ascii: the confidence, or None.
#[pyfunction]
fn detect_ascii(data: &[u8]) -> Option<f64> {
    ascii::detect_ascii(data)
}

#[pymodule]
fn _rs(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(detect_ascii, m)?)?;
    Ok(())
}
`)
write('chardet/pipeline/ascii.py', `"""Stage 1c: Pure ASCII detection (with null-separator tolerance).

Ported to Rust: rust/src/ascii.rs.
"""

from chardet import _rs
from chardet.pipeline import DetectionResult


def detect_ascii(data: bytes) -> DetectionResult | None:
    r"""Return an ASCII result if all bytes are printable ASCII plus common whitespace.

    Tolerates sparse null bytes (\`\`\\x00\`\`) up to 5% of the data, returning
    confidence 0.99 instead of 1.0 to distinguish from pure ASCII.

    :param data: The raw byte data to examine.
    :returns: A :class:\`DetectionResult\` for ASCII, or \`\`None\`\`.
    """
    confidence = _rs.detect_ascii(data)
    if confidence is None:
        return None
    return DetectionResult(encoding="ascii", confidence=confidence, language=None)
`)
git('add', '-A')
git('commit', '-qm', 'Port the pure-ASCII check (pipeline/ascii.py) to Rust')
r = push()
console.log(`ASCII check in Rust: ${r.ok ? 'landed' : 'REFUSED'}\n${r.out}`)
process.exit(r.ok ? 0 : 1)
