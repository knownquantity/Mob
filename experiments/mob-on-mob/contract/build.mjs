// The Mob-on-Mob gate's build step: runs every scenario in scenarios.mjs
// against this tree's own bin/mob.mjs and writes the normalized results to
// .mob-out/results.json, which entry.mjs serves to the gate's run().
// It runs here, not in run(), because the gate's worker may not start
// processes. Each scenario gets its own temp folder, removed afterwards.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { SCENARIOS } from './scenarios.mjs'

const TREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MOB = path.join(TREE, 'bin/mob.mjs')
const FIXTURES = path.join(TREE, 'mob-contract/fixtures.tar')
const OUT = path.join(TREE, '.mob-out')
const PARALLEL = Number(process.env.MOB_ON_MOB_PARALLEL ?? 3)
const STEP_TIMEOUT_MS = 180000
// The prefix fixtures.tar was made under; relocate() rewrites it.
const FIXTURE_ROOT = '/mob-on-mob-fixtures'

const baseEnv = (home) => ({
  PATH: process.env.PATH, HOME: home, LANG: 'C.UTF-8', TZ: 'UTC', NO_COLOR: '1', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z'
})

function exec(cmd, args, { cwd, env }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (c) => { stdout += c })
    child.stderr.on('data', (c) => { stderr += c })
    const timer = setTimeout(() => child.kill('SIGKILL'), STEP_TIMEOUT_MS)
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code: signal ? `signal ${signal}` : code, stdout, stderr }) })
  })
}

// Prepared gates hold absolute paths (meta.json, hooks, the mob remote).
// Point them at this scenario's folder, and the hooks at the candidate CLI.
function relocate(dir) {
  for (const name of fs.readdirSync(dir)) {
    const mob = path.join(dir, name, '.mob')
    if (!fs.existsSync(mob)) continue
    const swap = (file) => { if (fs.existsSync(file)) fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll(FIXTURE_ROOT, dir)) }
    swap(path.join(mob, 'meta.json'))
    swap(path.join(dir, name, '.git/config'))
    swap(path.join(mob, 'gate.git/config'))
    for (const hook of ['pre-receive', 'post-receive']) {
      const file = path.join(mob, 'gate.git/hooks', hook)
      fs.writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${MOB}" hook ${hook} "${mob}"\n`)
      fs.chmodSync(file, 0o755)
    }
  }
}

export function normalize(text, dir) {
  let s = text
  for (const [from, to] of [[fs.realpathSync(dir), '<dir>'], [dir, '<dir>'], [TREE, '<mob>'], [process.execPath, '<node>']]) s = s.replaceAll(from, to)
  return s
    .replace(/\d{4}-\d\d-\d\dT\d\d[:-]\d\d[:-]\d\d(?:[.-]\d+)?Z/g, '<time>')
    .replace(/\b\d\d:\d\d:\d\d\b/g, '<clock>')
    .replace(/\b[0-9a-f]{7,40}\b/g, (m) => (/\d/.test(m) && /[a-f]/.test(m) ? '<sha>' : m))
    .replace(/\bprocess \d+/g, 'process <pid>')
    .replace(/\b\d+(?:\.\d+)? ?ms\b/g, '<ms>')
    .replace(/Node\.js v[\d.]+/g, 'Node.js <version>')
    // Measured speeds vary from run to run; only whether a push lands is recorded.
    .replace(/\b\d+\.\d+×/g, '<x>×')
}

// `mob status --json` holds SHAs and times; keep only the stable fields.
function stableStatus(stdout) {
  let j
  try { j = JSON.parse(stdout) } catch { return stdout }
  const keep = { goal: j.goal, inputs: j.inputs, landed: j.landed, refused: j.refused, reasons: j.reasons, speedup: j.speedup == null ? null : j.speedup > 1 ? 'above 1' : 'at most 1', selftest: j.selftest }
  keep.recent = (j.recent ?? []).map((e) => ({ event: e.event, reason: e.reason, subject: e.subject }))
  return JSON.stringify(keep, null, 2) + '\n'
}

async function runScenario(s) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mob-on-mob-'))
  const env = baseEnv(dir)
  const out = []
  try {
    if (s.fixture) {
      execFileSync('tar', ['-x', '-f', FIXTURES, '-C', dir, s.fixture])
      if (s.fixture === 'tiny-gate') relocate(dir)
    }
    const home = s.cwd ?? s.fixture ?? '.'
    for (const step of s.steps) {
      const cwd = path.join(dir, step.cwd ?? home)
      if (step.mob) {
        const r = await exec(process.execPath, [MOB, ...step.mob], { cwd, env })
        const stdout = step.mob[0] === 'status' && step.mob.includes('--json') ? stableStatus(r.stdout) : r.stdout
        out.push(`$ mob ${step.mob.join(' ')}\n[exit ${r.code}]\n${stdout}${r.stderr ? `--- stderr ---\n${r.stderr}` : ''}`)
      } else if (step.push) {
        const target = step.push === true ? 'HEAD:main' : step.push
        const r = await exec('git', ['push', 'mob', target], { cwd, env })
        out.push(`$ git push mob ${target}\n[exit ${r.code}]\n${r.stdout}${r.stderr}`)
      } else if (step.git) {
        const r = await exec('git', step.git, { cwd, env })
        if (r.code !== 0) { out.push(`SETUP FAILED: git ${step.git.join(' ')}\n${r.stderr}`); break }
      } else if (step.write) {
        fs.writeFileSync(path.join(cwd, step.write), step.text)
      } else if (step.edit) {
        const file = path.join(cwd, step.edit)
        const text = fs.readFileSync(file, 'utf8')
        if (!text.includes(step.from)) { out.push(`SETUP FAILED: ${step.edit} has no ${JSON.stringify(step.from)}`); break }
        fs.writeFileSync(file, text.replace(step.from, step.to))
      } else if (step.show) {
        const file = path.join(cwd, step.show)
        out.push(`--- ${step.show} ---\n${fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '(missing)\n'}`)
      }
    }
    return normalize(out.join('\n'), dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

fs.rmSync(OUT, { recursive: true, force: true })
const results = {}
let next = 0
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (next < SCENARIOS.length) {
    const s = SCENARIOS[next++]
    results[s.name] = await runScenario(s)
  }
}))
fs.mkdirSync(OUT)
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(Object.fromEntries(SCENARIOS.map((s) => [s.name, results[s.name]])), null, 1))
console.log(`ran ${SCENARIOS.length} scenarios`)
