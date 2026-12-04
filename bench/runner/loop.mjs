// One task, one model (plan section 6 and 7): prompt → reply → apply → commit
// → push → feed back, until the budget runs out or the model says DONE.
// State is written after every step (state.json, events.jsonl), so the
// process can be killed at any point and resumed: the clock counts only time
// spent in model calls, profiling and pushes, and a push whose result was not
// recorded is looked up in the gate's own log before it is ever pushed again.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { exportTree, mobPaths, readLog, readMeta } from '../../src/gate.mjs'
import { applyEdits, isAllowed, parseReply } from './edits.mjs'
import { buildMessages } from './prompt.mjs'
import { profileTree } from './profile.mjs'
import { prepareTask } from './prepare.mjs'
import { BENCH, git, readJson, writeJson } from './util.mjs'

// Files shown in full each turn (the prompt also caps their total size).
const SHOW_FILES = 3

export const DEFAULTS = { budgetMinutes: 60, callTimeoutMs: 15 * 60e3, maxFailedCalls: 5, maxTokens: 64000, temperature: 0.7 }

/**
 * Runs (or resumes) one task in `runDir`.
 * @param {object} o
 * @param {string} o.taskId
 * @param {string} o.runDir this task's folder in the run (state, events, work)
 * @param {{ model: string, chat: Function }} o.provider
 * @param {Partial<typeof DEFAULTS>} [o.settings]
 * @param {(repo: string) => Promise<{ ok: boolean }>} [o.beforeLoop] once, before the clock starts (the timing calibration)
 * @param {(state: object) => void} [o.afterStep] called after every saved step (tests use it)
 * @returns {Promise<object>} the final state
 */
