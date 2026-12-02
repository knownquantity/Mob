// Runs one gate job in a child process, inside the OS sandbox (sandbox.mjs)
// and under Node's permission model: it may read only the files the job names,
// and may not write, spawn processes or use the network. Candidate code is
// untrusted and may hang or crash, so the parent enforces a timeout.
// Usage: node worker.mjs <job.json>; prints one JSON line.
//   record: run every recorded input through a tree and write the outputs
//   check:  run every input through a candidate tree and compare with the record
//   bench:  paired timing of the candidate tree against the current main tree
//   probe:  the self-test's check of one planted bug (see selftest.mjs)
//   cover:  run the inputs with coverage on, for the gate's check that changed code is run
// Python projects run in runner.py processes, one per version of the code;
// this worker sends them inputs and compares and times their answers.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { spawn } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'

process.emitWarning = () => {}
// If the gate stops (Ctrl-C, a killed hook), stop too instead of running on alone.
const parent = process.ppid
setInterval(() => { if (process.ppid !== parent) process.exit(1) }, 500).unref()
const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const config = (await import(pathToFileURL(job.config).href)).default
const inputs = JSON.parse(fs.readFileSync(job.inputs, 'utf8'))
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
// The message of anything thrown: an Error's message, or the value itself as text.
const errorText = (error) => String(error?.message ?? error)
const clip = (s, n = 600) => (s.length > n ? s.slice(0, n) + `… (${s.length} chars)` : s)

const PYTHON = config.language === 'python'
const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'runner.py')
const runners = []

// Each version of the code runs from its own folder. Outputs that mention it,
// such as error messages with file paths, show <tree> instead, so the folder
// name is never a difference.
const dirs = new Map()

/**
 * Loads the code in tree `dir`: its entry module, or for Python a runner process.
 * @param {string} dir
 * @param {{ coverage?: string, targets?: Record<string, number[]> }} [options] where coverage is written, and the changed lines to watch for
 */
async function load(dir, { coverage, targets } = {}) {
  if (PYTHON) return pythonRunner(dir, coverage, targets)
  const lib = await import(pathToFileURL(path.join(dir, config.entry)).href)
  dirs.set(lib, [dir, pathToFileURL(dir).href])
  return lib
}

const hideTree = (text, lib) => (dirs.get(lib) ?? []).reduce((s, d) => s.replaceAll(d, '<tree>'), text)

// A Python process for one tree. Calls go one at a time; if the process dies
// (a planted bug can kill it), that call's output says so and the next call
// starts a new one.
function pythonRunner(dir, coverage, targets) {
  const lib = { python: true, child: null, pending: null, exits: [] }
  const start = () => {
    // Each process writes its own coverage file; the self-test merges them.
    const file = coverage && path.join(coverage, `python-${process.pid}-${lib.exits.length}.json`)
    const args = ['-I', '-B', RUNNER, dir, config.entry, config.function, '--memory-mb', String(job.memoryMb ?? 4096), ...(file ? ['--coverage', file] : []), ...(file && targets ? ['--targets', JSON.stringify(targets)] : [])]
    const child = spawn(process.env.MOB_PYTHON ?? config.python ?? 'python3', args, { stdio: ['pipe', 'pipe', 'ignore'] })
    child.stdin.on('error', () => {})
    lib.exits.push(new Promise((resolve) => child.on('exit', resolve)))
    readline.createInterface({ input: child.stdout }).on('line', (line) => { if (lib.child !== child) return; const p = lib.pending; lib.pending = null; p?.(JSON.parse(line)) })
    child.on('exit', () => { if (lib.child !== child) return; lib.child = null; const p = lib.pending; lib.pending = null; p?.({ out: 'THROWS: the Python process exited', ns: 0 }) })
    lib.child = child
  }
  // With isolate, each input gets a new process, so no state carries over.
  lib.call = (input) => new Promise((resolve) => {
    if (!lib.child) start()
    const child = lib.child
    lib.pending = (answer) => { if (config.isolate) { lib.child = null; child.stdin.end() } resolve(answer) }
    child.stdin.write(JSON.stringify(input) + '\n')
  })
  lib.close = () => { lib.child?.stdin.end(); return Promise.all(lib.exits) }
  runners.push(lib)
  return lib
}

// One output per input. Strings are kept as they are; anything else is stored
// as JSON. An exception is an output too, so a change cannot turn a throw into
// a value (or the reverse) without being refused.
/** @returns {Promise<string>} */
async function outputOf(lib, input) {
  if (lib.python) return (await lib.call(input)).out
  try {
    const value = await config.run(lib, input)
    return hideTree(typeof value === 'string' ? value : JSON.stringify(value) ?? 'undefined', lib)
  } catch (error) {
    return `THROWS: ${hideTree(errorText(error), lib).slice(0, 200)}`
  }
}

