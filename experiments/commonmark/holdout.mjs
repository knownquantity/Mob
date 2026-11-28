// Real-world holdout for the final report (see collect-holdout.mjs): run the
// original and the final parser on Markdown the swarm never saw.
//   compare: byte-for-byte output comparison in the same four option modes the
//            recording uses
//   bench:   the gate's noise-aware paired timing (interleaved per document,
//            11 samples, one-sided 95% sign-test lower bound), on dedicated cores
// As a parent: export holdoutReport(originalDir, finalDir). As a child (with a
// job file argument): runs one job under Node's permission model.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BENCH_CORES, CHECK_CORES, CORPUS, DATA, ROOT, WORK } from './paths.mjs'

const SELF = fileURLToPath(import.meta.url)
export const HOLDOUT = path.join(WORK, 'holdout')
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
const load = (dir) => import(pathToFileURL(path.join(dir, 'lib/index.js')).href)

function child(job, cores, timeoutMs = 1800000) {
  const file = path.join(DATA, 'jobs', `holdout-${process.pid}-${Math.random().toString(36).slice(2, 8)}.json`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(job))
  const reads = [HOLDOUT, CORPUS, file, path.join(WORK, 'node_modules'), path.join(WORK, 'package.json'), path.dirname(SELF), path.join(ROOT, 'package.json'), job.original, job.final]
  const node = [process.execPath, '--max-old-space-size=4096', '--single-threaded', '--max-semi-space-size=256', '--expose-gc', '--permission', ...reads.map((p) => `--allow-fs-read=${p}`), SELF, file]
  return new Promise((resolve) => {
    const proc = spawn('taskset', ['-c', cores, ...node], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    proc.stdout.on('data', (c) => { out += c })
    proc.stderr.on('data', (c) => { err += c })
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs)
    proc.on('close', (code) => {
      clearTimeout(timer)
      fs.rmSync(file, { force: true })
      try { resolve(JSON.parse(out.trim().split('\n').at(-1))) } catch { resolve({ ok: false, reason: `exit ${code}: ${err.slice(-400)}` }) }
    })
  })
}

// Correctness only, on non-timing cores (used for the interim check).
export const holdoutCompare = (originalDir, finalDir, cores = CHECK_CORES) => child({ mode: 'compare', original: originalDir, final: finalDir }, cores)

export async function holdoutReport(originalDir, finalDir, { benchCores = BENCH_CORES } = {}) {
  const sources = JSON.parse(fs.readFileSync(path.join(HOLDOUT, 'sources.json'), 'utf8'))
  const compare = await child({ mode: 'compare', original: originalDir, final: finalDir }, CHECK_CORES)
  const benchRuns = []
  for (const set of ['holdout', 'recorded']) for (let run = 0; run < 2; run++) benchRuns.push({ set, ...(await child({ mode: 'bench', set, original: originalDir, final: finalDir }, benchCores)) })
  const summary = (set) => { const r = benchRuns.filter((b) => b.set === set && b.ok); return r.length ? { speedup: Number(Math.min(...r.map((b) => b.speedup)).toFixed(3)), lowerBound: Number(Math.min(...r.map((b) => b.lower)).toFixed(3)), runs: r.map((b) => ({ speedup: Number(b.speedup.toFixed(3)), lower: Number(b.lower.toFixed(3)), iqr: Number(b.ratioIqr.toFixed(3)) })) } : { error: benchRuns.find((b) => b.set === set)?.reason } }
  return { collectedAt: sources.collectedAt, documents: sources.documents, characters: sources.characters, bySource: sources.bySource, correctness: compare, speed: { method: 'paired interleaved passes, 11 samples, one-sided 95% sign-test lower bound, two runs (smaller value reported), cores ' + benchCores, holdout: summary('holdout'), recordedSet: summary('recorded') } }
}

// ---- child side ----
function renderers(cm) {
  return {
    html: [new cm.Parser(), () => new cm.HtmlRenderer()],
    smart: [new cm.Parser({ smart: true }), () => new cm.HtmlRenderer({ softbreak: '<br />' })],
    safe: [new cm.Parser(), () => new cm.HtmlRenderer({ safe: true, sourcepos: true })],
    xml: [new cm.Parser({ smart: true }), () => new cm.XmlRenderer({ sourcepos: true })]
  }
}
const renderOne = ([parser, make], doc) => { try { return make().render(parser.parse(doc)) } catch (error) { return `THROWS: ${String(error?.message ?? error).slice(0, 200)}` } }
const clip = (s, n = 500) => (s.length > n ? s.slice(0, n) + `… (${s.length} chars)` : s)

