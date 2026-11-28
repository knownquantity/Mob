// Child process for the push-to-main gate. Candidate parser code is untrusted
// and may hang or crash, so every job runs here under a parent timeout.
// Usage: node worker.mjs <job.json>; prints one JSON result line.
//   record:  render the corpus with a lib and write the outputs
//   check:   render the corpus with a candidate lib and compare to the recording
//   bench:   paired A/B timing of two libs (the hillclimb gate's rule)
//   profile: CPU profile of a lib on the timing workload, self time by function
import fs from 'node:fs'
import path from 'node:path'
import inspector from 'node:inspector/promises'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'

process.emitWarning = () => {}
const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
const load = (dir) => import(pathToFileURL(path.join(dir, 'lib/index.js')).href)

// Every document is rendered in four configurations, so options paths count.
const MODES = ['html', 'smart', 'safe', 'xml']
function renderers(cm) {
  return {
    html: [new cm.Parser(), new cm.HtmlRenderer()],
    smart: [new cm.Parser({ smart: true }), new cm.HtmlRenderer({ softbreak: '<br />' })],
    safe: [new cm.Parser(), new cm.HtmlRenderer({ safe: true, sourcepos: true })],
    // The original XmlRenderer prints a blank line only on its first render,
    // so XML gets a fresh renderer per document.
    xml: [new cm.Parser({ smart: true }), () => new cm.XmlRenderer({ sourcepos: true })]
  }
}
const renderOne = ([parser, renderer], doc) => {
  try { return (typeof renderer === 'function' ? renderer() : renderer).render(parser.parse(doc)) } catch (error) { return `THROWS: ${String(error?.message ?? error).slice(0, 200)}` }
}

async function record() {
  const cm = await load(job.lib)
  const docs = JSON.parse(fs.readFileSync(job.corpus, 'utf8'))
  const r = renderers(cm)
  const out = Object.fromEntries(MODES.map((mode) => [mode, docs.map((doc) => renderOne(r[mode], doc))]))
  fs.writeFileSync(job.out, JSON.stringify(out))
  return { ok: true, documents: docs.length, throws: MODES.reduce((n, m) => n + out[m].filter((s) => s.startsWith('THROWS: ')).length, 0) }
}

const clip = (s, n = 600) => (s.length > n ? s.slice(0, n) + `… (${s.length} chars)` : s)
async function check() {
  let cm
  try { cm = await load(job.lib) } catch (error) { return { ok: false, stage: 'load', reason: `does not load: ${String(error.message).slice(0, 300)}` } }
  const docs = JSON.parse(fs.readFileSync(job.corpus, 'utf8'))
  const expected = JSON.parse(fs.readFileSync(job.expected, 'utf8'))
  let differing = 0
  let first = null
  // Forward with one parser per mode, then backward with fresh parsers, so
  // state leaking from one document into the next is caught.
  for (const pass of ['forward', 'backward']) {
    const r = renderers(cm)
    for (const mode of MODES) {
      const order = pass === 'forward' ? docs.map((_, i) => i) : docs.map((_, i) => docs.length - 1 - i)
      for (const i of order) {
        const got = renderOne(r[mode], docs[i])
        if (got !== expected[mode][i]) {
          differing += 1
          if (!first) first = { document: i, mode, pass, input: clip(docs[i]), expected: clip(expected[mode][i]), got: clip(got) }
        }
      }
    }
    if (differing) break
  }
  return differing ? { ok: false, stage: 'output', reason: `${differing} recorded outputs differ`, differing, first } : { ok: true, checked: docs.length * MODES.length * 2 }
}

