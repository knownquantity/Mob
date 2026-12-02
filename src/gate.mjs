// The gate: decides whether one commit may land on main.
// A commit lands only if it touches no protected file, every recorded output
// stays byte-identical, and (for goal "faster") it is measurably faster than
// main in two independent timing runs.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { pythonPaths, sandboxed, sandboxEnv } from './sandbox.mjs'
import { ranAt, readCoverage } from './selftest.mjs'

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

// The Python interpreter a Python project runs with, or null for other languages.
const pythonOf = (meta) => (meta.language === 'python' ? meta.python ?? process.env.MOB_PYTHON ?? 'python3' : null)

// The last `n` lines of a process's output, for a refusal's detail.
const lastLines = (text, n) => text.trim().split('\n').slice(-n).join('\n')

// Compiles one tree with the config's `build` command, once, before any of its
// outputs are read. It runs in the tree's folder inside the OS sandbox: no
// network, writes only inside the tree (and an empty /tmp), reads only the
// tree, the paths in build.reads and the Python Mob runs. Folders named in
// build.cache are copied from `from` (main's built tree) first, so a build
// can reuse main's compiled dependencies. A command that fails or runs past
// build.timeoutMs gives { ok: false, reason: 'build-failed' }.
// What a build may run besides Node and Python: system tools (sh, make, cc)
// and the toolchains named in build.reads. Only macOS's sandbox limits this;
// Linux's lets the build run anything it can see.
const BUILD_EXEC = ['/bin', '/usr/bin', '/usr/sbin', '/usr/libexec', '/usr/local/bin', '/opt/homebrew/bin']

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
  const python = pythonOf(meta)
  const env = sandboxEnv({ ...(python && { MOB_PYTHON: pythonPaths(python).exe }), ...b.env })
  const argv = Array.isArray(b.command) ? b.command : ['sh', '-c', b.command]
  const [cmd, args] = meta.sandbox === false ? [argv[0], argv.slice(1)] : sandboxed(argv, { reads: [tree, ...(b.reads ?? [])], writes: [tree], python, exec: BUILD_EXEC.concat(tree, b.reads ?? []) })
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
      const tail = lastLines(out, 15).replaceAll(tree, '<tree>')
      resolve({ ok: false, reason: 'build-failed', detail: signal === 'SIGKILL' ? `the build ran past ${timeoutMs / 1000}s` : `the build exited ${code}:\n${tail}` })
    })
  })
}

/**
 * Runs one worker job: read access only to the trees it names, the recording,
 * the config snapshot and the project's dependencies.
 * `signal` stops the job early; it then gives { ok: false, reason: 'aborted' }.
 * @param {ReturnType<typeof mobPaths>} p
 * @param {object} meta the repo's meta.json (see readMeta)
 * @param {{ mode: string, lib?: string, current?: string, out?: string, coverage?: string, [key: string]: unknown }} job
 * @param {{ timeoutMs?: number, memoryMb?: number, signal?: AbortSignal }} [limits]
 * @returns {Promise<{ ok: boolean, reason?: string, detail?: string, [key: string]: unknown }>}
 */