async function compareJob(job) {
  const docs = JSON.parse(fs.readFileSync(path.join(HOLDOUT, 'holdout.json'), 'utf8'))
  const a = renderers(await load(job.original))
  const b = renderers(await load(job.final))
  const perMode = {}
  const examples = []
  const docsDiffering = new Set()
  // Fingerprints for spotting the same bug in two runs: which (document, mode)
  // pairs differ, and those plus the exact wrong output.
  const where = []
  const what = []
  for (const mode of Object.keys(a)) {
    perMode[mode] = 0
    docs.forEach((doc, i) => {
      const want = renderOne(a[mode], doc.text)
      const got = renderOne(b[mode], doc.text)
      if (want !== got) {
        perMode[mode] += 1
        docsDiffering.add(i)
        where.push(`${i}:${mode}`)
        what.push(`${i}:${mode}:${crypto.createHash('sha1').update(got).digest('hex')}`)
        if (examples.length < 5) {
          let at = 0
          while (at < want.length && want[at] === got[at]) at += 1
          examples.push({ source: doc.source, path: doc.path, mode, firstDifferenceAt: at, original: clip(want.slice(Math.max(0, at - 120), at + 200)), final: clip(got.slice(Math.max(0, at - 120), at + 200)) })
        }
      }
    })
  }
  return { ok: true, documents: docs.length, comparisons: docs.length * 4, mismatches: Object.values(perMode).reduce((x, y) => x + y, 0), documentsWithMismatch: docsDiffering.size, perMode, examples, differsAt: where.slice(0, 3000), sameWrongOutputKey: crypto.createHash('sha1').update(what.join('\n')).digest('hex') }
}

let passNo = 0
function pairedPass(a, b, work) {
  const tag = `pass ${++passNo}\n\n`
  let ta = 0
  let tb = 0
  let sink = 0
  for (let i = 0; i < work.length; i++) {
    const doc = tag + work[i]
    const first = i % 2 === 0 ? a : b
    const second = first === a ? b : a
    const t = performance.now()
    sink += first.renderer.render(first.parser.parse(doc)).length
    const t1 = performance.now()
    sink += second.renderer.render(second.parser.parse(doc)).length
    const t2 = performance.now()
    if (first === a) { ta += t1 - t; tb += t2 - t1 } else { tb += t1 - t; ta += t2 - t1 }
  }
  if (sink === -1) console.error('unreachable')
  return [ta, tb]
}
function signRank(n, alpha) {
  let k = 0
  let cdf = 0
  let term = 0.5 ** n
  for (let j = 0; j < n; j++) { cdf += term; if (cdf > alpha) break; k = j; term = term * (n - j) / (j + 1) }
  return k
}
async function benchJob(job) {
  // The recorded set uses the gate's own workload (every 6th document).
  const work = job.set === 'holdout' ? JSON.parse(fs.readFileSync(path.join(HOLDOUT, 'holdout.json'), 'utf8')).map((d) => d.text) : JSON.parse(fs.readFileSync(CORPUS, 'utf8')).filter((_, i) => i % 6 === 0)
  const ca = await load(job.original)
  const cb = await load(job.final)
  const a = { parser: new ca.Parser(), renderer: new ca.HtmlRenderer() }
  const b = { parser: new cb.Parser(), renderer: new cb.HtmlRenderer() }
  for (let w = 0; w < 3; w++) pairedPass(a, b, work)
  const cur = []
  const cand = []
  const n = job.samples ?? 11
  for (let i = 0; i < n; i++) {
    globalThis.gc?.()
    let ta = 0
    let tb = 0
    while (ta < (job.minMs ?? 200)) { const [x, y] = pairedPass(a, b, work); ta += x; tb += y }
    cur.push(ta)
    cand.push(tb)
  }
  const ratios = cur.map((ms, i) => ms / cand[i]).sort((x, y) => x - y)
  const at = (q) => ratios[Math.min(ratios.length - 1, Math.floor(q * ratios.length))]
  return { ok: true, documents: work.length, samples: n, speedup: median(ratios), lower: ratios[signRank(n, 0.05)], ratioIqr: (at(0.75) - at(0.25)) / median(ratios) }
}

if (process.argv[2] && process.argv[1] === SELF) {
  process.emitWarning = () => {}
  const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  const result = job.mode === 'compare' ? await compareJob(job) : await benchJob(job)
  process.stdout.write(JSON.stringify(result) + '\n')
}
