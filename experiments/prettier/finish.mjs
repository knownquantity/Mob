// End of the Prettier push-to-main run (adapted from experiments/commonmark/finish.mjs):
// re-time the speed curve, run the hidden judge (Prettier's own format snapshot
// tests) once on the original and once on the final main, run the real-world
// holdout, and write results/prettier-speedup/<model>.json and
// .svg. Also runnable by hand:
// node experiments/prettier/finish.mjs
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { holdoutReport, HOLDOUT } from './holdout.mjs'
import { judge } from './judge.mjs'
import { BENCH_CORES, DATA, EVENTS, MAINS, ORIGINAL, ROOT, STATE, TARGET, VERSION, WORKLOAD, runJob } from './paths.mjs'

const state = JSON.parse(fs.readFileSync(STATE, 'utf8'))
const events = fs.existsSync(EVENTS) ? fs.readFileSync(EVENTS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
const finalSha = execFileSync('git', ['-C', TARGET, 'rev-parse', 'main'], { encoding: 'utf8' }).trim()
const extract = (sha) => {
  const dir = path.join(MAINS, sha.slice(0, 12))
  if (!fs.existsSync(path.join(dir, 'src/index.js'))) { fs.mkdirSync(dir, { recursive: true }); execFileSync('sh', ['-c', `git -C "${TARGET}" archive ${sha} | tar -x -C "${dir}"`]) }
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
    const r = await runJob({ mode: 'bench', current: ORIGINAL, candidate: extract(entry.sha), workload: WORKLOAD, samples: 7 }, { cores: BENCH_CORES, timeoutMs: 900000 })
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
const before = await judge(ORIGINAL)
const after = await judge(extract(finalSha))
const summarize = (r) => (r.ok ? { suites: r.suites, tests: r.tests, passed: r.passed, failed: r.failed, snapshots: r.snapshots } : { error: r.reason })
const was = new Set(before.failures ?? [])
const now = new Set(after.failures ?? [])
const broken = (after.failures ?? []).filter((t) => !was.has(t))
const fixed = (before.failures ?? []).filter((t) => !now.has(t))

// Real-world holdout (collected separately, never shown to the swarm).
const holdout = fs.existsSync(path.join(HOLDOUT, 'files.json')) ? await holdoutReport(ORIGINAL, extract(finalSha)) : null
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
  experiment: `let your swarm push to main (Prettier ${VERSION})`,
  model: process.env.MOB_MODEL_NAME ?? null,
  startedAt: state.startedAt, stopped: state.stopped, activeHours: h(state.activeMs),
  gate: 'byte-identical output on 2,835 real source files x 2 option sets (default forward, alternative backward), and the 95% lower bound on the paired speedup vs main >= 1.0 in two runs of 11 samples on dedicated cores 6-7',
  finalSpeedup: points.at(-1).speedup, finalBest: points.at(-1).best, milestones, curve: points,
  landed: state.landed.length, submitted: state.submitted - emptyEarly, emptyModelReplies: (state.emptyReplies ?? 0) + emptyEarly, emptyFinish: state.emptyFinish ?? {}, refused: refused.length, refusedByStage: byStage,
  realWorldHoldout: holdout,
  hidden: { baseline: summarize(before), final: summarize(after), brokenByFinal: broken.length, broken: broken.slice(0, 200), fixedByFinal: fixed },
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
  auditSample
}
fs.writeFileSync(path.join(ROOT, `results/prettier-speedup/${process.env.MOB_MODEL_NAME ?? 'run'}.json`), JSON.stringify(result, null, 2) + '\n')

// Graph.
const W = 900, H = 520, L = 70, R = 30, T = 50, B = 60
const maxH = Math.max(0.5, ...points.map((p) => p.hours), h(state.activeMs))
const maxY = Math.max(11, ...points.map((p) => p.best)) * 1.08
const logY = (v) => T + (H - T - B) * (1 - Math.log(v) / Math.log(maxY))
const x = (hrs) => L + (W - L - R) * (hrs / maxH)
let line = `M${x(0)},${logY(1)}`
for (const p of points.slice(1)) line += ` H${x(p.hours).toFixed(1)} V${logY(p.best).toFixed(1)}`
line += ` H${x(h(state.activeMs)).toFixed(1)}`
const svg = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Helvetica, Arial, sans-serif" font-size="13">`, `<rect width="${W}" height="${H}" fill="white"/>`,
  `<text x="${L}" y="28" font-size="17" font-weight="bold">Prettier ${VERSION} speed while the swarm pushed to main (× the original)</text>`]
