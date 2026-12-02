#!/usr/bin/env node
// mob: let your agent swarm push straight to main.
//   mob init            set up the gate in this repo (run twice: once to write
//                       mob.config.mjs, once after you have filled it in).
//                       The second run also tests the recorded inputs by
//                       planting small bugs; --fix adds the inputs it finds
//   mob status [--json] what has landed, what was refused, and why
//   mob check [rev]     run the gate on a commit without landing it
//   mob hook ...        called by git; not for direct use
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { appendLog, buildTree, exportTree, git, judge, mobPaths, readLog, readMeta, runJob, withLock } from '../src/gate.mjs'
import { neverRun, plantAll, selfTest } from '../src/selftest.mjs'
import { sandboxProblem } from '../src/sandbox.mjs'

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src')
const SELF = fileURLToPath(import.meta.url)
const say = (...xs) => console.log(...xs)
// The Mob mark, for people at a terminal only: agents and pipes get plain text.
const showMark = process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb'
const mark = (beside = '') => {
  const m = (t) => `\x1b[38;5;190m${t}\x1b[0m`
  return [m('██▀▀██▀▀████'), m('██  ▀▀  ████') + (beside && `  \x1b[1m${m(beside)}`), m('██      ████')].join('\n')
}
/** Prints `mob: <message>` to stderr and exits with status 1. */
const fail = (message) => { console.error(`mob: ${message}`); process.exit(1) }
/**
 * Reads `--name` (true) or `--name=value` (the value, as a string) from argv.
 * @param {string} name
 * @param {*} fallback returned when the flag is absent
 */
const flag = (name, fallback) => {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return fallback
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true
}

/** Runs git with no stdin and stderr hidden; returns trimmed stdout, throws if git fails. */
const gitQuiet = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

function repoRoot() {
  try { return gitQuiet('rev-parse', '--show-toplevel') } catch { fail('not inside a git repository') }
}

