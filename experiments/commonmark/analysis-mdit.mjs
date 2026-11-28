// Double-check of the speed comparison (owner-requested): markdown-it's own
// benchmark samples and its own way of calling each parser, next to the
// 10,013-document holdout with each parser timed alone. Also tests the parts of
// our earlier setup (analysis-speed.mjs) that could slow markdown-it unfairly:
// the Node flags (--single-threaded, a larger young generation), interleaving
// parsers per document, and markdown-it's default URL normalizers, which its
// own benchmark swaps out ("Default ones can cause 1.5x slowdown").
// The markdown-it repo (tag 15.0.3) is untrusted data: only its benchmark/samples
// are read; its code is not run. markdown-it itself is the released npm 15.0.3
// build, the same code as the tag's src/. Makes no model calls.
// Parent: node experiments/commonmark/analysis-mdit.mjs <samplesDir> <deepseekFinalDir> [cores]
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), '../..')
const WORK = path.join(ROOT, '.amp/in/orb-backup/pushmain')
const OTHERS = path.join(WORK, 'others')
// Extra: markdown-it 14.3.3 (the last 14.x, npm) and 15.0.3 run from the tag's
// TypeScript sources, as markdown-it's own benchmark runs it (simple URLs, like
// its "current-commonmark"). Pick a subset with --only=a,b (the original is always timed).
const OLD = path.join(ROOT, '.amp/in/orb-backup/mdit-old/v14.3.3')
const SRC = path.join(ROOT, '.amp/in/orb-backup/mdit-repo/src')
const ALL = ['commonmark-original', 'commonmark-deepseek-final', 'markdown-it-commonmark', 'markdown-it-commonmark-simple-urls', 'markdown-it-full', 'marked', 'markdown-it-14.3.3-commonmark', 'markdown-it-15.0.3-from-sources-simple-urls']
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',')
const IMPLS = only ? ['commonmark-original', ...only] : ALL.slice(0, 6)
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }

async function load(name, finalDir) {
  const cm = async (dir) => { const m = await import(pathToFileURL(path.join(dir, 'lib/index.js')).href); const p = new m.Parser(); const r = new m.HtmlRenderer(); return (s) => r.render(p.parse(s)) }
  if (name === 'commonmark-original') return cm(path.join(WORK, 'original'))
  if (name === 'commonmark-deepseek-final') return cm(finalDir)
  if (name === 'markdown-it-14.3.3-commonmark') { const md = (await import(pathToFileURL(path.join(OLD, 'node_modules/markdown-it/index.mjs')).href)).default('commonmark'); return (s) => md.render(s) }
  if (name === 'markdown-it-15.0.3-from-sources-simple-urls') { const md = (await import(pathToFileURL(path.join(SRC, 'src/index.ts')).href)).default('commonmark'); const encode = md.utils.lib.mdurl.encode; md.normalizeLink = (url) => encode(url); md.normalizeLinkText = (str) => str; return (s) => md.render(s) }
  if (name === 'marked') { const { marked } = await import(pathToFileURL(path.join(OTHERS, 'node_modules/marked/lib/marked.esm.js')).href); return (s) => marked(s) }
  const markdownit = (await import(pathToFileURL(path.join(OTHERS, 'node_modules/markdown-it/dist/markdown-it.mjs')).href)).default
  // One instance, created once, exactly as in markdown-it's benchmark/implementations.
  if (name === 'markdown-it-full') { const md = markdownit({ html: true, linkify: true, typographer: true }); return (s) => md.render(s) }
  const md = markdownit('commonmark')
  if (name === 'markdown-it-commonmark-simple-urls') { const encode = md.utils.lib.mdurl.encode; md.normalizeLink = (url) => encode(url); md.normalizeLinkText = (str) => str }
  return (s) => md.render(s)
}

