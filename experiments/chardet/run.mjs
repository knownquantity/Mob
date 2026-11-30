// The chardet-to-Rust swarm: agents port chardet 7.7.0 to Rust one function
// at a time and push straight to main through Mob's gate (the target repo's
// .mob/gate.git, set up by setup.mjs and mob init). Unlike the commonmark.js
// and Prettier runs, the gate here is Mob itself: each agent has its own
// clone and lands with `git push mob HEAD:main`; the push is built, checked
// against every recorded answer, and landed or refused by the gate's hook.
//   roles:    each agent is given a different unported function, or a group
//             of small ones in one file, whose chardet callees are already
//             ported (leaves first); recomputed whenever main moves
//   progress: Python statements left in chardet/ (judge.mjs's count)
//   rust:     each assignment names a new rust/src/<name>.rs for its Rust and
//             #[pyfunction] wrappers; the runner writes rust/src/lib.rs (the
//             module list and the registration), so agents never edit it
//   landing:  counted only once the commit is on the gate's main
//   feedback: the gate's refusal (compiler errors, the first differing
//             answer) goes back to the agent with its next prompt
//   pause:    after 20 failed model calls in a row the run pauses with the
//             clock frozen and tries one call every hour until one works
//   stop:     4 active hours without fewer Python statements than ever
//             before, or 16 active hours in all; then judge.mjs runs once
// State is checkpointed after every landing (and every tick); a restart
// resumes. Orb pauses do not count toward active hours.
// Usage: node experiments/chardet/run.mjs [--agents=20] [--hours=16] [--model=<name>] [--continue=<name>] [--fake=<module>] [--no-judge]
//   --continue: run another leg of a stopped run (see below); --hours
//          counts the earlier legs too
//   key:   MOB_API_KEY (or MOB_MODEL_API_KEY, MOB_MODEL_BASE_URL); model
//          Swarm A's model by default, thinking low (PUSHMAIN_THINKING)
//   --fake: a module exporting chat(messages, options, agent) used instead
//          of the model API, for testing the runner without model calls
//   env:   PUSHMAIN_AGENTS, PUSHMAIN_HOURS, PUSHMAIN_STALL_HOURS (4),
//          PUSHMAIN_RETRY_MS (3600000), PUSHMAIN_TICK_MS (15000)
// The trial ran with --agents=8 --hours=1.5.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { makeLiveProvider, providerConfig } from '../provider.mjs'
import { mobPaths, readMeta } from '../../src/gate.mjs'
import { judge, progress } from './judge.mjs'
import { DATA, EXPERIMENT, TARGET, WORK } from './paths.mjs'

const flag = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=')
const CONFIG = {
  agents: Number(flag('agents') ?? process.env.PUSHMAIN_AGENTS ?? 20),
  ceilingMs: Number(flag('hours') ?? process.env.PUSHMAIN_HOURS ?? 16) * 3600e3,
  stallMs: Number(process.env.PUSHMAIN_STALL_HOURS ?? 4) * 3600e3,
  pauseAfter: 20,
  retryMs: Number(process.env.PUSHMAIN_RETRY_MS ?? 3600e3),
  tickMs: Number(process.env.PUSHMAIN_TICK_MS ?? 15000),
  effort: process.env.PUSHMAIN_THINKING ?? 'low',
  callTimeoutMs: 15 * 60e3,
  maxTokens: 24000,
  pushAttempts: 5
}
const p = mobPaths(path.join(TARGET, '.mob'))
if (!fs.existsSync(p.meta)) throw new Error(`no gate at ${p.dir}: run setup.mjs and mob init first`)
const meta = readMeta(p)
const RUN = path.join(DATA, 'run')
const STATE = path.join(RUN, 'state.json')
const EVENTS = path.join(RUN, 'events.jsonl')
const CLONES = path.join(WORK, 'agents')
const UNITS = path.join(EXPERIMENT, 'units.py')
const GUIDE = fs.readFileSync(path.join(EXPERIMENT, 'template/AGENTS.md'), 'utf8')
fs.mkdirSync(RUN, { recursive: true })
const log = (...xs) => console.log(new Date().toISOString(), ...xs)

