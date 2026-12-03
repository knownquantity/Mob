// Runs inside the sandbox (see profile.mjs): profiles a JavaScript tree on a
// sample of the recorded inputs with V8's CPU profiler and writes the top
// functions by self time.
// Usage: node profile-worker.mjs <tree> <config> <inputs.json> <out.json> <sample> <top>
import fs from 'node:fs'
import path from 'node:path'
import inspector from 'node:inspector/promises'
import { pathToFileURL } from 'node:url'

process.emitWarning = () => {}
const [tree, configFile, inputsFile, out, sample, top] = process.argv.slice(2)
const config = (await import(pathToFileURL(configFile).href)).default
const inputs = JSON.parse(fs.readFileSync(inputsFile, 'utf8'))
const step = Math.max(1, Math.ceil(inputs.length / Number(sample)))
const work = inputs.filter((_, i) => i % step === 0)
const lib = await import(pathToFileURL(path.join(tree, config.entry)).href)
const once = async () => { for (const input of work) { try { await config.run(lib, input) } catch {} } }
await once() // warm up
const session = new inspector.Session()
session.connect()
await session.post('Profiler.enable')
await session.post('Profiler.setSamplingInterval', { interval: 200 })
await session.post('Profiler.start')
const until = Date.now() + 3000
do await once(); while (Date.now() < until)
const { profile } = await session.post('Profiler.stop')
const deltas = new Map()
profile.timeDeltas.forEach((d, i) => deltas.set(profile.samples[i], (deltas.get(profile.samples[i]) ?? 0) + d))
const self = new Map()
let total = 0
for (const node of profile.nodes) {
  const t = deltas.get(node.id) ?? 0
  total += t
  const { functionName, url, lineNumber } = node.callFrame
  if (!url.startsWith(pathToFileURL(tree).href)) continue
  const key = `${functionName || '(anonymous)'} ${url.slice(pathToFileURL(tree).href.length + 1)}:${lineNumber + 1}`
  self.set(key, (self.get(key) ?? 0) + t)
}
const rows = [...self].sort((a, b) => b[1] - a[1]).slice(0, Number(top)).map(([fn, t]) => ({ fn, selfPct: Math.round((1000 * t) / total) / 10 }))
fs.writeFileSync(out, JSON.stringify(rows))
