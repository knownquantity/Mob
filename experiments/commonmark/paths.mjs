// Shared paths and the job runner for the push-to-main experiment.
// The work directory holds the downloaded commonmark.js (untrusted data), the
// private target repo whose main the swarm lands on, the recording, the run
// state, and, separately, the hidden spec tests the swarm never sees.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '../..')
export const WORK = process.env.PUSHMAIN_DIR ?? path.join(ROOT, 'experiments/.work/commonmark')
export const TARGET = path.join(WORK, 'target')
export const ORIGINAL = path.join(WORK, 'original')
export const HIDDEN = path.join(WORK, 'hidden/test')
export const DATA = path.join(WORK, 'data')
export const CANDIDATES = path.join(WORK, 'candidates')
export const MAINS = path.join(WORK, 'mains')
export const CORPUS = path.join(DATA, 'corpus.json')
export const EXPECTED = path.join(DATA, 'expected.json')
export const STATE = path.join(DATA, 'state.json')
export const EVENTS = path.join(DATA, 'events.jsonl')
const WORKER = path.join(HERE, 'worker.mjs')

// Cores: written for 8 (override with PUSHMAIN_BENCH_CORES / PUSHMAIN_CHECK_CORES). Timing gets 6-7 to itself; output checks and profiles
// share 0-4; the orchestrator runs on 5.
export const BENCH_CORES = process.env.PUSHMAIN_BENCH_CORES ?? '6,7'
export const CHECK_CORES = process.env.PUSHMAIN_CHECK_CORES ?? '0-4'

// Every job runs under Node's permission model: it may read only the libs it
// was given, the corpus and recording, the dependencies, and this harness. The
// hidden spec tests are readable only by the final 'hidden' job.
export function runJob(job, { cores, timeoutMs = 180000 } = {}) {
  const dir = path.join(DATA, 'jobs')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `job-${process.pid}-${Math.random().toString(36).slice(2, 10)}.json`)
  fs.writeFileSync(file, JSON.stringify(job))
  const reads = [DATA, path.join(WORK, 'node_modules'), path.join(WORK, 'package.json'), HERE, path.join(ROOT, 'package.json'), ...[job.lib, job.candidate, job.current].filter(Boolean)]
  if (job.mode === 'hidden') reads.push(job.hiddenDir)
  const flags = ['--max-old-space-size=2048', ...(process.env.PUSHMAIN_NODE_FLAGS ?? '--single-threaded --max-semi-space-size=256').split(' ').filter(Boolean), '--expose-gc', '--permission', ...reads.map((p) => `--allow-fs-read=${p}`)]
  if (job.mode === 'profile') flags.push('--allow-inspector')
  if (job.mode === 'record') flags.push(`--allow-fs-write=${DATA}`)
  const node = [process.execPath, ...flags, WORKER, file]
  const argv = cores ? ['taskset', ['-c', cores, ...node]] : [node[0], node.slice(1)]
  return new Promise((resolve) => {
    const child = spawn(argv[0], argv[1], { stdio: ['ignore', 'pipe', 'pipe'] })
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