// Commands run without blocking the event loop: agents work side by side.
function sh(cmd, args, { cwd, input } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: 'chardet-swarm', GIT_AUTHOR_EMAIL: 'swarm@chardet.local', GIT_COMMITTER_NAME: 'chardet-swarm', GIT_COMMITTER_EMAIL: 'swarm@chardet.local' } })
    let out = ''
    let err = ''
    child.stdout.on('data', (c) => { out += c })
    child.stderr.on('data', (c) => { err += c })
    if (input !== undefined) { child.stdin.on('error', () => {}); child.stdin.end(input) }
    child.on('close', (code) => resolve({ code, out, err }))
  })
}
const must = async (cmd, args, opts) => { const r = await sh(cmd, args, opts); if (r.code !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.err.slice(-500)}`); return r.out.trim() }
const gateGit = (...args) => must('git', ['--git-dir', p.gate, ...args])

// ---- provider ----------------------------------------------------------------
const fake = flag('fake') ? await import(pathToFileURL(path.resolve(flag('fake'))).href) : null
const model = { ...providerConfig(), ...(flag('model') && { model: flag('model') }) }
if (!fake && !model.apiKey) throw new Error('set MOB_API_KEY (or pass --fake=<module> to test without a model)')
const providerFor = (agent) => (fake ? { model: 'fake', chat: (messages, options) => fake.chat(messages, options, agent) } : makeLiveProvider({ ...model, session: `chardet-${meta.original.slice(0, 7)}-agent-${agent}` }))

// ---- state ---------------------------------------------------------------------
const fresh = () => ({
  startedAt: new Date().toISOString(), model: fake ? `fake:${flag('fake')}` : model.model, effort: CONFIG.effort, agents: CONFIG.agents,
  activeMs: 0, lastProgressActiveMs: 0, best: null, stopped: null, paused: null, pauses: [],
  landed: [], submitted: 0, refused: {}, calls: 0, failedCalls: 0, failStreak: 0, emptyReplies: 0,
  tokens: { prompt: 0, completion: 0, reasoning: 0, total: 0 }, nextId: 1, memory: {}
})
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : fresh()
const save = () => { fs.writeFileSync(STATE + '.tmp', JSON.stringify(state, null, 1)); fs.renameSync(STATE + '.tmp', STATE) }
const event = (record) => fs.appendFileSync(EVENTS, JSON.stringify({ at: new Date().toISOString(), activeMs: state.activeMs, ...record }) + '\n')
// --continue=<name> starts another leg of a stopped run, keeping its landings
// and its counts: the stop rules start over (4 active hours without progress,
// and --hours is the new ceiling on all active hours, the earlier legs
// included). A name continues the run once, so a supervised service that
// restarts the runner after the leg stops does not start yet another leg.
const leg = flag('continue')
if (state.stopped && leg && !(state.legs ?? []).some((l) => l.name === leg)) {
  const finalFile = path.join(RUN, 'final.json')
  const n = (state.legs ?? []).length + 1
  if (fs.existsSync(finalFile)) fs.renameSync(finalFile, path.join(RUN, `final-leg${n}.json`))
  // A landing counts only if its commit is on main (before the gate and the
  // runner checked this, a push could be told LANDED and lose a race).
  const main = await gateGit('rev-parse', `refs/heads/${meta.branch}`)
  const onMain = async (e) => (await sh('git', ['--git-dir', p.gate, 'merge-base', '--is-ancestor', e.sha, main])).code === 0
  const checks = await Promise.all(state.landed.map(onMain))
  const lost = state.landed.filter((_, i) => !checks[i])
  state.lost = [...(state.lost ?? []), ...lost]
  state.landed = state.landed.filter((_, i) => checks[i]).map((e, i) => ({ ...e, n: i + 1 }))
  state.legs = [...(state.legs ?? []), { name: leg, at: new Date().toISOString(), activeMs: state.activeMs, previousStop: state.stopped, notOnMain: lost.length }]
  event({ type: 'continued', name: leg, previousStop: state.stopped, notOnMain: lost.map((e) => e.sha) })
  log(`continuing as leg "${leg}" after: ${state.stopped}; ${lost.length} earlier landing(s) were not on main and no longer count`)
  state.stopped = null
  state.best = null
  state.lastProgressActiveMs = state.activeMs
}
if (state.stopped) { log(`already stopped: ${state.stopped}. Pass --continue=<name> to run another leg, or delete ${STATE} to start a new run.`); process.exit(0) }
if (state.agents !== CONFIG.agents) { event({ type: 'agents', from: state.agents, to: CONFIG.agents }); state.agents = CONFIG.agents }
log(state.submitted ? `resuming: ${state.landed.length} landed, ${state.submitted} submitted, ${(state.activeMs / 3600e3).toFixed(2)} h active${state.paused ? ', paused' : ''}` : `starting fresh: ${CONFIG.agents} agents, model ${state.model}, thinking ${CONFIG.effort}`)

// ---- main: progress and the pieces left to port ---------------------------------
// A commit's chardet/ and rust/src, extracted once (read only by parsers).
async function sourceOf(sha) {
  const dir = path.join(RUN, 'src', sha)
  if (fs.existsSync(path.join(dir, '.complete'))) return dir
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const tar = await new Promise((resolve) => { const c = spawn('git', ['--git-dir', p.gate, 'archive', sha, 'chardet', 'rust/src']); const parts = []; c.stdout.on('data', (b) => parts.push(b)); c.on('close', () => resolve(Buffer.concat(parts))) })
  const r = await sh('tar', ['-x', '-C', dir], { input: tar })
  if (r.code !== 0) throw new Error(`could not extract ${sha}: ${r.err}`)
  fs.writeFileSync(path.join(dir, '.complete'), '')
  return dir
}
const mains = new Map()
async function mainInfo(sha) {
  if (!mains.has(sha)) {
    mains.set(sha, (async () => {
      const dir = await sourceOf(sha)
      const units = JSON.parse(await must(meta.python, ['-I', '-B', UNITS, dir]))
      return { sha, dir, units, ...progress(dir) }
    })())
    for (const old of [...mains.keys()].slice(0, -4)) { mains.delete(old); fs.rmSync(path.join(RUN, 'src', old), { recursive: true, force: true }) }
  }
  return mains.get(sha)
}
const mainSha = () => gateGit('rev-parse', `refs/heads/${meta.branch}`)

// Roles: open units (not ported, 3+ statements) whose chardet callees are all
// done come first, grouped by file into pieces of about 12 statements; if
// there are none, the open units with the fewest open callees.
function roles(info) {
  const byId = new Map(info.units.map((u) => [u.id, u]))
  const open = (u) => !u.ported && u.statements >= 3
  const pending = info.units.filter(open)
  const waiting = (u) => u.calls.filter((c) => open(byId.get(c))).length
  let ready = pending.filter((u) => waiting(u) === 0)
  if (!ready.length) ready = [...pending].sort((a, b) => waiting(a) - waiting(b)).slice(0, CONFIG.agents)
  ready.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
  const groups = []
  for (const u of ready) {
    const last = groups.at(-1)
    if (last && last.file === u.file && last.statements < 12) { last.units.push(u); last.statements += u.statements } else groups.push({ file: u.file, units: [u], statements: u.statements })
  }
  return { groups, pending: pending.length }
}

// ---- edits ---------------------------------------------------------------------
function parseReply(text) {
  const summary = (text.match(/^SUMMARY:\s*(.+)$/m)?.[1] ?? '').trim().slice(0, 300)
  const edits = []
  const re = /<<<<<<< SEARCH[ \t]+(\S+)[ \t]*\n([\s\S]*?)\n?=======\n([\s\S]*?)\n?>>>>>>> REPLACE/g
  for (const m of text.matchAll(re)) edits.push({ file: m[1].replace(/^\.?\//, ''), search: m[2], replace: m[3] })
  return { summary, edits }
}
const allowed = (file) => !file.split('/').includes('..') && ((/^chardet\/[\w/]+\.py$/.test(file)) || /^rust\/src\/[\w/]+\.rs$/.test(file))
const MARKER_LINE = /^(<<<<<<< SEARCH\b|=======[ \t]*$|>>>>>>> REPLACE\b)/m
// Applies the edits to the clone's checkout; a SEARCH must match exactly once,
// and an empty SEARCH creates a new file under rust/src.
function applyEdits(dir, edits) {
  const files = new Map()
  for (const e of edits) {
    if (!allowed(e.file)) return { ok: false, reason: `${e.file} cannot be edited: only existing .py files in chardet/ and .rs files in rust/src/` }
    if (e.file === 'rust/src/lib.rs') return { ok: false, reason: 'rust/src/lib.rs is generated by the runner and cannot be edited: put your Rust, including its #[pyfunction] wrappers, in your own file under rust/src/; the runner declares the module and registers every #[pyfunction] in it' }
    if (MARKER_LINE.test(e.search) || MARKER_LINE.test(e.replace)) return { ok: false, reason: `a block for ${e.file} contains a stray <<<<<<< SEARCH, ======= or >>>>>>> REPLACE line: each block needs exactly one SEARCH line, one ======= and one >>>>>>> REPLACE, in that order` }
    const full = path.join(dir, e.file)
    const exists = files.has(e.file) || fs.existsSync(full)
    const text = files.get(e.file) ?? (exists ? fs.readFileSync(full, 'utf8') : null)
    if (text === null) {
      if (e.search.trim() || !/^rust\/src\/[a-z]\w*\.rs$/.test(e.file)) return { ok: false, reason: `${e.file} does not exist; a new file must be directly under rust/src/ (rust/src/<snake_case_name>.rs), with an empty SEARCH` }
      files.set(e.file, e.replace.endsWith('\n') ? e.replace : e.replace + '\n')
      continue
    }
    const count = e.search ? text.split(e.search).length - 1 : 0
    if (count !== 1) return { ok: false, reason: `a SEARCH block for ${e.file} matches ${count} places in the current main (must be exactly 1): ${JSON.stringify(e.search.slice(0, 160))}` }
    files.set(e.file, text.replace(e.search, () => e.replace))
  }
  for (const [file, text] of files) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text) }
  return { ok: true, files: [...files.keys()] }
}

// rust/src/lib.rs is written by the runner, so agents never edit the same
// lines: its hand-written part (the wrappers from before this rule) stays as
// it is, and below the marker it declares every rust/src/<name>.rs as a module
// and registers every #[pyfunction] in lib.rs and in those modules. Wrappers
// in a module are made `pub` so lib.rs can register them. The first time, the
// hand-written `mod` lines and #[pymodule] block are dropped for the generated
// ones. Returns the files it changed, or a reason when two wrappers share a name.
const GENERATED = '// ---- Generated by experiments/chardet/run.mjs: the modules and the registration below. Do not edit. ----'
const PYFUNCTION = /(#\[pyfunction\b[^\]]*\]\s*(?:(?:#\[[^\]]*\]|\/\/[^\n]*)\s*)*)(pub(?:\([^)]*\))?\s+)?fn\s+([A-Za-z_]\w*)/g
function generateLib(dir) {
  const src = path.join(dir, 'rust/src')
  const libFile = path.join(src, 'lib.rs')
  const lib = fs.readFileSync(libFile, 'utf8')
  let hand
  if (lib.includes(GENERATED)) hand = lib.slice(0, lib.indexOf(GENERATED))
  else {
    const lines = lib.split('\n').filter((l) => !/^mod\s+\w+\s*;\s*$/.test(l))
    const at = lines.findIndex((l) => /^#\[pymodule\]/.test(l))
    if (at !== -1) { const end = lines.findIndex((l, i) => i > at && /^\}/.test(l)); lines.splice(at, end - at + 1) }
    hand = lines.join('\n')
  }
  hand = hand.trimEnd() + '\n\n'
  const names = new Map()
  const register = []
  const changed = []
  const collect = (text, mod) => {
    for (const m of text.matchAll(PYFUNCTION)) {
      const where = mod ? `rust/src/${mod}.rs` : 'rust/src/lib.rs'
      if (names.has(m[3])) return `two #[pyfunction]s are named \`${m[3]}\` (in ${names.get(m[3])} and ${where}); Python would see only one, so give yours a different name`
      names.set(m[3], where)
      register.push(mod ? `${mod}::${m[3]}` : m[3])
    }
  }
  const handError = collect(hand, null)
  if (handError) return { ok: false, reason: handError }
  const mods = fs.readdirSync(src).filter((f) => /^[a-z]\w*\.rs$/.test(f) && f !== 'lib.rs').map((f) => f.slice(0, -3)).sort()
  for (const mod of mods) {
    const file = path.join(src, `${mod}.rs`)
    const text = fs.readFileSync(file, 'utf8')
    const error = collect(text, mod)
    if (error) return { ok: false, reason: error }
    const visible = text.replace(PYFUNCTION, (all, attrs, vis, name) => (vis ? all : `${attrs}pub fn ${name}`))
    if (visible !== text) { fs.writeFileSync(file, visible); changed.push(`rust/src/${mod}.rs`) }
  }
  const out = `${hand}${GENERATED}\n${mods.map((m) => `mod ${m};\n`).join('')}\n#[pymodule]\nfn _rs(m: &Bound<'_, PyModule>) -> PyResult<()> {\n${register.map((f) => `    m.add_function(wrap_pyfunction!(${f}, m)?)?;\n`).join('')}    Ok(())\n}\n`
  if (out !== lib) { fs.writeFileSync(libFile, out); changed.push('rust/src/lib.rs') }
  // Python that calls an _rs function no #[pyfunction] defines would crash
  // only on inputs that reach the call, which the recorded ones may not do
  // (the overnight run landed one: chardet crashed on 5 hidden files).
  const missing = new Map()
  for (const file of fs.readdirSync(path.join(dir, 'chardet'), { recursive: true }).filter((f) => f.endsWith('.py'))) {
    for (const m of fs.readFileSync(path.join(dir, 'chardet', file), 'utf8').matchAll(/\b_rs\.([A-Za-z_]\w*)/g)) {
      if (!names.has(m[1]) && !m[1].startsWith('__')) missing.set(m[1], `chardet/${file}`)
    }
  }
  if (missing.size) return { ok: false, reason: `the Python calls Rust that does not exist: ${[...missing].map(([name, file]) => `_rs.${name} (in ${file})`).join(', ')}; no #[pyfunction] in rust/src has that name. Write the Rust, in a file under rust/src/, in the same reply` }
  return { ok: true, changed }
}

