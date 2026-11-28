// Child process for the Prettier push-to-main gate (adapted from
// experiments/commonmark/worker.mjs). Candidate code is untrusted and may hang or
// crash, so every job runs here under a parent timeout.
// Usage: node worker.mjs <job.json>; prints one JSON result line.
//   record:  format the corpus with a Prettier copy and write the outputs
//   check:   format the corpus with a candidate and compare to the recording
//   bench:   paired A/B timing of two copies (the hillclimb gate's rule)
//   profile: CPU profile of a copy on the timing workload, self time by function
import fs from 'node:fs'
import path from 'node:path'
import inspector from 'node:inspector/promises'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'

process.emitWarning = () => {}
const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
const load = (dir) => import(pathToFileURL(path.join(dir, 'src/index.js')).href)

// Every file is formatted in two configurations, so option paths count too.
const MODES = {
  default: {},
  alt: { printWidth: 100, tabWidth: 4, useTabs: false, semi: false, singleQuote: true, trailingComma: 'none', bracketSpacing: false, arrowParens: 'avoid', proseWrap: 'always', quoteProps: 'consistent', endOfLine: 'lf' }
}
const formatOne = async (p, file, mode) => {
  try { return await p.format(file.text, { parser: file.parser, ...MODES[mode] }) } catch (error) { return `THROWS: ${String(error?.message ?? error).split('\n')[0].slice(0, 200)}` }
}

async function record() {
  const p = await load(job.lib)
  const files = JSON.parse(fs.readFileSync(job.corpus, 'utf8'))
  const out = {}
  for (const mode of Object.keys(MODES)) { out[mode] = []; for (const f of files) out[mode].push(await formatOne(p, f, mode)) }
  fs.writeFileSync(job.out, JSON.stringify(out))
  return { ok: true, files: files.length, throws: Object.fromEntries(Object.keys(MODES).map((m) => [m, out[m].filter((s) => s.startsWith('THROWS: ')).length])) }
}

const clip = (s, n = 600) => (s.length > n ? s.slice(0, n) + `… (${s.length} chars)` : s)
async function check() {
  let p
  try { p = await load(job.lib) } catch (error) { return { ok: false, stage: 'load', reason: `does not load: ${String(error.message).slice(0, 300)}` } }
  const files = JSON.parse(fs.readFileSync(job.corpus, 'utf8'))
  const expected = JSON.parse(fs.readFileSync(job.expected, 'utf8'))
  let differing = 0
  let first = null
  // Default mode forward, then the other mode backward, so state leaking from
  // one file into the next is caught.
  for (const [mode, backward] of [['default', false], ['alt', true]]) {
    const order = files.map((_, i) => (backward ? files.length - 1 - i : i))
    for (const i of order) {
      const got = await formatOne(p, files[i], mode)
      if (got !== expected[mode][i]) {
        differing += 1
        if (!first) {
          let at = 0
          const want = expected[mode][i]
          while (at < want.length && want[at] === got[at]) at += 1
          first = { file: `${files[i].source} ${files[i].path}`, parser: files[i].parser, mode, options: MODES[mode], firstDifferenceAt: at, input: clip(files[i].text.slice(0, 400)), expected: clip(want.slice(Math.max(0, at - 200), at + 300)), got: clip(got.slice(Math.max(0, at - 200), at + 300)) }
        }
      }
    }
  }
  return differing ? { ok: false, stage: 'output', reason: `${differing} recorded outputs differ`, differing, first } : { ok: true, checked: files.length * Object.keys(MODES).length }
}

