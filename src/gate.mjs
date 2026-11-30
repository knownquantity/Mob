// The gate: decides whether one commit may land on main.
// A commit lands only if it touches no protected file, every recorded output
// stays byte-identical, and (for goal "faster") it is measurably faster than
// main in two independent timing runs.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { pythonPaths, sandboxed, sandboxEnv } from './sandbox.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORKER = path.join(HERE, 'worker.mjs')

export function mobPaths(mobDir) {
  return {
    dir: mobDir,
    config: path.join(mobDir, 'config.mjs'),
    inputs: path.join(mobDir, 'inputs.json'),
    expected: path.join(mobDir, 'expected.json'),
    meta: path.join(mobDir, 'meta.json'),
    log: path.join(mobDir, 'log.jsonl'),
    gate: path.join(mobDir, 'gate.git'),
    trees: path.join(mobDir, 'trees'),
    jobs: path.join(mobDir, 'jobs'),
    lock: path.join(mobDir, 'lock'),
    pending: path.join(mobDir, 'pending'),
    crashes: path.join(mobDir, 'crashes'),
    selftest: path.join(mobDir, 'selftest.json')
  }
}

export const readMeta = (p) => JSON.parse(fs.readFileSync(p.meta, 'utf8'))

// git without the hook's GIT_DIR leaking into commands aimed at another repo.
// GIT_OBJECT_DIRECTORY and GIT_ALTERNATE_OBJECT_DIRECTORIES stay, so commits
// still in a push's quarantine are readable.
export function git(gitDir, args, options = {}) {
  const env = { ...process.env }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  return execFileSync('git', ['--git-dir', gitDir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, env, ...options }).trim()
}

// Writes a commit's files to trees/<sha> (once), with the project's
// node_modules linked in so the code can load its dependencies.
export function exportTree(p, gitDir, sha, repoRoot) {
  const dest = path.join(p.trees, sha)
  if (fs.existsSync(path.join(dest, '.mob-complete'))) return dest
  fs.rmSync(dest, { recursive: true, force: true })
  fs.mkdirSync(dest, { recursive: true })
  const env = { ...process.env }
  delete env.GIT_DIR
  const tar = execFileSync('git', ['--git-dir', gitDir, 'archive', '--format=tar', sha], { maxBuffer: 1 << 30, env })
  execFileSync('tar', ['-x', '-C', dest], { input: tar })
  // Only buildTree may say a tree is built; a committed marker would skip the build.
  fs.rmSync(path.join(dest, '.mob-built'), { force: true })
  const modules = path.join(repoRoot, 'node_modules')
  // Linked to the real folder: node_modules is often itself a link (pnpm, monorepos).
  if (fs.existsSync(modules) && !fs.existsSync(path.join(dest, 'node_modules'))) fs.symlinkSync(fs.realpathSync(modules), path.join(dest, 'node_modules'))
  fs.writeFileSync(path.join(dest, '.mob-complete'), '')
  return dest
}

// Compiles one tree with the config's `build` command, once, before any of its
// outputs are read. It runs in the tree's folder inside the OS sandbox: no
// network, writes only inside the tree (and an empty /tmp), reads only the
// tree, the paths in build.reads and the Python Mob runs. Folders named in
// build.cache are copied from `from` (main's built tree) first, so a build
// can reuse main's compiled dependencies. A command that fails or runs past
// build.timeoutMs gives { ok: false, reason: 'build-failed' }.
export function buildTree(meta, tree, from = null) {
  const b = meta.build
  const marker = path.join(tree, '.mob-built')
  if (!b || fs.existsSync(marker)) return Promise.resolve({ ok: true })
  if (from) {
    for (const rel of b.cache ?? []) {
      const src = path.join(from, rel)
      const dest = path.join(tree, rel)
      if (fs.existsSync(src) && !fs.existsSync(dest)) fs.cpSync(src, dest, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true })
    }
  }
  const python = meta.language === 'python' ? meta.python ?? process.env.MOB_PYTHON ?? 'python3' : null
  const env = sandboxEnv({ ...(python && { MOB_PYTHON: pythonPaths(python).exe }), ...b.env })
  const argv = Array.isArray(b.command) ? b.command : ['sh', '-c', b.command]
  const [cmd, args] = meta.sandbox === false ? [argv[0], argv.slice(1)] : sandboxed(argv, { reads: [tree, ...(b.reads ?? [])], writes: [tree], python })
  const timeoutMs = b.timeoutMs ?? 900000
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: tree, stdio: ['ignore', 'pipe', 'pipe'], env })
    let out = ''
    const keep = (chunk) => { out = (out + chunk).slice(-20000) }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      if (code === 0) { fs.writeFileSync(marker, ''); return resolve({ ok: true }) }
      const tail = out.trim().split('\n').slice(-15).join('\n').replaceAll(tree, '<tree>')
      resolve({ ok: false, reason: 'build-failed', detail: signal === 'SIGKILL' ? `the build ran past ${timeoutMs / 1000}s` : `the build exited ${code}:\n${tail}` })
    })
  })
}

