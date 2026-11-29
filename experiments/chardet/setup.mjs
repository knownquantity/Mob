// Prepares the work directory for the chardet-to-Rust run:
//   - downloads chardet 7.7.0's pure-Python wheel, chardet's test files
//     (chardet/test-data at the 7.7.0 tag), the UDHR in XML and CPython's CJK
//     codec test texts, each sha256-checked, and the 145 pinned Wikipedia
//     revisions in wikipedia-pins.json, each checked against its sha256
//     (untrusted data: only extracted and read, never run, except chardet
//     itself, which corpus.py imports for its encoding list)
//   - installs the pinned Python (uv) and Rust (rustup), and vendors the
//     crates in template/rust/Cargo.lock, so builds in the sandbox need no
//     network
//   - writes the three input sets: practice (corpus.json in the target, the
//     swarm sees it), hidden (chardet's test files) and holdout (Wikipedia +
//     CJK), the last two where no gate job can read them
//   - makes the private `target` repo the swarm lands on: chardet/ from the
//     wheel, an empty Rust crate, build.sh, mob_entry.py, mob.config.mjs and
//     the porting guide, as one commit on main
// Usage: node experiments/chardet/setup.mjs   (work dir: PUSHMAIN_DIR or
// experiments/.work/chardet). Then mob init in the target; see README.md.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { DOWNLOAD, EXPERIMENT, HIDDEN, HOLDOUT, ORIGINAL, PINS, TARGET, VENDOR, VERSION, WORK } from './paths.mjs'