async function record() {
  const lib = await load(job.lib)
  const out = []
  for (const input of inputs) out.push(await outputOf(lib, input))
  // Python line tracking can change what code does (pdfminer.six gives other
  // text for one PDF with it on), so coverage comes from a second run whose
  // outputs are not kept.
  if (PYTHON && job.coverage) {
    const traced = await load(job.lib, { coverage: job.coverage })
    for (const input of inputs) await outputOf(traced, input)
  }
  fs.writeFileSync(job.out, JSON.stringify(out))
  return { ok: true, inputs: inputs.length, throws: out.filter((s) => s.startsWith('THROWS: ')).length }
}

// Loads the candidate tree: { lib }, or { refused } when its code does not load.
async function loadCandidate() {
  try { return { lib: await load(job.lib) } } catch (error) { return { refused: { ok: false, reason: 'does-not-load', detail: errorText(error).slice(0, 300) } } }
}

async function check() {
  const { lib, refused } = await loadCandidate()
  if (refused) return refused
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
        if (job.stopAtFirst) break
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

// Milliseconds one call takes. A Python runner times the call itself, so the
// time to send inputs between processes is not counted.
async function timed(lib, input) {
  if (lib.python) return (await lib.call(input)).ns / 1e6
  const t0 = performance.now()
  await outputOf(lib, input)
  return performance.now() - t0
}

// One paired sample runs both trees on every input of the workload,
// alternating which goes first, so GC and machine noise land on both sides.
async function pairedPass(a, b, work) {
  let ta = 0
  let tb = 0
  for (let i = 0; i < work.length; i++) {
    const [first, second] = i % 2 === 0 ? [a, b] : [b, a]
    const x = await timed(first, work[i])
    const y = await timed(second, work[i])
    if (first === a) { ta += x; tb += y } else { tb += x; ta += y }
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
  const { lib: candidate, refused } = await loadCandidate()
  if (refused) return refused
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

// The self-test's search: the original tree and a tree with one planted bug
// give the same output on every recorded input. Change recorded inputs a
// little, again and again, until one makes the two disagree; then make that
// input as small as it can be while they still disagree.
const CHARS = ['-', '+', '0', '1', '9', ' ', '\n', '\t', '\\', "'", '"', ':', '#', ',', '.', '_', '/', '<', '>', '&', '*', '[', '{', 'é', '🙂', '\u0000', 'x', 'A']

function rng(seed) {
  let s = seed >>> 0 || 1
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

function collectStrings(value, out) {
  if (out.length >= 2000) return out
  if (typeof value === 'string') out.push(value)
  else if (value && typeof value === 'object') for (const v of Object.values(value)) collectStrings(v, out)
  return out
}

function* smaller(v) {
  if (typeof v === 'string') {
    for (let size = v.length >> 1; size >= 1; size >>= 1) for (let i = 0; i + size <= v.length; i += size) yield v.slice(0, i) + v.slice(i + size)
  } else if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) yield [...v.slice(0, i), ...v.slice(i + 1)]
    for (let i = 0; i < v.length; i++) for (const x of smaller(v[i])) { const a = [...v]; a[i] = x; yield a }
  } else if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) { const o = { ...v }; delete o[k]; yield o }
    for (const k of Object.keys(v)) for (const x of smaller(v[k])) yield { ...v, [k]: x }
  } else if (typeof v === 'number' && v !== 0 && Number.isFinite(v)) {
    yield 0
    if (Math.trunc(v / 2) !== v) yield Math.trunc(v / 2)
  }
}