// The gate's answer, from the push output: the reason and the lines after it.
function gateAnswer(stderr) {
  const lines = stderr.split('\n').filter((l) => l.startsWith('remote: mob: ')).map((l) => l.slice('remote: mob: '.length).trimEnd())
  const at = lines.findIndex((l) => /^(LANDED|REFUSED)/.test(l))
  if (at === -1) return { landed: false, reason: 'push-failed', detail: stderr.trim().split('\n').slice(-8).join('\n') }
  const m = lines[at].match(/^REFUSED \(([^)]+)\): ?(.*)$/)
  if (!m) return { landed: true, reason: 'landed', detail: lines[at].replace(/^LANDED: /, '') }
  return { landed: false, reason: m[1], detail: [m[2], ...lines.slice(at + 1)].join('\n').trim().slice(0, 3000) }
}

// Commits the edits on the newest main and pushes; a push that lost the race
// to another landing is applied again on the new main.
async function land(agent, item) {
  const dir = path.join(CLONES, `a${agent}`)
  if (!fs.existsSync(path.join(dir, '.git'))) await must('git', ['clone', '-q', '-o', 'mob', p.gate, dir])
  for (let attempt = 1; attempt <= CONFIG.pushAttempts; attempt++) {
    await must('git', ['fetch', '-q', 'mob'], { cwd: dir })
    await must('git', ['reset', '-q', '--hard', `mob/${meta.branch}`], { cwd: dir })
    await must('git', ['clean', '-qfd'], { cwd: dir })
    const on = await must('git', ['rev-parse', 'HEAD'], { cwd: dir })
    const applied = applyEdits(dir, item.edits)
    const generated = applied.ok ? generateLib(dir) : applied
    if (!generated.ok) return { landed: false, reason: on === item.base ? 'bad-edit' : 'conflict', detail: on === item.base ? generated.reason : `your change no longer applies to the newest main (another change landed in the same place): ${generated.reason}` }
    await must('git', ['add', '-A', '--', ...new Set([...applied.files, ...generated.changed])], { cwd: dir })
    if (!(await sh('git', ['diff', '--cached', '--quiet'], { cwd: dir })).code) return { landed: false, reason: 'bad-edit', detail: 'the edits change nothing' }
    await must('git', ['commit', '-q', '-m', `${item.summary || 'Port to Rust'}\n\nAgent: ${agent}\nSubmission: ${item.id}\nRole: ${item.role.join(', ')}`], { cwd: dir })
    const sha = await must('git', ['rev-parse', 'HEAD'], { cwd: dir })
    const push = await sh('git', ['push', 'mob', `HEAD:${meta.branch}`], { cwd: dir })
    let answer = gateAnswer(push.err)
    // Count a landing only once the commit is on the gate's main: a push told
    // LANDED that lost a race to another landing is retried like a stale one.
    if (answer.landed && (await sh('git', ['--git-dir', p.gate, 'merge-base', '--is-ancestor', sha, `refs/heads/${meta.branch}`])).code !== 0) {
      answer = { landed: false, reason: 'not-on-main', detail: 'the gate answered LANDED, but the commit is not on main (another landing won the race), so it was not counted' }
    }
    // The whole push output stays in the events (crash details included);
    // the model sees only `detail`.
    const result = { ...answer, sha: answer.landed ? sha : null, on, output: push.err.slice(-200000) }
    if (!['stale', 'not-on-main'].includes(answer.reason) || attempt === CONFIG.pushAttempts) return result
    event({ type: 'retry', id: item.id, agent, attempt, reason: answer.reason, sha })
  }
}

