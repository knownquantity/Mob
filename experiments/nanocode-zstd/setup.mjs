// Prepares the work directory for the nanocode-zstd run:
//   - clones nanocode at the pinned commit (untrusted data: only read, never
//     run), takes its crates/core/zstd unchanged, its licenses, AGENTS.md
//     rules and TIGER_STYLE.md
//   - writes the target repo the swarm lands on: the crate at its nanocode
//     path, Mob's PyO3 wrapper, build.sh, mob_entry.py, mob/try.py, the
//     contract, and the corpus (corpus.py makes the data and the inputs)
//   - installs the pinned Python and Rust, vendors the only crate a build may
//     use (pyo3), builds the wrapper, and records the original's timings
// Usage: node experiments/nanocode-zstd/setup.mjs
// Then:  cd <target> && MOB_BENCH_CORES=14,15 node <mob>/bin/mob.mjs init
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { EXPERIMENT, NANOCODE, NANOCODE_PIN, PYTHON_PIN, RUST_PIN, TARGET, VENDOR, WORK } from './paths.mjs'

const run = (cmd, args, opts = {}) => (execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 1 << 28, ...opts }) ?? '').trim()
const step = (text) => console.log(`\n== ${text}`)
const copy = (from, to) => fs.cpSync(from, to, { recursive: true })
const CARGO_BIN = path.join(os.homedir(), '.cargo/bin')

if (fs.existsSync(TARGET)) { console.error(`${TARGET} exists; remove ${WORK} to start over`); process.exit(1) }
fs.mkdirSync(WORK, { recursive: true })

step(`nanocode ${NANOCODE_PIN.slice(0, 9)}`)
const clone = path.join(WORK, 'nanocode')
if (!fs.existsSync(clone)) {
  fs.mkdirSync(clone)
  run('git', ['-C', clone, 'init', '-q', '-b', 'main'])
  run('git', ['-C', clone, 'remote', 'add', 'origin', NANOCODE])
  run('git', ['-C', clone, 'fetch', '-q', '--depth', '1', 'origin', NANOCODE_PIN])
  run('git', ['-C', clone, 'checkout', '-q', 'FETCH_HEAD'])
}
const commit = run('git', ['-C', clone, 'rev-parse', 'HEAD'])
if (commit !== NANOCODE_PIN) throw new Error(`the clone is at ${commit}, not the pinned ${NANOCODE_PIN}`)
console.log(commit)

step('nc, the nanocode CLI')
const cargoEarly = path.join(os.homedir(), '.cargo/bin/cargo')
run(cargoEarly, ['build', '--release', '--locked', '-p', 'nanocode-cli', '--manifest-path', path.join(clone, 'Cargo.toml')], { stdio: ['ignore', 'ignore', 'inherit'] })
console.log(path.join(clone, 'target/release/nanocode'))

step('pinned Python and Rust')
run('uv', ['python', 'install', PYTHON_PIN, '--quiet'])
const python = run('uv', ['python', 'find', '--no-project', PYTHON_PIN])
run(path.join(CARGO_BIN, 'rustup'), ['toolchain', 'install', RUST_PIN, '--profile', 'minimal'])
run(path.join(CARGO_BIN, 'rustup'), ['target', 'add', '--toolchain', RUST_PIN, 'wasm32-unknown-unknown'])
// The real path, not a link: the sandbox binds only real paths, so a link
// outside the tree would not exist inside it.
const toolchain = fs.realpathSync(path.dirname(path.dirname(run(path.join(CARGO_BIN, 'rustup'), ['which', '--toolchain', RUST_PIN, 'cargo']))))
const cargo = path.join(toolchain, 'bin/cargo')
console.log(`python ${python}\nrust ${toolchain}`)

step('target repo')
fs.mkdirSync(path.join(TARGET, 'crates/core'), { recursive: true })
copy(path.join(clone, 'crates/core/zstd'), path.join(TARGET, 'crates/core/zstd'))
copy(path.join(EXPERIMENT, 'template'), TARGET)
for (const file of ['LICENSE-APACHE', 'LICENSE-MIT', 'TIGER_STYLE.md']) copy(path.join(clone, file), path.join(TARGET, file))
const config = fs.readFileSync(path.join(EXPERIMENT, 'template/mob.config.mjs'), 'utf8')
  .replaceAll('{{python}}', python).replaceAll('{{toolchain}}', toolchain).replaceAll('{{vendor}}', VENDOR)
