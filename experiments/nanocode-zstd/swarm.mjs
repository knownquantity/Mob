// Drives the nanocode-zstd swarm: one real `nc exec` session per agent, each
// in its own clone of the gate, restarted when a session ends, under the stop
// rules. Mob judges every push; the driver only starts, continues and stops
// agents, and reads landings from the gate's own log.
//
//   node experiments/nanocode-zstd/swarm.mjs [--agents=10] [--hours=12]
//
// State and events live in <work>/data, one log per agent in <work>/data/agents.
// Nothing here talks to the gate: a push that fails is the agent's to read.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { AGENTS, DATA, MODEL, ROOT, TARGET, WORK } from './paths.mjs'

const flag = (name, fallback) => {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return fallback
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true
}
const CONFIG = {
  agents: Number(flag('agents', 10)),
  model: flag('model', MODEL),
  thinking: flag('thinking', 'low'),
  // Stop after this long without a landing at least 3% faster, or after this
  // much active time in all. Paused time counts for neither.
  stallMs: Number(flag('stall-hours', 4)) * 3600e3,
  totalMs: Number(flag('hours', 12)) * 3600e3,
  goodSpeedup: 1.03,
  // OpenCode Go charges double on weekdays 01:00-04:00 and 06:00-10:00 UTC;
  // the swarm pauses there unless --no-quiet is passed.
  quiet: !process.argv.includes('--no-quiet'),
  // Cores the agents may use; the gate times on MOB_BENCH_CORES (14,15 here).
  cores: flag('cores', '0-13'),
  jobs: Number(flag('jobs', 2)),
  sessionLimit: Number(flag('session-minutes', 45)) * 60,
  tickMs: 15000
}

const ROLES = [
  ['hotspots', 'Profile current main and keep a hotspot list. The gate times decode and compress on its own inputs; build a harness in output/ (never commit it) that splits that time per operation and per function, and land a short HOTSPOTS.md at the repo root: what costs time now, ranked, per role. Refresh it at most once every 30 minutes, not after every landing: each rewrite moves main and makes the others rebase. Do not change the crate yourself.', true],
  ['huffman literals', 'Decode: Huffman literals. entropy/huff0.rs, literals.rs. Table build, streaming bits, literal copies.', false],
  ['FSE sequences', 'Decode: FSE sequence tables and bitstream. entropy/fse.rs, entropy/bitstream.rs, sequence.rs.', false],
  ['xxhash and parsing', 'Decode: xxhash64 and frame and block parsing. xxhash.rs, frame.rs, block.rs, decode.rs.', false],
  ['match finder', 'Encode: the match finder. encode/matcher.rs. Hash chains, distance search, block boundaries. Compressed output must stay byte-identical: the gate hashes every compressed frame.', false],
  ['entropy coding', 'Encode: FSE and Huffman coding. encode/fse.rs, encode/huffman.rs, encode/bits.rs. Compressed output must stay byte-identical.', false],
  ['block assembly', 'Encode: literals, sequences and block assembly. encode/mod.rs, encode/sequences.rs, encode/literals.rs. Compressed output must stay byte-identical.', false]
]

const say = (...xs) => console.log(new Date().toISOString(), ...xs)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
fs.mkdirSync(path.join(DATA, 'agents'), { recursive: true })

// The work directory is git-ignored, so an orb that is deleted takes the gate
// with it. Every landing is copied here as a patch, which is all it takes to
// rebuild the gate and replay the branch.
const BACKUP = path.join(ROOT, '.amp/in/orb-backup/nanocode-zstd-state')
const STATE = path.join(DATA, 'state.json')
const EVENTS = path.join(DATA, 'events.jsonl')
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {
  startedAt: new Date().toISOString(), activeMs: 0, sinceGoodMs: 0, stopped: null,
  landings: [], refused: 0, sessions: {}, agents: {}, seen: null
}
const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 1))
// A service manager may restart the driver after it exits on a stop rule; a
// stopped run stays stopped.
if (state.stopped) { console.log(`already stopped: ${state.stopped}`); process.exit(0) }
const event = (entry) => fs.appendFileSync(EVENTS, JSON.stringify({ at: new Date().toISOString(), activeMs: Math.round(state.activeMs / 1000), ...entry }) + '\n')

