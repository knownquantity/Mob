// Shared paths and pins for the nanocode-zstd experiment. The work directory
// holds the nanocode clone (untrusted data, pinned commit, only read), the
// pinned Python and Rust, the vendored crates, and the private target repo
// whose main the swarm lands on.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '../..')
export const EXPERIMENT = HERE
export const WORK = process.env.PUSHMAIN_DIR ?? path.join(ROOT, 'experiments/.work/nanocode-zstd')
export const TARGET = path.join(WORK, 'target') // the repo the swarm pushes to
export const VENDOR = path.join(WORK, 'vendor') // the only crate a build may use
export const DATA = path.join(WORK, 'data') // run state, events, judge results
export const AGENTS = path.join(WORK, 'agents') // one clone per agent

export const NANOCODE_PIN = 'e72586091a1607e35ef68793430327e3146711d5'
export const NANOCODE = 'https://github.com/nanocodexyz/nanocode'
export const PYTHON_PIN = '3.13.15'
export const RUST_PIN = '1.100.1'
export const MODEL = 'opencode-go/deepseek-v4.1-flash'
