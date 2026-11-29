// Shared paths and the job runner for the Prettier push-to-main experiment
// (adapted from experiments/commonmark/paths.mjs, the commonmark.js run).
// The work directory holds the downloaded Prettier source (untrusted data), the
// private target repo whose main the swarm lands on, the recording, the run
// state, and, separately, the hidden official tests and the real-world holdout,
// which gate jobs cannot read.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '../..')
export const WORK = process.env.PUSHMAIN_DIR ?? path.join(ROOT, 'experiments/.work/prettier')
export const VERSION = '3.10.1'
export const TARGET = path.join(WORK, 'target')
export const ORIGINAL = path.join(WORK, 'original')
export const HIDDEN = path.join(WORK, 'hidden')
export const HOLDOUT = path.join(WORK, 'holdout')
export const DATA = path.join(WORK, 'data')
export const CANDIDATES = path.join(WORK, 'candidates')
export const MAINS = path.join(WORK, 'mains')
export const CORPUS = path.join(DATA, 'corpus.json')
export const EXPECTED = path.join(DATA, 'expected.json')
export const WORKLOAD = path.join(DATA, 'workload.json')
export const STATE = path.join(DATA, 'state.json')
export const EVENTS = path.join(DATA, 'events.jsonl')
const WORKER = path.join(HERE, 'worker.mjs')

// Cores: written for 8 (override with PUSHMAIN_BENCH_CORES / PUSHMAIN_CHECK_CORES). Timing gets 6-7 to itself; output checks and profiles
// share 0-4; the orchestrator runs on 5.
export const BENCH_CORES = process.env.PUSHMAIN_BENCH_CORES ?? '6,7'
export const CHECK_CORES = process.env.PUSHMAIN_CHECK_CORES ?? '0-4'

// Every job runs under Node's permission model: it may read only the Prettier
// copies it was given, the corpus and recording, the dependencies, and this
// harness. The hidden tests and the holdout are not readable.
// Unlike the commonmark.js run (--single-threaded), V8's GC helper threads stay
// on: Prettier allocates far more per call, and with the helpers on the second
// timing core the A/A spread fell from 3-6% to 2-4% and runs got 25% faster.
export function runJob(job, { cores, timeoutMs = 300000 } = {}) {
  const dir = path.join(DATA, 'jobs')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `job-${process.pid}-${Math.random().toString(36).slice(2, 10)}.json`)
  fs.writeFileSync(file, JSON.stringify(job))
  const reads = [DATA, path.join(WORK, 'node_modules'), path.join(WORK, 'package.json'), HERE, path.join(ROOT, 'package.json'), ...[job.lib, job.candidate, job.current].filter(Boolean)]
  const flags = ['--max-old-space-size=4096', ...(process.env.PUSHMAIN_NODE_FLAGS ?? '--max-semi-space-size=64').split(' ').filter(Boolean), '--expose-gc', '--permission', '--allow-addons', ...reads.map((p) => `--allow-fs-read=${p}`)]
  // Only the end-of-run holdout jobs, which the orchestrator creates after the
  // swarm has stopped, may read the holdout.
  if (job.holdoutDir) flags.push(`--allow-fs-read=${job.holdoutDir}`)
  if (job.mode === 'profile') flags.push('--allow-inspector')
  if (job.mode === 'record') flags.push(`--allow-fs-write=${DATA}`)
  const node = [process.execPath, ...flags, WORKER, file]
  const argv = cores ? ['taskset', ['-c', cores, ...node]] : [node[0], node.slice(1)]
  return new Promise((resolve) => {
    // Jobs time the source as it is: NODE_ENV is never set, so Prettier's
    // development-only checks stay in, whatever the parent's environment.
    const env = { ...process.env }
    delete env.NODE_ENV
    const child = spawn(argv[0], argv[1], { stdio: ['ignore', 'pipe', 'pipe'], env })
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      fs.rmSync(file, { force: true })
      const line = out.trim().split('\n').at(-1)
      try { return resolve(JSON.parse(line)) } catch {}
      resolve({ ok: false, stage: signal === 'SIGKILL' ? 'timeout' : 'crash', reason: signal === 'SIGKILL' ? `no result within ${timeoutMs / 1000}s (hang or extreme slowness)` : `worker exited ${code}: ${err.trim().split('\n').slice(-3).join(' ').slice(0, 300)}` })
    })
  })
}