// ---- the model -----------------------------------------------------------------
const SYSTEM = `You are one engineer in a swarm porting chardet 7.7.0 (the Python character-encoding detector) to Rust. The repository is chardet's pure-Python package (chardet/) plus a Rust crate (rust/) built as a Python extension module that chardet imports as \`chardet._rs\` (PyO3 0.30). Your change is pushed straight to main with no human review. It lands only if it compiles and every one of thousands of recorded answers (encoding, confidence to the last bit, language, MIME type) stays byte-identical. A change that does not compile, or changes any answer, is refused and the reason comes back to you.

The porting guide every agent follows:
${GUIDE}

Make ONE focused port per reply: move the logic of your assigned function(s) into Rust in the new file your assignment names (its #[pyfunction] wrappers go in the same file), make the Python call _rs, and delete the Python logic it replaced. Do not edit rust/src/lib.rs: the runner writes it, declaring every rust/src/<name>.rs as a module and registering every #[pyfunction] in it under its Rust name, so each wrapper needs a name no other file uses. Use other modules' code through crate::<module>::<item> (only pub items). Keep it exact; when unsure, port less.

Reply in exactly this format, and nothing else:
SUMMARY: <one line describing the change>
<<<<<<< SEARCH <path>
<exact lines copied from the current file, enough to be unique>
=======
<replacement lines>
>>>>>>> REPLACE

Use several blocks for several places or files. Each SEARCH must match the current file exactly once, including indentation. To create a new file directly under rust/src/, use an empty SEARCH. Paths: chardet/<file>.py (existing files only) and rust/src/<file>.rs (not lib.rs). Never put a <<<<<<< SEARCH, ======= or >>>>>>> REPLACE line inside a block.`

