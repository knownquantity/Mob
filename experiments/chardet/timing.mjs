// The speed target for the port's later speed phase: chardet 7.7.0 as people
// install it (the compiled mypyc + Cython wheel), the pure-Python original the
// gate recorded, and a version of the port, each timed on the same inputs:
// the practice set the gate records, chardet's test files and the holdout.
// Times chardet.detect() alone and the gate's whole check (four calls), as
// the median of a few passes after a warm-up, one version at a time, each in
// Mob's sandbox seeing only its own folder.
// Usage: node experiments/chardet/timing.mjs [rev] [--repeats=3]
//   rev: a commit of the gate (default: its main). TIMING_CORES pins the
//   runs with taskset (for example 6,7). Writes data/timing-<commit>.json.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { buildTree, exportTree, git, mobPaths, readMeta } from '../../src/gate.mjs'
import { sandboxed, sandboxEnv, pythonPaths } from '../../src/sandbox.mjs'
import { DATA, DOWNLOAD, EXPERIMENT, HIDDEN, HOLDOUT, ORIGINAL, PINS, TARGET, WORK } from './paths.mjs'

const repeats = Number(process.argv.find((a) => a.startsWith('--repeats='))?.split('=')[1] ?? 3)
const rev = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'main'
const p = mobPaths(path.join(TARGET, '.mob'))
const meta = readMeta(p)
const SCRIPT = path.join(EXPERIMENT, 'timing.py')
const ENTRY = path.join(EXPERIMENT, 'template/mob_entry.py')

// A folder with one chardet package and the gate's check next to it.
function treeWith(name, chardetDir) {
  const dir = path.join(WORK, 'timing', name)
  if (!fs.existsSync(path.join(dir, 'chardet'))) {
    fs.mkdirSync(dir, { recursive: true })
    fs.cpSync(chardetDir, path.join(dir, 'chardet'), { recursive: true })
  }
  fs.copyFileSync(ENTRY, path.join(dir, 'mob_entry.py'))
  return dir
}

async function compiledTree() {
  const dir = path.join(WORK, 'compiled')
  if (!fs.existsSync(dir)) {
    const res = await fetch(PINS.compiledWheel.url)
    if (!res.ok) throw new Error(`download failed: ${res.status} ${PINS.compiledWheel.url}`)
    const buf = Buffer.from(await res.arrayBuffer())
    const sha = createHash('sha256').update(buf).digest('hex')
    if (sha !== PINS.compiledWheel.sha256) throw new Error(`compiled wheel sha256 ${sha} is not the pinned ${PINS.compiledWheel.sha256}`)
    fs.writeFileSync(path.join(DOWNLOAD, 'compiled-wheel'), buf)
    execFileSync(meta.python, ['-I', '-m', 'zipfile', '-e', path.join(DOWNLOAD, 'compiled-wheel'), dir])
  }
  // mypyc puts its shared runtime next to the package, so the whole folder is the tree.
  fs.copyFileSync(ENTRY, path.join(dir, 'mob_entry.py'))
  return dir
}

function time(tree, inputs) {
  // Real paths: the sandbox shows the real folders, not links to them.
  tree = fs.realpathSync(tree)
  inputs = fs.realpathSync(inputs)
  const argv = [pythonPaths(meta.python).exe, '-I', '-B', SCRIPT, tree, inputs, String(repeats)]
  const pinned = process.env.TIMING_CORES ? ['taskset', '-c', process.env.TIMING_CORES, ...argv] : argv
  const [cmd, args] = sandboxed(pinned, { reads: [tree, inputs, SCRIPT], python: meta.python })
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: sandboxEnv(), maxBuffer: 1 << 26 })
  if (r.status !== 0) throw new Error(`timing ${tree} failed: ${r.stderr.slice(-600)}`)
  return JSON.parse(r.stdout.trim().split('\n').at(-1))
}

const sha = git(p.gate, ['rev-parse', `${rev}^{commit}`])
const port = exportTree(p, p.gate, sha, TARGET)
const built = await buildTree(meta, port)
if (!built.ok) throw new Error(`${sha.slice(0, 7)} does not build: ${built.detail}`)
const versions = { compiled: await compiledTree(), pure: treeWith('pure', path.join(ORIGINAL, 'chardet')), port }
const sets = { practice: p.inputs, hidden: path.join(HIDDEN, 'hidden.json'), holdout: path.join(HOLDOUT, 'holdout.json') }
const report = { port: sha, python: meta.python, repeats, cores: process.env.TIMING_CORES ?? null, at: new Date().toISOString(), sets: {} }
for (const [set, file] of Object.entries(sets)) {
  report.sets[set] = {}
  for (const [name, tree] of Object.entries(versions)) {
    const t = time(tree, file)
    report.sets[set][name] = t
    console.log(`${set.padEnd(8)} ${name.padEnd(8)} ${t.inputs} inputs  detect ${t.detectSeconds.toFixed(2)} s (${(t.inputs / t.detectSeconds).toFixed(0)}/s)  check ${t.checkSeconds.toFixed(2)} s  compiled modules: ${t.compiledModules.length}`)
  }
  const s = report.sets[set]
  console.log(`${set.padEnd(8)} pure is ${(s.pure.detectSeconds / s.compiled.detectSeconds).toFixed(2)}x slower than compiled; the port is ${(s.port.detectSeconds / s.compiled.detectSeconds).toFixed(2)}x`)
}
fs.mkdirSync(DATA, { recursive: true })
fs.writeFileSync(path.join(DATA, `timing-${sha.slice(0, 12)}.json`), JSON.stringify(report, null, 1) + '\n')
