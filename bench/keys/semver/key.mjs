// The hidden parts of the semver task.
//   makeHoldout: see holdout.mjs (5 secret seeds plus object-mutation sequences)
//   officialTests: semver's own tap suite on one tree.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { CACHE } from '../../runner/util.mjs'

export { makeHoldout } from './holdout.mjs'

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
  const failedIds = report.failures.map((f) => f.fullTitle)
  return { ok: failures === 0, passed: passes, failed: failures, skipped: pending, failing: failedIds.slice(0, 20), failedIds }
}
