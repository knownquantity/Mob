// The final judgement: inputs the swarm never saw, run through the original
// (the commit mob init recorded: chardet 7.7.0 in pure Python) and through a
// version of the port, compared answer for answer with the same check the
// gate uses (mob_entry.check: detect, detect_all with every candidate,
// detect for modern web encodings, and the streaming detector).
//   hidden:  chardet's own test files, chardet/test-data at the 7.7.0 tag
//            (3,138 files, each cut to its first 1,000,000 bytes). Also
//            reports how many each version labels right, by chardet's own
//            rule (chardet.evaluation.is_acceptable).
//   holdout: Wikipedia articles in chardet's 49 languages, encoded as
//            corpus.py describes, and CPython's CJK codec test texts.
// Each version is built and run the way the gate runs it: in the sandbox,
// through Mob's Python runner, with only its own tree visible.
// Usage: node experiments/chardet/judge.mjs [rev] [--set=hidden|holdout]
//   rev: a commit of the target repo (default: main of the gate). Writes
//   data/judge-<rev>.json.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { buildTree, exportTree, mobPaths, readMeta, runJob } from '../../src/gate.mjs'
import { DATA, HIDDEN, HOLDOUT, ORIGINAL, TARGET } from './paths.mjs'

const SETS = { hidden: path.join(HIDDEN, 'hidden.json'), holdout: path.join(HOLDOUT, 'holdout.json') }
const p = mobPaths(path.join(TARGET, '.mob'))
const git = (...args) => execFileSync('git', ['-C', TARGET, ...args], { encoding: 'utf8' }).trim()

// The version's answers for one set, recorded once per commit.
async function answers(meta, sha, set) {
  const file = path.join(DATA, 'answers', `${set}-${sha}.json`)
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'))
  const tree = exportTree(p, path.join(TARGET, '.git'), sha, TARGET)
  const built = await buildTree(meta, tree)
  if (!built.ok) return { error: built.detail }
  const dir = path.join(DATA, 'jobs', `${set}-${sha}`)
  fs.mkdirSync(dir, { recursive: true })
  const jp = { ...mobPaths(dir), config: p.config, jobs: dir }
  fs.writeFileSync(jp.inputs, JSON.stringify(JSON.parse(fs.readFileSync(SETS[set], 'utf8')).inputs))
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '[]')
  const r = await runJob(jp, meta, { mode: 'record', lib: tree, out: file }, { timeoutMs: 3600e3 })
  fs.rmSync(dir, { recursive: true, force: true })
  if (!r.ok) { fs.rmSync(file); return { error: `${r.reason}: ${r.detail}` } }
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

// chardet's own accuracy rule, from the original package (trusted, pinned):
// how many test files a version's detect() labels acceptably.
function accuracy(outputs) {
  const script = `import json, sys
sys.path.insert(0, sys.argv[1])
from chardet.evaluation import is_acceptable
outs, hidden = json.load(open(sys.argv[2])), json.load(open(sys.argv[3]))
right = 0
for out, text, f in zip(outs, hidden["inputs"], hidden["files"]):
    label = f.split("/")[0].rsplit("-", 1)[0]
    right += is_acceptable(text.encode("latin-1"), None if label == "None" else label, json.loads(out)["detect"]["encoding"])
print(right)`
  const file = path.join(DATA, 'accuracy-outputs.json')
  fs.writeFileSync(file, JSON.stringify(outputs))
  const n = Number(execFileSync(readMeta(p).python, ['-I', '-c', script, ORIGINAL, file, SETS.hidden], { encoding: 'utf8', maxBuffer: 1 << 26 }).trim())
  fs.rmSync(file)
  return n
}

// How far the port is: Python statements left in chardet/ (parsed, never
// run) and Rust lines in rust/src, for a built tree.
export function progress(tree) {
  const script = `import ast, os, sys
py = 0
for d, _, fs in os.walk(os.path.join(sys.argv[1], "chardet")):
    for f in fs:
        if f.endswith(".py"):
            tree = ast.parse(open(os.path.join(d, f), encoding="utf-8").read())
            py += len({n.lineno for n in ast.walk(tree) if isinstance(n, ast.stmt) and not (isinstance(n, ast.Expr) and isinstance(n.value, ast.Constant))})
rs = 0
for d, _, fs in os.walk(os.path.join(sys.argv[1], "rust", "src")):
    for f in fs:
        if f.endswith(".rs"):
            rs += sum(1 for line in open(os.path.join(d, f), encoding="utf-8") if line.strip() and not line.strip().startswith("//"))
print(py, rs)`
  const [python, rust] = execFileSync(readMeta(p).python, ['-I', '-c', script, tree], { encoding: 'utf8' }).trim().split(' ').map(Number)
  return { pythonStatements: python, rustLines: rust }
}

export async function judge(rev, sets = Object.keys(SETS)) {
  const meta = readMeta(p)
  git('fetch', '--quiet', 'mob')
  const sha = git('rev-parse', `${rev}^{commit}`)
  const report = { original: meta.original, judged: sha, sets: {} }
  const trees = [meta.original, sha].map((c) => exportTree(p, path.join(TARGET, '.git'), c, TARGET))
  report.progress = { original: progress(trees[0]), judged: progress(trees[1]) }
  for (const set of sets) {
    const { files, sources } = JSON.parse(fs.readFileSync(SETS[set], 'utf8'))
    const names = files ?? sources
    const want = await answers(meta, meta.original, set)
    const got = await answers(meta, sha, set)
    if (want.error) throw new Error(`the original failed on ${set}: ${want.error}`)
    if (got.error) { report.sets[set] = { inputs: names.length, error: got.error }; continue }
    const differ = want.flatMap((w, i) => (w === got[i] ? [] : [i]))
    report.sets[set] = {
      inputs: names.length,
      identical: names.length - differ.length,
      differ: differ.length,
      first: differ.slice(0, 20).map((i) => ({ input: names[i], expected: want[i].slice(0, 300), got: got[i].slice(0, 300) })),
      ...(files && { labelledRight: { original: accuracy(want), judged: accuracy(got) } })
    }
  }
  fs.mkdirSync(DATA, { recursive: true })
  fs.writeFileSync(path.join(DATA, `judge-${sha.slice(0, 12)}.json`), JSON.stringify(report, null, 1) + '\n')
  return report
}

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  const rev = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'mob/main'
  const set = process.argv.find((a) => a.startsWith('--set='))?.split('=')[1]
  const r = await judge(rev, set ? [set] : undefined)
  console.log(JSON.stringify(r, (k, v) => (k === 'first' ? v.slice(0, 3) : v), 1))
}