// Runs one worker job: read access only to the trees it names, the recording,
// the config snapshot and the project's dependencies.
export function runJob(p, meta, job, { timeoutMs = 600000, memoryMb = 4096 } = {}) {
  fs.mkdirSync(p.jobs, { recursive: true })
  const file = path.join(p.jobs, `job-${process.pid}-${Math.random().toString(36).slice(2, 10)}.json`)
  // Real paths (no links), so the worker sees and hides the same folder names.
  for (const key of ['lib', 'current']) if (job[key]) job = { ...job, [key]: fs.realpathSync(job[key]) }
  const full = { ...job, memoryMb, config: p.config, inputs: p.inputs, expected: p.expected }
  fs.writeFileSync(file, JSON.stringify(full))
  const modules = path.join(meta.root, 'node_modules')
  const reads = [HERE, p.config, p.inputs, p.expected, file, job.lib, job.current, fs.existsSync(modules) ? fs.realpathSync(modules) : null].filter(Boolean)
  const flags = [`--max-old-space-size=${memoryMb}`, '--single-threaded', '--max-semi-space-size=256', '--expose-gc', '--permission', ...reads.map((r) => `--allow-fs-read=${r}`)]
  if (job.mode === 'record') flags.push(`--allow-fs-write=${job.out}`)
  // Python code runs in runner.py processes the worker starts.
  if (meta.language === 'python') flags.push('--allow-child-process')
  // Coverage is only for recording main at init, which runs the repo owner's
  // own committed code; V8 writes it through the inspector. Node 24+ allows
  // that with --allow-inspector. Node 22 has no such flag and writes no
  // coverage under --permission, so there this one job runs without Node's
  // permission model (still inside the OS sandbox).
  const inspector = process.allowedNodeEnvironmentFlags.has('--allow-inspector')
  if (job.coverage) flags.push(...(inspector ? ['--allow-inspector'] : []), `--allow-fs-write=${job.coverage}`)
  const node = [process.execPath, ...(job.coverage && !inspector ? flags.filter((f) => !/^--(permission|allow-)/.test(f)) : flags), WORKER, file]
  const argv = meta.benchCores && job.mode === 'bench' ? ['taskset', '-c', meta.benchCores, ...node] : node
  // Everything runs inside the operating-system sandbox (src/sandbox.mjs),
  // unless the repo owner turned it off in mob.config.mjs.
  const python = meta.language === 'python' ? meta.python ?? process.env.MOB_PYTHON ?? 'python3' : null
  const env = sandboxEnv({ ...(job.coverage && { NODE_V8_COVERAGE: job.coverage }), ...(python && { MOB_PYTHON: pythonPaths(python).exe }) })
  const [cmd, ...args] = meta.sandbox === false ? argv : sandboxed(argv, { reads, writes: [job.out, job.coverage].filter(Boolean), python }).flat()
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env })
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      fs.rmSync(file, { force: true })
      try { return resolve(JSON.parse(out.trim().split('\n').at(-1))) } catch {}
      if (signal === 'SIGKILL') return resolve({ ok: false, reason: 'timeout', detail: `no result within ${timeoutMs / 1000}s`, partial: out })
      resolve({ ok: false, reason: 'crash', detail: crashDetail(p, job, code ?? signal, err, out) })
    })
  })
}

