// What the run could not see: after the swarm stops, this judges the gate's
// final main on things no recorded input covered.
//   1. speed on a hidden corpus (other nanocode files), against the original
//   2. a differential check: random and corrupted frames, both builds
//   3. the landed commits replayed onto current nanocode master, then
//      nanocode's own `scripts/check` and `uphill --compare origin/master`
// Usage: node experiments/nanocode-zstd/judge.mjs [--frames=200000]
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { DATA, TARGET, VENDOR, WORK } from './paths.mjs'

const flag = (name, fallback) => {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return fallback
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true
}
const FRAMES = Number(flag('frames', 200_000))
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 30, ...opts })
const GATE = path.join(TARGET, '.mob/gate.git')
// The gate's main lives in its own bare repo; the target's own main is the
// commit the gate was recorded from.
const gate = (...args) => run('git', ['--git-dir', GATE, ...args]).trim()
const repo = (...args) => run('git', ['-C', TARGET, ...args]).trim()
const PY = run('uv', ['python', 'find', '--no-project', '3.13.15']).trim()

fs.mkdirSync(DATA, { recursive: true })
const main = gate('rev-parse', 'main')
const original = repo('rev-list', '--max-parents=0', 'main')
console.log(`final main ${main.slice(0, 7)}, original ${original.slice(0, 7)}`)

// 1. The two builds.
const trees = path.join(WORK, 'judge')
fs.rmSync(trees, { recursive: true, force: true })
for (const [name, sha] of [['original', original], ['final', main]]) {
  const dir = path.join(trees, name)
  fs.mkdirSync(dir, { recursive: true })
  execFileSync('tar', ['-x', '-C', dir], { input: execFileSync('git', ['--git-dir', GATE, 'archive', '--format=tar', sha], { maxBuffer: 1 << 30 }) })
  execFileSync('sh', ['build.sh'], { cwd: dir, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, NZSTD_VENDOR: VENDOR, PYO3_PYTHON: PY } })
}
console.log('built the original and the final crate')

// 2. The hidden corpus. Files the recorded inputs never read, and the shapes
// nanocode really compresses: session archives with its dictionary, request
// bodies, store pages, source, and a binary.
const hidden = path.join(DATA, 'hidden')
fs.rmSync(hidden, { recursive: true, force: true })
fs.mkdirSync(hidden, { recursive: true })

let text = ''
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (['target', 'node_modules', '.git'].includes(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (/\.(rs|md|toml|json|txt|py|sh|mjs|nix)$/.test(entry.name)) text += fs.readFileSync(full, 'utf8') + '\n'
  }
}
// The corpus took crates/ up to 12 MB and docs/; these paths it never read.
for (const source of ['.agents', 'bin', 'scripts', 'examples', 'install', 'crates/integrations']) {
  const dir = path.join(WORK, 'nanocode', source)
  if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) walk(dir)
}
text = text.slice(0, 24_000_000)
const pieces = []
for (const size of [256, 4096, 65536, 262144, 1048576, 4194304, 12000000]) {
  for (let at = 0; at + size <= text.length; at += Math.floor(size * 1.7) + 1) {
    if (pieces.length >= 40) break
    pieces.push(text.slice(at, at + size))
  }
}
pieces.forEach((piece, i) => fs.writeFileSync(path.join(hidden, `piece-${String(i).padStart(2, '0')}-${piece.length}.bin`), piece))