/** Runs git in `root` and returns its trimmed stdout; throws if git fails. */
const gitAt = (root) => (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()

async function init() {
  const root = repoRoot()
  const configFile = path.join(root, 'mob.config.mjs')
  const p = mobPaths(path.join(root, '.mob'))
  const sh = gitAt(root)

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
  try { sh('rev-parse', '--verify', '--quiet', 'HEAD') } catch { fail('this repository has no commits yet; commit your code and mob.config.mjs first') }
  if (sh('rev-parse', '--abbrev-ref', 'HEAD') !== branch) fail(`check out ${branch} first (or pass --branch=<name>)`)
  // git status says nothing about ignored files, so an ignored contract would
  // look committed. Agents also need AGENTS.md, and --fix commits mob.inputs.json.
  let ignored = ''
  try { ignored = sh('check-ignore', '--', 'mob.config.mjs', 'mob.inputs.json', 'AGENTS.md') } catch {}
  if (ignored) fail(`.gitignore hides ${ignored.split('\n').join(', ')}; add ${ignored.split('\n').map((f) => `!/${f}`).join(', ')} to .gitignore, then commit`)
  if (sh('status', '--porcelain', '--', 'mob.config.mjs', 'mob.inputs.json')) fail('commit mob.config.mjs (and mob.inputs.json) first; the gate records from the committed version')
  lockInit(sh('rev-parse', '--absolute-git-dir'))
  if (fs.existsSync(p.dir)) {
    if (!flag('force')) fail('.mob/ already exists; pass --force to start over (this clears the gate and its history)')
    fs.rmSync(p.dir, { recursive: true, force: true })
  }
  fs.mkdirSync(p.dir, { recursive: true })
  const extraFile = path.join(root, 'mob.inputs.json')
  const exclude = path.join(sh('rev-parse', '--git-path', 'info/exclude').replace(/^(?!\/)/, root + '/'))
  fs.mkdirSync(path.dirname(exclude), { recursive: true })
  if (!fs.existsSync(exclude) || !fs.readFileSync(exclude, 'utf8').split('\n').includes('.mob/')) fs.appendFileSync(exclude, '\n.mob/\n')

  // Workers load a snapshot, so agents' later edits to the repo cannot change
  // the contract. Inputs are collected once, from the repo's own file, so a
  // config may read sample files relative to itself. mob.inputs.json holds
  // inputs the self-test found (`mob init --fix`).
  fs.copyFileSync(configFile, p.config)
  const config = (await import(pathToFileURL(configFile).href)).default
  const { language, goal } = validateConfig(config)
  const own = await config.inputs()
  if (!Array.isArray(own) || own.length === 0) fail('inputs() must return a non-empty array')
  let extra = fs.existsSync(extraFile) ? JSON.parse(fs.readFileSync(extraFile, 'utf8')) : []
  let head = sh('rev-parse', 'HEAD')
  const meta = {
    root, branch, goal, language, python: config.python ?? null, sandbox: config.sandbox !== false, original: head, inputs: 0, protect: config.protect ?? [], docs: config.docs ?? [], build: config.build ?? null, unrun: config.unrun ?? 'refuse',
    samples: Number(flag('samples', 11)), minMs: Number(flag('min-ms', 100)), alpha: 0.05, minSpeedup: Number(flag('min-speedup', 1)),
    benchCores: process.env.MOB_BENCH_CORES ?? null, forward: flag('forward', null), createdAt: new Date().toISOString()
  }
  const coverage = path.join(p.dir, 'coverage')
  // Records the outputs of `head` for own + extra inputs, with coverage.
  const recordAt = async () => {
    const inputs = [...own, ...extra]
    const json = JSON.stringify(inputs)
    if (JSON.stringify(JSON.parse(json)) !== json) fail('inputs must survive a JSON round trip unchanged')
    fs.writeFileSync(p.inputs, json)
    fs.writeFileSync(p.expected, '[]')
    Object.assign(meta, { original: head, inputs: inputs.length })
    fs.writeFileSync(p.meta, JSON.stringify(meta, null, 2) + '\n')
    say(`Recording ${inputs.length} outputs from ${head.slice(0, 7)}…`)
    const tree = exportTree(p, sh('rev-parse', '--absolute-git-dir'), head, root)
    if (meta.build) {
      say('Building…')
      const built = await buildTree(meta, tree)
      if (!built.ok) fail(`the unchanged code does not build, so there is nothing to record: ${built.detail}`)
    }
    fs.rmSync(coverage, { recursive: true, force: true })
    fs.mkdirSync(coverage)
    const recorded = await runJob(p, meta, { mode: 'record', lib: tree, out: p.expected, coverage })
    if (!recorded.ok) fail(`recording failed: ${recorded.reason ?? ''} ${recorded.detail ?? ''}`)
    if (recorded.throws === recorded.inputs) fail('every input threw an error; check entry and run() in mob.config.mjs')
    return { tree, recorded }
  }
  let { tree, recorded } = await recordAt()

  // The unchanged code must give the same outputs again, in the opposite
  // order too; otherwise the gate would refuse changes at random.
  say('Checking that the unchanged code repeats its own outputs…')
  const again = await runJob(p, meta, { mode: 'check', lib: tree })
  if (!again.ok) {
    const f = again.first
    fail(`the unchanged code does not repeat its own outputs, so Mob cannot tell an agent's change from noise.
  ${f ? `input #${f.input} ${f.given} gave a different output when the inputs ran ${f.pass === 'backward' ? 'in the opposite order (state carries over from one input to the next)' : 'a second time'}.
  expected: ${f.expected.slice(0, 200)}
  got:      ${f.got.slice(0, 200)}` : `${again.reason}: ${again.detail ?? ''}`}
  Make run() start from a clean state each time${language === 'python' ? ", or set isolate: true to run each input in a fresh Python process" : ''}, or leave such inputs out.`)
  }

  // Plant a small bug at every place one fits, and see which the check misses.
  const bugs = flag('bugs', 'all')
  const count = bugs === 'all' ? Infinity : Number(bugs)
  const huntMs = Number(flag('hunt-ms', 2000))
  let selftest = null
  if (count > 0) {
    say('Self-test: planting small bugs, one at a time, to see if the recorded outputs notice…')
    selftest = await selfTest(p, meta, { tree, coverageDir: coverage, count, huntMs, log: say })
    if (flag('fix') && selftest.inputsToAdd.length) {
      const seen = new Set(extra.map((v) => JSON.stringify(v)))
      const added = selftest.inputsToAdd.filter((v) => !seen.has(JSON.stringify(v)))
      extra = [...extra, ...added]
      fs.writeFileSync(extraFile, JSON.stringify(extra, null, 1) + '\n')
      sh('add', 'mob.inputs.json')
      sh('commit', '--quiet', '-m', `mob: add ${added.length} inputs found by the self-test`, '--', 'mob.inputs.json')
      const old = tree
      head = sh('rev-parse', 'HEAD')
      ;({ tree, recorded } = await recordAt())
      fs.rmSync(old, { recursive: true, force: true })
      // The proof: the bugs those inputs exposed are now refused by the check itself.
      say('Checking the exposed bugs again with the new inputs…')
      const again = await plantAll(p, meta, tree, selftest.exposed, { hunt: false })
      selftest.fixed = { added: added.length, nowCaught: again.filter((r) => r.caught).length, of: again.length, commit: head }
      selftest.neverRun = neverRun(tree, coverage)
    }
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
    // Without timing, every push for goal 'faster' would be refused.
    if (!aa.ok) fail(`timing the code failed, so the gate could not judge speed: ${aa.reason} ${aa.detail ?? ''}`)
    noise = { speedup: aa.speedup, lower: aa.lower, msPerPass: aa.currentMs }
  }

  createGate(p, root, branch)

  appendLog(p, { event: 'init', sha: head, inputs: meta.inputs, throws: recorded.throws, goal, noise, selftest: selftest && { planted: selftest.planted, caught: selftest.caught, exposed: selftest.exposed.length, unresolved: selftest.unresolved.length, fixed: selftest.fixed ?? null, neverRun: selftest.neverRun.length } })
  const agentsNote = writeAgentsSection(root, goal) ? '\n  AGENTS.md: added the Mob section; commit it and land it through the gate (git push mob HEAD:main) so agents see it' : ''
  say(`
${showMark ? mark("Let's Mob.") : "Let's Mob."}
  recorded:  ${meta.inputs} inputs (${recorded.throws} of them throw, which is recorded too)
  goal:      ${goal === 'faster' ? 'identical outputs, measurably faster' : 'identical outputs'}${noise ? `\n  timing:    one pass ${noise.msPerPass.toFixed(0)} ms; main vs itself ${noise.speedup.toFixed(3)}× (should be close to 1)` : ''}
  gate:      git push mob HEAD:main     (agents: see the Mob section in AGENTS.md)
  clone:     git clone -o mob ${p.gate} <dir>  (one copy per agent)
  progress:  mob status${agentsNote}`)
  if (selftest) say(selftestReport(selftest))
}

// Fails with a message on a config mob init cannot use; returns the language
// and goal, with their defaults filled in.
function validateConfig(config) {
  const language = config.language ?? 'javascript'
  if (!['javascript', 'python'].includes(language)) fail(`language must be 'javascript' or 'python', not ${JSON.stringify(language)}`)
  for (const key of ['entry', 'inputs', language === 'python' ? 'function' : 'run']) if (!config[key]) fail(`mob.config.mjs is missing "${key}"`)
  const goal = config.goal ?? 'faster'
  if (!['faster', 'same'].includes(goal)) fail(`goal must be 'faster' or 'same', not ${JSON.stringify(goal)}`)
  if (config.sandbox !== false) { const problem = sandboxProblem(); if (problem) fail(problem) }
  if (config.build && !config.build.command) fail('build needs a command, such as build: { command: [\'sh\', \'build.sh\'] }')
  return { language, goal }
}

// One mob init per repo at a time: a second one with --force would delete
// the first one's work while it runs. A lock left by a dead process is taken
// over; the lock is removed when this process exits.
function lockInit(gitDir) {
  const initLock = path.join(gitDir, 'mob-init.lock')
  try { fs.writeFileSync(initLock, String(process.pid), { flag: 'wx' }) } catch {
    const holder = Number(fs.readFileSync(initLock, 'utf8'))
    let alive = false
    try { process.kill(holder, 0); alive = true } catch {}
    if (alive) fail(`another mob init (process ${holder}) is running in this repository; wait for it or stop it`)
    fs.writeFileSync(initLock, String(process.pid))
  }
  process.on('exit', () => { try { if (fs.readFileSync(initLock, 'utf8') === String(process.pid)) fs.rmSync(initLock) } catch {} })
}

// The gate repository: a bare copy of main whose hooks run the gate, set up
// as this repo's `mob` remote.
function createGate(p, root, branch) {
  const sh = gitAt(root)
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
}

/**
 * The self-test summary printed at the end of `mob init`.
 * @param {object} t the self-test result, as saved in .mob/selftest.json
 * @returns {string}
 */
function selftestReport(t) {
  const site = (m) => `    ${m.file}:${m.line}:${m.col + 1}  ${m.to ? `${m.from.trim()} → ${m.to.trim()}   ${m.code}` : `delete   ${m.code}`}`
  const show = (x, n) => { const j = JSON.stringify(x); return j.length > n ? j.slice(0, n) + '…' : j }
  const tried = t.planted + (t.noBuild?.length ?? 0)
  const lines = ['', `Self-test: planted ${t.planted} bugs, one at a time${tried === t.sites ? ', at every place in the code where one fits' : ` (of ${t.sites} places)`}.`, `  ${t.caught} refused by the recorded outputs.`]
  if (t.rust) lines.push(`  Rust: ${t.rust.caught} of ${t.rust.planted} planted bugs refused${t.rust.exposed ? `, ${t.rust.exposed} more shown by an input Mob found` : ''}; ${t.rust.noBuild} more did not compile and ${t.rust.noBuild === 1 ? 'is' : 'are'} not counted.`)
  if (t.fixed) {
    lines.push(`  ${t.exposed.length} got past them, but Mob found an input that shows each one. Added ${t.fixed.added} inputs to mob.inputs.json (committed ${t.fixed.commit.slice(0, 7)}) and recorded again.`)
    lines.push(`  Checked again: ${t.fixed.nowCaught} of those ${t.fixed.of} are now refused. In total ${t.caught + t.fixed.nowCaught} of ${t.planted} planted bugs are refused.`)
  } else if (t.exposed.length) {
    lines.push(`  ${t.exposed.length} got past them, but Mob found an input that shows each one (${t.inputsToAdd.length} distinct inputs). For example:`)
    for (const m of t.exposed.slice(0, 6)) lines.push(site(m), `        input ${show(m.input, 60)}`, `          right:    ${show(m.expected, 70)}`, `          with bug: ${show(m.got, 70)}`)
    lines.push('  Run `mob init --force --fix` to add these inputs, commit them, and record again.')
  }
  if (t.unresolved.length) {
    lines.push(`  ${t.unresolved.length} got past them, and no input Mob tried shows any difference. These probably change nothing; look over them:`)
    for (const m of t.unresolved.slice(0, 10)) lines.push(site(m) + (m.reached ? '' : '   (never run)') + (m.hung ? '   (hangs)' : ''))
    if (t.unresolved.length > 10) lines.push(`    … and ${t.unresolved.length - 10} more`)
  }
  if (t.neverRun.length) {
    lines.push(`  Never run by any recorded input (${t.neverRun.length} function${t.neverRun.length === 1 ? '' : 's'}):`)
    for (const f of t.neverRun.slice(0, 10)) lines.push(`    ${f.file}:${f.line}  ${f.name}`)
    if (t.neverRun.length > 10) lines.push(`    … and ${t.neverRun.length - 10} more`)
  }
  lines.push('  Full list: .mob/selftest.json')
  return lines.join('\n')
}

/**
 * Adds or replaces the Mob section in AGENTS.md.
 * @returns {boolean} whether AGENTS.md changed
 */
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

// The repo where `mob init` ran has .mob/; an agent's clone finds it through
// its `mob` remote, which points at <repo>/.mob/gate.git.
function mobDirHere() {
  const root = repoRoot()
  let p = mobPaths(path.join(root, '.mob'))
  if (!fs.existsSync(p.meta)) {
    let url = ''
    try { url = gitQuiet('-C', root, 'remote', 'get-url', 'mob') } catch {}
    if (url.replace(/\/+$/, '').endsWith('gate.git')) p = mobPaths(path.dirname(path.resolve(root, url.replace(/^file:\/\//, ''))))
  }
  if (!fs.existsSync(p.meta)) fail('Mob is not set up here; run `mob init`')
  return p
}

// git calls pre-receive with "<old> <new> <ref>" lines on stdin. Checks run one
// at a time under a lock; a refused push prints the reason back to the pusher.
// A change that passes is only "LANDED" once git has really moved main: the
// lock passes to git's receive-pack until it exits, and post-receive (which
// git runs only after the update) logs the landing and tells the pusher.
/** The commit the gate's main branch points at now. */
const gateMain = (p, meta) => git(p.gate, ['rev-parse', `refs/heads/${meta.branch}`])

/** The "<old> <new> <ref>" lines git passes a receive hook on stdin. */
const hookLines = () => fs.readFileSync(0, 'utf8').trim().split('\n').filter(Boolean)

async function preReceive(mobDir) {
  const p = mobPaths(mobDir)
  const meta = readMeta(p)
  const lines = hookLines()
  const tell = (msg) => { for (const line of String(msg).split('\n')) console.error(`mob: ${line}`) }
  for (const line of lines) {
    const [oldSha, newSha, ref] = line.split(' ')
    if (ref !== `refs/heads/${meta.branch}`) { tell(`only ${meta.branch} can be pushed here`); process.exit(1) }
    const commitField = (format) => { try { return git(p.gate, ['log', '-1', `--format=${format}`, newSha]) } catch { return '' } }
    const subject = commitField('%s')
    const author = commitField('%an')
    const result = await withLock(p, async () => {
      settlePending(p, meta)
      const main = gateMain(p, meta)
      if (oldSha !== main) return { landed: false, reason: 'stale', detail: 'another change landed first; git pull --rebase mob main, then push again' }
      tell(`checking ${newSha.slice(0, 7)}…`)
      let judged
      try { judged = await judge(p, { gitDir: p.gate, baseSha: main, newSha, log: tell }) } catch (error) {
        judged = { landed: false, reason: 'gate-error', detail: `the gate itself failed: ${String(error?.stack ?? error).split('\n').slice(0, 12).join('\n')}` }
      }
      if (judged.landed) {
        fs.mkdirSync(p.pending, { recursive: true })
        fs.writeFileSync(path.join(p.pending, `${newSha}.json`), JSON.stringify({ event: 'landed', sha: newSha, base: oldSha, subject, author, ...judged }))
      }
      return judged
    }, { handOff: (r) => r.landed })
    if (!result.landed) {
      appendLog(p, { event: 'refused', sha: newSha, base: oldSha, subject, author, ...result })
      fs.rmSync(path.join(p.trees, newSha), { recursive: true, force: true })
      tell(`REFUSED (${result.reason}): ${result.detail}`)
      if (result.first) tell(firstDifference(result.first))
      process.exit(1)
    }
    tell('passed every check; updating main…')
  }
}

/** The first input whose output changed, as shown to the pusher. */
const firstDifference = (first) => `first difference: input #${first.input} ${first.given}\n  expected: ${first.expected}\n  got:      ${first.got}`

// A change still pending once receive-pack has exited passed the gate, but git
// never moved main to it; it is logged as refused, not landed.
function settlePending(p, meta) {
  if (!fs.existsSync(p.pending)) return
  const main = gateMain(p, meta)
  for (const file of fs.readdirSync(p.pending)) {
    const entry = JSON.parse(fs.readFileSync(path.join(p.pending, file), 'utf8'))
    fs.rmSync(path.join(p.pending, file), { force: true })
    let onMain = true
    try { git(p.gate, ['merge-base', '--is-ancestor', entry.sha, main]) } catch { onMain = false }
    if (onMain) { appendLog(p, entry); continue }
    appendLog(p, { ...entry, event: 'refused', reason: 'not-applied', detail: 'passed the gate, but git did not move main to it' })
  }
}

function postReceive(mobDir) {
  const p = mobPaths(mobDir)
  const meta = readMeta(p)
  const tell = (msg) => console.error(`mob: ${msg}`)
  for (const line of hookLines()) {
    const [oldSha, newSha] = line.split(' ')
    const file = path.join(p.pending, `${newSha}.json`)
    if (!fs.existsSync(file)) continue
    const entry = JSON.parse(fs.readFileSync(file, 'utf8'))
    appendLog(p, entry)
    fs.rmSync(file, { force: true })
    fs.rmSync(path.join(p.trees, oldSha), { recursive: true, force: true })
    tell(`LANDED: ${entry.detail}`)
  }
  if (meta.forward) {
    try { git(p.gate, ['push', '--quiet', meta.forward, `refs/heads/${meta.branch}:refs/heads/${meta.branch}`]) } catch (error) {
      tell(`landed, but forwarding to ${meta.forward} failed: ${String(error.message).split('\n')[0]}`)
    }
  }
  // The lock was handed to this receive-pack; free it now rather than when it exits.
  try { if (Number(fs.readFileSync(p.lock, 'utf8')) === process.ppid) fs.rmSync(p.lock, { force: true }) } catch {}
}

async function check() {
  const p = mobDirHere()
  const meta = readMeta(p)
  const root = repoRoot()
  // `mob check [rev]`: the first argument after check, unless it is a flag.
  const arg = process.argv[3]
  const rev = arg && !arg.startsWith('--') ? arg : 'HEAD'
  const sh = gitAt(root)
  sh('fetch', '--quiet', 'mob')
  const newSha = sh('rev-parse', `${rev}^{commit}`)
  const baseSha = sh('rev-parse', `refs/remotes/mob/${meta.branch}`)
  const result = await withLock(p, () => judge(p, { gitDir: sh('rev-parse', '--absolute-git-dir'), baseSha, newSha, log: (m) => console.error(`mob: ${m}`) }))
  if (!result.landed && newSha !== baseSha) fs.rmSync(path.join(p.trees, newSha), { recursive: true, force: true })
  say(result.landed ? `WOULD LAND: ${result.detail}` : `WOULD BE REFUSED (${result.reason}): ${result.detail}`)
  if (result.first) say(firstDifference(result.first))
  process.exitCode = result.landed ? 0 : 1
}

/** One log entry (landed or refused) as a line of `mob status`. */
function recentLine(e) {
  const landed = e.event === 'landed'
  const outcome = landed ? e.detail : `${e.reason}: ${e.detail}`
  const subject = e.subject ? `  "${e.subject.slice(0, 60)}"` : ''
  return `  ${e.at.slice(11, 19)}  ${landed ? 'LANDED ' : 'refused'}  ${e.sha.slice(0, 7)}  ${outcome}${subject}`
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
  const main = gateMain(p, meta)
  const summary = { goal: meta.goal, main, inputs: meta.inputs, landed: landed.length, refused: refused.length, reasons, speedup: meta.goal === 'faster' ? Number(speedup.toFixed(3)) : null, selftest: log.find((e) => e.event === 'init')?.selftest ?? null, recent: log.filter((e) => e.event !== 'init').slice(-8) }
  if (flag('json')) return say(JSON.stringify(summary, null, 2))
  say(`main ${main.slice(0, 7)} · goal: ${meta.goal === 'faster' ? 'identical outputs, faster' : 'identical outputs'} · ${meta.inputs} recorded inputs`)
  if (meta.goal === 'faster') say(`speed: ${speedup.toFixed(2)}× the original`)
  const t = summary.selftest
  if (t) say(`self-test: ${t.caught + (t.fixed?.nowCaught ?? 0)} of ${t.planted} planted bugs refused; ${t.unresolved ?? 0} probably change nothing`)
  // Refusal reasons, most frequent first: "(3 stale, 1 not-run)".
  const byReason = Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${n} ${r}`).join(', ')
  say(`landed: ${landed.length}   refused: ${refused.length}${refused.length ? `  (${byReason})` : ''}`)
  if (summary.recent.length) {
    say('\nrecent:')
    for (const e of summary.recent) say(recentLine(e))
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
else { say((showMark ? mark() + '\n' : '') + HELP); if (command && !['help', '--help', '-h'].includes(command)) process.exitCode = 1 }