// Landings come from the gate's main branch: a push whose post-receive hook was
// cut short (a killed client) moves main without writing a log line, so the
// commits are the truth and the log only supplies each one's measured speed.
const LOG = path.join(TARGET, '.mob/log.jsonl')
const GATE = path.join(TARGET, '.mob/gate.git')
const BASE = JSON.parse(fs.readFileSync(path.join(TARGET, '.mob/meta.json'), 'utf8')).original
function newLandings() {
  const log = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
  if (state.seen === null) { state.seen = log.length; return [] }
  const fresh = log.slice(state.seen)
  state.seen = log.length
  state.landedShas ??= []
  for (const entry of fresh) if (entry.event === 'landed' && !state.landedShas.includes(entry.sha)) state.landedShas.push(entry.sha)
  const speedOf = new Map(log.filter((e) => e.event === 'landed').map((e) => [e.sha, e.speedup ?? null]))
  const commits = run('git', ['--git-dir', GATE, 'log', '--format=%H%x09%aI%x09%s', `${BASE}..main`]).trim().split('\n').filter(Boolean).reverse()
  for (const line of commits) {
    const [sha, at, subject] = line.split('\t')
    if (state.landedShas.includes(sha)) continue
    state.landedShas.push(sha)
    fresh.push({ event: 'landed', sha, at, subject, speedup: speedOf.get(sha) ?? null, fromMain: !speedOf.has(sha) })
  }
  return fresh
}

// Weekday double-price hours of OpenCode Go, in UTC.
function quietNow(now = new Date()) {
  const day = now.getUTCDay()
  if (day === 0 || day === 6) return false
  const hour = now.getUTCHours() + now.getUTCMinutes() / 60
  return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10)
}

const brief = (i, role, focus) => `You are agent ${i + 1} of a swarm making nanocode's zstd crate faster.

Work only in this clone. Read AGENTS.md first, then the crate in crates/core/zstd/src.

Your focus: ${focus}
Stay in it while there is room; other agents hold the other parts.

How to work:
- Before each new idea, \`git pull --rebase mob main\` and read HOTSPOTS.md at the repo root if it is there: it ranks what costs time now.
- One small idea per commit. Build with \`sh build.sh\`, check answers with \`python3 mob/try.py\`, and time the change against main with \`python3 mob/compare.py\` before pushing.
- Land it with \`git push mob HEAD:main\`. A refusal prints why (lines starting with \`remote: mob:\`): not faster, changed output, stale. Read it, fix it or drop the idea, and carry on.
- Never change anything under corpus/, mob/, build.sh, mob_entry.py or the Cargo files. The gate refuses those.
- Commit as \`perf(zstd): ...\` in nanocode's style, with the before and after timings in the body.
- Keep going for a long time: profile, measure, try another idea. Do not stop to ask questions; there is nobody to answer them.`

class Agent {
  constructor(i) {
    this.i = i
    this.name = `a${i + 1}`
    this.dir = path.join(AGENTS, this.name)
    this.home = path.join(this.dir, 'home')
    this.log = path.join(DATA, 'agents', `${this.name}.log`)
    this.child = null
    this.runs = state.agents?.[this.name]?.runs ?? 0
    this.fastExits = 0
    this.lastStart = 0
  }

  clone() {
    if (fs.existsSync(path.join(this.dir, '.git'))) {
      // A clone from an earlier start: bring it to the gate's main, but keep
      // whatever the agent has not pushed yet.
      run('git', ['-C', this.dir, 'fetch', '-q', 'mob'])
      if (!run('git', ['-C', this.dir, 'status', '--porcelain']).trim()) run('git', ['-C', this.dir, 'rebase', '-q', 'mob/main'])
      return
    }
    fs.mkdirSync(AGENTS, { recursive: true })
    run('git', ['clone', '-q', '-o', 'mob', path.join(TARGET, '.mob/gate.git'), this.dir])
    fs.mkdirSync(this.home, { recursive: true })
  }