if (process.argv[2] !== '--child') {
  const [samplesDir, finalDir, cores = '6,7'] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  const reads = [OLD, path.join(SRC, 'src'), path.join(SRC, 'node_modules'), path.join(SRC, 'package.json'), OTHERS, path.join(WORK, 'original'), finalDir, samplesDir, path.join(WORK, 'node_modules'), path.join(WORK, 'package.json'), path.join(WORK, 'holdout/holdout.json'), path.dirname(SELF), path.join(ROOT, 'package.json')]
  const flagSets = only ? { 'plain node': [] } : { 'plain node': [], 'our earlier flags': ['--single-threaded', '--max-semi-space-size=256'] }
  const run = (args, flags) => {
    const r = spawnSync('taskset', ['-c', cores, process.execPath, '--max-old-space-size=4096', ...flags, '--expose-gc', '--permission', ...reads.map((p) => `--allow-fs-read=${p}`), SELF, '--child', ...args, ...(only ? [`--only=${only.join(',')}`] : [])], { encoding: 'utf8', maxBuffer: 1 << 26 })
    const line = r.stdout.trim().split('\n').at(-1)
    try { return JSON.parse(line) } catch { return { error: r.stderr.slice(-600) } }
  }
  const out = { cores, versions: Object.fromEntries(['markdown-it', 'marked'].map((p) => [p, JSON.parse(fs.readFileSync(path.join(OTHERS, 'node_modules', p, 'package.json'), 'utf8')).version])), node: process.version, samplesFrom: 'markdown-it repo tag 15.0.3, benchmark/samples', markdownItBenchmark: {}, holdoutAlone: {} }
  for (const [label, flags] of Object.entries(flagSets)) {
    out.markdownItBenchmark[label] = run(['samples', samplesDir, finalDir], flags)
    console.error('samples', label, JSON.stringify(out.markdownItBenchmark[label].summary ?? out.markdownItBenchmark[label]))
    out.holdoutAlone[label] = Object.fromEntries(IMPLS.map((name) => [name, run(['holdout', name, finalDir], flags)]))
    const base = out.holdoutAlone[label]['commonmark-original'].medianMs
    for (const r of Object.values(out.holdoutAlone[label])) r.speedVsOriginal = Number((base / r.medianMs).toFixed(3))
    console.error('holdout', label, JSON.stringify(out.holdoutAlone[label]))
  }
  console.log(JSON.stringify(out))
} else {
  process.emitWarning = () => {}
  const [, , , mode, a, finalDir] = process.argv
  if (mode === 'holdout') {
    // One parser per process, timed alone on every holdout document in order.
    const render = await load(a, finalDir)
    const docs = JSON.parse(fs.readFileSync(path.join(WORK, 'holdout/holdout.json'), 'utf8')).map((d) => d.text)
    const pass = () => { let sink = 0; const t = performance.now(); for (const d of docs) sink += render(d).length; return [performance.now() - t, sink] }
    for (let w = 0; w < 3; w++) pass()
    const ms = []
    for (let i = 0; i < 7; i++) { globalThis.gc?.(); ms.push(pass()[0]) }
    process.stdout.write(JSON.stringify({ medianMs: Number(median(ms).toFixed(1)), bestMs: Number(Math.min(...ms).toFixed(1)) }) + '\n')
  } else {
    // markdown-it's method: each sample rendered over and over by one instance
    // (tinybench ops/sec). Here: per sample, rounds that rotate the parser order;
    // each parser warms up, then counts renders in a fixed time; median of 5 rounds.
    const samples = fs.readdirSync(a).sort().map((f) => ({ name: f, text: fs.readFileSync(path.join(a, f), 'utf8') }))
    const fns = Object.fromEntries(await Promise.all(IMPLS.map(async (n) => [n, await load(n, finalDir)])))
    const opsFor = (fn, text, ms) => { let n = 0; let sink = 0; const t0 = performance.now(); let t = t0; while (t - t0 < ms) { for (let k = 0; k < 20; k++) sink += fn(text).length; n += 20; t = performance.now() } return sink === -1 ? 0 : n / ((t - t0) / 1000) }
    const perSample = []
    for (const s of samples) {
      for (const n of IMPLS) opsFor(fns[n], s.text, 150)
      const rounds = Object.fromEntries(IMPLS.map((n) => [n, []]))
      for (let r = 0; r < 5; r++) for (let k = 0; k < IMPLS.length; k++) { const n = IMPLS[(r + k) % IMPLS.length]; rounds[n].push(opsFor(fns[n], s.text, 250)) }
      perSample.push({ sample: s.name, bytes: s.text.length, opsPerSec: Object.fromEntries(IMPLS.map((n) => [n, Math.round(median(rounds[n]))])) })
    }
    // Summary vs the original: geometric mean of per-sample ratios, and the
    // ratio of total time to render every sample once.
    const summary = {}
    for (const n of IMPLS) {
      const logs = perSample.map((p) => Math.log(p.opsPerSec[n] / p.opsPerSec['commonmark-original']))
      const total = (m) => perSample.reduce((x, p) => x + 1 / p.opsPerSec[m], 0)
      summary[n] = { geomeanVsOriginal: Number(Math.exp(logs.reduce((x, y) => x + y, 0) / logs.length).toFixed(3)), totalTimeVsOriginal: Number((total('commonmark-original') / total(n)).toFixed(3)), samplesFaster: perSample.filter((p) => p.opsPerSec[n] > p.opsPerSec['commonmark-original']).length }
    }
    process.stdout.write(JSON.stringify({ samples: samples.length, summary, perSample }) + '\n')
  }
}
