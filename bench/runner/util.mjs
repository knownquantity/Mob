// Small helpers shared by the keys and the runner.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const BENCH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const REPO = path.resolve(BENCH, '..')
export const MOB = path.join(REPO, 'bin', 'mob.mjs')
export const CACHE = path.join(BENCH, '.work', 'cache')
// Hidden holdouts live outside the repo and outside every model workspace.
export const HOLDOUT = process.env.MOB_BENCH_HOLDOUT ?? path.join(process.env.HOME, '.mobbench-holdout')

export const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')
export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
export const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 1) + '\n'); fs.renameSync(file + '.tmp', file) }

// The local repos the bench makes are never pushed to GitHub; one fixed
// identity keeps their commits (and so their hashes) the same on every run.
const IDENTITY = ['-c', 'user.name=MobBench', '-c', 'user.email=bench@mob.computer', '-c', 'commit.gpgsign=false']
export const git = (cwd, args, options = {}) => execFileSync('git', ['-C', cwd, ...IDENTITY, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, ...options }).trim()

// Downloads `url` once into the cache and checks its SHA-256.
export async function fetchPinned(url, expected) {
  fs.mkdirSync(CACHE, { recursive: true })
  const file = path.join(CACHE, expected)
  if (!fs.existsSync(file)) {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`download failed: ${url} (HTTP ${response.status})`)
    const data = Buffer.from(await response.arrayBuffer())
    if (sha256(data) !== expected) throw new Error(`${url} has SHA-256 ${sha256(data)}, expected ${expected}`)
    fs.writeFileSync(file, data)
  }
  if (sha256(fs.readFileSync(file)) !== expected) throw new Error(`cached ${file} does not match its SHA-256`)
  return file
}

// Runs the repo's own `mob` (pinned to this checkout) in `cwd`.
export function mob(cwd, args, env = {}) {
  return execFileSync(process.execPath, [MOB, ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, NO_COLOR: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
}
