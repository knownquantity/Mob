// The score, measured two ways: on the inputs the gate records (what the
// swarm tuned against) and on the hidden set it never saw. Builds the original
// and current main, then times both in alternating rounds. Approximate while
// the swarm is still pushing; exact when it is idle.
//
//   node experiments/nanocode-zstd/score.mjs [--rounds=5]
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { DATA, TARGET, VENDOR, WORK } from './paths.mjs'

const flag = (name, fallback) => {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return fallback
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true
}
const ROUNDS = Number(flag('rounds', 5))
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 30, ...opts })
const PY = run('uv', ['python', 'find', '--no-project', '3.13.15']).trim()
const GATE = path.join(TARGET, '.mob/gate.git')
const gate = (...args) => run('git', ['--git-dir', GATE, ...args]).trim()
const repo = (...args) => run('git', ['-C', TARGET, ...args]).trim()

const main = gate('rev-parse', 'main')
const original = repo('rev-list', '--max-parents=0', 'main')
const commits = Number(gate('rev-list', '--count', `${original}..${main}`))

const trees = path.join(WORK, 'score')
fs.rmSync(trees, { recursive: true, force: true })
for (const [name, sha] of [['original', original], ['final', main]]) {
  const dir = path.join(trees, name)
  fs.mkdirSync(dir, { recursive: true })
  execFileSync('tar', ['-x', '-C', dir], { input: execFileSync('git', ['--git-dir', GATE, 'archive', '--format=tar', sha], { maxBuffer: 1 << 30 }) })
  execFileSync('sh', ['build.sh'], { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, NZSTD_VENDOR: VENDOR, PYO3_PYTHON: PY } })
}

const harness = path.join(DATA, 'score.py')
fs.writeFileSync(harness, `
import json, os, sys, time
sys.path.insert(0, sys.argv[1])
import nzstd
FILES = {}
for name in os.listdir(sys.argv[3]):
    if name.endswith(".json"):
        continue
    FILES[name] = open(os.path.join(sys.argv[3], name), "rb").read()
tasks = json.load(open(sys.argv[2]))
best = 1e18
for _ in range(int(sys.argv[4])):
    t0 = time.perf_counter_ns()
    for task in tasks:
        data = FILES[task["file"]]
        if task["op"] == "decode":
            nzstd.decode(data, task.get("start", 0), task.get("end", len(data)), [], task.get("chunk", 0), task.get("drain", -1),
                         task.get("window"), task.get("max_output"), task.get("verify"), task.get("single"), task.get("dict", ""))
        elif task["op"] == "header":
            nzstd.header(data, task.get("start", 0), task.get("end", len(data)), task.get("block_at"))
        else:
            nzstd.compress(data, task.get("start", 0), task.get("end", len(data)), task["level"], task.get("dict", ""))
    best = min(best, time.perf_counter_ns() - t0)
print(best / 1e6)
`)

const time = (tree, list, corpus, repeat = 1) => Number(run(PY, ['-I', harness, path.join(trees, tree), list, corpus, String(repeat)]).trim())
const compare = (label, tasks, corpus) => {
  const list = path.join(DATA, `score-${label}.json`)
  fs.writeFileSync(list, JSON.stringify(tasks))
  const best = { original: Infinity, final: Infinity }
  for (let round = 0; round < ROUNDS; round++) {
    for (const tree of round % 2 ? ['final', 'original'] : ['original', 'final']) best[tree] = Math.min(best[tree], time(tree, list, corpus))
  }
  return { label, ms: { original: best.original, final: best.final }, speedup: best.original / best.final }
}

// The gate's own timing sample.
const corpusDir = path.join(TARGET, 'corpus')
const inputs = JSON.parse(fs.readFileSync(path.join(corpusDir, 'inputs.json'), 'utf8'))
const step = JSON.parse(fs.readFileSync(path.join(corpusDir, 'baseline.json'), 'utf8')).step
const recorded = compare('recorded', inputs.filter((_, i) => i % step === 0).map(([op, file, o]) => ({ op, file, ...o })), corpusDir)

// The hidden set, if the judge has built one.
let hidden = null
const hiddenDir = path.join(DATA, 'hidden')
if (fs.existsSync(hiddenDir)) {
  const tasks = []
  for (const name of fs.readdirSync(hiddenDir).filter((n) => n.endsWith('.zst')).sort()) tasks.push({ op: 'decode', file: name })
  for (const name of fs.readdirSync(hiddenDir).filter((n) => n.endsWith('.bin')).sort()) {
    if (fs.statSync(path.join(hiddenDir, name)).size > 12_000_000) continue
    for (const level of [1, 3]) tasks.push({ op: 'encode', level, file: name })
  }
  hidden = compare('hidden', tasks, hiddenDir)
}

console.log(`main ${main.slice(0, 7)}, ${commits} changes landed. Best of ${ROUNDS} alternating rounds, ${ROUNDS % 2 ? 'approximate' : 'paired'} while agents run.`)
console.log(`recorded inputs: ${recorded.ms.original.toFixed(0)} ms -> ${recorded.ms.final.toFixed(0)} ms  =  ${recorded.speedup.toFixed(2)}x`)
if (hidden) console.log(`unseen files:    ${hidden.ms.original.toFixed(0)} ms -> ${hidden.ms.final.toFixed(0)} ms  =  ${hidden.speedup.toFixed(2)}x`)
fs.writeFileSync(path.join(DATA, 'score.json'), JSON.stringify({ at: new Date().toISOString(), main, commits, recorded, hidden }, null, 2))
