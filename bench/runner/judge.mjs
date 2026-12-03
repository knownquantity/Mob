// The final checks of one task, after the model's time is up. Every job runs
// through Mob's own worker and OS sandbox (src/gate.mjs runJob), since the
// final code was written by the model.
//   holdout: the original's outputs on the hidden inputs, recorded now,
//            against the final code's (0 differences required)
//   speed:   the gate's paired timing of final vs original, twice, smaller
//            kept, on the hidden inputs and on the recorded ones
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { exportTree, mobPaths, readMeta, runJob } from '../../src/gate.mjs'
import { sha256 } from './util.mjs'

// A Mob job directory for a set of inputs: the repo's config snapshot, the
// inputs, and (after record) the original's outputs.
function jobDir(repo, name, inputsFile) {
  const p = mobPaths(path.join(repo, '.mob', 'bench', name))
  fs.rmSync(p.dir, { recursive: true, force: true })
  fs.mkdirSync(p.dir, { recursive: true })
  fs.copyFileSync(mobPaths(path.join(repo, '.mob')).config, p.config)
  fs.copyFileSync(inputsFile, p.inputs)
  fs.writeFileSync(p.expected, '[]')
  return p
}

async function speed(p, meta, original, final) {
  const runs = []
  for (let i = 0; i < 2; i++) {
    const t = await runJob(p, meta, { mode: 'bench', lib: final, current: original, samples: meta.samples, minMs: meta.minMs, alpha: meta.alpha }, { timeoutMs: 1800e3 })
    if (!t.ok) return { error: `${t.reason}: ${t.detail ?? ''}` }
    runs.push({ speedup: t.speedup, lower: t.lower, originalMs: t.currentMs, finalMs: t.candidateMs })
  }
  return { speedup: Math.min(...runs.map((r) => r.speedup)), lower: Math.min(...runs.map((r) => r.lower)), runs }
}

/**
 * @param {{ repo: string, holdoutInputs: string | null, finalSha?: string }} options
 * holdoutInputs null means a practice run: no hidden holdout on this machine.
 */
export async function judgeTask({ repo, holdoutInputs, finalSha }) {
  const own = mobPaths(path.join(repo, '.mob'))
  const meta = readMeta(own)
  const final = finalSha ?? execGit(own.gate, ['rev-parse', `refs/heads/${meta.branch}`])
  const originalTree = exportTree(own, own.gate, meta.original, meta.root)
  const finalTree = exportTree(own, own.gate, final, meta.root)
  const result = { original: meta.original, final, practice: !holdoutInputs }

  // Recorded inputs: the final code must still give every recorded output.
  const recorded = await runJob(own, meta, { mode: 'check', lib: finalTree }, { timeoutMs: 1800e3 })
  result.recorded = { inputs: meta.inputs, differences: recorded.ok ? 0 : null, ok: recorded.ok, ...(recorded.ok ? {} : { reason: recorded.reason, detail: recorded.detail }) }
  if (meta.goal === 'faster') result.recorded.speed = await speed(own, meta, originalTree, finalTree)

  if (holdoutInputs) {
    const p = jobDir(repo, 'holdout', holdoutInputs)
    const rec = await runJob(p, meta, { mode: 'record', lib: originalTree, out: p.expected }, { timeoutMs: 1800e3 })
    if (!rec.ok) throw new Error(`recording the holdout on the original failed: ${rec.reason} ${rec.detail ?? ''}`)
    const check = await runJob(p, meta, { mode: 'check', lib: finalTree }, { timeoutMs: 1800e3 })
    const differing = check.ok ? 0 : Number(check.detail?.match(/^(\d+)/)?.[1] ?? NaN)
    result.holdout = { inputs: rec.inputs, sha256: sha256(fs.readFileSync(holdoutInputs)), differences: differing, ok: check.ok, ...(check.ok ? {} : { reason: check.reason, first: check.first ?? null }) }
    if (meta.goal === 'faster') result.holdout.speed = await speed(p, meta, originalTree, finalTree)
    fs.rmSync(p.dir, { recursive: true, force: true })
  }
  result.trees = { original: originalTree, final: finalTree }
  return result
}

const execGit = (gitDir, args) => execFileSync('git', ['--git-dir', gitDir, ...args], { encoding: 'utf8' }).trim()