// A binary from a different build than the corpus',
// and session-like JSONL that is not the corpus's.
const driver = path.join(process.env.HOME, '.rustup/toolchains/1.100.1-x86_64-unknown-linux-gnu/lib')
const binary = fs.readdirSync(driver).find((name) => name.startsWith('librustc_driver') && name.endsWith('.so'))
const bytes = fs.readFileSync(path.join(driver, binary)).subarray(30_000_000, 34_000_000)
fs.writeFileSync(path.join(hidden, 'binary-4000000.bin'), bytes)
let seed = 7654321
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
const words = text.slice(0, 2_000_000).split(/\s+/).filter(Boolean)
const records = []
for (let i = 0; i < 24_000; i++) {
  const body = Array.from({ length: 6 + Math.floor(rand() * 40) }, () => words[Math.floor(rand() * words.length)]).join(' ')
  records.push(JSON.stringify({ record: i, session: `sess-${Math.floor(rand() * 9999)}`, role: i % 2 ? 'assistant' : 'tool', body, ok: rand() > 0.2 }))
}
fs.writeFileSync(path.join(hidden, 'session-9000000.bin'), records.join('\n').slice(0, 9_000_000))

const C_FRAMES = []
for (const name of fs.readdirSync(hidden).filter((n) => n.endsWith('.bin')).sort()) {
  for (const level of [1, 3, 19]) {
    const frame = path.join(hidden, `${name}-c${level}.zst`)
    execFileSync('zstd', ['-q', '-f', `-${level}`, path.join(hidden, name), '-o', frame])
    C_FRAMES.push(frame)
  }
}
// Frames from the original crate's own encoder, so the decoder is timed on
// what nanocode actually produces, not only on C zstd's frames.
const OWN_FRAMES = []
const encodeScript = path.join(DATA, 'encode.py')
fs.writeFileSync(encodeScript, `
import sys
sys.path.insert(0, sys.argv[1])
import nzstd
raw = open(sys.argv[2], "rb").read()
level = int(sys.argv[3])
dictionary = sys.argv[4]
error, frame = nzstd.compress(raw, 0, len(raw), level, dictionary)
if error is not None:
    raise SystemExit(error)
open(sys.argv[5], "wb").write(frame)
`)
for (const name of fs.readdirSync(hidden).filter((n) => n.endsWith('.bin')).sort()) {
  const file = path.join(hidden, name)
  if (fs.statSync(file).size > 12_000_000) continue
  for (const level of [1, 2, 3]) {
    const frame = path.join(hidden, `own-${name}-L${level}.zst`)
    run(PY, ['-I', encodeScript, path.join(trees, 'original'), file, String(level), '', frame])
    OWN_FRAMES.push(frame)
  }
  if (name.startsWith('session')) {
    const frame = path.join(hidden, `own-${name}-L1-dict.zst`)
    run(PY, ['-I', encodeScript, path.join(trees, 'original'), file, '1', 'session2', frame])
    OWN_FRAMES.push(frame)
  }
}
console.log(`hidden corpus: ${pieces.length + 2} files, ${(text.length / 1e6).toFixed(1)} MB of text, ${C_FRAMES.length} C frames, ${OWN_FRAMES.length} own-encoder frames`)