// The new Rust file for an assignment: named after its Python file and first
// function, so agents working side by side never write the same file.
function newFileFor(info, group) {
  const stem = `${group.file.replace(/^chardet\//, '').replace(/\.py$/, '').split('/').at(-1).replace(/^_+|_+$/g, '')}_${group.units[0].name.split('.').at(-1).replace(/^_+/, '')}`.toLowerCase().replace(/\W+/g, '_').replace(/^(\d)/, 'm$1')
  return `rust/src/${stem}.rs`
}
const usageOf = (u) => ({ prompt: u?.prompt_tokens ?? 0, completion: u?.completion_tokens ?? 0, reasoning: u?.completion_tokens_details?.reasoning_tokens ?? 0, total: u?.total_tokens ?? 0 })
const lines = (text, from, to) => text.split('\n').slice(from - 1, to).join('\n')
function promptFor(agent, info, group, count) {
  const file = fs.readFileSync(path.join(info.dir, group.file), 'utf8')
  const fileText = file.length <= 60000 ? file : `${lines(file, 1, 150)}\n# … (rest of the file not shown; your functions follow)\n${group.units.map((u) => lines(file, u.line, u.end)).join('\n\n')}`
  const rustDir = path.join(info.dir, 'rust/src')
  const rustFiles = fs.existsSync(rustDir) ? fs.readdirSync(rustDir, { recursive: true }).filter((f) => f.endsWith('.rs')).sort() : []
  // lib.rs is generated and holds the older wrappers: show only what _rs
  // exposes. Other files are shown whole while the budget lasts, then as
  // their pub signatures.
  let budget = 40000
  const signatures = (text, re) => [...text.matchAll(re)].map((m) => m[0].replace(/\s+/g, ' ').replace(/ ?\{$/, '')).join('\n')
  const rust = rustFiles.map((f) => {
    const text = fs.readFileSync(path.join(rustDir, f), 'utf8')
    if (f === 'lib.rs') return `rust/src/lib.rs (generated; do not edit). The #[pyfunction]s it defines itself, which Python calls as _rs.<name>:\n\`\`\`rust\n${signatures(text, /#\[pyfunction\b[^\]]*\][\s\S]*?\bfn\s+\w+[^{]*\{/g).replace(/^#\[pyfunction[\s\S]*?\bfn\s/gm, 'fn ')}\n\`\`\``
    const show = text.length <= budget
    if (show) budget -= text.length
    return show ? `rust/src/${f}:\n\`\`\`rust\n${text}\n\`\`\`` : `rust/src/${f} (${text.length} characters; its pub items):\n\`\`\`rust\n${signatures(text, /^pub(?:\([^)]*\))? (?:fn|struct|enum|const|static|type)\s+\w+[^{;=]*[{;=]?/gm)}\n\`\`\``
  }).join('\n\n')
  const landed = state.landed.slice(-10).map((e) => `- ${e.summary} (${e.role.join(', ')})`).join('\n')
  const mine = (state.memory[agent] ?? []).slice(-5).map((m) => `- ${m.summary || '(no summary)'} -> ${m.outcome}\n  ${m.detail.slice(0, 1500).replaceAll('\n', '\n  ')}`).join('\n')
  return `Progress: ${info.pythonStatements} Python statements left in chardet/ (the original had ${state.firstStatements}), ${info.rustLines} lines of Rust, ${state.landed.length} changes landed.
${landed ? `\nRecently landed on main (do not redo these):\n${landed}\n` : ''}${mine ? `\nYour recent submissions and the gate's answers:\n${mine}\n` : ''}
Your assignment: port ${group.units.map((u) => `\`${u.name}\` (${group.file}, lines ${u.line}-${u.end}, ${u.statements} statements)`).join(', ')}. ${count > 1 ? `${count - 1} other agents have other functions; stay inside yours to avoid collisions.` : ''} The chardet functions these call are already in Rust, or have no logic to port.
Put your Rust in the new file ${newFileFor(info, group)} (create it with an empty SEARCH; if you send several replies for this assignment and it exists by then, edit it instead). Other agents write their own files, so you only collide with them in Python files.

Current ${group.file}:
\`\`\`python
${fileText}
\`\`\`

Current Rust crate:
${rust}`
}

// After CONFIG.pauseAfter failed calls in a row the run pauses: agents wait,
// the clock stops, and one call every CONFIG.retryMs tests the model.
let resume = null
let resumed = Promise.resolve()
function pause(reason) {
  if (state.paused) return
  state.paused = { since: new Date().toISOString(), activeMs: state.activeMs, reason: reason.slice(0, 300) }
  resumed = new Promise((r) => { resume = r })
  event({ type: 'paused', reason: state.paused.reason })
  log(`PAUSED after ${state.failStreak} failed model calls in a row (${state.paused.reason}); clock frozen; trying again every ${CONFIG.retryMs / 60e3} min`)
  save()
  retryLoop()
}
async function retryLoop() {
  const provider = providerFor(0)
  for (let first = true; state.paused && !state.stopped; first = false) {
    if (!first || !state.paused.restarted) await new Promise((r) => setTimeout(r, CONFIG.retryMs))
    try {
      await provider.chat([{ role: 'user', content: 'Reply with the single word: ready' }], { maxTokens: 400, temperature: 0, retries: 1 })
      state.pauses.push({ ...state.paused, end: new Date().toISOString() })
      event({ type: 'resumed', since: state.paused.since })
      log(`RESUMED (paused since ${state.paused.since})`)
      state.paused = null
      state.failStreak = 0
      save()
      resume?.()
    } catch (error) {
      log(`still paused: ${String(error.message).slice(0, 200)}`)
    }
  }
}

async function agentLoop(agent) {
  const provider = providerFor(agent)
  while (!state.stopped && agent <= state.agents) {
    await resumed
    if (state.stopped) break
    const base = await mainSha()
    const info = await mainInfo(base)
    const { groups } = roles(info)
    if (!groups.length) { log(`agent ${agent}: nothing left to port`); break }
    const group = groups[(agent - 1) % groups.length]
    const prompt = promptFor(agent, info, group, Math.min(state.agents, groups.length))
    const began = Date.now()
    let reply
    try {
      reply = await Promise.race([
        provider.chat([{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }], { maxTokens: CONFIG.maxTokens, temperature: 0.7, ...(CONFIG.effort && CONFIG.effort !== 'default' ? { reasoningEffort: CONFIG.effort } : {}) }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('model call timed out')), CONFIG.callTimeoutMs))
      ])
    } catch (error) {
      state.calls += 1
      state.failedCalls += 1
      state.failStreak += 1
      log(`agent ${agent}: model call failed (${state.failStreak} in a row): ${String(error.message).slice(0, 200)}`)
      if (state.failStreak >= CONFIG.pauseAfter) pause(String(error.message))
      else await new Promise((r) => setTimeout(r, Math.min(20000, CONFIG.retryMs)))
      continue
    }
    state.calls += 1
    state.failStreak = 0
    const u = usageOf(reply.usage)
    for (const k of Object.keys(u)) state.tokens[k] += u[k]
    if (!reply.text.trim()) { state.emptyReplies += 1; event({ type: 'empty-reply', agent, usage: u }); continue }
    const { summary, edits } = parseReply(reply.text)
    const item = { id: state.nextId++, agent, base, summary, edits, role: group.units.map((x) => x.id) }
    state.submitted += 1
    const result = edits.length ? await land(agent, item) : { landed: false, reason: 'malformed', detail: `no SEARCH/REPLACE blocks found in your reply; use the exact format. Your reply began: ${JSON.stringify(reply.text.slice(0, 300))}` }
    const memory = (state.memory[agent] ??= [])
    memory.push({ summary, outcome: result.landed ? 'LANDED' : `refused (${result.reason})`, detail: result.detail ?? '' })
    if (memory.length > 10) memory.splice(0, memory.length - 10)
    if (result.landed) {
      const after = await mainInfo(result.sha)
      const entry = { n: state.landed.length + 1, id: item.id, sha: result.sha, agent, summary, role: item.role, at: new Date().toISOString(), activeMs: state.activeMs, pythonStatements: after.pythonStatements, rustLines: after.rustLines, modelMs: Date.now() - began }
      state.landed.push(entry)
      if (after.pythonStatements < state.best) { state.best = after.pythonStatements; state.lastProgressActiveMs = state.activeMs }
      save()
      event({ type: 'landed', ...entry, edits })
      log(`LANDED #${entry.n} by agent ${agent}: ${summary} | ${after.pythonStatements} Python statements left, ${after.rustLines} Rust lines`)
    } else {
      state.refused[result.reason] = (state.refused[result.reason] ?? 0) + 1
      event({ type: 'refused', id: item.id, agent, base, summary, role: item.role, reason: result.reason, detail: result.detail, output: result.output, edits })
      log(`agent ${agent}: refused (${result.reason}): ${(result.detail ?? '').split('\n')[0].slice(0, 160)}`)
    }
  }
}