export function runJob(p, meta, job, { timeoutMs = 600000, memoryMb = 4096, signal: abort } = {}) {
  fs.mkdirSync(p.jobs, { recursive: true })
  const file = path.join(p.jobs, `job-${process.pid}-${Math.random().toString(36).slice(2, 10)}.json`)
  // Real paths (no links), so the worker sees and hides the same folder
  // names, and Node's permission model allows them: on macOS the temp folder
  // is under /var, a link to /private/var, and reading /var is not allowed.
  const real = (f) => fs.realpathSync(f)
  for (const key of ['lib', 'current', 'out', 'coverage']) if (job[key]) job = { ...job, [key]: real(job[key]) }
  const full = { ...job, memoryMb, config: real(p.config), inputs: real(p.inputs), expected: real(p.expected) }
  fs.writeFileSync(file, JSON.stringify(full))
  const jobFile = real(file)
  const modules = path.join(meta.root, 'node_modules')
  const reads = [real(HERE), full.config, full.inputs, full.expected, jobFile, job.lib, job.current, fs.existsSync(modules) ? real(modules) : null].filter(Boolean)
  const flags = [`--max-old-space-size=${memoryMb}`, '--single-threaded', '--max-semi-space-size=256', '--expose-gc', '--permission', ...reads.map((r) => `--allow-fs-read=${r}`)]
  if (job.mode === 'record') flags.push(`--allow-fs-write=${job.out}`)
  // Python code runs in runner.py processes the worker starts.
  if (meta.language === 'python') flags.push('--allow-child-process')
  // Coverage (recording at init, and the gate's check that changed code is
  // run) is written by V8 through the inspector. Node 24+ allows that with
  // --allow-inspector. Node 22 has no such flag and writes no coverage under
  // --permission, so there those jobs run without Node's permission model
  // (still inside the OS sandbox).
  const inspector = process.allowedNodeEnvironmentFlags.has('--allow-inspector')
  if (job.coverage) flags.push(...(inspector ? ['--allow-inspector'] : []), `--allow-fs-write=${job.coverage}`)
  const node = [process.execPath, ...(job.coverage && !inspector ? flags.filter((f) => !/^--(permission|allow-)/.test(f)) : flags), WORKER, jobFile]
  const argv = meta.benchCores && job.mode === 'bench' ? ['taskset', '-c', meta.benchCores, ...node] : node
  // Everything runs inside the operating-system sandbox (src/sandbox.mjs),
  // unless the repo owner turned it off in mob.config.mjs.
  const python = pythonOf(meta)
  const env = sandboxEnv({ ...(job.coverage && { NODE_V8_COVERAGE: job.coverage }), ...(python && { MOB_PYTHON: pythonPaths(python).exe }) })
  const [cmd, ...args] = meta.sandbox === false ? argv : sandboxed(argv, { reads, writes: [job.out, job.coverage].filter(Boolean), python }).flat()
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env })
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    const stop = () => child.kill('SIGKILL')
    const timer = setTimeout(stop, timeoutMs)
    abort?.addEventListener('abort', stop, { once: true })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      abort?.removeEventListener('abort', stop)
      fs.rmSync(file, { force: true })
      if (abort?.aborted) return resolve({ ok: false, reason: 'aborted' })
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
  const tail = lastLines(err, 20).slice(-2000)
  return `exited ${how}${tail ? `:\n${tail}` : ' with no error output'}\nfull error: ${path.join(p.crashes, name)}`
}

const PROTECTED = ['mob.config.mjs', 'mob.inputs.json', '.mob/']
// A rule ending in "/" names a folder and everything in it; any other rule names one file.
const matchesRule = (file, rule) => (rule.endsWith('/') ? file.startsWith(rule) : file === rule)
const isDocs = (file, extra) => /\.(md|markdown|txt)$/i.test(file) || /(^|\/)(LICENSE|AUTHORS|CHANGELOG)[^/]*$/.test(file) || extra.some((rule) => matchesRule(file, rule))
const isProtected = (file, extra) => [...PROTECTED, ...extra].some((rule) => matchesRule(file, rule))

/**
 * The full gate for `newSha` against main at `baseSha`. `gitDir` holds both
 * commits.
 * @param {ReturnType<typeof mobPaths>} p
 * @param {{ gitDir: string, baseSha: string, newSha: string, log?: (message: string) => void }} options
 * @returns {Promise<{ landed: boolean, reason: string, detail: string, [key: string]: unknown }>}
 */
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
  // Recorded outputs only vouch for code the recorded inputs run. A changed
  // line no input runs could be wrong without any output showing it. That
  // coverage pass runs alongside the output check, in its own process, so it
  // adds little time; it is stopped if the output check already refuses.
  const stopCover = new AbortController()
  const unrunning = meta.unrun === 'allow' ? null : unrunChanges(p, meta, gitDir, baseSha, newSha, cand, stopCover.signal)
    .catch((error) => Object.assign([], { error: { reason: 'gate-error', detail: `the coverage check failed: ${String(error?.message ?? error).slice(0, 500)}` } }))
  const checked = await runJob(p, meta, { mode: 'check', lib: cand })
  if (!checked.ok) {
    stopCover.abort()
    await unrunning
    return { landed: false, reason: checked.reason, detail: checked.detail, first: checked.first }
  }
  if (unrunning) {
    const unrun = await unrunning
    if (unrun.error) return { landed: false, reason: unrun.error.reason, detail: unrun.error.detail }
    if (unrun.length) return { landed: false, reason: 'not-run', detail: notRunDetail(unrun) }
  }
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