const run = (cmd, args, opts = {}) => (execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 1 << 28, ...opts }) ?? '').trim()
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const UA = { 'user-agent': 'MobChardetSetup/1.0 (https://github.com/knownquantity/Mob)' }
async function get(url, expected) {
  const res = await fetch(url, { headers: UA })
  if (!res.ok) throw new Error(`download failed: ${res.status} ${url}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (expected && sha256(buf) !== expected) throw new Error(`sha256 of ${url} is ${sha256(buf)}, not the pinned ${expected}`)
  return buf
}
const untar = (file, dest) => { fs.mkdirSync(dest, { recursive: true }); run('tar', ['-xzf', file, '-C', dest, '--strip-components=1', '--no-same-owner', '--no-same-permissions']) }

if (fs.existsSync(TARGET)) { console.error(`${TARGET} already exists; remove ${WORK} to start over`); process.exit(1) }
fs.mkdirSync(DOWNLOAD, { recursive: true })

// 1. Downloads.
for (const [name, pin] of Object.entries({ wheel: PINS.wheel, 'test-data': PINS.testData, udhr: PINS.udhr })) {
  fs.writeFileSync(path.join(DOWNLOAD, name), await get(pin.url, pin.sha256))
  console.log(`downloaded ${pin.url} (sha256 ok)`)
}
const cjkDir = path.join(HOLDOUT, 'cjkencodings')
fs.mkdirSync(cjkDir, { recursive: true })
const cjkHash = createHash('sha256')
for (const name of [...PINS.cjk.files].sort()) {
  const buf = await get(PINS.cjk.base + name)
  fs.writeFileSync(path.join(cjkDir, name), buf)
  cjkHash.update(`${name}\0${sha256(buf)}\n`)
}
if (cjkHash.digest('hex') !== PINS.cjk.sha256) throw new Error('CPython cjkencodings files differ from the pinned ones')
console.log(`downloaded ${PINS.cjk.files.length} CPython cjkencodings files (sha256 ok)`)
const pins = JSON.parse(fs.readFileSync(path.join(EXPERIMENT, 'wikipedia-pins.json'), 'utf8'))
fs.mkdirSync(path.join(HOLDOUT, 'wikipedia'), { recursive: true })
for (const pin of pins) {
  const buf = await get(`https://${pin.lang}.wikipedia.org/w/index.php?oldid=${pin.revid}&action=raw`, pin.sha256)
  fs.writeFileSync(path.join(HOLDOUT, 'wikipedia', `${pin.lang}-${pin.revid}.txt`), buf)
}
fs.writeFileSync(path.join(HOLDOUT, 'wikipedia.json'), JSON.stringify(pins))
console.log(`downloaded ${pins.length} Wikipedia revisions (sha256 ok)`)

// 2. Pinned Python and Rust, and the vendored crates.
run('uv', ['python', 'install', PINS.python], { stdio: 'inherit' })
const python = run('uv', ['python', 'find', '--no-project', PINS.python])
run(python, ['-I', '-m', 'zipfile', '-e', path.join(DOWNLOAD, 'wheel'), ORIGINAL])
untar(path.join(DOWNLOAD, 'udhr'), path.join(WORK, 'udhr'))
untar(path.join(DOWNLOAD, 'test-data'), path.join(HIDDEN, 'test-data'))
run('rustup', ['toolchain', 'install', PINS.rust, '--profile', 'minimal'], { stdio: 'inherit' })
const toolchain = path.dirname(path.dirname(run('rustup', ['which', '--toolchain', PINS.rust, 'cargo'])))
const crate = path.join(DOWNLOAD, 'crate')
fs.cpSync(path.join(EXPERIMENT, 'template/rust'), crate, { recursive: true })
run(path.join(toolchain, 'bin/cargo'), ['vendor', '--locked', '--quiet', '--manifest-path', path.join(crate, 'Cargo.toml'), VENDOR], { env: { ...process.env, PATH: `${toolchain}/bin:${process.env.PATH}` } })
console.log(`python ${python}\nrust ${toolchain}\nvendored crates: ${fs.readdirSync(VENDOR).join(', ')}`)

// 3. The input sets. Hidden: every test file, cut to its first 1,000,000
// bytes (16 of 3,138 are longer; chardet reads at most 200,000 by default).
const corpus = path.join(DOWNLOAD, 'corpus.json')
console.log('practice:', run(python, ['-I', path.join(EXPERIMENT, 'corpus.py'), 'practice', WORK, corpus]))
console.log('holdout:', run(python, ['-I', path.join(EXPERIMENT, 'corpus.py'), 'holdout', WORK, path.join(HOLDOUT, 'holdout.json')]))
const td = path.join(HIDDEN, 'test-data')
const hidden = { inputs: [], files: [] }
for (const dir of fs.readdirSync(td).sort()) {
  if (!fs.statSync(path.join(td, dir)).isDirectory() || !dir.includes('-') || dir === 'scripts') continue
  for (const name of fs.readdirSync(path.join(td, dir)).sort()) {
    const file = path.join(td, dir, name)
    if (!fs.statSync(file).isFile()) continue
    hidden.inputs.push(fs.readFileSync(file).subarray(0, 1_000_000).toString('latin1'))
    hidden.files.push(`${dir}/${name}`)
  }
}
fs.writeFileSync(path.join(HIDDEN, 'hidden.json'), JSON.stringify(hidden))
console.log(`hidden: ${hidden.files.length} test files`)

// 4. The target repo.
fs.mkdirSync(TARGET)
fs.cpSync(path.join(ORIGINAL, 'chardet'), path.join(TARGET, 'chardet'), { recursive: true })
for (const f of ['rust', 'build.sh', 'mob_entry.py', 'AGENTS.md', '.gitignore']) fs.cpSync(path.join(EXPERIMENT, 'template', f), path.join(TARGET, f), { recursive: true })
fs.copyFileSync(corpus, path.join(TARGET, 'corpus.json'))
fs.copyFileSync(path.join(ORIGINAL, `chardet-${VERSION}.dist-info/licenses/LICENSE`), path.join(TARGET, 'LICENSE'))
const config = fs.readFileSync(path.join(EXPERIMENT, 'template/mob.config.mjs'), 'utf8')
  .replace('{{python}}', python).replace(/\{\{toolchain\}\}/g, toolchain).replace(/\{\{vendor\}\}/g, VENDOR)
fs.writeFileSync(path.join(TARGET, 'mob.config.mjs'), config)
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'pushmain-setup', GIT_AUTHOR_EMAIL: 'setup@pushmain.local', GIT_COMMITTER_NAME: 'pushmain-setup', GIT_COMMITTER_EMAIL: 'setup@pushmain.local' }
run('git', ['init', '-q', '-b', 'main'], { cwd: TARGET })
run('git', ['add', '-A'], { cwd: TARGET })
run('git', ['commit', '-qm', `chardet ${VERSION} (pure Python) and an empty Rust crate to port it into`], { cwd: TARGET, env: gitEnv })
console.log(`target ready: ${TARGET}\nhidden tests: ${HIDDEN}\nholdout: ${HOLDOUT}\nnext: (cd ${TARGET} && node ${path.resolve(EXPERIMENT, '../../bin/mob.mjs')} init)`)