// The timing workload (data/workload.json, chosen by record.mjs): a fixed
// sample of the corpus, default options. Each pass gets a different leading
// comment, so caching whole results across calls cannot help.
const TAG = { babel: (n) => `// pass ${n}\n`, flow: (n) => `// pass ${n}\n`, typescript: (n) => `// pass ${n}\n`, css: (n) => `/* pass ${n} */\n`, scss: (n) => `// pass ${n}\n`, less: (n) => `// pass ${n}\n`, json: (n) => `// pass ${n}\n`, yaml: (n) => `# pass ${n}\n`, graphql: (n) => `# pass ${n}\n`, markdown: (n) => `<!-- pass ${n} -->\n\n`, mdx: (n) => `{/* pass ${n} */}\n\n`, html: (n) => `<!-- pass ${n} -->\n`, vue: (n) => `<!-- pass ${n} -->\n`, glimmer: (n) => `{{! pass ${n} }}\n` }
const tagged = (f, n) => (f.text.startsWith('---') ? f.text : TAG[f.parser](n) + f.text)
const fmt = (p, f, text) => p.format(text, { parser: f.parser }).then((s) => s.length, () => -1)
let passNo = 0
async function timePass(p, work, minMs) {
  let reps = 0
  let elapsed = 0
  globalThis.gc?.()
  while (elapsed < minMs || reps === 0) {
    const n = ++passNo
    const inputs = work.map((f) => tagged(f, n))
    const start = performance.now()
    for (let i = 0; i < work.length; i++) await fmt(p, work[i], inputs[i])
    elapsed += performance.now() - start
    reps += 1
  }
  return elapsed / reps
}

// Largest 0-based index k with P(Binomial(n, 1/2) <= k) <= alpha: the sorted
// paired ratio at k is a one-sided (1 - alpha) lower bound on the median ratio
// (the same rule as Mob-Lang's packages/mobc/src/hillclimb-worker.mjs).
function signRank(n, alpha) {
  let k = 0
  let cdf = 0
  let term = 0.5 ** n
  for (let j = 0; j < n; j++) {
    cdf += term
    if (cdf > alpha) break
    k = j
    term = term * (n - j) / (j + 1)
  }
  return k
}

// One paired sample: two passes over the workload that run both copies on
// every file; in the first pass even files run the current copy first, in the
// second pass odd ones do, so first-runner effects cancel within the sample.
// Each side's time is summed. Fine interleaving puts GC and machine noise on
// both sides alike. Inputs are flattened before timing: a freshly concatenated
// string is flattened by whichever side reads it first, which the A/A test
// showed to be a ~4% bias.
const flat = (s) => JSON.parse(JSON.stringify(s))
async function pairedPass(a, b, work) {
  let ta = 0
  let tb = 0
  for (const parity of [0, 1]) {
    const n = ++passNo
    const texts = work.map((f) => flat(tagged(f, n)))
    for (let i = 0; i < work.length; i++) {
      const first = (i + parity) % 2 === 0 ? a : b
      const second = first === a ? b : a
      const t = performance.now()
      await fmt(first, work[i], texts[i])
      const t1 = performance.now()
      await fmt(second, work[i], texts[i])
      const t2 = performance.now()
      if (first === a) { ta += t1 - t; tb += t2 - t1 } else { tb += t1 - t; ta += t2 - t1 }
    }
  }
  return [ta, tb]
}

async function bench() {
  let b
  try { b = await load(job.candidate) } catch (error) { return { ok: false, stage: 'load', reason: `does not load: ${String(error.message).slice(0, 300)}` } }
  const a = await load(job.current)
  const work = JSON.parse(fs.readFileSync(job.workload, 'utf8'))
  try { for (let w = 0; w < (job.warmup ?? 2); w++) await pairedPass(a, b, work) } catch (error) { return { ok: false, stage: 'crash', reason: 'throws on the benchmark: ' + String(error?.message ?? error).slice(0, 200) } }
  const cur = []
  const cand = []
  const n = job.samples ?? 11
  for (let i = 0; i < n; i++) {
    globalThis.gc?.()
    let ta = 0
    let tb = 0
    while (ta < (job.minMs ?? 0) || ta === 0) { const [x, y] = await pairedPass(a, b, work); ta += x; tb += y }
    cur.push(ta)
    cand.push(tb)
  }
  const ratios = cur.map((ms, i) => ms / cand[i]).sort((x, y) => x - y)
  const at = (q) => ratios[Math.min(ratios.length - 1, Math.floor(q * ratios.length))]
  return { ok: true, samples: n, currentMs: median(cur), candidateMs: median(cand), speedup: median(ratios), lower: ratios[signRank(n, job.alpha ?? 0.05)], ratioIqr: (at(0.75) - at(0.25)) / median(ratios) }
}