// One planted bug, start to finish: the recorded inputs first (forward only,
// the inputs that caught other bugs first, stopping at the first difference),
// then inputs found for earlier bugs, then the search.
async function probe() {
  let bugged
  try { bugged = await load(job.lib) } catch { return { ok: true, caught: true } }
  if (job.check) {
    const expected = JSON.parse(fs.readFileSync(job.expected, 'utf8'))
    const first = new Set(job.order ?? [])
    for (const i of [...first, ...inputs.keys()].filter((i, k) => k < first.size || !first.has(i))) {
      if ((await outputOf(bugged, inputs[i])) !== expected[i]) return { ok: true, caught: true, input: i }
    }
  }
  if (!job.hunt) return { ok: true, caught: false }
  process.stdout.write('{"phase":"hunt"}\n')
  const original = await load(job.current)
  const started = performance.now()
  const differs = async (c) => {
    const a = await outputOf(original, c)
    const b = await outputOf(bugged, c)
    return a === b ? null : [a, b]
  }
  // The result for an input `c` on which the two trees give outputs `a` and `b`.
  const found = (c, [a, b]) => ({ ok: true, caught: false, found: true, input: c, expected: clip(a, 200), got: clip(b, 200) })
  for (const c of job.pool ?? []) {
    const d = await differs(c)
    if (d) return { ...found(c, d), tries: 0, ms: 0, pool: true }
  }
  const r = rng(job.seed)
  const pick = (xs) => xs[Math.floor(r() * xs.length)]
  const sized = inputs.map((v) => [JSON.stringify(v).length, v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v)
  const strings = collectStrings(inputs, [])
  const words = [...job.words, ...CHARS]
  const numbers = [0, 1, -1, ...job.words.map(Number).filter(Number.isFinite)]
  const kind = (c) => (/\d/.test(c) ? 0 : /\p{L}/u.test(c) ? 1 : /\s/.test(c) ? 2 : 3)
  const token = () => {
    if (r() < 0.5) return pick(words)
    const o = pick(strings) ?? ''
    const j = Math.floor(r() * o.length)
    return o.slice(j, j + 1 + Math.floor(r() * 8))
  }
  const mutateString = (s) => {
    let i = Math.floor(r() * (s.length + 1))
    // Half the time, a place where letters, digits, spaces or symbols meet.
    if (s.length > 1 && r() < 0.5) for (let t = 0; t < 8; t++) { const j = 1 + Math.floor(r() * (s.length - 1)); if (kind(s[j - 1]) !== kind(s[j])) { i = j; break } }
    const len = 1 + Math.floor(r() * 4)
    switch (Math.floor(r() * 7)) {
      case 0: case 1: return s.slice(0, i) + token() + s.slice(i)
      case 2: return s.slice(0, i) + s.slice(i + len)
      case 3: return s.slice(0, i) + token() + s.slice(i + len)
      case 4: return s.slice(0, i) + s.slice(i, i + len * 4) + s.slice(i)
      case 5: return s.slice(0, i)
      default: {
        const c = s[i]
        if (!c) return s + token()
        return s.slice(0, i) + (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()) + s.slice(i + 1)
      }
    }
  }
  const mutate = (v) => {
    if (typeof v === 'string') return mutateString(v)
    if (typeof v === 'number') return pick([-v, v + 1, v - 1, v * 2, Math.trunc(v / 2), v + 0.5, pick(numbers)])
    if (typeof v === 'boolean') return !v
    if (v === null) return pick([0, '', false, []])
    if (Array.isArray(v)) {
      const a = [...v]
      const i = Math.floor(r() * a.length)
      const op = a.length ? Math.floor(r() * 6) : 5
      if (op <= 1) a[i] = mutate(a[i])
      else if (op === 2) a.splice(i, 1)
      else if (op === 3) a.splice(i, 0, a[i])
      else if (op === 4) a.reverse()
      else a.push(a.length ? pick(a) : 0)
      return a
    }
    const keys = Object.keys(v)
    if (!keys.length) return v
    const o = { ...v }
    const k = pick(keys)
    if (r() < 0.8) o[k] = mutate(o[k]); else delete o[k]
    return o
  }
  const deadline = performance.now() + job.budgetMs
  let tries = 0
  while (performance.now() < deadline) {
    let c = sized[Math.floor(r() ** 2 * sized.length)]
    for (let k = 1 + Math.floor(r() * 3); k > 0; k--) c = mutate(c)
    try { c = JSON.parse(JSON.stringify(c) ?? 'null') } catch { continue }
    tries++
    if (!(await differs(c))) continue
    const stop = performance.now() + job.budgetMs / 2
    for (let improved = true; improved && performance.now() < stop;) {
      improved = false
      for (const x of smaller(c)) {
        if (performance.now() >= stop) break
        if (await differs(x)) { c = x; improved = true; break }
      }
    }
    return { ...found(c, await differs(c)), tries, ms: Math.round(performance.now() - started) }
  }
  return { ok: true, caught: false, found: false, tries }
}

// Runs the inputs with coverage on, for the gate's check that each changed
// line of code is run by some recorded input. Outputs are not kept. Python
// stops as soon as every changed line has run (job.targets), so only a change
// that some line of is never run needs every input; JavaScript coverage is
// only written at exit, so it runs them all.
async function cover() {
  const lib = await load(job.lib, { coverage: job.coverage, targets: job.targets })
  let ran = 0
  for (const input of inputs) {
    ran++
    if (!lib.python) { await outputOf(lib, input); continue }
    // With isolate, each input has its own process, so "done" covers one input only.
    if ((await lib.call(input)).done && !config.isolate) break
  }
  return { ok: true, ran }
}

const modes = { record, check, bench, probe, cover }
const result = await modes[job.mode]()
await Promise.all(runners.map((r) => r.close()))
process.stdout.write(JSON.stringify(result) + '\n')
process.exit(0)