export async function runTask({ taskId, runDir, provider, settings = {}, beforeLoop = null, afterStep = () => {} }) {
  const s = { ...DEFAULTS, ...settings }
  const keyDir = path.join(BENCH, 'keys', taskId)
  const task = readJson(path.join(keyDir, 'task.json'))
  // The dollar cap: settings.maxDollars (null for none), else task.json's.
  const maxDollars = s.maxDollars !== undefined ? s.maxDollars : task.budget?.maxDollars ?? null
  const stateFile = path.join(runDir, 'state.json')
  const eventsFile = path.join(runDir, 'events.jsonl')
  const work = path.join(runDir, 'work')
  const agent = path.join(runDir, 'agent')
  fs.mkdirSync(runDir, { recursive: true })
  let state = fs.existsSync(stateFile) ? readJson(stateFile) : null
  const event = (e) => fs.appendFileSync(eventsFile, JSON.stringify({ at: new Date().toISOString(), activeMs: state?.activeMs ?? 0, ...e }) + '\n')
  const save = () => { writeJson(stateFile, state); afterStep(state) }

  if (!state) {
    // Prepare is not on the clock: a fresh workspace with the gate turned on,
    // whose recording must match task.json.
    const { repo } = await prepareTask(keyDir, work)
    git(path.dirname(agent), ['clone', '-q', '-o', 'mob', path.join(repo, '.mob', 'gate.git'), agent])
    state = { taskId, taskVersion: task.taskVersion, model: provider.model, settings: s, startedAt: new Date().toISOString(), activeMs: 0, clock: [], budgetMs: s.budgetMinutes * 60e3, maxDollars, dollars: 0, step: 0, calls: [], attempts: [], counts: { calls: 0, landed: 0, refused: {}, runner: {} }, failedInARow: 0, opened: [], pending: null, stop: null }
    save()
    event({ event: 'prepared', task: taskId, taskVersion: task.taskVersion })
    if (beforeLoop) {
      state.calibration = await beforeLoop(repo)
      event({ event: 'calibrated', ...state.calibration })
      if (!state.calibration.ok) state.stop = 'machine-unfit'
      save()
    }
  } else {
    event({ event: 'resumed', step: state.step })
  }
  const repo = path.join(work, 'repo')
  const mob = mobPaths(path.join(repo, '.mob'))
  const meta = readMeta(mob)

  // Adds the time `fn` takes to the clock (minus any time the provider spent
  // waiting out its own errors, which the model is not charged for).
  // Every segment is also kept in state.clock, so the total can be checked.
  // maxMs caps what a segment charges: a model call charges no more than its
  // deadline, even when the machine slept through it and its timer fired
  // late (tomli: a 5-hour orb pause was charged to one call).
  const timed = async (what, fn, maxMs = Infinity) => {
    const t0 = Date.now()
    let waited = 0
    try { return await fn((ms) => { waited += ms }) } finally {
      const ms = Math.min(maxMs, Math.max(0, Date.now() - t0 - waited))
      state.activeMs += ms
      state.clock.push({ what, ms, waitedMs: waited })
    }
  }
  const count = (bucket, reason) => { state.counts[bucket][reason] = (state.counts[bucket][reason] ?? 0) + 1 }
  const record = (attempt) => {
    state.attempts.push(attempt)
    if (attempt.landed) state.counts.landed += 1
    else if (attempt.gate) count('refused', attempt.verdict)
    else count('runner', attempt.verdict)
  }

  // The gate's own log decides what a recorded push did. A landing is logged
  // by the gate's post-receive hook; if that was killed, the gate keeps the
  // entry in its pending folder, and main already holds the commit.
  const fromLog = (sha) => {
    const logged = readLog(mob).find((e) => e.sha === sha)
    if (logged) return logged
    const pending = path.join(mob.pending, `${sha}.json`)
    if (fs.existsSync(pending)) return readJson(pending)
    // Before a first push the gate has never seen the commit; git's "not a
    // valid commit" is the expected answer then, so its stderr is dropped.
    try { git(mob.gate, ['merge-base', '--is-ancestor', sha, `refs/heads/${meta.branch}`], { stdio: ['ignore', 'pipe', 'ignore'] }); return { landed: true, reason: 'faster', detail: 'on main (the log entry was not written yet)' } } catch { return null }
  }
  const push = async () => {
    const p = state.pending
    let entry = fromLog(p.sha)
    if (!entry) {
      await timed('push', () => new Promise((resolve) => {
        const child = spawn('git', ['-C', agent, 'push', 'mob', 'HEAD:main'], { stdio: 'ignore' })
        child.on('close', resolve)
      }))
      entry = fromLog(p.sha)
    }
    // No log entry means the gate never judged it (for example, the push was
    // killed before the gate started): it is pushed again on the next step.
    if (!entry) { event({ event: 'push-unrecorded', sha: p.sha }); return }
    record({ step: p.step, summary: p.summary, sha: p.sha, gate: true, landed: entry.landed, verdict: entry.landed ? 'landed' : entry.reason, detail: entry.detail ?? '' })
    event({ event: entry.landed ? 'landed' : 'refused', sha: p.sha, reason: entry.reason })
    state.pending = null
    save()
  }

  const mainSha = () => git(mob.gate, ['rev-parse', `refs/heads/${meta.branch}`], {}).trim()
  const allowedFiles = (dir) => listFiles(dir).filter((f) => isAllowed(f, task.allowed)).map((file) => ({ file, bytes: fs.statSync(path.join(dir, file)).size }))
  const profiles = new Map()

  while (!state.stop) {
    if (state.pending) { await push(); continue }
    if (state.activeMs >= state.budgetMs) { state.stop = 'budget'; save(); event({ event: 'stop', reason: 'budget' }); break }
    // A call already running is paid for even if it is cut off, so the cap
    // is checked before each call: no call starts that could cost more than
    // is left, judging by the most any call has cost so far.
    const dearest = Math.max(0, ...state.calls.map((c) => c.dollars ?? 0))
    if (state.maxDollars != null && state.dollars + dearest > state.maxDollars) { state.stop = 'dollars'; save(); event({ event: 'stop', reason: 'dollars', dollars: state.dollars }); break }
    // Current main, its profile and files.
    const sha = mainSha()
    const tree = exportTree(mob, mob.gate, sha, meta.root)
    if (!profiles.has(sha)) profiles.set(sha, await timed('profile', () => profileTree(repo, tree, { language: task.language })))
    const profile = profiles.get(sha)
    const files = allowedFiles(tree)
    // Up to SHOW_FILES files: the ones the model opened (newest first, and
    // they stay open), then the hottest allowed files in the profile. One
    // file at a time made the model re-open the same two files in turn
    // (semver practice run: 10 of 21 calls). A file too big to show in full
    // is shown as the functions at its opened lines (OPEN: file:line), then
    // at its profiled lines.
    const at = (ref) => { const m = ref.match(/^(.*?)(?::(\d+))?$/); return { file: m[1], line: m[2] ? Number(m[2]) : null } }
    const hotRefs = (profile.rows ?? []).map((r) => r.fn.split(' ')[1]).filter(Boolean).map(at).filter((r) => isAllowed(r.file, task.allowed))
    const openRefs = (state.opened ?? []).map(at)
    const shown = [...new Set([...openRefs, ...hotRefs, { file: files[0]?.file }].map((r) => r.file))].filter((f) => f && fs.existsSync(path.join(tree, f))).slice(0, SHOW_FILES)
      .map((file) => ({ file, text: fs.readFileSync(path.join(tree, file), 'utf8'), lines: [...openRefs, ...hotRefs].filter((r) => r.file === file && r.line).map((r) => r.line) }))
    const landed = state.attempts.filter((a) => a.landed)
    const messages = buildMessages({ task, status: { speedup: lastSpeedup(mob), landed }, profile: profile.rows, files, shown, attempts: state.attempts, minutesLeft: (state.budgetMs - state.activeMs) / 60e3 })

    // One model call, cut off after callTimeoutMs, or when the budget runs
    // out, whichever comes first. Time the provider spends waiting out its
    // own errors is off the clock, so it moves the deadline back.
    state.step += 1
    const step = state.step
    const t0 = Date.now()
    const budgetLeft = state.budgetMs - state.activeMs
    const byBudget = budgetLeft < s.callTimeoutMs
    let reply = null
    let error = null
    await timed('model', async (onWait) => {
      let timer
      let cutOff
      let deadline = Date.now() + Math.min(s.callTimeoutMs, budgetLeft)
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => cutOff(new Error(byBudget ? 'the budget ran out during this call' : `no reply within ${s.callTimeoutMs / 1000}s`)), Math.max(0, deadline - Date.now())) }
      const waited = (ms) => { onWait(ms); deadline += ms; arm() }
      try {
        reply = await Promise.race([
          provider.chat(messages, { maxTokens: s.maxTokens, temperature: s.temperature, onWait: waited }),
          new Promise((_, reject) => { cutOff = reject; arm() })
        ])
      } catch (e) { error = e } finally { clearTimeout(timer) }
    }, Math.min(s.callTimeoutMs, budgetLeft))
    state.counts.calls += 1
    const dollars = reply ? dollarsOf(reply.usage, s.pricePerMillion) : 0
    state.calls.push({ step, ms: Date.now() - t0, usage: reply?.usage ?? null, dollars, error: error ? String(error.message).slice(0, 300) : null })
    state.dollars = (state.dollars ?? 0) + (dollars ?? 0)
    // A provider that reports no cost, with no prices given, cannot be held
    // to the cap: stop rather than spend blind.
    if (dollars == null && state.maxDollars != null) { state.stop = 'no-price'; save(); event({ event: 'stop', reason: 'no-price' }); break }

    // Cut off by the budget: the task stops here; not a failed call.
    if (error && byBudget && state.activeMs >= state.budgetMs) { state.stop = 'budget'; save(); event({ event: 'stop', reason: 'budget', cutOff: step }); break }
    if (error) {
      state.failedInARow += 1
      record({ step, verdict: 'model-error', detail: String(error.message).slice(0, 300) })
      event({ event: 'model-error', step, error: String(error.message).slice(0, 300) })
      if (state.failedInARow >= s.maxFailedCalls) { state.stop = 'incomplete'; event({ event: 'stop', reason: 'incomplete' }) }
      save()
      continue
    }
    state.failedInARow = 0
    const parsed = parseReply(reply.text)
    event({ event: 'reply', step, kind: parsed.kind, usage: reply.usage ?? null })
    if (parsed.kind === 'done') { state.stop = 'done'; save(); event({ event: 'stop', reason: 'done' }); break }
    // An empty reply that used every token was all reasoning, cut off by
    // maxTokens (every empty reply in the first DeepSeek suite, 9 of 205
    // calls at 24k): told apart, and the model is told why.
    if (parsed.kind === 'empty') {
      const outOfTokens = (reply.usage?.completion_tokens ?? 0) >= s.maxTokens
      record({ step, verdict: outOfTokens ? 'out-of-tokens' : 'empty-reply', detail: outOfTokens ? `your reasoning used all ${s.maxTokens} output tokens before you wrote a reply; think less and reply sooner` : '' })
      save()
      continue
    }
    if (parsed.kind === 'malformed') { record({ step, verdict: 'malformed', detail: `no SEARCH/REPLACE blocks, OPEN or DONE found; reply began: ${reply.text.slice(0, 200)}` }); save(); continue }
    if (parsed.kind === 'open') {
      // OPEN: file or OPEN: file:line (one function of a big file). The
      // newest opened refs stay shown, in at most SHOW_FILES - 1 files.
      const file = parsed.file.replace(/:\d+$/, '')
      const ok = isAllowed(file, task.allowed) && fs.existsSync(path.join(tree, file))
      if (ok) {
        const opened = [parsed.file, ...(state.opened ?? []).filter((r) => r !== parsed.file)]
        const keep = [...new Set(opened.map((r) => r.replace(/:\d+$/, '')))].slice(0, SHOW_FILES - 1)
        state.opened = opened.filter((r) => keep.includes(r.replace(/:\d+$/, ''))).slice(0, 6)
      }
      record({ step, verdict: ok ? 'opened' : 'not-allowed-file', detail: ok ? parsed.file : `${file} is not an allowed file` })
      save()
      continue
    }
    // A change: applied to current main in the agent clone, committed, pushed.
    git(agent, ['fetch', '-q', 'mob'])
    git(agent, ['reset', '-q', '--hard', `mob/${meta.branch}`])
    const applied = applyEdits(agent, parsed.edits, task.allowed)
    if (!applied.ok) { record({ step, summary: parsed.summary, verdict: applied.reason, detail: applied.detail }); save(); continue }
    git(agent, ['commit', '-qam', `step ${step}: ${parsed.summary || 'change'}`])
    state.pending = { step, summary: parsed.summary, sha: git(agent, ['rev-parse', 'HEAD']) }
    save()
    event({ event: 'push', step, sha: state.pending.sha })
    await push()
  }
  return state
}

// What one call cost, in dollars at the model's list price: OpenCode reports
// it as usage.opencode.list_cost (its usage.cost is 0 within a Go plan),
// OpenRouter as usage.cost. Otherwise settings.pricePerMillion ({ input,
// output }, dollars per million tokens) prices the tokens; null if neither.
export function dollarsOf(usage, pricePerMillion) {
  const reported = usage?.opencode?.list_cost ?? usage?.cost
  if (typeof reported === 'number') return reported
  if (!pricePerMillion || !usage) return null
  return ((usage.prompt_tokens ?? 0) * pricePerMillion.input + (usage.completion_tokens ?? 0) * pricePerMillion.output) / 1e6
}

// Current main against the original: the product of every landing's
// speed-up against the main it replaced (the gate's own timings).
function lastSpeedup(mob) {
  const landed = readLog(mob).filter((e) => e.landed && e.speedup)
  return landed.length ? landed.reduce((x, e) => x * e.speedup, 1) : null
}

function listFiles(dir, rel = '') {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.name === 'node_modules' || e.name.startsWith('.')) return []
    return e.isDirectory() ? listFiles(dir, r) : [r]
  }).sort()
}
