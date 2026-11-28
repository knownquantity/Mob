// "Let your swarm push to main": a live swarm commits speed-ups straight to the
// main branch of a private commonmark.js repo. No review, no PRs, no CI: a
// change lands only if Mob's gate passes it.
//   gate: every recorded output (6,094 generated documents x 4 option modes,
//         rendered by the original parser) is byte-identical, and the 95% lower
//         bound on the paired speedup vs main is >= 1.0 in two independent
//         runs of 11 samples (timed on dedicated cores).
// Changes land one at a time, in order. Refusals go back to the agent with the
// reason. State is checkpointed after every landed change; restarting resumes.
// Usage: node experiments/commonmark/run.mjs   (env: MOB_MODEL_BASE_URL, MOB_MODEL_API_KEY, MOB_MODEL_NAME)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { makeLiveProvider, providerConfig } from '../provider.mjs'
import { BENCH_CORES, CANDIDATES, CHECK_CORES, CORPUS, DATA, EVENTS, EXPECTED, MAINS, ORIGINAL, STATE, TARGET, runJob } from './paths.mjs'

const CONFIG = {
  agentsStart: Number(process.env.PUSHMAIN_AGENTS ?? 20), agentsMin: 10, agentsMax: 30,
  checkWorkers: 4, samples: 11, threshold: 1.0,
  stallMs: Number(process.env.PUSHMAIN_STALL_HOURS ?? 4) * 3600e3, resetMin: Number(process.env.PUSHMAIN_RESET_MIN ?? 1.03),
  // Owner-approved for the DeepSeek run only (set by env on its service):
  // a speedup floor (no stall stop until it is reached; then the normal stall
  // rule), and agents 1..N reserved for big structural rewrites.
  floorSpeedup: Number(process.env.PUSHMAIN_FLOOR_SPEEDUP ?? 0), floorDeadline: process.env.PUSHMAIN_FLOOR_DEADLINE ?? null, structuralAgents: Number(process.env.PUSHMAIN_STRUCTURAL_AGENTS ?? 0), ceilingMs: 16 * 3600e3, adjustEveryMs: 10 * 60e3,
  callTimeoutMs: 15 * 60e3, maxTokens: 24000
}
const log = (...xs) => console.log(new Date().toISOString(), ...xs)
const git = (...args) => execFileSync('git', ['-C', TARGET, '-c', 'user.name=pushmain-swarm', '-c', 'user.email=swarm@pushmain.local', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim()

log(`cores: ${os.cpus().length} (bench on ${BENCH_CORES}, checks on ${CHECK_CORES})`)
if (os.cpus().length < 8) throw new Error(`need 8 cores for dedicated timing, found ${os.cpus().length}`)
for (const file of [CORPUS, EXPECTED, ORIGINAL]) if (!fs.existsSync(file)) throw new Error(`missing ${file}: run record.mjs first`)

// ---- state ----------------------------------------------------------------
const fresh = () => ({
  startedAt: new Date().toISOString(), activeMs: 0, lastLandActiveMs: 0, stopped: null,
  agents: CONFIG.agentsStart, agentSamples: [], adjustments: [],
  landed: [], submitted: 0, refused: {}, tokens: { prompt: 0, completion: 0, reasoning: 0, total: 0 }, calls: 0, failedCalls: 0, nextId: 1,
  original: git('rev-list', '--max-parents=0', 'main')
})
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : fresh()
const save = () => { fs.writeFileSync(STATE + '.tmp', JSON.stringify(state, null, 1)); fs.renameSync(STATE + '.tmp', STATE) }
const event = (record) => fs.appendFileSync(EVENTS, JSON.stringify({ at: new Date().toISOString(), activeMs: state.activeMs, ...record }) + '\n')
log(state.landed.length || state.submitted ? `resuming: ${state.landed.length} landed, ${state.submitted} submitted, ${(state.activeMs / 3600e3).toFixed(2)} h active` : 'starting fresh')
// A deliberate pause (state.pauses, written while the service was stopped) ends
// when the run starts again; paused time never counts toward active hours.
if (state.pauses?.at(-1) && !state.pauses.at(-1).end) { state.pauses.at(-1).end = new Date().toISOString(); log(`PAUSE ended (began ${state.pauses.at(-1).start}: ${state.pauses.at(-1).reason})`) }
// Stop rule (approved mid-run: 2 h -> 4 h). Each change of the stall window is
// logged with its time; a fresh run records its starting value.
state.stopRule = state.stopRule ?? [{ at: state.startedAt, activeMs: 0, stallHours: state.landed.length || state.submitted ? 2 : CONFIG.stallMs / 3600e3 }]
if (state.stopRule.length === 1 && state.stopRule[0].resetMin === undefined) state.stopRule[0].resetMin = state.landed.length || state.submitted ? 1.01 : CONFIG.resetMin
for (const c of state.stopRule) c.resetMin = c.resetMin ?? 1.01
if (state.stopRule.at(-1).stallHours !== CONFIG.stallMs / 3600e3 || state.stopRule.at(-1).resetMin !== CONFIG.resetMin) {
  state.stopRule.push({ at: new Date().toISOString(), activeMs: state.activeMs, stallHours: CONFIG.stallMs / 3600e3, resetMin: CONFIG.resetMin, landedBefore: state.landed.length })
  // A stricter reset bar applies retroactively: the clock runs from the last
  // landing that clears it.
  const last = [...state.landed].reverse().find((e) => e.stepSpeedup >= CONFIG.resetMin)
  if (CONFIG.resetMin > state.stopRule.at(-2).resetMin) { state.lastLandActiveMs = last?.activeMs ?? 0; state.stopRule.at(-1).clockFrom = last ? `landing #${last.n} at ${last.at}` : 'start' }
  log(`STOP RULE now ${CONFIG.stallMs / 3600e3} h without a landing >= ${((CONFIG.resetMin - 1) * 100).toFixed(0)}% faster (clock from ${state.stopRule.at(-1).clockFrom ?? 'last reset'}), at ${(state.activeMs / 3600e3).toFixed(2)} h; stops at ${((state.lastLandActiveMs + CONFIG.stallMs) / 3600e3).toFixed(2)} h`)
}
state.structural = state.structural ?? []
if ((state.structural.at(-1)?.agents ?? 0) !== CONFIG.structuralAgents) { state.structural.push({ at: new Date().toISOString(), activeMs: state.activeMs, agents: CONFIG.structuralAgents, landedBefore: state.landed.length }); log(`STRUCTURAL agents: ${CONFIG.structuralAgents} at ${(state.activeMs / 3600e3).toFixed(2)} h`) }
if ((state.stopRule.at(-1).floorDeadline ?? null) !== CONFIG.floorDeadline && (state.stopRule.at(-1).floorSpeedup ?? 0) === CONFIG.floorSpeedup) { state.stopRule.push({ ...state.stopRule.at(-1), at: new Date().toISOString(), activeMs: state.activeMs, floorDeadline: CONFIG.floorDeadline, landedBefore: state.landed.length }); log(`STOP RULE deadline: stop at ${CONFIG.floorDeadline} unless ${CONFIG.floorSpeedup}x is reached first; at ${(state.activeMs / 3600e3).toFixed(2)} h`) }
if ((state.stopRule.at(-1).floorSpeedup ?? 0) !== CONFIG.floorSpeedup) { state.stopRule.push({ at: new Date().toISOString(), activeMs: state.activeMs, stallHours: CONFIG.stallMs / 3600e3, resetMin: CONFIG.resetMin, floorSpeedup: CONFIG.floorSpeedup, landedBefore: state.landed.length }); log(`STOP RULE now ${CONFIG.floorSpeedup ? `no stall stop until ${CONFIG.floorSpeedup}x, then ${CONFIG.stallMs / 3600e3} h without a landing >= ${((CONFIG.resetMin - 1) * 100).toFixed(0)}% faster` : 'stall rule'}; ceiling ${CONFIG.ceilingMs / 3600e3} h; at ${(state.activeMs / 3600e3).toFixed(2)} h`) }
if (!state.tuning) { state.tuning = { at: new Date().toISOString(), activeMs: state.activeMs, landedBefore: state.landed.length, submittedBefore: state.submitted, refusedBefore: { ...state.refused }, tokensBefore: state.tokens.total, emptyRepliesBefore: state.emptyReplies ?? 0, changes: 'agents split across profile hot spots (rebalanced per main) and told to aim at the top hot spots with whole-function rewrites; output limit unchanged at 24000 tokens; gate unchanged' }; log(`TUNING live at ${state.tuning.at} (${(state.activeMs / 3600e3).toFixed(2)} h)`) }
save()

if (state.stopped) {
  log(`already stopped (${state.stopped}); running finish if needed, then idling`)
  if (!fs.existsSync(path.join(DATA, 'finished.json'))) await import('./finish.mjs')
  await new Promise(() => {})
}

// ---- main branch -------------------------------------------------------------
const mainSha = () => git('rev-parse', 'main')
const LIB_FILES = git('ls-tree', '-r', '--name-only', 'main', 'lib').split('\n')
const readMain = (sha, file) => git('show', `${sha}:${file}`)
function extract(sha, dir) {
  if (fs.existsSync(path.join(dir, 'lib/index.js'))) return dir
  fs.mkdirSync(dir, { recursive: true })
  execFileSync('sh', ['-c', `git -C "${TARGET}" archive ${sha} | tar -x -C "${dir}"`])
  return dir
}
const mainDir = (sha) => extract(sha, path.join(MAINS, sha.slice(0, 12)))

// ---- profiles (cached per main commit) ----------------------------------------
const profiles = new Map()
function profileFor(sha) {
  if (!profiles.has(sha)) profiles.set(sha, runJob({ mode: 'profile', lib: mainDir(sha), corpus: CORPUS, top: 30, ms: 3000 }, { cores: CHECK_CORES, timeoutMs: 120000 }))
  return profiles.get(sha)
}

// ---- edits ----------------------------------------------------------------
// Agents reply with SEARCH/REPLACE blocks. Applying them to a newer main is the
// rebase: each search text must still appear exactly once.
function parseReply(text) {
  const summary = (text.match(/^SUMMARY:\s*(.+)$/m)?.[1] ?? '').trim().slice(0, 300)
  const edits = []
  const re = /<<<<<<< SEARCH[ \t]+(\S+)[ \t]*\n([\s\S]*?)\n?=======\n([\s\S]*?)\n?>>>>>>> REPLACE/g
  for (const m of text.matchAll(re)) edits.push({ file: m[1].replace(/^\.?\//, ''), search: m[2], replace: m[3] })
  return { summary, edits }
}
const FORBIDDEN = [/\brequire\s*\(/, /\bimport\s*\(/, /\bprocess\b/, /\bglobalThis\b/, /\beval\s*\(/, /\bnew\s+Function\b/, /\binspector\b/, /['"`]node:/, /\bfs\b\./, /\bWebAssembly\b/, /\bWorker\b/, /\bAtomics\b/, /\bsetTimeout\b|\bsetInterval\b|\bqueueMicrotask\b/]
function applyEdits(sha, edits) {
  const files = new Map()
  for (const edit of edits) {
    if (!LIB_FILES.includes(edit.file)) return { ok: false, stage: 'bad-edit', reason: `${edit.file} is not a file in lib/ (files: ${LIB_FILES.join(', ')})` }
    const text = files.get(edit.file) ?? readMain(sha, edit.file)
    const count = edit.search ? text.split(edit.search).length - 1 : 0
    if (count !== 1) return { ok: false, stage: 'bad-edit', reason: `a SEARCH block for ${edit.file} matches ${count} places in the current main (must be exactly 1): ${JSON.stringify(edit.search.slice(0, 160))}` }
    // Whole-line comments are prose, not code: the DeepSeek run wrongly refused
    // 7 changes for the word "process" in a comment, so they are ignored here.
    const code = (text) => text.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n')
    for (const re of FORBIDDEN) if (re.test(code(edit.replace)) && !re.test(code(edit.search))) return { ok: false, stage: 'forbidden', reason: `the replacement uses ${re.source}, which is not allowed (no new imports, globals, I/O, timers or eval)` }
    const added = edit.replace.match(/^\s*import\s.*$/gm) ?? []
    if (added.some((line) => !/from\s+["']\.\.?\//.test(line) && !edit.search.includes(line.trim()))) return { ok: false, stage: 'forbidden', reason: 'new imports of packages are not allowed; only relative ./ imports of lib files' }
    files.set(edit.file, text.replace(edit.search, () => edit.replace))
  }
  if (![...files].some(([file, text]) => text !== readMain(sha, file))) return { ok: false, stage: 'bad-edit', reason: 'the edits change nothing' }
  return { ok: true, files }
}
function buildCandidate(id, sha, files) {
  const dir = path.join(CANDIDATES, `c${id}`)
  fs.rmSync(dir, { recursive: true, force: true })
  extract(sha, dir)
  for (const [file, text] of files) fs.writeFileSync(path.join(dir, file), text)
  return dir
}

// ---- the gate -----------------------------------------------------------------
// Stage 1, in parallel on CHECK_CORES: rebase onto the newest main and compare
// every recorded output. Stage 2, one at a time on BENCH_CORES, in the order
// checks finish: confirm main has not moved (else back to stage 1), time
// against main twice, land.
const checkQueue = []
const benchQueue = []
let busy = 0
let idleSince = Date.now()
let idleMs = 0
const windowStats = { submitted: 0, landed: 0, idleMs: 0, started: Date.now() }
const markBusy = (d) => {
  if (busy === 0 && d > 0) { idleMs += Date.now() - idleSince; windowStats.idleMs += Date.now() - idleSince }
  busy += d
  if (busy === 0) idleSince = Date.now()
}

function submit(item) {
  state.submitted += 1
  windowStats.submitted += 1
  return new Promise((resolve) => { item.resolve = resolve; checkQueue.push(item); pump() })
}
function refuse(item, stage, reason, extra = {}) {
  state.refused[stage] = (state.refused[stage] ?? 0) + 1
  event({ type: 'refused', id: item.id, agent: item.agent, base: item.base, rebasedOn: item.on ?? null, summary: item.summary, stage, reason, ...extra, edits: item.edits })
  if (item.dir) fs.rmSync(item.dir, { recursive: true, force: true })
  item.resolve({ outcome: 'refused', stage, reason, ...extra })
}

let checking = 0
function pump() {
  while (checking < CONFIG.checkWorkers && checkQueue.length) { checking += 1; markBusy(1); runCheck(checkQueue.shift()).finally(() => { checking -= 1; markBusy(-1); pump() }) }
  if (!benching && benchQueue.length) { benching = true; markBusy(1); runBench(benchQueue.shift()).finally(() => { benching = false; markBusy(-1); pump() }) }
}
async function runCheck(item) {
  const on = mainSha()
  const applied = applyEdits(on, item.edits)
  if (!applied.ok) {
    const conflict = on !== item.base && applyEdits(item.base, item.edits).ok
    return refuse(item, conflict ? 'conflict' : applied.stage, conflict ? `your change no longer applies to the newest main (another change landed in the same place): ${applied.reason}` : applied.reason)
  }
  item.on = on
  item.dir = buildCandidate(item.id, on, applied.files)
  item.files = applied.files
  const result = await runJob({ mode: 'check', lib: item.dir, corpus: CORPUS, expected: EXPECTED }, { cores: CHECK_CORES, timeoutMs: 150000 })
  if (!result.ok) {
    const stage = result.stage === 'output' ? 'output' : result.stage === 'timeout' ? 'timeout' : 'crash'
    return refuse(item, stage, result.reason, result.first ? { first: result.first } : {})
  }
  benchQueue.push(item)
}
let benching = false
async function runBench(item) {
  const head = mainSha()
  if (head !== item.on) { fs.rmSync(item.dir, { recursive: true, force: true }); item.dir = null; checkQueue.unshift(item); return }
  const runs = []
  for (let run = 0; run < 2; run++) {
    const r = await runJob({ mode: 'bench', current: mainDir(head), candidate: item.dir, corpus: CORPUS, samples: CONFIG.samples, minMs: 200 }, { cores: BENCH_CORES, timeoutMs: 300000 })
    runs.push(r)
    if (!r.ok || r.lower < CONFIG.threshold) break
  }
  const last = runs.at(-1)
  const show = (r) => `${r.speedup.toFixed(3)}x vs main (95% lower bound ${r.lower.toFixed(3)}x, ratio IQR ${(r.ratioIqr * 100).toFixed(1)}%)`
  const bench = runs.filter((r) => r.ok).map((r) => ({ speedup: r.speedup, lower: r.lower, iqr: r.ratioIqr, currentMs: r.currentMs, candidateMs: r.candidateMs }))
  if (!last.ok) return refuse(item, last.stage === 'timeout' ? 'timeout' : 'crash', last.reason)
  if (runs.length === 1) return refuse(item, 'not-faster', `identical output, but not measurably at least as fast: ${show(runs[0])}; the lower bound must be >= ${CONFIG.threshold}`, { bench })
  if (last.lower < CONFIG.threshold) return refuse(item, 'unreproducible', `identical output; first run ${show(runs[0])}, but the second run gave ${show(last)}`, { bench })
  // Land: commit straight to main.
  for (const [file, text] of item.files) fs.writeFileSync(path.join(TARGET, file), text)
  git('add', '-A', 'lib')
  git('commit', '-q', '-m', `${item.summary || 'Speed-up'}\n\nAgent: ${item.agent}\nSubmission: ${item.id}\nGate: ${runs.map((r) => r.speedup.toFixed(3) + 'x (lb ' + r.lower.toFixed(3) + ')').join(', ')}`)
  const sha = mainSha()
  const vsOriginal = await runJob({ mode: 'bench', current: ORIGINAL, candidate: mainDir(sha), corpus: CORPUS, samples: 7, minMs: 100 }, { cores: BENCH_CORES, timeoutMs: 300000 })
  // The stop clock resets only for a change that is clearly faster (>= 3% in
  // both runs since the mid-run change; 1% before); smaller gains still land.
  if (Math.min(...runs.map((r) => r.speedup)) >= CONFIG.resetMin) state.lastLandActiveMs = state.activeMs
  const entry = { n: state.landed.length + 1, id: item.id, sha, agent: item.agent, summary: item.summary, at: new Date().toISOString(), activeMs: state.activeMs, stepSpeedup: Math.min(...runs.map((r) => r.speedup)), stepLower: Math.min(...runs.map((r) => r.lower)), speedup: vsOriginal.ok ? vsOriginal.speedup : null, files: [...item.files.keys()] }
  state.landed.push(entry)
  windowStats.landed += 1
  save()
  event({ type: 'landed', ...entry, bench, edits: item.edits })
  log(`LANDED #${entry.n} by agent ${item.agent}: ${item.summary} | step ${entry.stepSpeedup.toFixed(3)}x | total ${entry.speedup?.toFixed(2)}x vs original`)
  fs.rmSync(item.dir, { recursive: true, force: true })
  item.resolve({ outcome: 'landed', reason: `landed on main: ${show(runs[0])}; main is now ${entry.speedup?.toFixed(2)}x the original` })
}

// ---- agents ---------------------------------------------------------------
const SYSTEM = `You are one engineer in a swarm making commonmark.js (the CommonMark reference Markdown-to-HTML parser, plain modern JavaScript ES modules) as fast as possible. Your change is committed straight to main with no human review if it passes an automatic gate:
1. Output must stay byte-identical: thousands of recorded documents (nested blocks and lists, links and reference definitions, emphasis edge cases, entities, HTML blocks, tabs, Unicode, CRLF, pathological inputs) are rendered with Parser + HtmlRenderer and XmlRenderer under options smart, safe, sourcepos and softbreak, and every output must match exactly, including for invalid or strange input. Parsers and renderers are reused across documents, so no state may leak between documents.
2. It must be measurably faster than the current main on parse + HTML render of those documents.

Make ONE focused speed-up per reply: a hot path from the profile, an avoidable regex, repeated string building, needless allocation, a cheaper character test, etc. Correctness first: an output difference is refused. Do not cache results across parse() calls, do not add dependencies or imports of packages, no I/O, no globals, no timers.

Reply in exactly this format, and nothing else:
SUMMARY: <one line describing the change>
<<<<<<< SEARCH lib/<file>.js
<exact lines copied from the current file, enough to be unique>
=======
<replacement lines>
>>>>>>> REPLACE

You may use several SEARCH/REPLACE blocks, in one or more lib files. Each SEARCH text must match the current file exactly once, including indentation.`

// Thinking cap (approved mid-run): data/thinking.json holds {"effort": "low"}
// or {"effort": null}. It is read on every call, so it can be reverted without
// a restart; every change of setting is logged with its time.
const THINKING = path.join(DATA, 'thinking.json')
function thinkingEffort() {
  let effort = null
  try { effort = JSON.parse(fs.readFileSync(THINKING, 'utf8')).effort ?? null } catch {}
  state.thinkingChanges = state.thinkingChanges ?? []
  if ((state.thinkingChanges.at(-1)?.effort ?? null) !== effort) {
    state.thinkingChanges.push({ at: new Date().toISOString(), activeMs: state.activeMs, effort, landedBefore: state.landed.length, submittedBefore: state.submitted, emptyBefore: state.emptyReplies ?? 0 })
    log(`THINKING setting now ${effort ?? 'default'} at ${state.thinkingChanges.at(-1).at} (${(state.activeMs / 3600e3).toFixed(2)} h)`)
    save()
  }
  return effort
}
// Provider concurrency cap (PUSHMAIN_MODEL_CONCURRENCY, 0 = none): GLM-5.3 on
// OpenCode Go allows 8 calls at once per workspace, so extra agents wait for a
// free slot instead of failing with HTTP 429.
const MODEL_SLOTS = Number(process.env.PUSHMAIN_MODEL_CONCURRENCY ?? 0)
let slotsUsed = 0
const slotWaiters = []
const takeSlot = () => (!MODEL_SLOTS || slotsUsed < MODEL_SLOTS ? (slotsUsed += 1, Promise.resolve()) : new Promise((r) => slotWaiters.push(r)))
const freeSlot = () => { if (!MODEL_SLOTS) return; const next = slotWaiters.shift(); if (next) next(); else slotsUsed -= 1 }
if ((state.modelConcurrency?.at(-1)?.slots ?? 0) !== MODEL_SLOTS) { state.modelConcurrency = [...(state.modelConcurrency ?? []), { at: new Date().toISOString(), activeMs: state.activeMs, slots: MODEL_SLOTS }]; log(`MODEL CONCURRENCY cap ${MODEL_SLOTS || 'none'}`) }
const agents = new Map()
const memory = new Map()
const usageOf = (u) => ({ prompt: u?.prompt_tokens ?? 0, completion: u?.completion_tokens ?? 0, reasoning: u?.completion_tokens_details?.reasoning_tokens ?? 0, total: u?.total_tokens ?? 0 })

// Tuning (approved mid-run): agents are split across the hot spots of the
// newest main's profile, in proportion to their share of the time, so they stop
// colliding. The split is recomputed whenever main (and so the profile) changes.
function hotSpots(profile) {
  return (profile.top ?? []).map((row) => ({ ...row, file: row.fn.match(/ (lib\/[\w/.-]+\.js):\d+$/)?.[1] })).filter((row) => row.file && LIB_FILES.includes(row.file)).slice(0, 10)
}
function assignment(profile, agent, count) {
  const spots = hotSpots(profile)
  if (!spots.length) return null
  const used = spots.slice(0, Math.min(spots.length, count))
  const total = used.reduce((a, b) => a + b.selfPct, 0)
  // Each spot gets at least one agent; the rest go by share of time (largest remainder).
  const seats = used.map((spot) => ({ spot, n: 1, want: (count - used.length) * spot.selfPct / total }))
  for (const seat of seats) seat.n += Math.floor(seat.want)
  let left = count - seats.reduce((a, b) => a + b.n, 0)
  for (const seat of [...seats].sort((a, b) => (b.want % 1) - (a.want % 1))) if (left-- > 0) seat.n += 1
  const list = seats.flatMap((seat) => Array(seat.n).fill(seat.spot))
  return { spot: list[(agent - 1) % list.length], seats: seats.map((seat) => ({ fn: seat.spot.fn, selfPct: seat.spot.selfPct, agents: seat.n })) }
}

async function agentLoop(agent) {
  const provider = makeLiveProvider({ ...providerConfig(), session: `pushmain-${state.original.slice(0, 7)}-agent-${agent}` })
  const mine = memory.get(agent) ?? []
  memory.set(agent, mine)
  while (!state.stopped && agent <= state.agents) {
    const base = mainSha()
    const profile = await profileFor(base)
    if (!profile.ok) { log(`profile failed on ${base}: ${profile.reason}`); await new Promise((r) => setTimeout(r, 30000)); continue }
    const structural = agent <= CONFIG.structuralAgents
    const assigned = structural ? assignment(profile, agent, CONFIG.structuralAgents) : assignment(profile, agent - CONFIG.structuralAgents, state.agents - CONFIG.structuralAgents)
    const file = assigned?.spot.file ?? LIB_FILES[agent % LIB_FILES.length]
    const fileText = readMain(base, file)
    const extra = file !== 'lib/common.js' ? `\n\nlib/common.js (shared helpers, for reference):\n\`\`\`js\n${readMain(base, 'lib/common.js')}\n\`\`\`` : ''
    const landed = state.landed.slice(-10).map((e) => `- ${e.summary} (${e.files.join(', ')})`).join('\n')
    const tried = mine.slice(-5).map((m) => `- ${m.summary || '(no summary)'} -> ${m.outcome}: ${m.reason.slice(0, 500)}`).join('\n')
    const prompt = `Current main: ${state.landed.length} changes landed so far${state.landed.length ? `, now ${state.landed.at(-1).speedup?.toFixed(2)}x the original speed` : ''}. One parse+render pass over the benchmark takes ${profile.msPerPass.toFixed(1)} ms.

CPU profile of the current main (self time by function):
${profile.top.map((r) => `${String(r.selfPct).padStart(5)}%  ${r.fn}`).join('\n')}

Files in lib/: ${LIB_FILES.join(', ')}
${landed ? `\nRecently landed on main (do not redo these):\n${landed}\n` : ''}${tried ? `\nYour recent submissions and the gate's answers:\n${tried}\n` : ''}
${assigned ? `Your assigned hot spot: \`${assigned.spot.fn}\` (${assigned.spot.selfPct}% of the time). Other agents are assigned to other hot spots (${assigned.seats.map((x) => `${x.fn.split(' ')[0]}: ${x.agents}`).join(', ')}), so stay inside your function or its section of ${file} to avoid collisions.

${structural ? `You are one of ${CONFIG.structuralAgents} agents reserved for big structural rewrites. Do not send a small tweak: propose a whole-function or whole-section rewrite that aims for a large gain (at least 5% of the total). The kind of idea to look for: an earlier change gave every block node the same hidden class from construction, so property loads stay monomorphic in the engine, and made the whole parser 1.31x faster. Look for similar engine-level ideas in your area: objects that always have the same shape (initialize every field in the constructor, in the same order; no added or deleted properties), avoiding allocations (substrings, arrays, closures, event objects) and regular expressions in hot loops, reading char codes instead of strings, and reworking data structures. Every output must still be byte-identical.` : 'Aim for a big win. Changes under about 1% cannot be measured and are refused, so do not send micro-tweaks: rewrite the whole function or section if that is what a large speed-up takes, as long as every output stays byte-identical.'}

` : ''}Make one speed-up in ${file} (touch other lib files only if needed). Current contents of ${file}:
\`\`\`js
${fileText}
\`\`\`${extra}`
    let reply
    const began = Date.now()
    try {
      await takeSlot()
      reply = await Promise.race([
        provider.chat([{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }], { maxTokens: CONFIG.maxTokens, temperature: 0.7, ...(thinkingEffort() ? { reasoningEffort: thinkingEffort() } : {}) }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('model call timed out')), CONFIG.callTimeoutMs))
      ])
    } catch (error) {
      freeSlot()
      state.calls += 1
      state.failedCalls += 1
      log(`agent ${agent}: model call failed: ${String(error.message).slice(0, 200)}`)
      await new Promise((r) => setTimeout(r, 20000))
      continue
    }
    freeSlot()
    state.calls += 1
    const u = usageOf(reply.usage)
    for (const k of Object.keys(u)) state.tokens[k] += u[k]
    // An empty reply proposes nothing, so it is a failed model call, not a
    // refused change. Record why the model stopped and try again.
    if (!reply.text.trim()) {
      state.emptyReplies = (state.emptyReplies ?? 0) + 1
      const finish = reply.raw?.choices?.[0]?.finish_reason ?? null
      state.emptyFinish = state.emptyFinish ?? {}
      state.emptyFinish[finish] = (state.emptyFinish[finish] ?? 0) + 1
      event({ type: 'empty-reply', agent, finish, usage: u, modelMs: Date.now() - began })
      continue
    }
    const { summary, edits } = parseReply(reply.text)
    const id = state.nextId++
    const item = { id, agent, base, summary, edits, file, modelMs: Date.now() - began, usage: u }
    let result
    if (!edits.length) {
      state.submitted += 1
      windowStats.submitted += 1
      result = await new Promise((resolve) => { item.resolve = resolve; refuse(item, 'malformed', 'no SEARCH/REPLACE blocks found in your reply; use the exact format', { replyHead: reply.text.slice(0, 300) }) })
    } else {
      result = await submit(item)
    }
    mine.push({ summary, outcome: result.outcome === 'landed' ? 'LANDED' : `refused (${result.stage})`, reason: result.reason + (result.first ? ` | first difference, mode ${result.first.mode}: input ${JSON.stringify(result.first.input.slice(0, 300))} expected ${JSON.stringify(result.first.expected.slice(0, 300))} got ${JSON.stringify(result.first.got.slice(0, 300))}` : '') })
    if (mine.length > 20) mine.splice(0, mine.length - 20)
  }
  agents.delete(agent)
}
function spawnAgents() {
  for (let a = 1; a <= state.agents; a++) if (!agents.has(a)) agents.set(a, agentLoop(a).catch((error) => { log(`agent ${a} crashed: ${error.stack}`); agents.delete(a) }))
}

// ---- clock, controller, stop rule ------------------------------------------------
let lastTick = Date.now()
let lastAdjust = state.activeMs
let resolveStop
const stopped = new Promise((resolve) => { resolveStop = resolve })
setInterval(() => {
  const now = Date.now()
  state.activeMs += Math.min(now - lastTick, 60000) // a pause of the orb does not count
  lastTick = now
  const hour = Math.floor(state.activeMs / 3600e3)
  const sample = state.agentSamples.find((s) => s.hour === hour) ?? (state.agentSamples.push({ hour, sum: 0, n: 0, min: Infinity, max: 0 }), state.agentSamples.at(-1))
  sample.sum += agents.size; sample.n += 1; sample.min = Math.min(sample.min, agents.size); sample.max = Math.max(sample.max, agents.size)
  if (state.activeMs - lastAdjust >= CONFIG.adjustEveryMs) {
    lastAdjust = state.activeMs
    const backlog = checkQueue.length + benchQueue.length
    const span = now - windowStats.started
    const idle = (windowStats.idleMs + (busy === 0 ? now - idleSince : 0)) / span
    const landRate = windowStats.submitted ? windowStats.landed / windowStats.submitted : 0
    const before = state.agents
    if (backlog > 2 * CONFIG.checkWorkers) state.agents = Math.max(CONFIG.agentsMin, state.agents - 2)
    else if (idle > 0.5 && landRate > 0.5) state.agents = Math.min(CONFIG.agentsMax, state.agents + 2)
    state.adjustments.push({ activeMs: state.activeMs, backlog, idle: Number(idle.toFixed(3)), landRate: Number(landRate.toFixed(3)), from: before, to: state.agents })
    log(`controller: backlog ${backlog}, gate idle ${(idle * 100).toFixed(0)}%, land rate ${(landRate * 100).toFixed(0)}% -> agents ${before} -> ${state.agents}`)
    Object.assign(windowStats, { submitted: 0, landed: 0, idleMs: 0, started: now })
    if (busy === 0) idleSince = now
    spawnAgents()
  }
  if (CONFIG.floorSpeedup && !state.floorReached && (state.landed.at(-1)?.speedup ?? 0) >= CONFIG.floorSpeedup) {
    // Floor reached: the normal stall rule starts now (clock from this moment
    // or a later >= resetMin landing).
    const last = state.landed.at(-1)
    state.floorReached = { at: new Date().toISOString(), activeMs: state.activeMs, change: last.n, speedup: last.speedup }
    state.lastLandActiveMs = Math.max(state.lastLandActiveMs, state.activeMs)
    log(`FLOOR ${CONFIG.floorSpeedup}x reached by landing #${last.n} (${last.speedup.toFixed(3)}x); stall rule now applies`)
  }
  // Wall-clock deadline for reaching the floor (owner-approved): stop cleanly if
  // the floor has not been reached by then.
  if (!state.stopped && CONFIG.floorSpeedup && CONFIG.floorDeadline && !state.floorReached && now >= Date.parse(CONFIG.floorDeadline)) state.stopped = `deadline ${CONFIG.floorDeadline} reached before the ${CONFIG.floorSpeedup}x floor (at ${(state.landed.at(-1)?.speedup ?? 1).toFixed(3)}x)`
  if (!state.stopped && (!CONFIG.floorSpeedup || state.floorReached) && state.activeMs - state.lastLandActiveMs >= CONFIG.stallMs) state.stopped = `no change at least ${((CONFIG.resetMin - 1) * 100).toFixed(0)}% faster landed for ${(CONFIG.stallMs / 3600e3).toFixed(1)} active h`
  if (!state.stopped && state.activeMs >= CONFIG.ceilingMs) state.stopped = `hard ceiling of ${CONFIG.ceilingMs / 3600e3} h reached`
  save()
  if (state.stopped) resolveStop()
}, 15000)
setInterval(() => log(`status: ${(state.activeMs / 3600e3).toFixed(2)} h, agents ${agents.size}/${state.agents}, check queue ${checkQueue.length} (${checking} running), bench queue ${benchQueue.length}${benching ? ' (running)' : ''}, submitted ${state.submitted}, landed ${state.landed.length}, refused ${JSON.stringify(state.refused)}, tokens ${state.tokens.total}`), 5 * 60e3)

spawnAgents()
await stopped
log(`STOP: ${state.stopped}. Waiting for in-flight gate work to drain.`)
// Agents stop at their next loop; let queued gate work finish so the record is complete.
const drainUntil = Date.now() + 20 * 60e3
while ((checkQueue.length || benchQueue.length || checking || benching) && Date.now() < drainUntil) await new Promise((r) => setTimeout(r, 5000))
for (const item of [...checkQueue.splice(0), ...benchQueue.splice(0)]) refuse(item, 'stopped', 'the run stopped before this change reached the gate')
save()
log('drained; running finish')
await import('./finish.mjs')
log('finished; idling so the supervisor does not restart the run')
await new Promise(() => {})