  start(resume) {
    this.clone()
    const [role, focus] = ROLES[this.i % ROLES.length]
    const message = resume
      ? role === 'hotspots'
        ? 'Continue. Pull mob main. If HOTSPOTS.md is stale or 30 minutes have passed, re-time the gate sample, rewrite it and push (documentation lands without a timing run). Do not rewrite it after every landing: each rewrite moves main and forces the others to rebase. If it is fresh, run sleep 900 in the shell and check again instead of ending the turn.'
        : `Continue. Your last turn ended. Pull mob main, read HOTSPOTS.md if it is there, then land your next improvement in your focus (${role}): ${focus.split('.')[0]}.`
      : brief(this.i, role, focus)
    const args = ['exec', '-m', CONFIG.model, '-t', CONFIG.thinking, '--time-limit', String(CONFIG.sessionLimit), ...(resume ? ['-c'] : []), message]
    const out = fs.openSync(this.log, 'a')
    fs.writeSync(out, `\n===== ${new Date().toISOString()} ${resume ? 'continue' : 'start'} ${this.name}\n`)
    const env = {
      ...process.env,
      HOME: this.home,
      // Each agent has its own HOME, so the toolchain's homes must be named.
      RUSTUP_HOME: path.join(os.homedir(), '.rustup'),
      CARGO_HOME: path.join(os.homedir(), '.cargo'),
      CARGO_BUILD_JOBS: String(CONFIG.jobs),
      OPENCODE_API_KEY: process.env.MOB_API_KEY ?? '',
      NANOCODE_MODEL: CONFIG.model,
      PATH: `${path.join(os.homedir(), '.cargo/bin')}:${process.env.PATH}`
    }
    delete env.ANTHROPIC_API_KEY
    delete env.OPENAI_API_KEY
    this.child = spawn('taskset', ['-c', CONFIG.cores, NC, ...args], { cwd: this.dir, env, stdio: ['ignore', out, out] })
    this.child.on('exit', (code, signal) => {
      fs.closeSync(out)
      const ms = Date.now() - this.lastStart
      this.child = null
      this.runs += 1
      this.fastExits = ms < 90_000 ? this.fastExits + 1 : 0
      state.agents = { ...state.agents, [this.name]: { runs: this.runs, fastExits: this.fastExits } }
      event({ agent: this.name, ended: true, code, signal, ms, runs: this.runs })
      say(`${this.name} ended (${code ?? signal}) after ${Math.round(ms / 1000)}s`)
    })
    this.lastStart = Date.now()
    this.startedAt = new Date().toISOString()
    event({ agent: this.name, started: true, resume: Boolean(resume), model: CONFIG.model })
    say(`${this.name} ${resume ? 'continued' : 'started'}`)
  }

  stop(why) {
    if (!this.child) return
    event({ agent: this.name, stopping: why })
    this.child.kill('SIGTERM')
    const child = this.child
    setTimeout(() => child.kill('SIGKILL'), 60_000).unref()
  }
}

const run = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } catch { return '' } }

const NC = process.env.NANOCODE_BIN ?? path.join(WORK, 'nanocode/target/release/nanocode')
if (!fs.existsSync(NC)) { console.error(`no nc at ${NC}; build it (cargo build --release -p nanocode-cli) or set NANOCODE_BIN`); process.exit(1) }
if (!process.env.MOB_API_KEY) { console.error('MOB_API_KEY is not set; nc needs it as OPENCODE_API_KEY'); process.exit(1) }
if (process.argv.includes('--dry-run')) {
  console.log(`nc: ${NC}`)
  for (let i = 0; i < CONFIG.agents; i++) console.log(`\n--- ${i + 1}: ${ROLES[i % ROLES.length][0]}\n${brief(i, ROLES[i % ROLES.length][0], ROLES[i % ROLES.length][1])}`)
  process.exit(0)
}

const agents = Array.from({ length: CONFIG.agents }, (_, i) => new Agent(i))
let stopping = null
const interactive = Boolean(process.stdin.isTTY)
if (interactive) {
  process.stdin.setRawMode?.(true)
  process.stdin.on('data', (key) => {
    const k = String(key)
    if (k === 'q' || k === '\u0003') { stopping = 'stopped by hand'; }
    if (k === 'p') { say(`landings ${state.landings.length}, active ${(state.activeMs / 3600e3).toFixed(2)}h`); }
  })
}

say(`swarm: ${CONFIG.agents} agents on ${CONFIG.model} (${CONFIG.thinking}), cores ${CONFIG.cores}, jobs ${CONFIG.jobs}`)
event({ event: 'start', ...CONFIG, startedAt: state.startedAt })
const tick = Math.min(CONFIG.tickMs, 1000)