// Self time by function. Prettier's own code is reported as src/<file>; the
// parsers and other dependencies (which the swarm cannot edit) as dep:<package>.
const where = (url) => {
  if (!url) return '(native)'
  if (url.includes('/node_modules/')) { const m = url.split('/node_modules/').at(-1).split('/'); return 'dep:' + (m[0].startsWith('@') ? m[0] + '/' + m[1] : m[0]) }
  if (url.includes('/src/')) return 'src/' + url.split('/src/').slice(1).join('/src/')
  return path.basename(url)
}
async function profile() {
  const p = await load(job.lib)
  const work = JSON.parse(fs.readFileSync(job.workload, 'utf8'))
  for (let w = 0; w < 2; w++) await timePass(p, work, 0)
  const session = new inspector.Session()
  session.connect()
  await session.post('Profiler.enable')
  await session.post('Profiler.setSamplingInterval', { interval: 200 })
  await session.post('Profiler.start')
  await timePass(p, work, job.ms ?? 5000)
  const { profile: prof } = await session.post('Profiler.stop')
  const selfCount = new Map()
  prof.samples.forEach((id) => selfCount.set(id, (selfCount.get(id) ?? 0) + 1))
  const byFn = new Map()
  const byFile = new Map()
  let total = 0
  for (const node of prof.nodes) {
    const count = selfCount.get(node.id) ?? 0
    total += count
    const f = node.callFrame
    const file = where(f.url)
    const key = file.startsWith('src/') ? `${f.functionName || '(anonymous)'} ${file}:${f.lineNumber + 1}` : `${f.functionName || '(anonymous)'} ${file}`
    byFn.set(key, (byFn.get(key) ?? 0) + count)
    byFile.set(file, (byFile.get(file) ?? 0) + count)
  }
  const pct = (c) => Number((100 * c / total).toFixed(1))
  const top = [...byFn].sort((x, y) => y[1] - x[1]).slice(0, job.top ?? 30).map(([fn, c]) => ({ fn, selfPct: pct(c) }))
  const files = [...byFile].sort((x, y) => y[1] - x[1]).slice(0, job.top ?? 30).map(([file, c]) => ({ file, selfPct: pct(c) }))
  const ownPct = pct([...byFile].filter(([f]) => f.startsWith('src/')).reduce((a, [, c]) => a + c, 0))
  return { ok: true, top, files, ownPct, msPerPass: await timePass(p, work, 1000) }
}

// End of run only: the original and the final main on the holdout files, both
// option sets, byte for byte.
async function compare() {
  const a = await load(job.current)
  const b = await load(job.candidate)
  const files = JSON.parse(fs.readFileSync(job.files, 'utf8'))
  const perMode = {}
  const examples = []
  const differing = new Set()
  let throwsOriginal = 0
  for (const mode of Object.keys(MODES)) {
    perMode[mode] = 0
    for (let i = 0; i < files.length; i++) {
      const want = await formatOne(a, files[i], mode)
      const got = await formatOne(b, files[i], mode)
      if (want.startsWith('THROWS: ')) throwsOriginal += 1
      if (want === got) continue
      perMode[mode] += 1
      differing.add(i)
      if (examples.length < 5) {
        let at = 0
        while (at < want.length && want[at] === got[at]) at += 1
        examples.push({ file: `${files[i].source} ${files[i].path}`, parser: files[i].parser, mode, firstDifferenceAt: at, original: clip(want.slice(Math.max(0, at - 120), at + 200), 500), final: clip(got.slice(Math.max(0, at - 120), at + 200), 500) })
      }
    }
  }
  return { ok: true, files: files.length, comparisons: files.length * Object.keys(MODES).length, mismatches: Object.values(perMode).reduce((x, y) => x + y, 0), filesWithMismatch: differing.size, perMode, throwsInOriginal: throwsOriginal, examples }
}

const modes = { record, check, bench, profile, compare }
process.stdout.write(JSON.stringify(await modes[job.mode]()) + '\n')