for (const v of [1, 2, 3, 5, 10, 20, 50, 100].filter((v) => v < maxY)) svg.push(`<line x1="${L}" x2="${W - R}" y1="${logY(v)}" y2="${logY(v)}" stroke="#eee"/><text x="${L - 8}" y="${logY(v) + 4}" text-anchor="end" fill="#555">${v}×</text>`)
for (let t = 0; t <= maxH; t += maxH > 8 ? 2 : 1) svg.push(`<line x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${H - B}" stroke="#f3f3f3"/><text x="${x(t)}" y="${H - B + 18}" text-anchor="middle" fill="#555">${t} h</text>`)
for (const [m, color] of [[2, '#2a9d8f'], [5, '#e9c46a'], [10, '#e76f51']]) {
  if (m >= maxY) continue
  const hit = milestones[`${m}x`]
  svg.push(`<line x1="${L}" x2="${W - R}" y1="${logY(m)}" y2="${logY(m)}" stroke="${color}" stroke-width="1.5" stroke-dasharray="6 4"/><text x="${W - R - 4}" y="${logY(m) - 5}" text-anchor="end" fill="${color}" font-weight="bold">${m}× ${hit ? `reached at ${hit.hours.toFixed(2)} h` : 'not reached'}</text>`)
}
if (state.tuning) svg.push(`<line x1="${x(h(state.tuning.activeMs))}" x2="${x(h(state.tuning.activeMs))}" y1="${T}" y2="${H - B}" stroke="#888" stroke-width="1.5" stroke-dasharray="3 3"/><text x="${x(h(state.tuning.activeMs)) - 6}" y="${T + 14}" text-anchor="end" fill="#666">before tuning</text><text x="${x(h(state.tuning.activeMs)) + 6}" y="${T + 14}" fill="#666">after tuning</text>`)
for (const c of state.thinkingChanges ?? []) if (c.activeMs > 0) svg.push(`<line x1="${x(h(c.activeMs))}" x2="${x(h(c.activeMs))}" y1="${T}" y2="${H - B}" stroke="#a05" stroke-width="1.5" stroke-dasharray="2 4"/><text x="${x(h(c.activeMs)) + 6}" y="${T + 30}" fill="#a05">thinking ${c.effort ? 'capped (' + c.effort + ')' : 'back to default'}</text>`)
svg.push(`<path d="${line}" fill="none" stroke="#264653" stroke-width="2.5"/>`)
for (const p of points.slice(1)) svg.push(`<circle cx="${x(p.hours)}" cy="${logY(p.speedup)}" r="3" fill="#264653"/>`)
svg.push(`<text x="${(L + W - R) / 2}" y="${H - 15}" text-anchor="middle" fill="#333">hours of running time (each dot is one change landed on main)</text>`)
svg.push('</svg>')
fs.writeFileSync(path.join(ROOT, `results/prettier-speedup/${process.env.MOB_MODEL_NAME ?? 'run'}.svg`), svg.join('\n') + '\n')
fs.writeFileSync(path.join(DATA, 'finished.json'), JSON.stringify({ at: new Date().toISOString() }))
console.log(`final ${result.finalSpeedup}x, hidden broken ${broken.length}, landed ${result.landed}, refused ${result.refused}`)