for (;;) {
  const now = Date.now()
  const last = state.lastTick ?? now
  const dt = Math.min(now - last, 60_000)
  state.lastTick = now
  const paused = CONFIG.quiet && quietNow()
  const running = agents.filter((a) => a.child).length
  if (running > 0 && !paused && !stopping) {
    state.activeMs += dt
    state.sinceGoodMs += dt
  }
  if (stopping) {
    if (state.stopped !== 'stopping') {
      state.stopped = 'stopping'
      event({ event: 'stopping', why: stopping })
      for (const a of agents) a.stop(stopping)
      save()
    }
    if (!agents.some((a) => a.child)) break
    await sleep(tick)
    continue
  }
  if (paused && state.paused !== true) { state.paused = true; event({ event: 'paused', why: 'double-price hours' }); say('paused: double-price hours') }
  if (!paused && state.paused === true) { state.paused = false; event({ event: 'resumed' }); say('resumed') }
  for (const entry of newLandings()) {
    if (entry.event === 'landed') {
      state.landings.push({ at: new Date().toISOString(), sha: entry.sha, subject: entry.subject, detail: entry.detail, speedup: entry.speedup })
      // Only a measured landing at least 3% faster resets the stall clock. A
      // landing whose log line is missing has no measured speed, so it leaves
      // the clock alone rather than quietly restarting it.
      if (!entry.fromMain && (entry.speedup ?? 0) >= CONFIG.goodSpeedup) state.sinceGoodMs = 0
      fs.mkdirSync(BACKUP, { recursive: true })
      try {
        fs.writeFileSync(path.join(BACKUP, `${entry.sha}.patch`), run('git', ['--git-dir', path.join(TARGET, '.mob/gate.git'), 'format-patch', '-1', '--stdout', entry.sha], { maxBuffer: 1 << 28 }))
        fs.writeFileSync(path.join(BACKUP, 'landed.txt'), state.landings.map((l) => `${l.sha} ${l.speedup ? l.speedup.toFixed(3) + 'x' : 'docs'} ${l.subject}`).join('\n') + '\n')
        fs.copyFileSync(STATE, path.join(BACKUP, 'state.json'))
      } catch { /* the gate is still there; the branch on the fork is the other copy */ }
      event({ event: 'landed', sha: entry.sha, subject: entry.subject, speedup: entry.speedup ?? null })
      say(`LANDED ${entry.sha.slice(0, 7)} ${entry.subject} ${entry.speedup ? `${entry.speedup.toFixed(3)}x` : ''}`)
    } else if (entry.event === 'refused') {
      state.refused += 1
      event({ event: 'refused', agent: entry.author, reason: entry.reason, detail: entry.detail })
    }
  }
  if (state.sinceGoodMs > CONFIG.stallMs) { stopping = `no landing ${CONFIG.goodSpeedup}x faster for ${CONFIG.stallMs / 3600e3}h`; continue }
  if (state.activeMs > CONFIG.totalMs) { stopping = `active time reached ${CONFIG.totalMs / 3600e3}h`; continue }
  if (!paused && Date.now() - (state.memoryAt ?? 0) > 600_000) {
    state.memoryAt = Date.now()
    const free = Math.round(os.freemem() / 2 ** 30)
    event({ event: 'memory', freeGb: free, agents: agents.filter((a) => a.child).length })
    if (free < 3) say(`low memory: ${free} GB free`)
  }
  if (!paused) {
    for (const a of agents) {
      if (a.child) continue
      if (a.fastExits >= 4) { event({ agent: a.name, givingUp: true }); continue }
      if (a.fastExits > 0 && Date.now() - a.lastStart < 300_000) continue
      a.start(a.runs > 0 && a.fastExits < 2)
    }
  }
  save()
  await sleep(tick)
}

const elapsed = (Date.now() - Date.parse(state.startedAt)) / 3600e3
state.stopped = stopping
state.endedAt = new Date().toISOString()
save()
event({ event: 'stopped', why: stopping })
const landed = state.landings.length
console.log(`\nstopped: ${stopping}`)
console.log(`active ${(state.activeMs / 3600e3).toFixed(2)}h of ${elapsed.toFixed(2)}h elapsed; ${landed} changes landed, ${state.refused} refused`)
for (const l of state.landings) console.log(`  ${l.sha.slice(0, 7)} ${l.speedup ? l.speedup.toFixed(3) + 'x' : 'docs'} ${l.subject}`)
