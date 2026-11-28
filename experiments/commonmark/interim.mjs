// Interim sanity check (owner-requested mid-run): real-world holdout
// correctness only, original vs the current main, on non-timing cores. Never
// touches the hidden spec tests and feeds nothing back to the run. If there are
// mismatches, bisects over the landed commits on copies. Writes
// <WORK>/holdout/interim-<time>.json (outside data/, so gate jobs cannot read it).
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { holdoutCompare, HOLDOUT } from './holdout.mjs'
import { ORIGINAL, STATE, TARGET, WORK } from './paths.mjs'

const state = JSON.parse(fs.readFileSync(STATE, 'utf8'))
const head = execFileSync('git', ['-C', TARGET, 'rev-parse', 'main'], { encoding: 'utf8' }).trim()
const copies = path.join(WORK, 'interim-copies')
const extract = (sha) => {
  const dir = path.join(copies, sha.slice(0, 12))
  if (!fs.existsSync(path.join(dir, 'lib/index.js'))) { fs.mkdirSync(dir, { recursive: true }); execFileSync('sh', ['-c', `git -C "${TARGET}" archive ${sha} | tar -x -C "${dir}"`]) }
  return dir
}
// Landed commits are linear on main, in order.
const landed = state.landed
const started = new Date().toISOString()
const result = await holdoutCompare(ORIGINAL, extract(head))
const report = { type: 'interim holdout correctness check', at: started, main: head, landedAtCheck: state.landed.length, speedupAtCheck: state.landed.at(-1)?.speedup ?? 1, activeHours: Number((state.activeMs / 3600e3).toFixed(3)), ...result }
if (result.ok && result.mismatches > 0) {
  // Bisect: the first landed commit whose output differs from the original.
  let lo = 0
  let hi = landed.length - 1
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    const r = await holdoutCompare(ORIGINAL, extract(landed[mid].sha))
    console.log(`bisect #${landed[mid].n}: ${r.mismatches} mismatches`)
    if (r.mismatches > 0) hi = mid
    else lo = mid + 1
  }
  report.introducedBy = { n: landed[lo].n, sha: landed[lo].sha, summary: landed[lo].summary, agent: landed[lo].agent }
}
fs.writeFileSync(path.join(HOLDOUT, `interim-${started.replace(/[:.]/g, '-')}.json`), JSON.stringify(report, null, 1))
fs.rmSync(copies, { recursive: true, force: true })
console.log(JSON.stringify({ ...report, examples: report.examples?.slice(0, 3) }, null, 1).slice(0, 4000))
