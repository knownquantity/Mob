// End of the push-to-main run: re-time the speed curve, run the hidden judge
// (official CommonMark spec examples, smart_punct and regression files) once on
// the original and once on the final main, and write results/commonmark-speedup/<model>.json
// and .svg. Also runnable by hand: node experiments/commonmark/finish.mjs
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { holdoutReport, HOLDOUT } from './holdout.mjs'
import { drawGraph } from './graph.mjs'
import { BENCH_CORES, CORPUS, DATA, EVENTS, HIDDEN, MAINS, ORIGINAL, ROOT, STATE, TARGET, runJob } from './paths.mjs'

// Result file name in results/commonmark-speedup/: the model name unless set.
const RESULTS = process.env.PUSHMAIN_RESULTS_NAME ?? process.env.MOB_MODEL_NAME ?? 'run'
const state = JSON.parse(fs.readFileSync(STATE, 'utf8'))
const events = fs.existsSync(EVENTS) ? fs.readFileSync(EVENTS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
const finalSha = execFileSync('git', ['-C', TARGET, 'rev-parse', 'main'], { encoding: 'utf8' }).trim()
const extract = (sha) => {
  const dir = path.join(MAINS, sha.slice(0, 12))
  if (!fs.existsSync(path.join(dir, 'lib/index.js'))) { fs.mkdirSync(dir, { recursive: true }); execFileSync('sh', ['-c', `git -C "${TARGET}" archive ${sha} | tar -x -C "${dir}"`]) }
  return dir
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
const h = (ms) => Number((ms / 3600e3).toFixed(3))

// Speed curve: every landed commit against the original, 3 independent runs.
console.log(`re-timing ${state.landed.length} landed commits`)
const points = [{ n: 0, hours: 0, speedup: 1, summary: 'original' }]
for (const entry of state.landed) {
  const runs = []
  for (let k = 0; k < 3; k++) {
    const r = await runJob({ mode: 'bench', current: ORIGINAL, candidate: extract(entry.sha), corpus: CORPUS, samples: 7, minMs: 100 }, { cores: BENCH_CORES, timeoutMs: 600000 })
    if (r.ok) runs.push(r.speedup)
  }
  points.push({ n: entry.n, hours: h(entry.activeMs), speedup: Number(median(runs).toFixed(3)), inRun: entry.speedup, summary: entry.summary, sha: entry.sha })
  console.log(`#${entry.n} ${points.at(-1).speedup}x`)
}
// Use the running best so the curve is monotone where re-timing noise dips.
let best = 1
for (const p of points) { best = Math.max(best, p.speedup); p.best = Number(best.toFixed(3)) }
const milestones = Object.fromEntries([2, 5, 10].map((m) => { const p = points.find((x) => x.speedup >= m); return [`${m}x`, p ? { hours: p.hours, change: p.n } : null] }))

// Hidden judge.
const judge = async (dir) => runJob({ mode: 'hidden', lib: dir, hiddenDir: HIDDEN }, { timeoutMs: 600000 })
const before = await judge(ORIGINAL)
const after = await judge(extract(finalSha))
const summarize = (r) => Object.fromEntries(Object.entries(r.files ?? {}).map(([f, v]) => [f, { total: v.total, passed: v.passed, failed: v.failed }]))
const broken = []
const fixed = []
for (const f of Object.keys(before.files ?? {})) {
  const was = new Set(before.files[f].failures.map((x) => x.number))
  const now = new Set((after.files?.[f]?.failures ?? []).map((x) => x.number))
  for (const x of after.files?.[f]?.failures ?? []) if (!was.has(x.number)) broken.push({ file: f, ...x })
  for (const x of before.files[f].failures) if (!now.has(x.number)) fixed.push({ file: f, number: x.number })
}

// Real-world holdout (collected separately, never shown to the swarm).
const holdout = fs.existsSync(path.join(HOLDOUT, 'holdout.json')) ? await holdoutReport(ORIGINAL, extract(finalSha)) : null
console.log(`holdout: ${holdout ? JSON.stringify({ mismatches: holdout.correctness.mismatches, speed: holdout.speed.holdout, recorded: holdout.speed.recordedSet }) : 'not collected'}`)

// Refusals and a seeded audit sample (judged by hand afterwards).
// Empty model replies (before they were logged separately) proposed nothing.
const emptyEarly = events.filter((e) => e.type === 'refused' && e.stage === 'malformed' && !e.replyHead).length
const refused = events.filter((e) => e.type === 'refused' && !(e.stage === 'malformed' && !e.replyHead))
const byStage = {}
for (const e of refused) byStage[e.stage] = (byStage[e.stage] ?? 0) + 1
let seed = 7
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
const auditSample = []
for (const stage of Object.keys(byStage)) {
  const pool = refused.filter((e) => e.stage === stage)
  for (let i = 0; i < Math.min(4, pool.length); i++) {
    const e = pool.splice(Math.floor(rand() * pool.length), 1)[0]
    auditSample.push({ id: e.id, agent: e.agent, stage, summary: e.summary, reason: e.reason, first: e.first ?? null, bench: e.bench ?? null, edits: e.edits })
  }
}

const result = {
  experiment: 'let your swarm push to main (commonmark.js 0.31.2)',
  model: process.env.MOB_MODEL_NAME ?? 'deepseek-v4.1-flash',
  startedAt: state.startedAt, stopped: state.stopped, activeHours: h(state.activeMs),
  gate: 'byte-identical output on 6,094 generated documents x 4 option modes (forward and backward), and the 95% lower bound on the paired speedup vs main >= 1.0 in two runs of 11 samples on dedicated cores 6-7',
  finalSpeedup: points.at(-1).speedup, finalBest: points.at(-1).best, milestones, curve: points,
  landed: state.landed.length, submitted: state.submitted - emptyEarly, emptyModelReplies: (state.emptyReplies ?? 0) + emptyEarly, emptyFinish: state.emptyFinish ?? {}, refused: refused.length, refusedByStage: byStage,
  realWorldHoldout: holdout,
  interimChecks: fs.readdirSync(HOLDOUT).filter((f) => f.startsWith('interim-')).sort().map((f) => JSON.parse(fs.readFileSync(path.join(HOLDOUT, f), 'utf8'))),
  hidden: { baseline: summarize(before), final: summarize(after), brokenByFinal: broken.length, broken, fixedByFinal: fixed },
  agentsPerHour: state.agentSamples.map((s) => ({ hour: s.hour, mean: Number((s.sum / s.n).toFixed(1)), min: s.min, max: s.max })),
  adjustments: state.adjustments,
  tokens: state.tokens, calls: state.calls, failedCalls: state.failedCalls,
  landedChanges: state.landed.map((e) => ({ n: e.n, hours: h(e.activeMs), agent: e.agent, summary: e.summary, files: e.files, stepSpeedup: Number(e.stepSpeedup.toFixed(3)), sha: e.sha })),
  tuning: state.tuning ? (() => {
    const t = state.tuning
    const at = points.filter((p) => p.n <= t.landedBefore).at(-1)
    const afterRefused = events.filter((e) => e.type === 'refused' && e.activeMs >= t.activeMs)
    const stages = {}
    for (const e of afterRefused) stages[e.stage] = (stages[e.stage] ?? 0) + 1
    return { ...t, hours: h(t.activeMs), speedupAtTuning: at?.best ?? 1, before: { landed: t.landedBefore, hours: h(t.activeMs) }, after: { landed: state.landed.length - t.landedBefore, refusedByStage: stages, hours: h(state.activeMs - t.activeMs), speedupGained: Number((points.at(-1).best / (at?.best ?? 1)).toFixed(3)) } }
  })() : null,
  thinkingChanges: (state.thinkingChanges ?? []).map((c, i, all) => {
    const end = all[i + 1]?.activeMs ?? state.activeMs
    const inWindow = (e) => e.activeMs >= c.activeMs && e.activeMs < end
    const hrs = Math.max(1e-9, (end - c.activeMs) / 3600e3)
    const proposals = events.filter((e) => inWindow(e) && (e.type === 'refused' || e.type === 'landed')).length
    const empty = events.filter((e) => inWindow(e) && (e.type === 'empty-reply' || (e.type === 'refused' && e.stage === 'malformed' && !e.replyHead))).length
    const landed = events.filter((e) => inWindow(e) && e.type === 'landed').length
    return { ...c, hours: h(c.activeMs), windowHours: Number(hrs.toFixed(3)), proposalsPerHour: Number((proposals / hrs).toFixed(1)), landedPerHour: Number((landed / hrs).toFixed(1)), emptyReplies: empty, emptyShare: Number((empty / Math.max(1, empty + proposals)).toFixed(3)) }
  }),
  structuralAgents: state.structural ?? [],
  floorReached: state.floorReached ?? null,
  modelConcurrency: state.modelConcurrency ?? [],
  pauses: (state.pauses ?? []).map((p) => ({ ...p, hours: h(p.activeMs) })),
  stopRuleChanges: (state.stopRule ?? []).map((c) => ({ ...c, hours: h(c.activeMs) })),
  auditSample
}
fs.writeFileSync(path.join(ROOT, `results/commonmark-speedup/${RESULTS}.json`), JSON.stringify(result, null, 2) + '\n')

// Graph.
fs.writeFileSync(path.join(ROOT, `results/commonmark-speedup/${RESULTS}.svg`), drawGraph(state, points, milestones))
fs.writeFileSync(path.join(DATA, 'finished.json'), JSON.stringify({ at: new Date().toISOString() }))
console.log(`final ${result.finalSpeedup}x, hidden broken ${broken.length}, landed ${result.landed}, refused ${result.refused}`)
