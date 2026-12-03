// Prepares a fresh semver 7.8.6 workspace for one MobBench run:
//   <work>/repo     the library with its official tests removed, the contract
//                   committed, and Mob's gate turned on (mob init)
//   <work>/hidden   the official tests, never inside the repo or the gate
// The official tests' runner (tap 16) is installed once in the cache.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { CACHE, fetchPinned, git, mob, readJson, sha256 } from '../../runner/util.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const task = readJson(path.join(HERE, 'task.json'))

export async function prepare(work, { bugs = 0, env = {} } = {}) {
  const tarball = await fetchPinned(task.library.source, task.library.sha256)
  fs.rmSync(work, { recursive: true, force: true })
  const unpacked = path.join(work, 'unpacked')
  fs.mkdirSync(unpacked, { recursive: true })
  execFileSync('tar', ['-xzf', tarball, '-C', unpacked, '--strip-components=1'])
  const repo = path.join(work, 'repo')
  const hidden = path.join(work, 'hidden')
  fs.mkdirSync(hidden)
  for (const dir of ['test', 'tap-snapshots']) fs.renameSync(path.join(unpacked, dir), path.join(hidden, dir))
  fs.copyFileSync(path.join(unpacked, 'package.json'), path.join(hidden, 'package.json'))
  fs.renameSync(unpacked, repo)
  // semver's .gitignore hides every root file it does not list.
  fs.appendFileSync(path.join(repo, '.gitignore'), '\n# Mob\n!/mob.config.mjs\n!/mob.inputs.json\n!/AGENTS.md\n')
  for (const file of ['mob.config.mjs', 'mob.inputs.json']) fs.copyFileSync(path.join(HERE, file), path.join(repo, file))
  git(repo, ['init', '-q', '-b', 'main'])
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-q', '-m', 'semver 7.8.6 (official tests removed)'], { env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-03T00:00:00Z', GIT_COMMITTER_DATE: '2026-12-03T00:00:00Z' } })
  const initOutput = mob(repo, ['init', `--bugs=${bugs}`], env)
  // A task never changes from run to run: the recorded inputs and outputs
  // must match the fingerprints in task.json.
  const got = { inputs: sha256(fs.readFileSync(path.join(repo, '.mob', 'inputs.json'))), recorded: sha256(fs.readFileSync(path.join(repo, '.mob', 'expected.json'))) }
  if (got.inputs !== task.inputs.fingerprint || got.recorded !== task.recorded.fingerprint) throw new Error(`semver's recording does not match task.json (inputs ${got.inputs}, outputs ${got.recorded}); the task changed`)
  // The self-test (bugs > 0) is for checking the key; a run skips it, since
  // its result is in task.json.
  // The Mob section in AGENTS.md is for agents with a shell; the bench's
  // model sees its own prompt instead, so the section stays uncommitted.
  return { repo, hidden, initOutput }
}

// The official tests on one tree: { passed, failed, total, ok }.
export function officialTests(tree, hidden) {
  const judge = path.join(CACHE, 'semver-judge')
  if (!fs.existsSync(path.join(judge, 'node_modules', '.bin', 'tap'))) {
    fs.mkdirSync(judge, { recursive: true })
    fs.copyFileSync(path.join(hidden, 'package.json'), path.join(judge, 'package.json'))
    execFileSync('npm', ['install', '-q', '--no-audit', '--no-fund', '--ignore-scripts', 'tap@16'], { cwd: judge, stdio: 'ignore' })
  }
  // Not under the tree's folder: tap skips test files below a dot folder (.mob).
  const dir = path.join(path.dirname(hidden), `official-${path.basename(tree)}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.cpSync(tree, dir, { recursive: true, filter: (src) => !path.relative(tree, src).startsWith('.mob') })
  for (const sub of ['test', 'tap-snapshots']) fs.cpSync(path.join(hidden, sub), path.join(dir, sub), { recursive: true })
  fs.copyFileSync(path.join(hidden, 'package.json'), path.join(dir, 'package.json'))
  fs.rmSync(path.join(dir, 'node_modules'), { recursive: true, force: true })
  fs.symlinkSync(path.join(judge, 'node_modules'), path.join(dir, 'node_modules'))
  let out = ''
  try {
    out = execFileSync(path.join(dir, 'node_modules', '.bin', 'tap'), ['--no-coverage', '--reporter=json', '-j4', 'test'], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 1200e3, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch (error) { out = String(error.stdout ?? '') }
  fs.rmSync(dir, { recursive: true, force: true })
  // tap's json reporter: { stats: { tests, passes, failures, pending }, failures: [...] }.
  let report = null
  try { report = JSON.parse(out.slice(out.indexOf('{'))) } catch {}
  if (!report?.stats?.tests) return { ok: false, passed: 0, failed: null, error: 'the official tests did not run', tail: out.slice(-500) }
  const { passes, failures, pending } = report.stats
  return { ok: failures === 0, passed: passes, failed: failures, skipped: pending, failing: report.failures.map((f) => f.fullTitle).slice(0, 20) }
}