// ---- clock and stop rule ----------------------------------------------------------
const startInfo = await mainInfo(await mainSha())
state.firstStatements ??= startInfo.pythonStatements
state.best ??= startInfo.pythonStatements
save()
let lastTick = Date.now()
let resolveStop
const stopped = new Promise((r) => { resolveStop = r })
const tick = setInterval(() => {
  const now = Date.now()
  // Paused time and orb pauses (a gap of over a minute) do not count.
  if (!state.paused) state.activeMs += Math.min(now - lastTick, 60000)
  lastTick = now
  if (!state.stopped && state.activeMs - state.lastProgressActiveMs >= CONFIG.stallMs) state.stopped = `no fewer Python statements for ${(CONFIG.stallMs / 3600e3).toFixed(2)} active h`
  if (!state.stopped && state.activeMs >= CONFIG.ceilingMs) state.stopped = `${(CONFIG.ceilingMs / 3600e3).toFixed(2)} active h reached`
  save()
  if (state.stopped) resolveStop()
}, CONFIG.tickMs)
const status = setInterval(() => log(`status: ${(state.activeMs / 3600e3).toFixed(2)} h${state.paused ? ' (paused)' : ''}, submitted ${state.submitted}, landed ${state.landed.length}, ${state.best} Python statements left, refused ${JSON.stringify(state.refused)}, tokens ${state.tokens.total}`), 5 * 60e3)

