// Runs one gate job in a child process under Node's permission model: it may
// read only the files the job names, and may not write, spawn processes or use
// the network. Candidate code is untrusted and may hang or crash, so the parent
// enforces a timeout. Usage: node worker.mjs <job.json>; prints one JSON line.
//   record: run every recorded input through a tree and write the outputs
//   check:  run every input through a candidate tree and compare with the record
//   bench:  paired timing of the candidate tree against the current main tree
import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'

process.emitWarning = () => {}
const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const config = (await import(pathToFileURL(job.config).href)).default
const inputs = JSON.parse(fs.readFileSync(job.inputs, 'utf8'))
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
const clip = (s, n = 600) => (s.length > n ? s.slice(0, n) + `… (${s.length} chars)` : s)

async function load(dir) {
  return import(pathToFileURL(path.join(dir, config.entry)).href)
}

// One output per input. Strings are kept as they are; anything else is stored
// as JSON. An exception is an output too, so a change cannot turn a throw into
// a value (or the reverse) without being refused.
async function outputOf(lib, input) {
  try {
    const value = await config.run(lib, input)
    return typeof value === 'string' ? value : JSON.stringify(value) ?? 'undefined'
  } catch (error) {
    return `THROWS: ${String(error?.message ?? error).slice(0, 200)}`
  }
}

async function record() {
  const lib = await load(job.lib)
  const out = []
  for (const input of inputs) out.push(await outputOf(lib, input))
  fs.writeFileSync(job.out, JSON.stringify(out))
  return { ok: true, inputs: inputs.length, throws: out.filter((s) => s.startsWith('THROWS: ')).length }
}

async function check() {
  let lib
  try { lib = await load(job.lib) } catch (error) { return { ok: false, reason: 'does-not-load', detail: String(error?.message ?? error).slice(0, 300) } }
  const expected = JSON.parse(fs.readFileSync(job.expected, 'utf8'))
  let differing = 0
  let first = null
  // Forward, then backward, so state carried from one input to the next is caught.
  for (const pass of ['forward', 'backward']) {
    const order = inputs.map((_, i) => (pass === 'forward' ? i : inputs.length - 1 - i))
    for (const i of order) {
      const got = await outputOf(lib, inputs[i])
      if (got !== expected[i]) {
        differing += 1
        if (!first) first = { input: i, pass, given: clip(JSON.stringify(inputs[i])), expected: clip(expected[i]), got: clip(got) }
      }
    }
    if (differing) break
  }
  return differing ? { ok: false, reason: 'changed-output', detail: `${differing} recorded output(s) differ`, first } : { ok: true, checked: inputs.length * 2 }
}

// The timing workload: every k-th input, so one pass stays short.
function workload() {
  const step = Math.max(1, Math.ceil(inputs.length / (config.benchInputs ?? 500)))
  return inputs.filter((_, i) => i % step === 0)
}

// One paired sample runs both trees on every input of the workload,
// alternating which goes first, so GC and machine noise land on both sides.
async function pairedPass(a, b, work) {
  let ta = 0
  let tb = 0
  for (let i = 0; i < work.length; i++) {
    const [first, second] = i % 2 === 0 ? [a, b] : [b, a]
    const t0 = performance.now()
    await outputOf(first, work[i])
    const t1 = performance.now()
    await outputOf(second, work[i])
    const t2 = performance.now()
    if (first === a) { ta += t1 - t0; tb += t2 - t1 } else { tb += t1 - t0; ta += t2 - t1 }
  }
  return [ta, tb]
}

// Largest 0-based k with P(Binomial(n, 1/2) <= k) <= alpha: the k-th smallest
// paired ratio is a one-sided (1 - alpha) lower bound on the median ratio.
function signRank(n, alpha) {
  let k = 0
  let cdf = 0
  let term = 0.5 ** n
  for (let j = 0; j < n; j++) {
    cdf += term
    if (cdf > alpha) break
    k = j
    term = (term * (n - j)) / (j + 1)
  }
  return k
}

async function bench() {
  let candidate
  try { candidate = await load(job.lib) } catch (error) { return { ok: false, reason: 'does-not-load', detail: String(error?.message ?? error).slice(0, 300) } }
  const current = await load(job.current)
  const work = workload()
  for (let w = 0; w < 3; w++) await pairedPass(current, candidate, work)
  const cur = []
  const cand = []
  const n = job.samples
  for (let i = 0; i < n; i++) {
    globalThis.gc?.()
    let ta = 0
    let tb = 0
    while (ta < job.minMs) { const [x, y] = await pairedPass(current, candidate, work); ta += x; tb += y }
    cur.push(ta)
    cand.push(tb)
  }
  const ratios = cur.map((ms, i) => ms / cand[i]).sort((x, y) => x - y)
  return { ok: true, samples: n, currentMs: median(cur), candidateMs: median(cand), speedup: median(ratios), lower: ratios[signRank(n, job.alpha)] }
}

const modes = { record, check, bench }
process.stdout.write(JSON.stringify(await modes[job.mode]()) + '\n')
