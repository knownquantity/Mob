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
    // Recorded and checked in parts, since Mob writes one part's outputs as a
    // single JSON string, which has a size limit (commonmark's holdout is
    // over 140 million characters before rendering).
    const all = JSON.parse(fs.readFileSync(holdoutInputs, 'utf8'))
    const parts = [[]]
    let size = 0
    for (const input of all) {
      const n = JSON.stringify(input).length
      if (size + n > HOLDOUT_PART_CHARS && parts.at(-1).length) { parts.push([]); size = 0 }
      parts.at(-1).push(input)
      size += n
    }
    let differing = 0
    let failed = null
    for (const [i, part] of parts.entries()) {
      const file = path.join(repo, '.mob', 'bench', `holdout-part-${i}.json`)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify(part))
      const p = jobDir(repo, `holdout-${i}`, file)
      fs.rmSync(file)
      const rec = await runJob(p, meta, { mode: 'record', lib: originalTree, out: p.expected }, { timeoutMs: 1800e3 })
      if (!rec.ok) throw new Error(`recording the holdout (part ${i + 1} of ${parts.length}) on the original failed: ${rec.reason} ${rec.detail ?? ''}`)
      const check = await runJob(p, meta, { mode: 'check', lib: finalTree }, { timeoutMs: 1800e3 })
      if (!check.ok) { differing += Number(check.detail?.match(/^(\d+)/)?.[1] ?? NaN); failed ??= { reason: check.reason, first: check.first ?? null } }
      fs.rmSync(p.dir, { recursive: true, force: true })
    }
    result.holdout = { inputs: all.length, parts: parts.length, sha256: sha256(fs.readFileSync(holdoutInputs)), differences: differing, ok: !failed, ...(failed ?? {}) }
    if (meta.goal === 'faster') {
      // Timing samples the whole holdout (benchInputs of it) and writes no outputs.
      const p = jobDir(repo, 'holdout', holdoutInputs)
      result.holdout.speed = await speed(p, meta, originalTree, finalTree)
      fs.rmSync(p.dir, { recursive: true, force: true })
    }
  }
  result.trees = { original: originalTree, final: finalTree }
  return result
}

// Characters of input per holdout part.
const HOLDOUT_PART_CHARS = 20e6

const execGit = (gitDir, args) => execFileSync('git', ['--git-dir', gitDir, ...args], { encoding: 'utf8' }).trim()