if (state.paused) { log('resuming paused: trying the model now'); resumed = new Promise((r) => { resume = r }); state.paused.restarted = true; retryLoop() }
const loops = Array.from({ length: state.agents }, (_, i) => agentLoop(i + 1).catch((error) => log(`agent ${i + 1} crashed: ${error.stack}`)))
await Promise.race([stopped, Promise.all(loops).then(() => { state.stopped ??= 'every agent stopped' })])
state.stopped ??= 'every agent stopped'
log(`STOP: ${state.stopped}. Waiting for agents to finish their current push.`)
resume?.()
await Promise.race([Promise.all(loops), new Promise((r) => setTimeout(r, 20 * 60e3))])
clearInterval(tick)
clearInterval(status)
save()
const final = { stopped: state.stopped, activeHours: state.activeMs / 3600e3, agents: state.agents, model: state.model, landed: state.landed.length, submitted: state.submitted, refused: state.refused, calls: state.calls, failedCalls: state.failedCalls, tokens: state.tokens, pythonStatements: { original: state.firstStatements, now: state.best }, main: await mainSha() }
if (!process.argv.includes('--no-judge')) { log('judging main on the hidden tests and the holdout'); final.judge = await judge(final.main) }
fs.writeFileSync(path.join(RUN, 'final.json'), JSON.stringify(final, null, 1) + '\n')
log(`finished: ${JSON.stringify({ ...final, judge: final.judge && Object.fromEntries(Object.entries(final.judge.sets).map(([k, v]) => [k, `${v.identical} of ${v.inputs} identical`])) })}`)
process.exit(0)