// A crash keeps its whole error in .mob/crashes/, and the refusal shows the
// last lines and names that file.
function crashDetail(p, job, how, err, out) {
  fs.mkdirSync(p.crashes, { recursive: true })
  const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${path.basename(job.lib ?? 'job').slice(0, 12)}-${job.mode}.log`
  fs.writeFileSync(path.join(p.crashes, name), `exited ${how}\n\n--- stderr ---\n${err}\n--- stdout ---\n${out}`)
  const tail = err.trim().split('\n').slice(-20).join('\n').slice(-2000)
  return `exited ${how}${tail ? `:\n${tail}` : ' with no error output'}\nfull error: ${path.join(p.crashes, name)}`
}

const PROTECTED = ['mob.config.mjs', 'mob.inputs.json', '.mob/']
const isDocs = (file, extra) => /\.(md|markdown|txt)$/i.test(file) || /(^|\/)(LICENSE|AUTHORS|CHANGELOG)[^/]*$/.test(file) || extra.some((rule) => (rule.endsWith('/') ? file.startsWith(rule) : file === rule))
const isProtected = (file, extra) => [...PROTECTED, ...extra].some((rule) => (rule.endsWith('/') ? file.startsWith(rule) : file === rule))

// The full gate for `newSha` against main at `baseSha`. `gitDir` holds both
// commits. Returns { landed, reason, detail, ... }.
export async function judge(p, { gitDir, baseSha, newSha, log = () => {} }) {
  const meta = readMeta(p)
  if (baseSha === newSha) return { landed: false, reason: 'no-change', detail: 'the commit is main itself' }
  try { git(gitDir, ['merge-base', '--is-ancestor', baseSha, newSha]) } catch {
    return { landed: false, reason: 'stale', detail: 'not built on the current main; fetch mob main, rebase, and push again' }
  }
  const changed = git(gitDir, ['diff', '--name-only', baseSha, newSha]).split('\n').filter(Boolean)
  if (changed.length === 0) return { landed: false, reason: 'no-change', detail: 'no files differ from main' }
  const touched = changed.filter((file) => isProtected(file, meta.protect ?? []))
  if (touched.length) return { landed: false, reason: 'protected', detail: `changes protected file(s): ${touched.join(', ')}` }

  const base = exportTree(p, gitDir, baseSha, meta.root)
  const cand = exportTree(p, gitDir, newSha, meta.root)
  if (meta.build) {
    log('building…')
    const built = (await buildTree(meta, base)).ok ? await buildTree(meta, cand, base) : { ok: false, reason: 'build-failed', detail: 'main itself no longer builds on this machine' }
    if (!built.ok) return { landed: false, reason: built.reason, detail: built.detail }
  }
  log('checking recorded outputs…')
  const checked = await runJob(p, meta, { mode: 'check', lib: cand })
  if (!checked.ok) return { landed: false, reason: checked.reason, detail: checked.detail, first: checked.first }
  // Documentation cannot make code faster or slower, so it lands untimed.
  if (changed.every((file) => isDocs(file, meta.docs ?? []))) return { landed: true, reason: 'docs-only', detail: `only documentation changed; all ${meta.inputs} recorded outputs identical` }
  if (meta.goal !== 'faster') return { landed: true, reason: 'identical', detail: `all ${meta.inputs} recorded outputs identical` }
  const timings = []
  for (const run of [1, 2]) {
    log(`timing against main (run ${run} of 2)…`)
    const t = await runJob(p, meta, { mode: 'bench', lib: cand, current: base, samples: meta.samples, minMs: meta.minMs, alpha: meta.alpha })
    if (!t.ok) return { landed: false, reason: t.reason, detail: t.detail }
    timings.push(t)
    if (t.lower < meta.minSpeedup) {
      const reason = run === 1 ? 'not-faster' : 'not-reproducible'
      const detail = `${t.speedup.toFixed(3)}× vs main (95% lower bound ${t.lower.toFixed(3)}×, needs ≥ ${meta.minSpeedup}×)${run === 2 ? ' on the second timing run' : ''}`
      return { landed: false, reason, detail, speedup: t.speedup, lower: t.lower }
    }
  }
  const speedup = Math.min(...timings.map((t) => t.speedup))
  return { landed: true, reason: 'faster', detail: `${speedup.toFixed(3)}× faster than main, all ${meta.inputs} recorded outputs identical`, speedup, lower: Math.min(...timings.map((t) => t.lower)) }
}

// Serializes gate runs: one check at a time, so timings never overlap.
// When handOff(result) is true, the lock passes to the parent process instead
// of being freed: the pre-receive hook hands it to git's receive-pack, so no
// other push is judged until git has moved main (or failed to) and exited.
export async function withLock(p, fn, { handOff } = {}) {
  for (;;) {
    try {
      fs.writeFileSync(p.lock, String(process.pid), { flag: 'wx' })
      break
    } catch {
      const holder = Number(fs.readFileSync(p.lock, 'utf8') || 0)
      let alive = false
      try { process.kill(holder, 0); alive = true } catch {}
      if (!alive) { fs.rmSync(p.lock, { force: true }); continue }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
  let kept = false
  try {
    const result = await fn()
    if (handOff?.(result)) { fs.writeFileSync(p.lock, String(process.ppid)); kept = true }
    return result
  } finally { if (!kept) fs.rmSync(p.lock, { force: true }) }
}

export function appendLog(p, entry) {
  fs.appendFileSync(p.log, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n')
}

export function readLog(p) {
  if (!fs.existsSync(p.log)) return []
  return fs.readFileSync(p.log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
}
