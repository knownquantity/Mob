// Profiles a tree (current main) on a sample of the recorded inputs, inside
// Mob's OS sandbox, since the code may be the model's. Returns the top
// functions by self time: V8's CPU profiler for JavaScript, cProfile for Python.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { sandboxed, sandboxEnv } from '../../src/sandbox.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SAMPLE = 200

/**
 * @param {string} repo the task's repo (its .mob holds the config snapshot and inputs)
 * @param {string} tree the exported tree to profile
 * @param {{ language: string, top?: number }} options
 * @returns {{ ok: boolean, rows?: { fn: string, selfPct: number }[], error?: string }}
 */
export async function profileTree(repo, tree, { language, top = 30 }) {
  const mobDir = path.join(repo, '.mob')
  // The contract is the task's own file (protected from the model).
  const config = (await import(pathToFileURL(path.join(mobDir, 'config.mjs')).href)).default
  // The sandbox hides /tmp, so the result file is under .mob.
  fs.mkdirSync(path.join(mobDir, 'bench'), { recursive: true })
  const out = fs.mkdtempSync(path.join(mobDir, 'bench', 'profile-'))
  const result = path.join(out, 'profile.json')
  fs.writeFileSync(result, '')
  const real = (p) => fs.realpathSync(p)
  const modules = path.join(repo, 'node_modules')
  const reads = [real(tree), real(path.join(mobDir, 'config.mjs')), real(path.join(mobDir, 'inputs.json')), HERE, fs.existsSync(modules) ? real(modules) : null].filter(Boolean)
  const argv = language === 'python'
    ? ['python3', '-I', '-B', path.join(HERE, 'profile_python.py'), real(tree), config.entry, config.function, real(path.join(mobDir, 'inputs.json')), result, String(SAMPLE), String(top)]
    : [process.execPath, path.join(HERE, 'profile-worker.mjs'), real(tree), real(path.join(mobDir, 'config.mjs')), real(path.join(mobDir, 'inputs.json')), result, String(SAMPLE), String(top)]
  const [cmd, ...args] = sandboxed(argv, { reads, writes: [result], python: language === 'python' ? 'python3' : null }).flat()
  const run = spawnSync(cmd, args, { env: sandboxEnv(), encoding: 'utf8', timeout: 300e3 })
  try {
    const rows = JSON.parse(fs.readFileSync(result, 'utf8'))
    return { ok: true, rows }
  } catch {
    return { ok: false, error: `profiling failed: ${(run.stderr || run.error?.message || '').trim().split('\n').slice(-3).join(' ').slice(0, 300)}` }
  } finally {
    fs.rmSync(out, { recursive: true, force: true })
  }
}