// The timing workload: a fixed sample of the corpus, default options. Each
// pass gets a different first line, so caching whole results across calls
// cannot help.
function workload(docs) {
  return docs.filter((_, i) => i % 6 === 0)
}
let passNo = 0
function timePass(cm, work, minMs) {
  const parser = new cm.Parser()
  const renderer = new cm.HtmlRenderer()
  let reps = 0
  let elapsed = 0
  let sink = 0
  globalThis.gc?.()
  while (elapsed < minMs || reps === 0) {
    const tag = `pass ${++passNo}\n\n`
    const inputs = work.map((doc) => tag + doc)
    const start = performance.now()
    for (const doc of inputs) sink += renderer.render(parser.parse(doc)).length
    elapsed += performance.now() - start
    reps += 1
  }
  if (sink === -1) console.error('unreachable')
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

// One paired sample: a pass over the workload that runs both libs on every
// document, alternating which goes first, and sums each side's time. Fine
// interleaving puts GC and machine noise on both sides alike.
function pairedPass(a, b, work) {
  const tag = `pass ${++passNo}\n\n`
  let ta = 0
  let tb = 0
  let sink = 0
  for (let i = 0; i < work.length; i++) {
    const doc = tag + work[i]
    const first = i % 2 === 0 ? a : b
    const second = first === a ? b : a
    let t = performance.now()
    sink += first.renderer.render(first.parser.parse(doc)).length
    const t1 = performance.now()
    sink += second.renderer.render(second.parser.parse(doc)).length
    const t2 = performance.now()
    if (first === a) { ta += t1 - t; tb += t2 - t1 } else { tb += t1 - t; ta += t2 - t1 }
  }
  if (sink === -1) console.error('unreachable')
  return [ta, tb]
}

async function bench() {
  let cb
  try { cb = await load(job.candidate) } catch (error) { return { ok: false, stage: 'load', reason: `does not load: ${String(error.message).slice(0, 300)}` } }
  const ca = await load(job.current)
  const work = workload(JSON.parse(fs.readFileSync(job.corpus, 'utf8')))
  const a = { parser: new ca.Parser(), renderer: new ca.HtmlRenderer() }
  let b
  try {
    b = { parser: new cb.Parser(), renderer: new cb.HtmlRenderer() }
    for (let w = 0; w < 3; w++) pairedPass(a, b, work)
  } catch (error) { return { ok: false, stage: 'crash', reason: 'throws on the benchmark: ' + String(error?.message ?? error).slice(0, 200) } }
  const cur = []
  const cand = []
  const n = job.samples ?? 11
  for (let i = 0; i < n; i++) {
    globalThis.gc?.()
    let ta = 0
    let tb = 0
    while (ta < (job.minMs ?? 100)) { const [x, y] = pairedPass(a, b, work); ta += x; tb += y }
    cur.push(ta)
    cand.push(tb)
  }
  const ratios = cur.map((ms, i) => ms / cand[i]).sort((x, y) => x - y)
  const at = (q) => ratios[Math.min(ratios.length - 1, Math.floor(q * ratios.length))]
  return { ok: true, samples: n, currentMs: median(cur), candidateMs: median(cand), speedup: median(ratios), lower: ratios[signRank(n, job.alpha ?? 0.05)], ratioIqr: (at(0.75) - at(0.25)) / median(ratios) }
}

async function profile() {
  const cm = await load(job.lib)
  const work = workload(JSON.parse(fs.readFileSync(job.corpus, 'utf8')))
  for (let w = 0; w < 3; w++) timePass(cm, work, 0)
  const session = new inspector.Session()
  session.connect()
  await session.post('Profiler.enable')
  await session.post('Profiler.setSamplingInterval', { interval: 200 })
  await session.post('Profiler.start')
  timePass(cm, work, job.ms ?? 3000)
  const { profile: prof } = await session.post('Profiler.stop')
  const dt = prof.timeDeltas
  const selfCount = new Map()
  prof.samples.forEach((id) => selfCount.set(id, (selfCount.get(id) ?? 0) + 1))
  const byFn = new Map()
  let total = 0
  for (const node of prof.nodes) {
    const count = selfCount.get(node.id) ?? 0
    total += count
    const f = node.callFrame
    const file = f.url.includes('/lib/') ? 'lib/' + f.url.split('/lib/').at(-1) : f.url ? path.basename(f.url) : '(native)'
    const key = `${f.functionName || '(anonymous)'} ${file}:${f.lineNumber + 1}`
    byFn.set(key, (byFn.get(key) ?? 0) + count)
  }
  void dt
  const top = [...byFn].sort((x, y) => y[1] - x[1]).slice(0, job.top ?? 30).map(([fn, count]) => ({ fn, selfPct: Number((100 * count / total).toFixed(1)) }))
  return { ok: true, top, msPerPass: timePass(cm, work, 300) }
}

// The hidden judge, run only at the end: the official spec examples and the
// test runner's other two files, extracted and compared the way
// commonmark.js's test/test.js does.
function extractSpecTests(text) {
  const examples = []
  let number = 0
  let section = ''
  text.replace(/\r\n?/g, '\n').replace(/^<!-- END TESTS -->(.|[\n])*/m, '').replace(/^`{32} example\n([\s\S]*?)^\.\n([\s\S]*?)^`{32}$|^#{1,6} *(.*)$/gm, (_, markdown, html, heading) => {
    if (heading) section = heading
    else examples.push({ markdown: markdown.replace(/→/g, '\t'), html: html.replace(/→/g, '\t'), section, number: ++number })
  })
  return examples
}
async function hidden() {
  let cm
  try { cm = await load(job.lib) } catch (error) { return { ok: false, reason: String(error.message) } }
  const files = { 'spec.txt': {}, 'smart_punct.txt': { smart: true }, 'regression.txt': {} }
  const out = {}
  for (const [name, options] of Object.entries(files)) {
    const parser = new cm.Parser(options)
    const renderer = new cm.HtmlRenderer()
    const failed = []
    const examples = extractSpecTests(fs.readFileSync(path.join(job.hiddenDir, name), 'utf8'))
    for (const ex of examples) {
      let got
      try { got = renderer.render(parser.parse(ex.markdown)) } catch (error) { got = 'THROWS ' + error.message }
      if (got !== ex.html) failed.push({ number: ex.number, section: ex.section, markdown: ex.markdown, expected: ex.html, got })
    }
    out[name] = { total: examples.length, passed: examples.length - failed.length, failed: failed.length, failures: failed }
  }
  return { ok: true, files: out }
}

const modes = { record, check, bench, profile, hidden }
process.stdout.write(JSON.stringify(await modes[job.mode]()) + '\n')