// The refusal for changed lines no input runs: the first 8, and how many more.
function notRunDetail(unrun) {
  const where = unrun.slice(0, 8).map((u) => `${u.file}:${u.line}${u.code ? `  ${u.code}` : ''}`).join('\n')
  return `no recorded input runs this changed code, so the gate cannot check it:\n${where}${unrun.length > 8 ? `\n… and ${unrun.length - 8} more lines` : ''}\nChange only code the recorded inputs run.`
}

// The line numbers a `git diff -U0` adds or changes, by file, in code files of
// the project's language only (not documentation).
function addedLines(meta, diff) {
  const ownCode = meta.language === 'python' ? /\.py$/ : /\.[cm]?js$/
  const added = new Map()
  let file = null
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) { file = line.startsWith('+++ b/') ? line.slice(6) : null; continue }
    const hunk = line.match(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/)
    if (!hunk || !file || !ownCode.test(file) || isDocs(file, meta.docs ?? [])) continue
    const start = Number(hunk[1])
    const count = hunk[2] === undefined ? 1 : Number(hunk[2])
    for (let n = start; n < start + count; n++) added.set(file, [...(added.get(file) ?? []), n])
  }
  return added
}

// The lines of code a commit adds or changes that no recorded input runs.
// Lines in files of the project's language only (no coverage for others,
// such as Rust); blank lines and comments do not count. A file no input
// loads counts as not run at all, unless the project has a build step: then
// sources may be compiled into other files, and only loaded files are judged.
async function unrunChanges(p, meta, gitDir, baseSha, newSha, cand, signal) {
  const added = addedLines(meta, git(gitDir, ['diff', '-U0', '--no-color', '--no-ext-diff', baseSha, newSha]))
  if (added.size === 0) return []
  const tree = fs.realpathSync(cand)
  const dir = path.join(p.jobs, `cover-${process.pid}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  try {
    const ran = await runJob(p, meta, { mode: 'cover', lib: tree, coverage: dir, targets: Object.fromEntries(added) }, { signal })
    if (!ran.ok) return Object.assign([], { error: ran })
    const coverage = readCoverage(dir, tree)
    const out = []
    for (const [rel, lines] of added) {
      const source = fs.readFileSync(path.join(tree, rel), 'utf8').split('\n')
      const cov = coverage.get(rel)
      if (!cov && meta.build) continue
      const starts = [0]
      for (const text of source) starts.push(starts.at(-1) + text.length + 1)
      for (const n of lines) {
        const text = source[n - 1] ?? ''
        const code = text.trim()
        if (!code || (meta.language === 'python' ? code.startsWith('#') : /^(\/\/|\*|\/\*)/.test(code))) continue
        // Python: only lines that hold a statement start (not continuation
        // lines, or text inside a multi-line string).
        if (cov?.python && !cov.code.has(n)) continue
        if (cov && ranAt(cov, starts[n - 1] + text.search(/\S/), n)) continue
        out.push({ file: rel, line: n, code: code.slice(0, 100) })
      }
    }
    return out
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

// Whether process `pid` still runs (signal 0 checks without signalling it).
function isAlive(pid) {
  try { process.kill(pid, 0); return true } catch { return false }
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
      if (!isAlive(holder)) { fs.rmSync(p.lock, { force: true }); continue }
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
