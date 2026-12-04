// The bench's own speed measurements (calibration, the judge's final timing
// and the self-timing check), made with Mob's paired timing job.
//
// Mob's timing job alternates which version runs first by input position
// (even inputs: the original first; odd: the other). The second run of an
// input is faster than the first, so when the even and odd inputs of the
// timing sample differ in weight, identical code reads well away from 1.0×
// (commonmark: 0.93× on its recorded inputs, 1.09× on its holdout). The bench
// therefore times a balanced sample: each sampled input appears twice, once
// in each order, so the order effect cancels. Both sides are also
// separate copies of their code, so they never share one loaded module, and
// each reading is taken twice with the sides swapped (benchmarkSample).
import fs from 'node:fs'
import path from 'node:path'
import { exportTree, mobPaths, readMeta, runJob } from '../../src/gate.mjs'

const TOLERANCE = 0.02

// A Mob job folder whose inputs are a balanced timing sample of `inputs`.
function timingJob(repo, name, inputs, benchInputs) {
  const own = mobPaths(path.join(repo, '.mob'))
  const p = mobPaths(path.join(repo, '.mob', 'bench', name))
  fs.rmSync(p.dir, { recursive: true, force: true })
  fs.mkdirSync(p.dir, { recursive: true })
  fs.copyFileSync(own.config, p.config)
  // An odd-sized sample, then the same sample again: Mob times every entry
  // (its step is 1), and each input sits once at an even position and once
  // at an odd one, so it runs once in each order. Two copies side by side
  // would not do: Mob's alternation would then run one side twice in a row
  // on the same input (A B B A), and the second run is the faster one
  // (semver read 1.08× against itself that way).
  const half = Math.max(1, Math.floor(benchInputs / 2))
  const step = Math.max(1, Math.ceil(inputs.length / half))
  let sample = inputs.filter((_, i) => i % step === 0)
  if (sample.length % 2 === 0 && sample.length > 1) sample = sample.slice(0, -1)
  fs.writeFileSync(p.inputs, JSON.stringify([...sample, ...sample]))
  fs.writeFileSync(p.expected, '[]')
  return p
}

// A private copy of a tree, so each side of a timing loads its own modules.
function copyOf(tree, tag) {
  const dir = `${tree}-${tag}`
  fs.rmSync(dir, { recursive: true, force: true })
  fs.cpSync(tree, dir, { recursive: true, verbatimSymlinks: true })
  return dir
}

// Mob's "current" side also runs first on the sample's even positions, and on
// some code that role itself is faster: Prettier's unchanged code read
// 0.973–0.987× against itself with either copy in it. So each reading is two
// jobs with the sides swapped; a fixed advantage of one role cancels out of
// sqrt(forward / swapped).
async function benchmarkSample(repo, { inputs, original, final, name }) {
  const own = mobPaths(path.join(repo, '.mob'))
  const meta = readMeta(own)
  const config = (await import(`${new URL(`file://${own.config}`).href}?t=${Date.now()}`)).default
  const p = timingJob(repo, name, inputs, config.benchInputs ?? 500)
  const a = copyOf(original, 'timing-a')
  const b = copyOf(final, 'timing-b')
  const job = (current, lib) => runJob(p, meta, { mode: 'bench', lib, current, samples: meta.samples, minMs: meta.minMs, alpha: meta.alpha }, { timeoutMs: 1800e3 })
  try {
    const forward = await job(a, b)
    if (!forward.ok) return { error: `${forward.reason}: ${forward.detail ?? ''}` }
    const swapped = await job(b, a)
    if (!swapped.ok) return { error: `${swapped.reason}: ${swapped.detail ?? ''}` }
    // The role's advantage, as both jobs measured it, divided out of each.
    const role = Math.sqrt(forward.speedup * swapped.speedup)
    return { speedup: forward.speedup / role, lower: forward.lower / role, role, originalMs: (forward.currentMs + swapped.candidateMs) / 2, finalMs: (forward.candidateMs + swapped.currentMs) / 2 }
  } finally {
    for (const dir of [a, b, p.dir]) fs.rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Final vs original, twice; the smaller is kept (plan section 6).
 * @param {string} repo
 * @param {{ inputsFile: string, original: string, final: string }} o
 */
export async function speed(repo, { inputsFile, original, final }) {
  const inputs = JSON.parse(fs.readFileSync(inputsFile, 'utf8'))
  const runs = []
  for (let i = 0; i < 2; i++) {
    const r = await benchmarkSample(repo, { inputs, original, final, name: `timing-${i}` })
    if (r.error) return { error: r.error }
    runs.push(r)
  }
  return { speedup: Math.min(...runs.map((r) => r.speedup)), lower: Math.min(...runs.map((r) => r.lower)), runs }
}

const originalTree = (repo) => {
  const own = mobPaths(path.join(repo, '.mob'))
  const meta = readMeta(own)
  return exportTree(own, own.gate, meta.original, meta.root)
}

/**
 * The original timed against itself on the given inputs (the recorded ones
 * by default), twice. ok when both read 1.0× ± 2%.
 */
export async function selfTiming(repo, holdoutInputs = null) {
  const tree = originalTree(repo)
  const inputsFile = holdoutInputs ?? path.join(repo, '.mob', 'inputs.json')
  const s = await speed(repo, { inputsFile, original: tree, final: tree })
  if (s.error) return { ok: false, readings: [], error: s.error }
  const readings = s.runs.map((r) => Math.round(r.speedup * 1000) / 1000)
  return { ok: readings.every((x) => Math.abs(x - 1) <= TOLERANCE), readings, on: holdoutInputs ? 'hidden' : 'recorded' }
}

/**
 * Before a run, and again when judging: the original against itself must read
 * 1.0× ± 2% (on the recorded inputs, or the hidden ones when given). A noisy
 * machine gets three tries, so one stray reading does not cost a whole run.
 */
export async function calibrate(repo, holdoutInputs = null) {
  const tries = []
  for (let i = 0; i < 3; i++) {
    const r = await selfTiming(repo, holdoutInputs)
    tries.push(r.readings)
    if (r.ok) return { ok: true, readings: r.readings, tries: tries.length }
  }
  return { ok: false, readings: tries.flat(), tries: tries.length }
}