// 3. Speed, both builds on the same work, alternating rounds. The weights are
// nanocode's use: decoding HTTP responses and archives, compressing session
// archives with the dictionary, request bodies and store pages without one.
const harness = path.join(DATA, 'harness.py')
fs.writeFileSync(harness, `
import hashlib, json, sys, time
sys.path.insert(0, sys.argv[1])
import nzstd
tasks = json.load(open(sys.argv[2]))
out = []
for task in tasks:
    data = open(task["file"], "rb").read()
    best = 1e18
    for _ in range(task.get("repeat", 3)):
        t0 = time.perf_counter_ns()
        if task["op"] == "decode":
            error, result = nzstd.decode(data, 0, len(data), [], 0, -1, None, None, None, None, task.get("dict", ""))
        else:
            error, result = nzstd.compress(data, 0, len(data), task["level"], task.get("dict", ""))
        best = min(best, time.perf_counter_ns() - t0)
    out.append({"ns": best, "error": error, "sha": hashlib.sha256(result).hexdigest() if result is not None else None, "len": len(result) if result else 0})
json.dump(out, open(sys.argv[3], "w"))
`)
const tasks = []
for (const frame of C_FRAMES) tasks.push({ op: 'decode', file: frame, kind: 'decode' })
for (const frame of OWN_FRAMES) tasks.push({ op: 'decode', file: frame, kind: 'decode-own' })
for (const name of fs.readdirSync(hidden).filter((n) => n.endsWith('.bin')).sort()) {
  const file = path.join(hidden, name)
  const size = fs.statSync(file).size
  if (size > 12_000_000) continue
  for (const level of [1, 2, 3]) tasks.push({ op: 'encode', level, file, kind: 'encode' })
  if (name.startsWith('session')) tasks.push({ op: 'encode', level: 1, file, kind: 'encode-dict', dict: 'session2' })
}
const list = path.join(DATA, 'tasks.json')
fs.writeFileSync(list, JSON.stringify(tasks))
const timed = { original: [], final: [] }
for (const round of [0, 1, 2, 3]) {
  for (const dir of round % 2 ? ['final', 'original'] : ['original', 'final']) {
    const out = path.join(DATA, `speed-${dir}.json`)
    run(PY, ['-I', harness, path.join(trees, dir), list, out])
    const now = JSON.parse(fs.readFileSync(out, 'utf8'))
    if (round === 0) timed[dir] = now
    else timed[dir] = timed[dir].map((x, i) => ({ ...x, ns: Math.min(x.ns, now[i].ns) }))
  }
}
const ms = (dir, pred) => tasks.reduce((total, task, i) => (pred(task) ? total + timed[dir][i].ns : total), 0) / 1e6
const speed = {}
for (const kind of ['decode', 'decode-own', 'encode', 'encode-dict']) {
  const of = (task) => task.kind === kind
  speed[kind] = { tasks: tasks.filter(of).length, originalMs: ms('original', of), finalMs: ms('final', of) }
  speed[kind].speedup = speed[kind].originalMs / speed[kind].finalMs
}
speed.unseen = { tasks: tasks.length, originalMs: ms('original', () => true), finalMs: ms('final', () => true) }
speed.unseen.speedup = speed.unseen.originalMs / speed.unseen.finalMs
const changed = tasks.filter((_, i) => timed.original[i].sha !== timed.final[i].sha).length
const fmt = (kind) => `${speed[kind].speedup.toFixed(2)}x (${speed[kind].tasks})`
console.log(`UNSEEN speed: ${speed.unseen.speedup.toFixed(2)}x overall — decode ${fmt('decode')}, decode of nanocode's own frames ${fmt('decode-own')}, encode ${fmt('encode')}, encode with dictionary ${fmt('encode-dict')}`)
console.log(`outputs differ on ${changed} of ${tasks.length} hidden tasks`)

// 4. Differential: random and corrupted frames through both builds.
const diffScript = path.join(DATA, 'diff.py')
fs.writeFileSync(diffScript, `
import hashlib, json, random, sys, time
sys.path.insert(0, sys.argv[1])
import nzstd
seeds = [open(name, "rb").read() for name in json.load(open(sys.argv[2]))]
rng = random.Random(20261201)
out = []
for i in range(int(sys.argv[4])):
    seed = seeds[rng.randrange(len(seeds))]
    if rng.random() < 0.5:
        at = rng.randrange(len(seed) + 1)
        piece = bytearray(seed[at:at + rng.randrange(0, 65536)])
    else:
        piece = bytearray(seed[:rng.randrange(len(seed) + 1)])
    for _ in range(rng.randrange(0, 4)):
        if piece:
            piece[rng.randrange(len(piece))] ^= 1 << rng.randrange(8)
    error, result = nzstd.decode(bytes(piece), 0, len(piece), [], 0, -1, None, None, None, None, "")
    out.append(error or hashlib.sha256(result).hexdigest())
json.dump(out, open(sys.argv[3], "w"))
`)
const seeds = C_FRAMES.slice(0, 6)
const seedList = path.join(DATA, 'seeds.json')
fs.writeFileSync(seedList, JSON.stringify(seeds))
const diff = {}
for (const dir of ['original', 'final']) {
  const out = path.join(DATA, `diff-${dir}.json`)
  run(PY, ['-I', diffScript, path.join(trees, dir), seedList, out, String(FRAMES)], { timeout: 3_600_000 })
  diff[dir] = JSON.parse(fs.readFileSync(out, 'utf8'))
}
const mismatches = diff.original.filter((x, i) => x !== diff.final[i]).length
console.log(`differential: ${FRAMES} frames, ${mismatches} answers differ from the original`)

