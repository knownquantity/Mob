// Speed context (owner-requested): the original commonmark.js, the DeepSeek
// final main, and the latest markdown-it and marked, timed on the recorded set
// (the gate's workload, every 6th document) and the real-world holdout. Their
// output differs from commonmark.js, so this is speed only. Same noise-aware
// method as the gate: each sample interleaves all parsers document by
// document, alternating the order, and the speed of each vs the original is the
// median paired ratio with a one-sided 95% sign-test lower bound (11 samples).
// Parent: node experiments/commonmark/analysis-speed.mjs <finalDir> [cores]
// The child runs under Node's permission model (the downloaded packages are
// untrusted) and can read only what it needs.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), '../..')
const WORK = process.env.PUSHMAIN_DIR ?? path.join(ROOT, 'experiments/.work/commonmark')
const OTHERS = path.join(WORK, 'others')

if (process.argv[2] !== '--child') {
  const finalDir = process.argv[2]
  const cores = process.argv[3] ?? '0-4'
  const reads = [OTHERS, path.join(WORK, 'original'), finalDir, path.join(WORK, 'node_modules'), path.join(WORK, 'package.json'), path.join(WORK, 'data/corpus.json'), path.join(WORK, 'holdout/holdout.json'), path.dirname(SELF), path.join(ROOT, 'package.json')]
  const out = {}
  for (const set of ['recorded', 'holdout']) {
    out[set] = []
    for (let run = 0; run < 2; run++) {
      const r = spawnSync('taskset', ['-c', cores, process.execPath, '--max-old-space-size=4096', '--single-threaded', '--max-semi-space-size=256', '--expose-gc', '--permission', ...reads.map((p) => `--allow-fs-read=${p}`), SELF, '--child', set, finalDir], { encoding: 'utf8', maxBuffer: 1 << 26 })
      out[set].push(JSON.parse(r.stdout.trim().split('\n').at(-1) || JSON.stringify({ error: r.stderr.slice(-400) })))
      console.error(set, run, JSON.stringify(out[set].at(-1)))
    }
  }
  const versions = Object.fromEntries(['markdown-it', 'marked'].map((p) => [p, JSON.parse(fs.readFileSync(path.join(OTHERS, 'node_modules', p, 'package.json'), 'utf8')).version]))
  console.log(JSON.stringify({ cores, versions, ...out }))
} else {
  process.emitWarning = () => {}
  const [, , , set, finalDir] = process.argv
  const work = set === 'holdout' ? JSON.parse(fs.readFileSync(path.join(WORK, 'holdout/holdout.json'), 'utf8')).map((d) => d.text) : JSON.parse(fs.readFileSync(path.join(WORK, 'data/corpus.json'), 'utf8')).filter((_, i) => i % 6 === 0)
  const cm = async (dir) => { const m = await import(pathToFileURL(path.join(dir, 'lib/index.js')).href); const p = new m.Parser(); const r = new m.HtmlRenderer(); return (s) => r.render(p.parse(s)) }
  const MarkdownIt = (await import(pathToFileURL(path.join(OTHERS, 'node_modules/markdown-it/dist/markdown-it.mjs')).href)).default
  const { marked } = await import(pathToFileURL(path.join(OTHERS, 'node_modules/marked/lib/marked.esm.js')).href)
  const mdit = new MarkdownIt('commonmark')
  const libs = { original: await cm(path.join(WORK, 'original')), deepseekFinal: await cm(finalDir), 'markdown-it': (s) => mdit.render(s), marked: (s) => marked.parse(s) }
  const names = Object.keys(libs)
  let passNo = 0
  const pass = () => {
    const t = Object.fromEntries(names.map((n) => [n, 0]))
    const tag = `pass ${++passNo}\n\n`
    let sink = 0
    for (let i = 0; i < work.length; i++) {
      const doc = tag + work[i]
      for (let k = 0; k < names.length; k++) {
        const n = names[(i + k) % names.length]
        const a = performance.now()
        sink += libs[n](doc).length
        t[n] += performance.now() - a
      }
    }
    if (sink === -1) console.error('unreachable')
    return t
  }
  for (let w = 0; w < 3; w++) pass()
  const samples = []
  for (let s = 0; s < 11; s++) {
    globalThis.gc?.()
    const acc = Object.fromEntries(names.map((n) => [n, 0]))
    while (acc.original < 200) { const t = pass(); for (const n of names) acc[n] += t[n] }
    samples.push(acc)
  }
  // Lower bound index for n = 11 at alpha 0.05 (as in the gate): the 3rd smallest.
  const result = { documents: work.length, msPerPassOriginal: null }
  for (const n of names) {
    const ratios = samples.map((x) => x.original / x[n]).sort((a, b) => a - b)
    result[n] = { speedVsOriginal: Number(ratios[5].toFixed(3)), lowerBound: Number(ratios[2].toFixed(3)) }
  }
  process.stdout.write(JSON.stringify(result) + '\n')
}
