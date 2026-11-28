#!/usr/bin/env node
// mob: let your agent swarm push straight to main.
//   mob init            set up the gate in this repo (run twice: once to write
//                       mob.config.mjs, once after you have filled it in).
//                       The second run also plants small bugs to test the
//                       recorded inputs (--bugs=N, default 40; 0 skips it)
//   mob status [--json] what has landed, what was refused, and why
//   mob check [rev]     run the gate on a commit without landing it
//   mob hook ...        called by git; not for direct use
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { appendLog, exportTree, git, judge, mobPaths, readLog, readMeta, runJob, withLock } from '../src/gate.mjs'
import { selfTest } from '../src/selftest.mjs'

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src')
const SELF = fileURLToPath(import.meta.url)
const say = (...xs) => console.log(...xs)
const fail = (message) => { console.error(`mob: ${message}`); process.exit(1) }
const flag = (name, fallback) => {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return fallback
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true
}

function repoRoot() {
  try { return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { fail('not inside a git repository') }
}

async function init() {
  const root = repoRoot()
  const configFile = path.join(root, 'mob.config.mjs')
  const p = mobPaths(path.join(root, '.mob'))
  const sh = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()

  // Step 1: no config yet. Write the template and the AGENTS.md section.
  if (!fs.existsSync(configFile)) {
    fs.copyFileSync(path.join(SRC, 'config-template.mjs'), configFile)
    writeAgentsSection(root, 'faster')
    say(`Wrote mob.config.mjs and a Mob section in AGENTS.md.

Next:
  1. Fill in mob.config.mjs: the entry module, the goal, the inputs to record, and how to run one.
  2. Commit both files.
  3. Run \`mob init\` again to record the current outputs and turn on the gate.`)
    return
  }

  // Step 2: record and turn on the gate.
  const branch = flag('branch', 'main')
  if (sh('rev-parse', '--abbrev-ref', 'HEAD') !== branch) fail(`check out ${branch} first (or pass --branch=<name>)`)
  if (sh('status', '--porcelain', '--', 'mob.config.mjs')) fail('commit mob.config.mjs first; the gate records from the committed version')
  if (fs.existsSync(p.dir)) {
    if (!flag('force')) fail('.mob/ already exists; pass --force to start over (this clears the gate and its history)')
    fs.rmSync(p.dir, { recursive: true, force: true })
  }
  fs.mkdirSync(p.dir, { recursive: true })
  const exclude = path.join(sh('rev-parse', '--git-path', 'info/exclude').replace(/^(?!\/)/, root + '/'))
  fs.mkdirSync(path.dirname(exclude), { recursive: true })
  if (!fs.existsSync(exclude) || !fs.readFileSync(exclude, 'utf8').split('\n').includes('.mob/')) fs.appendFileSync(exclude, '\n.mob/\n')

  const head = sh('rev-parse', 'HEAD')
  // Workers load a snapshot, so agents' later edits to the repo cannot change
  // the contract. Inputs are collected once, from the repo's own file, so a
  // config may read sample files relative to itself.
  fs.copyFileSync(configFile, p.config)
  const config = (await import(pathToFileURL(configFile).href)).default
  for (const key of ['entry', 'inputs', 'run']) if (!config[key]) fail(`mob.config.mjs is missing "${key}"`)
  const goal = config.goal ?? 'faster'
  if (!['faster', 'same'].includes(goal)) fail(`goal must be 'faster' or 'same', not ${JSON.stringify(goal)}`)
  const inputs = await config.inputs()
  if (!Array.isArray(inputs) || inputs.length === 0) fail('inputs() must return a non-empty array')
  const json = JSON.stringify(inputs)
  if (JSON.stringify(JSON.parse(json)) !== json) fail('inputs must survive a JSON round trip unchanged')
  fs.writeFileSync(p.inputs, json)
  fs.writeFileSync(p.expected, '[]')

  const meta = {
    root, branch, goal, original: head, inputs: inputs.length, protect: config.protect ?? [], docs: config.docs ?? [],
    samples: Number(flag('samples', 11)), minMs: Number(flag('min-ms', 100)), alpha: 0.05, minSpeedup: Number(flag('min-speedup', 1)),
    benchCores: process.env.MOB_BENCH_CORES ?? null, forward: flag('forward', null), createdAt: new Date().toISOString()
  }
  fs.writeFileSync(p.meta, JSON.stringify(meta, null, 2) + '\n')

  say(`Recording ${inputs.length} outputs from ${head.slice(0, 7)}…`)
  const tree = exportTree(p, sh('rev-parse', '--absolute-git-dir'), head, root)
  const coverage = path.join(p.dir, 'coverage')
  fs.mkdirSync(coverage)
  const started = Date.now()
  const recorded = await runJob(p, meta, { mode: 'record', lib: tree, out: p.expected, coverage })
  const recordMs = Date.now() - started
  if (!recorded.ok) fail(`recording failed: ${recorded.reason ?? ''} ${recorded.detail ?? ''}`)
  if (recorded.throws === recorded.inputs) fail('every input threw an error; check entry and run() in mob.config.mjs')

  // Plant small bugs in the code the inputs ran and see which the check misses.
  const count = Number(flag('bugs', 40))
  let selftest = null
  if (count > 0) {
    say(`Self-test: planting up to ${count} small bugs, one at a time, to see if the recorded outputs notice…`)
    selftest = await selfTest(p, meta, { tree, coverageDir: coverage, count, recordMs, log: say })
    fs.writeFileSync(p.selftest, JSON.stringify(selftest, null, 2) + '\n')
  }
  fs.rmSync(coverage, { recursive: true, force: true })

  // The same tree against itself: shows how noisy timing is on this machine.
  let noise = null
  if (goal === 'faster') {
    say('Measuring timing noise (main against itself)…')
    const twin = path.join(p.trees, `${head}-twin`)
    fs.cpSync(tree, twin, { recursive: true, verbatimSymlinks: true })
    const aa = await runJob(p, meta, { mode: 'bench', lib: twin, current: tree, samples: meta.samples, minMs: meta.minMs, alpha: meta.alpha })
    fs.rmSync(twin, { recursive: true, force: true })
    if (aa.ok) noise = { speedup: aa.speedup, lower: aa.lower, msPerPass: aa.currentMs }
  }

  // The gate repository: a bare copy of main whose hooks run the gate.
  execFileSync('git', ['clone', '--bare', '--quiet', '--branch', branch, root, p.gate])
  git(p.gate, ['config', 'receive.denyNonFastForwards', 'true'])
  git(p.gate, ['config', 'receive.denyDeletes', 'true'])
  git(p.gate, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
  for (const hook of ['pre-receive', 'post-receive']) {
    const file = path.join(p.gate, 'hooks', hook)
    fs.writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${SELF}" hook ${hook} "${p.dir}"\n`)
    fs.chmodSync(file, 0o755)
  }
  sh('remote', sh('remote').split('\n').includes('mob') ? 'set-url' : 'add', 'mob', p.gate)
  sh('fetch', '--quiet', 'mob')

  appendLog(p, { event: 'init', sha: head, inputs: inputs.length, throws: recorded.throws, goal, noise, selftest: selftest && { planted: selftest.planted, caught: selftest.caught, neverRun: selftest.neverRun.length } })
  const agentsNote = writeAgentsSection(root, goal) ? '\n  AGENTS.md: added the Mob section; commit it so agents see it' : ''
  say(`
Mob is on.
  recorded:  ${inputs.length} inputs (${recorded.throws} of them throw, which is recorded too)
  goal:      ${goal === 'faster' ? 'identical outputs, measurably faster' : 'identical outputs'}${noise ? `\n  timing:    one pass ${noise.msPerPass.toFixed(0)} ms; main vs itself ${noise.speedup.toFixed(3)}× (should be close to 1)` : ''}
  gate:      git push mob HEAD:main     (agents: see the Mob section in AGENTS.md)
  clone:     git clone -o mob ${p.gate} <dir>  (one copy per agent)
  progress:  mob status${agentsNote}`)
  if (selftest) say(selftestReport(selftest))
}

function selftestReport(t) {
  const lines = ['', `Self-test: the recorded outputs caught ${t.caught} of ${t.planted} planted bugs.`]
  if (t.missed.length) {
    lines.push('  Missed. No input shows a difference when this line changes, so a real bug here would land:')
    for (const m of t.missed.slice(0, 12)) lines.push(`    ${m.file}:${m.line}  ${m.from} → ${m.to}   ${m.code}`)
    if (t.missed.length > 12) lines.push(`    … and ${t.missed.length - 12} more`)
    lines.push('  Some may change nothing in practice. For the rest, add inputs that use those lines.')
  }
  if (t.neverRun.length) {
    lines.push(`  Never run by any input (${t.neverRun.length} function${t.neverRun.length === 1 ? '' : 's'}). Changes inside them cannot be checked:`)
    for (const f of t.neverRun.slice(0, 12)) lines.push(`    ${f.file}:${f.line}  ${f.name}`)
    if (t.neverRun.length > 12) lines.push(`    … and ${t.neverRun.length - 12} more`)
  }
  if (t.missed.length || t.neverRun.length) lines.push('  Add inputs to mob.config.mjs, commit it, and run `mob init --force` to record again.  Full list: .mob/selftest.json')
  else lines.push('  Every planted bug was refused, and every function ran.')
  return lines.join('\n')
}

function writeAgentsSection(root, goal) {
  const file = path.join(root, 'AGENTS.md')
  const section = fs.readFileSync(path.join(SRC, 'agents-section.md'), 'utf8').replace('{{goal}}', goal === 'faster' ? ' and the code gets measurably faster' : '')
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  const next = current.includes('<!-- mob:start -->')
    ? current.replace(/<!-- mob:start -->[\s\S]*?<!-- mob:end -->\n?/, section)
    : (current ? current.replace(/\n*$/, '\n\n') : '') + section
  if (next === current) return false
  fs.writeFileSync(file, next)
  return true
}

function mobDirHere() {
  const p = mobPaths(path.join(repoRoot(), '.mob'))
  if (!fs.existsSync(p.meta)) fail('Mob is not set up here; run `mob init`')
  return p
}

// git calls pre-receive with "<old> <new> <ref>" lines on stdin. Checks run one
// at a time under a lock; a refused push prints the reason back to the pusher.
async function preReceive(mobDir) {
  const p = mobPaths(mobDir)
  const meta = readMeta(p)
  const lines = fs.readFileSync(0, 'utf8').trim().split('\n').filter(Boolean)
  const tell = (msg) => { for (const line of String(msg).split('\n')) console.error(`mob: ${line}`) }
  for (const line of lines) {
    const [oldSha, newSha, ref] = line.split(' ')
    if (ref !== `refs/heads/${meta.branch}`) { tell(`only ${meta.branch} can be pushed here`); process.exit(1) }
    const result = await withLock(p, async () => {
      const main = git(p.gate, ['rev-parse', `refs/heads/${meta.branch}`])
      if (oldSha !== main) return { landed: false, reason: 'stale', detail: 'another change landed first; git pull --rebase mob main, then push again' }
      tell(`checking ${newSha.slice(0, 7)}…`)
      return judge(p, { gitDir: p.gate, baseSha: main, newSha, log: tell })
    })
    const subject = (() => { try { return git(p.gate, ['log', '-1', '--format=%s', newSha]) } catch { return '' } })()
    const author = (() => { try { return git(p.gate, ['log', '-1', '--format=%an', newSha]) } catch { return '' } })()
    appendLog(p, { event: result.landed ? 'landed' : 'refused', sha: newSha, base: oldSha, subject, author, ...result })
    if (!result.landed) {
      fs.rmSync(path.join(p.trees, newSha), { recursive: true, force: true })
      tell(`REFUSED (${result.reason}): ${result.detail}`)
      if (result.first) tell(`first difference: input #${result.first.input} ${result.first.given}\n  expected: ${result.first.expected}\n  got:      ${result.first.got}`)
      process.exit(1)
    }
    fs.rmSync(path.join(p.trees, oldSha), { recursive: true, force: true })
    tell(`LANDED: ${result.detail}`)
  }
}

function postReceive(mobDir) {
  const p = mobPaths(mobDir)
  const meta = readMeta(p)
  fs.readFileSync(0, 'utf8')
  if (!meta.forward) return
  try { git(p.gate, ['push', '--quiet', meta.forward, `refs/heads/${meta.branch}:refs/heads/${meta.branch}`]) } catch (error) {
    console.error(`mob: landed, but forwarding to ${meta.forward} failed: ${String(error.message).split('\n')[0]}`)
  }
}

async function check() {
  const p = mobDirHere()
  const meta = readMeta(p)
  const root = meta.root
  const rev = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : 'HEAD'
  const sh = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
  sh('fetch', '--quiet', 'mob')
  const newSha = sh('rev-parse', `${rev}^{commit}`)
  const baseSha = sh('rev-parse', `refs/remotes/mob/${meta.branch}`)
  const result = await withLock(p, () => judge(p, { gitDir: sh('rev-parse', '--absolute-git-dir'), baseSha, newSha, log: (m) => console.error(`mob: ${m}`) }))
  if (!result.landed && newSha !== baseSha) fs.rmSync(path.join(p.trees, newSha), { recursive: true, force: true })
  say(result.landed ? `WOULD LAND: ${result.detail}` : `WOULD BE REFUSED (${result.reason}): ${result.detail}`)
  if (result.first) say(`first difference: input #${result.first.input} ${result.first.given}\n  expected: ${result.first.expected}\n  got:      ${result.first.got}`)
  process.exitCode = result.landed ? 0 : 1
}

function status() {
  const p = mobDirHere()
  const meta = readMeta(p)
  const log = readLog(p)
  const landed = log.filter((e) => e.event === 'landed')
  const refused = log.filter((e) => e.event === 'refused')
  const reasons = {}
  for (const e of refused) reasons[e.reason] = (reasons[e.reason] ?? 0) + 1
  const speedup = landed.reduce((x, e) => x * (e.speedup ?? 1), 1)
  const main = git(p.gate, ['rev-parse', `refs/heads/${meta.branch}`])
  const summary = { goal: meta.goal, main, inputs: meta.inputs, landed: landed.length, refused: refused.length, reasons, speedup: meta.goal === 'faster' ? Number(speedup.toFixed(3)) : null, selftest: log.find((e) => e.event === 'init')?.selftest ?? null, recent: log.filter((e) => e.event !== 'init').slice(-8) }
  if (flag('json')) return say(JSON.stringify(summary, null, 2))
  say(`main ${main.slice(0, 7)} · goal: ${meta.goal === 'faster' ? 'identical outputs, faster' : 'identical outputs'} · ${meta.inputs} recorded inputs`)
  if (meta.goal === 'faster') say(`speed: ${speedup.toFixed(2)}× the original`)
  if (summary.selftest) say(`self-test: recorded outputs caught ${summary.selftest.caught} of ${summary.selftest.planted} planted bugs; ${summary.selftest.neverRun} functions never run`)
  say(`landed: ${landed.length}   refused: ${refused.length}${refused.length ? '  (' + Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${n} ${r}`).join(', ') + ')' : ''}`)
  if (summary.recent.length) {
    say('\nrecent:')
    for (const e of summary.recent) say(`  ${e.at.slice(11, 19)}  ${e.event === 'landed' ? 'LANDED ' : 'refused'}  ${e.sha.slice(0, 7)}  ${e.event === 'landed' ? e.detail : `${e.reason}: ${e.detail}`}${e.subject ? `  "${e.subject.slice(0, 60)}"` : ''}`)
  }
}

const HELP = `mob: let your agent swarm push straight to main.

  mob init             set up the gate in this git repo
  mob status [--json]  what landed, what was refused, and why
  mob check [rev]      run the gate on a commit without landing it

Agents push with: git push mob HEAD:main`

const [command, ...rest] = process.argv.slice(2)
if (command === 'init') await init()
else if (command === 'status') status()
else if (command === 'check') await check()
else if (command === 'hook' && rest[0] === 'pre-receive') await preReceive(rest[1])
else if (command === 'hook' && rest[0] === 'post-receive') postReceive(rest[1])
else { say(HELP); if (command && !['help', '--help', '-h'].includes(command)) process.exitCode = 1 }