fs.writeFileSync(path.join(TARGET, 'mob.config.mjs'), config)
fs.mkdirSync(path.join(TARGET, '.cargo'), { recursive: true })
fs.writeFileSync(path.join(TARGET, '.cargo/config.toml'), fs.readFileSync(path.join(EXPERIMENT, 'cargo-config.toml'), 'utf8').replaceAll('{{vendor}}', VENDOR))
console.log(`crate: ${run('git', ['-C', clone, 'rev-parse', 'HEAD:crates/core/zstd'])}`)

step('Cargo.lock and the vendored crate')
const env = { ...process.env, PATH: `${toolchain}/bin:${CARGO_BIN}:${process.env.PATH}` }
run(cargo, ['generate-lockfile', '--manifest-path', path.join(TARGET, 'Cargo.toml')], { cwd: TARGET, env })
fs.rmSync(VENDOR, { recursive: true, force: true })
run(cargo, ['vendor', '--locked', '--manifest-path', path.join(TARGET, 'Cargo.toml'), VENDOR], { cwd: TARGET, env, stdio: ['ignore', 'ignore', 'inherit'] })
console.log(`vendored: ${fs.readdirSync(VENDOR).join(', ')}`)

step('build')
// The wrapper includes the dictionaries, so they exist before the first build;
// corpus.py writes them again with the same bytes.
fs.mkdirSync(path.join(TARGET, 'corpus'), { recursive: true })
for (const name of ['session.dict', 'session2.dict']) copy(path.join(clone, 'crates/integrations/store-jsonl/src', name), path.join(TARGET, 'corpus', name))
run('sh', ['build.sh'], { cwd: TARGET, env: { ...env, PATH: `${toolchain}/bin:/usr/bin:/bin`, NZSTD_VENDOR: VENDOR, PYO3_PYTHON: python } })

step('corpus')
const rustLib = fs.readdirSync(path.join(toolchain, 'lib')).find((f) => f.startsWith('librustc_driver') && f.endsWith('.so'))
run(python, ['-I', path.join(EXPERIMENT, 'corpus.py'), TARGET, clone, path.join(toolchain, 'lib', rustLib)], { stdio: 'inherit' })

step('the Mob section of AGENTS.md')
// `mob init` would add this section after recording and ask for it to land;
// writing it here instead puts it in the commit the gate records from.
const section = fs.readFileSync(path.join(EXPERIMENT, '../../src/agents-section.md'), 'utf8').replace('{{goal}}', ' and the code gets measurably faster')
fs.appendFileSync(path.join(TARGET, 'AGENTS.md'), '\n' + section)

step('expected answers')
run(python, ['-I', '-c', `
import json, sys
sys.path.insert(0, ${JSON.stringify(TARGET)})
import mob_entry
inputs = json.load(open(${JSON.stringify(path.join(TARGET, 'corpus/inputs.json'))}))
out = [mob_entry.check(*entry) for entry in inputs]
json.dump(out, open(${JSON.stringify(path.join(TARGET, 'corpus/expected.json'))}, 'w'), separators=(',', ':'))
print(len(out), 'answers,', sum(1 for x in out if x.startswith('error ')), 'errors')
`])

step('commit')
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'mob-setup', GIT_AUTHOR_EMAIL: 'setup@mob.local', GIT_COMMITTER_NAME: 'mob-setup', GIT_COMMITTER_EMAIL: 'setup@mob.local' }
run('git', ['init', '-q', '-b', 'main'], { cwd: TARGET })
run('git', ['add', '-A'], { cwd: TARGET })
run('git', ['commit', '-qm', `nanocode-zstd ${NANOCODE_PIN.slice(0, 9)} with Mob's gate around it`], { cwd: TARGET, env: gitEnv })
console.log(run('git', ['-C', TARGET, 'log', '--oneline']))
console.log(`\nnext: cd ${TARGET} && MOB_BENCH_CORES=14,15 node ${path.resolve(EXPERIMENT, '../../bin/mob.mjs')} init`)