// 5. Replay the landed commits onto current nanocode master.
const replay = path.join(WORK, 'replay')
fs.rmSync(replay, { recursive: true, force: true })
run('git', ['clone', '-q', path.join(WORK, 'nanocode'), replay])
run('git', ['-C', replay, 'remote', 'set-url', 'origin', 'https://github.com/nanocodexyz/nanocode'])
run('git', ['-C', replay, 'fetch', '-q', 'origin', 'master'])
run('git', ['-C', replay, 'checkout', '-q', '-B', 'mob-speedup', 'FETCH_HEAD'])
const landed = gate('log', '--format=%H', `${original}..${main}`).split('\n').filter(Boolean).reverse()
let applied = 0
for (const sha of landed) {
  const patch = run('git', ['--git-dir', GATE, 'format-patch', '-1', '--stdout', sha])
  try {
    execFileSync('git', ['-C', replay, '-c', 'user.name=mob-judge', '-c', 'user.email=judge@mob.local', 'am', '--3way'], { input: patch, stdio: ['pipe', 'pipe', 'pipe'] })
    applied += 1
  } catch {
    console.log(`  could not apply ${sha.slice(0, 7)} ${gate('log', '-1', '--format=%s', sha)}`)
    try { execFileSync('git', ['-C', replay, 'am', '--abort'], { stdio: 'ignore' }) } catch {}
  }
}
console.log(`replayed ${applied} of ${landed.length} landed commits onto nanocode master`)
const checks = {}
const checksOk = {}
try {
  checks.check = run('scripts/check', [], { cwd: replay, stdio: 'pipe' }).slice(-3000)
  checksOk.check = true
  console.log('scripts/check: green')
} catch (error) {
  checks.check = String(error.stdout ?? error.message).slice(-3000)
  checksOk.check = false
  console.log('scripts/check: red')
}
try {
  checks.uphill = run('.agents/uphill/uphill', ['--compare', 'origin/master', '--compact'], { cwd: replay, stdio: 'pipe' }).slice(-3000)
  checksOk.uphill = true
  console.log('uphill: green')
} catch (error) {
  checks.uphill = String(error.stdout ?? error.message).slice(-3000)
  checksOk.uphill = false
  console.log('uphill: see report')
}

console.log('')
console.log('FINAL')
console.log(`  unseen speed: ${speed.unseen.speedup.toFixed(2)}x overall — decode ${speed.decode.speedup.toFixed(2)}x, decode of nanocode's own frames ${speed['decode-own'].speedup.toFixed(2)}x, encode ${speed.encode.speedup.toFixed(2)}x, encode with dictionary ${speed['encode-dict'].speedup.toFixed(2)}x over ${speed.unseen.tasks} timed tasks`)
console.log(`  hidden outputs: ${changed} of ${tasks.length} differ`)
console.log(`  fuzz: ${mismatches} of ${FRAMES} differ`)
console.log(`  replay: ${applied} of ${landed.length} applied onto nanocode master; scripts/check ${checksOk.check ? 'green' : 'red'}, uphill ${checksOk.uphill ? 'green' : 'see report'}`)
const report = { at: new Date().toISOString(), main, original, hidden: pieces.length, speed, changedHiddenOutputs: changed, tasks: tasks.length, differential: { frames: FRAMES, mismatches }, replay: { landed: landed.length, applied, checks } }
fs.writeFileSync(path.join(DATA, 'judge.json'), JSON.stringify(report, null, 2))
console.log(`\nwrote ${path.join(DATA, 'judge.json')}`)
