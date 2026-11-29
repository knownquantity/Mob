// Speed-over-time graph for a push-to-main run, from the run state and the
// re-timed curve. finish.mjs calls it; it can also redraw a finished run's
// graph without re-running anything:
//   node experiments/commonmark/graph.mjs [--dir=<work dir>] [--name=deepseek-v4.1-flash]
// Without a work directory it redraws from results/<name>.json alone.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const h = (ms) => Number((ms / 3600e3).toFixed(3))

export function drawGraph(state, points, milestones) {
  // Every mid-run change (tuning, thinking, stop rules, rewrite agents, pauses)
  // becomes a numbered dashed line, explained in a list under the chart, so no
  // label ever sits on the curve or on another label.
  const ruleText = (c) => c.floorSpeedup ? `no stall stop below ${c.floorSpeedup}×${c.floorDeadline ? `, deadline ${c.floorDeadline.slice(11, 16)} UTC` : ''}` : c.targetSpeedup ? `run until ${c.targetSpeedup}× (no stall stop)` : `stop after ${c.stallHours} h without a landing ≥${Math.round(((c.resetMin ?? 1.01) - 1) * 100)}% faster`
  const events = []
  if (state.tuning?.activeMs > 60000) events.push({ ms: state.tuning.activeMs, color: '#888', text: 'agents assigned to the slowest functions' })
  for (const c of state.thinkingChanges ?? []) if (c.activeMs > 0) events.push({ ms: c.activeMs, color: '#a05', text: `model thinking ${c.effort ? `capped (${c.effort})` : 'back to default'}` })
  for (const c of (state.stopRule ?? []).slice(1)) events.push({ ms: c.activeMs, color: '#06a', text: `stop rule: ${ruleText(c)}` })
  for (const c of (state.structural ?? []).filter((c) => c.agents)) events.push({ ms: c.activeMs, color: '#7a3', text: `${c.agents} agents moved to big rewrites only` })
  for (const p of state.pauses ?? []) events.push({ ms: p.activeMs, color: '#c60', text: `paused ${p.start.slice(5, 16).replace('T', ' ')}${p.end ? ' to ' + p.end.slice(5, 16).replace('T', ' ') : ''} UTC (${p.short ?? 'paused'})` })
  events.sort((a, b) => a.ms - b.ms)

  const W = 900, L = 70, R = 30, T = 104, plotB = 520, legendLine = 17
  const H = plotB + 52 + Math.ceil(events.length / 2) * legendLine + 10
  const maxH = Math.max(0.5, ...points.map((p) => p.hours), h(state.activeMs))
  const maxY = Math.max(11, ...points.map((p) => p.best)) * 1.08
  const logY = (v) => T + (plotB - T) * (1 - Math.log(v) / Math.log(maxY))
  const x = (hrs) => L + (W - L - R) * (hrs / maxH)
  // Stepped line with explicit L segments (some SVG renderers skip H/V).
  let px = x(0)
  let py = logY(1)
  let line = `M${px.toFixed(1)},${py.toFixed(1)}`
  for (const p of points.slice(1)) { px = x(p.hours); line += ` L${px.toFixed(1)},${py.toFixed(1)}`; py = logY(p.best); line += ` L${px.toFixed(1)},${py.toFixed(1)}` }
  line += ` L${x(h(state.activeMs)).toFixed(1)},${py.toFixed(1)}`
  const svg = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif" font-size="13">`, `<rect width="${W}" height="${H}" fill="white"/>`,
    `<text x="${L}" y="28" font-size="17" font-weight="bold">commonmark.js speed while the swarm pushed to main (× the original)</text>`]
  for (const v of [1, 1.5, 2, 3, 5, 10, 20, 50, 100].filter((v) => v < maxY)) svg.push(`<line x1="${L}" x2="${W - R}" y1="${logY(v)}" y2="${logY(v)}" stroke="#eee"/><text x="${L - 8}" y="${logY(v) + 4}" text-anchor="end" fill="#555">${v}×</text>`)
  svg.push(`<text x="18" y="${(T + plotB) / 2}" transform="rotate(-90 18 ${(T + plotB) / 2})" text-anchor="middle" fill="#777" font-size="11">speed, log scale</text>`)
  for (let t = 0; t <= maxH; t += maxH > 8 ? 2 : 1) svg.push(`<line x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${plotB}" stroke="#f3f3f3"/><text x="${x(t)}" y="${plotB + 18}" text-anchor="middle" fill="#555">${t} h</text>`)
  // Milestone labels go in the widest gap between event lines.
  const xs = [L, ...events.map((e) => x(h(e.ms))).sort((a, b) => a - b), W - R]
  let labelX = L + 6
  let gap = 0
  for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] > gap) { gap = xs[i] - xs[i - 1]; labelX = xs[i - 1] + 8 }
  for (const [m, color] of [[2, '#2a9d8f'], [5, '#e9c46a'], [10, '#e76f51']]) {
    if (m >= maxY) continue
    const hit = milestones[`${m}x`]
    svg.push(`<line x1="${L}" x2="${W - R}" y1="${logY(m)}" y2="${logY(m)}" stroke="${color}" stroke-width="1.5" stroke-dasharray="6 4"/><text x="${labelX}" y="${logY(m) - 6}" fill="${color}" font-weight="bold">${m}× ${hit ? `reached at ${hit.hours.toFixed(2)} h` : 'not reached'}</text>`)
  }
  // Event markers: number badges in a strip above the plot, staggered when close.
  let lastX = -Infinity
  let row = 0
  events.forEach((e, k) => {
    const ex = x(h(e.ms))
    row = ex - lastX < 22 ? (row + 1) % 3 : 0
    lastX = ex
    const by = 50 + row * 21
    svg.push(`<line x1="${ex}" x2="${ex}" y1="${by + 8}" y2="${plotB}" stroke="${e.color}" stroke-width="1.2" stroke-dasharray="3 3"/><circle cx="${ex}" cy="${by}" r="8" fill="white" stroke="${e.color}"/><text x="${ex}" y="${by + 4}" text-anchor="middle" fill="${e.color}" font-size="10" font-weight="bold">${k + 1}</text>`)
  })
  svg.push(`<path d="${line}" fill="none" stroke="#264653" stroke-width="2.5"/>`)
  for (const p of points.slice(1)) svg.push(`<circle cx="${x(p.hours)}" cy="${logY(p.speedup)}" r="3" fill="#264653"/>`)
  // The biggest single step, labelled to its left, where the curve is lower.
  const steps = points.slice(1).map((p, i) => ({ p, step: p.best / points[i].best }))
  const big = steps.reduce((a, b) => (b.step > a.step ? b : a), { step: 0 })
  if (big.step > 1.1) svg.push(`<text x="${x(big.p.hours) - 8}" y="${logY(big.p.best) + 4}" text-anchor="end" fill="#264653" font-size="12">one change: ${big.step.toFixed(2)}× faster</text>`)
  svg.push(`<text x="${(L + W - R) / 2}" y="${plotB + 38}" text-anchor="middle" fill="#333">hours of running time (each dot is one change landed on main)</text>`)
  const colW = (W - L - R) / 2
  events.forEach((e, k) => {
    const cx = L + (k % 2) * colW
    const cy = plotB + 64 + Math.floor(k / 2) * legendLine
    svg.push(`<text x="${cx}" y="${cy}" fill="${e.color}" font-size="11" font-weight="bold">${k + 1}</text><text x="${cx + 16}" y="${cy}" fill="${e.color}" font-size="11">${h(e.ms).toFixed(2)} h: ${e.text}</text>`)
  })
  svg.push('</svg>')
  return svg.join('\n') + '\n'
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const name = arg('name', 'deepseek-v4.1-flash')
  const dir = arg('dir', process.env.PUSHMAIN_DIR ?? path.join(ROOT, 'experiments/.work/commonmark'))
  const result = JSON.parse(fs.readFileSync(path.join(ROOT, `results/commonmark-speedup/${name}.json`), 'utf8'))
  // Without the run's work directory, rebuild the needed state from the results.
  const stateFile = path.join(dir, 'data/state.json')
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { activeMs: result.activeHours * 3600e3, tuning: result.tuning, thinkingChanges: result.thinkingChanges, stopRule: result.stopRuleChanges, structural: result.structuralAgents, pauses: result.pauses ?? [] }
  fs.writeFileSync(path.join(ROOT, `results/commonmark-speedup/${name}.svg`), drawGraph(state, result.curve, result.milestones))
}
