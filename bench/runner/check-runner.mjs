// MobBench milestone 5: the runner's acceptance checks, with a scripted fake
// model on the semver task (no model calls, no money). Each check prints
// PASS or FAIL with its evidence.
//   1. script:  a good change, a wrong change, malformed text, an empty reply,
//               OPEN of one function (file:line), a hang and DONE; landed/refused counts, the clock and the
//               score must match values computed here by hand
//   2. resume:  the run is killed in the middle of a push and resumed; nothing
//               is lost or counted twice
//   3. budget:  the budget stops the run on time, cutting off the call in flight
//   4. dollars: no call starts that could take the run past its dollar cap
// Usage: node bench/runner/check-runner.mjs [script|resume|budget|dollars ...]
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { BENCH, REPO, readJson } from './util.mjs'

const RUNS = path.join(BENCH, '.work', 'runs')
const only = process.argv.slice(2)
const results = []
const check = (name, ok, evidence) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${evidence}`) }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The fake model's good change: the second change the public semver swarm
// landed (results/semver-hermes/landed.patch, patch 2 of 4: SemVer parses
// memoized by their raw string), as SEARCH/REPLACE blocks built from its
// hunks. One edit: when the memo is full it stops adding instead of clearing,
// because no recorded input of this task fills it, and the gate refuses
// changed code no input runs (not-run). It lands at about 1.38× here, well
// clear of the timing noise; patch 1 (1.05×) did not land every time.
function goodChange() {
  // Patch 2, without its email signature ("-- " and git's version), which
  // would otherwise read as a removed line.
  const patch = fs.readFileSync(path.join(REPO, 'results/semver-hermes/landed.patch'), 'utf8').split(/^From [0-9a-f]{40} /m)[2].split(/^-- $/m)[0]
  const file = patch.match(/^\+\+\+ b\/(\S+)/m)[1]
  const blocks = []
  for (const hunk of patch.split(/^@@ .* @@.*\n/m).slice(1)) {
    const lines = hunk.split('\n').filter((l) => /^[ +-]/.test(l) && !/^(---|\+\+\+) /.test(l))
    const old = lines.filter((l) => l[0] !== '+').map((l) => l.slice(1)).join('\n')
    const neu = lines.filter((l) => l[0] !== '-').map((l) => l.slice(1)).join('\n')
    blocks.push(`<<<<<<< SEARCH ${file}\n${old}\n=======\n${neu}\n>>>>>>> REPLACE`)
  }
  const evict = '    if (memo.size >= MEMO_MAX) {\n      memo.clear()\n    }\n    memo.set(version, [\n      this.major,\n      this.minor,\n      this.patch,\n      this.prerelease.slice(),\n      this.build.slice(),\n      this.version,\n    ])'
  const cap = '    if (memo.size < MEMO_MAX) {\n      memo.set(version, [\n        this.major,\n        this.minor,\n        this.patch,\n        this.prerelease.slice(),\n        this.build.slice(),\n        this.version,\n      ])\n    }'
  const reply = `SUMMARY: memoize SemVer parse parts by raw string\n${blocks.join('\n')}`
  if (reply.split(evict).length !== 2) throw new Error('patch 2 of results/semver-hermes/landed.patch changed')
  return reply.replace(evict, cap)
}
function wrongChange() {
  const w = readJson(path.join(BENCH, 'keys/semver/task.json')).wrongChange
  return `SUMMARY: a change that alters an output\n<<<<<<< SEARCH ${w.file}\n${w.search}\n=======\n${w.replace}\n>>>>>>> REPLACE`
}

function startRun(args, { detached = false } = {}) {
  const child = spawn(process.execPath, [path.join(BENCH, 'run.mjs'), ...args], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'], detached })
  let out = ''
  child.stdout.on('data', (c) => { out += c })
  child.stderr.on('data', (c) => { out += c })
  const done = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal, out })))
  return { child, done }
}
const writeScript = (name, script) => { const file = path.join(RUNS, `${name}.script.json`); fs.mkdirSync(RUNS, { recursive: true }); fs.writeFileSync(file, JSON.stringify(script)); return file }
const fresh = (id) => fs.rmSync(path.join(RUNS, id), { recursive: true, force: true })
const sum = (xs) => xs.reduce((a, b) => a + b, 0)

// ---- 1. the scripted run ---------------------------------------------------
if (!only.length || only.includes('script')) {
  const id = 'check-script'
  fresh(id)
  const CALL = 1500
  const HANG = 20000
  const WAIT = 5000
  const script = writeScript(id, [
    { reply: goodChange(), ms: CALL },
    { reply: wrongChange(), ms: CALL },
    { reply: 'I think the parser could be faster if we cached things.', ms: CALL, waitMs: WAIT },
    { reply: '', ms: CALL },
    { reply: 'OPEN: classes/range.js:1', ms: CALL },
    { hang: true },
    { reply: 'DONE', ms: CALL }
  ])
  const t0 = Date.now()
  const { code, out } = await startRun([`--task=semver`, `--run=${id}`, `--fake=${script}`, `--settings={"callTimeoutMs":${HANG}}`]).done
  const wall = Date.now() - t0
  const state = readJson(path.join(RUNS, id, 'semver', 'state.json'))
  const result = fs.existsSync(path.join(RUNS, id, 'semver', 'result.json')) ? readJson(path.join(RUNS, id, 'semver', 'result.json')) : null
  if (code !== 0) console.log(out.slice(-2000))
  const c = state.counts
  check('script: every reply handled as scripted', state.stop === 'done' && c.calls === 7 && c.landed === 1 && JSON.stringify(c.refused) === '{"changed-output":1}' && JSON.stringify(Object.entries(c.runner).sort()) === JSON.stringify([['empty-reply', 1], ['malformed', 1], ['model-error', 1], ['opened', 1]]) && JSON.stringify(state.opened) === '["classes/range.js:1"]',
    `stop=${state.stop}, calls=${c.calls} (expected 7), landed=${c.landed} (1), refused=${JSON.stringify(c.refused)} (changed-output 1), runner=${JSON.stringify(c.runner)} (malformed 1, empty-reply 1, model-error 1, opened 1), opened=${JSON.stringify(state.opened)} (classes/range.js:1)`)
  const model = state.clock.filter((x) => x.what === 'model').map((x) => x.ms)
  const expectModel = 6 * CALL + HANG
  check('script: clock', state.activeMs === sum(state.clock.map((x) => x.ms)) && Math.abs(sum(model) - expectModel) < 7 * 250 && sum(state.clock.map((x) => x.waitedMs)) === WAIT && state.activeMs < wall,
    `activeMs ${state.activeMs} = sum of ${state.clock.length} segments ${sum(state.clock.map((x) => x.ms))}; model time ${sum(model)} ms vs ${expectModel} by hand (6 × ${CALL} + the ${HANG} ms hang cut-off); the ${WAIT} ms provider wait is excluded (waited ${sum(state.clock.map((x) => x.waitedMs))}); pushes ${sum(state.clock.filter((x) => x.what === 'push').map((x) => x.ms))} ms, profiles ${sum(state.clock.filter((x) => x.what === 'profile').map((x) => x.ms))} ms; wall ${wall} ms includes prepare, calibration and judging, which are off the clock`)
  if (!result) check('script: score', false, 'no result.json')
  else {
    // By hand: S is the hidden-holdout speed if its lower bound is at least 1,
    // else 1; score = 100 × log2(S) / log2(target), capped to 0–100.
    const speed = result.judged.holdout?.speed ?? result.judged.recorded.speed
    const S = speed.lower >= 1 ? speed.speedup : 1
    const byHand = result.failed ? 0 : Math.round(Math.max(0, Math.min(100, (100 * Math.log2(S)) / Math.log2(2))) * 10) / 10
    check('script: score', result.scored && result.score === byHand,
      `speed ${speed.speedup.toFixed(4)}× (lower bound ${speed.lower.toFixed(4)}) on ${result.judged.holdout ? 'the hidden holdout' : 'the recorded inputs'}; 100 × log2(${S.toFixed(4)}) / log2(2) = ${byHand}; result.json says ${result.score} (scored: ${result.scored}${result.why ? `, ${result.why}` : ''}); official tests broken ${result.officialTestsBroken}; hidden differences ${result.judged.holdout?.differences}; self-timing ${result.selfTiming?.readings?.join(', ')}`)
  }
}

// ---- 2. kill in the middle of a push, then resume ---------------------------
if (!only.length || only.includes('resume')) {
  const id = 'check-resume'
  fresh(id)
  const script = writeScript(id, [{ reply: goodChange(), ms: 500 }, { reply: 'DONE', ms: 500 }])
  const stateFile = path.join(RUNS, id, 'semver', 'state.json')
  const run1 = startRun([`--task=semver`, `--run=${id}`, `--fake=${script}`, '--finish=no'], { detached: true })
  let pending = null
  while (!pending) {
    await sleep(200)
    try { pending = readJson(stateFile).pending } catch {}
    if (run1.child.exitCode !== null) break
  }
  // The gate is now judging the push: kill the runner and everything it started.
  await sleep(4000)
  const gateLog = path.join(RUNS, id, 'semver', 'work/repo/.mob/log.jsonl')
  const logAt = () => fs.readFileSync(gateLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.sha === pending?.sha)
  try { process.kill(-run1.child.pid, 'SIGKILL') } catch {}
  await run1.done
  const before = readJson(stateFile)
  const entriesAtKill = logAt().length
  await sleep(10000)
  const t0 = Date.now()
  const run2 = await startRun([`--resume=${id}`]).done
  const resumedWall = Date.now() - t0
  const after = readJson(stateFile)
  const forSha = after.attempts.filter((a) => a.sha === pending?.sha)
  check('resume: killed mid-push', Boolean(pending) && before.pending?.sha === pending.sha && entriesAtKill === 0,
    `killed with the push of ${pending?.sha?.slice(0, 7)} in flight (state.pending set, the gate had logged ${entriesAtKill} verdicts for it)`)
  // The gate's verdict itself may be landed or not-faster (a 1.05× change is
  // near semver's noise); what matters is that the gate judged the commit
  // once and the runner recorded that one verdict once.
  const logged = logAt()
  const gateVerdict = logged[0] && (logged[0].landed ? 'landed' : logged[0].reason)
  check('resume: nothing lost, nothing counted twice', run2.code === 0 && after.stop === 'done' && logged.length === 1 && forSha.length === 1 && forSha[0].verdict === gateVerdict && after.counts.landed === (gateVerdict === 'landed' ? 1 : 0) && after.counts.calls === 2,
    `after resume: stop=${after.stop}, the gate judged that commit ${logged.length} time(s) (${gateVerdict}), the runner recorded ${forSha.length} attempt(s) for it (${forSha[0]?.verdict}), landed=${after.counts.landed}, calls=${after.counts.calls} (2 scripted)`)
  check('resume: the clock does not count the time it was down', after.activeMs === sum(after.clock.map((x) => x.ms)) && after.activeMs < resumedWall + (before.activeMs ?? 0),
    `activeMs before kill ${before.activeMs}, after resume ${after.activeMs}; the 10 s it was down is not in any of the ${after.clock.length} segments`)
}

// ---- 3. the budget stop ---------------------------------------------------
if (!only.length || only.includes('budget')) {
  const id = 'check-budget'
  fresh(id)
  const CALL = 6000
  const script = writeScript(id, [{ reply: 'Thinking about it.', ms: CALL }])
  await startRun([`--task=semver`, `--run=${id}`, `--fake=${script}`, '--budget=0.5', '--finish=no']).done
  const state = readJson(path.join(RUNS, id, 'semver', 'state.json'))
  // The budget (30 s) runs out 3 s into the 6th call: that call must be cut
  // off there, so the clock stops at the budget, not a call later, and the
  // cut-off is not counted as a failed call.
  let t = 0
  let lastStart = 0
  for (const seg of state.clock) { if (seg.what === 'model') lastStart = t; t += seg.ms }
  const last = state.calls.at(-1)
  check('budget: stops at the budget, cutting off the call in flight', state.stop === 'budget' && lastStart < state.budgetMs && state.activeMs >= state.budgetMs && state.activeMs - state.budgetMs < 500 && /budget ran out/.test(last?.error ?? '') && !state.counts.runner['model-error'],
    `budget ${state.budgetMs} ms; ${state.counts.calls} calls of ${CALL} ms; the last started at ${lastStart} ms and was cut off (${last?.error}); stopped at ${state.activeMs} ms, ${state.activeMs - state.budgetMs} ms over; model errors counted: ${state.counts.runner['model-error'] ?? 0}; stop=${state.stop}`)
}

// ---- 4. the dollar cap ----------------------------------------------------
if (!only.length || only.includes('dollars')) {
  const id = 'check-dollars'
  fresh(id)
  // Every call costs $0.40 against a $1 cap: after two ($0.80), a third could
  // take it to $1.20, so it must not start.
  const script = writeScript(id, [{ reply: 'Thinking about it.', ms: 200, cost: 0.4 }])
  await startRun([`--task=semver`, `--run=${id}`, `--fake=${script}`, '--settings={"maxDollars":1}', '--finish=no']).done
  const state = readJson(path.join(RUNS, id, 'semver', 'state.json'))
  check('dollars: stops before a call could pass the cap', state.stop === 'dollars' && state.counts.calls === 2 && Math.abs(state.dollars - 0.8) < 1e-9 && state.dollars <= state.maxDollars,
    `cap $${state.maxDollars}; calls of $0.40; ${state.counts.calls} calls made, $${state.dollars.toFixed(2)} spent; a 3rd would reach $1.20, so it did not start; stop=${state.stop}`)
}

console.log(`\n${results.filter((r) => r.ok).length} of ${results.length} checks passed`)
process.exit(results.every((r) => r.ok) ? 0 : 1)
