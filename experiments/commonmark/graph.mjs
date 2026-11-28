// Speed-over-time graph for a push-to-main run, from the run state and the
// re-timed curve. finish.mjs calls it; it can also redraw a finished run's
// graph without re-running anything:
//   node experiments/commonmark/graph.mjs [--dir=<work dir>] [--name=pushmain]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const h = (ms) => Number((ms / 3600e3).toFixed(3))

export function drawGraph(state, points, milestones) {
const W = 900, H = 520, L = 70, R = 30, T = 50, B = 60
const maxH = Math.max(0.5, ...points.map((p) => p.hours), h(state.activeMs))
const maxY = Math.max(11, ...points.map((p) => p.best)) * 1.08
const logY = (v) => T + (H - T - B) * (1 - Math.log(v) / Math.log(maxY))
const x = (hrs) => L + (W - L - R) * (hrs / maxH)
// Stepped line with explicit L segments (some SVG renderers skip H/V).
let px = x(0)
let py = logY(1)
let line = `M${px.toFixed(1)},${py.toFixed(1)}`
for (const p of points.slice(1)) { px = x(p.hours); line += ` L${px.toFixed(1)},${py.toFixed(1)}`; py = logY(p.best); line += ` L${px.toFixed(1)},${py.toFixed(1)}` }
line += ` L${x(h(state.activeMs)).toFixed(1)},${py.toFixed(1)}`
const svg = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Helvetica, Arial, sans-serif" font-size="13">`, `<rect width="${W}" height="${H}" fill="white"/>`,
  `<text x="${L}" y="28" font-size="17" font-weight="bold">commonmark.js speed while the swarm pushed to main (× the original)</text>`]
for (const v of [1, 2, 3, 5, 10, 20, 50, 100].filter((v) => v < maxY)) svg.push(`<line x1="${L}" x2="${W - R}" y1="${logY(v)}" y2="${logY(v)}" stroke="#eee"/><text x="${L - 8}" y="${logY(v) + 4}" text-anchor="end" fill="#555">${v}×</text>`)
for (let t = 0; t <= maxH; t += maxH > 8 ? 2 : 1) svg.push(`<line x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${H - B}" stroke="#f3f3f3"/><text x="${x(t)}" y="${H - B + 18}" text-anchor="middle" fill="#555">${t} h</text>`)
for (const [m, color] of [[2, '#2a9d8f'], [5, '#e9c46a'], [10, '#e76f51']]) {
  if (m >= maxY) continue
  const hit = milestones[`${m}x`]
  svg.push(`<line x1="${L}" x2="${W - R}" y1="${logY(m)}" y2="${logY(m)}" stroke="${color}" stroke-width="1.5" stroke-dasharray="6 4"/><text x="${W - R - 4}" y="${logY(m) - 5}" text-anchor="end" fill="${color}" font-weight="bold">${m}× ${hit ? `reached at ${hit.hours.toFixed(2)} h` : 'not reached'}</text>`)
}
if (state.tuning && state.tuning.activeMs > 60000) svg.push(`<line x1="${x(h(state.tuning.activeMs))}" x2="${x(h(state.tuning.activeMs))}" y1="${T}" y2="${H - B}" stroke="#888" stroke-width="1.5" stroke-dasharray="3 3"/><text x="${x(h(state.tuning.activeMs)) - 6}" y="${T + 14}" text-anchor="end" fill="#666">before tuning</text><text x="${x(h(state.tuning.activeMs)) + 6}" y="${T + 14}" fill="#666">after tuning</text>`)
// Stop-rule changes: a short numbered mark on each line, explained in a list
// in the lower right, so labels never overlap.
const ruleText = (c) => c.floorSpeedup ? `no stall stop until ${c.floorSpeedup}×${c.floorDeadline ? ', deadline ' + c.floorDeadline.slice(11, 16) + ' UTC' : ''}` : c.targetSpeedup ? `run until ${c.targetSpeedup}× (no stall stop)` : `stop after ${c.stallHours} h without a landing ≥${Math.round(((c.resetMin ?? 1.01) - 1) * 100)}% faster`
const rules = (state.stopRule ?? []).slice(1)
rules.forEach((c, k) => svg.push(`<line x1="${x(h(c.activeMs))}" x2="${x(h(c.activeMs))}" y1="${T}" y2="${H - B}" stroke="#06a" stroke-width="1" stroke-dasharray="1 3"/><text x="${x(h(c.activeMs)) + 3}" y="${T + 80 + 14 * k}" fill="#06a" font-size="11">R${k + 1}</text>`))
rules.forEach((c, k) => svg.push(`<text x="${W - R - 4}" y="${H - B - 12 - 15 * (rules.length - 1 - k)}" text-anchor="end" fill="#06a" font-size="11">R${k + 1} at ${h(c.activeMs).toFixed(2)} h: ${ruleText(c)}</text>`))
for (const c of (state.structural ?? []).filter((c) => c.agents)) svg.push(`<line x1="${x(h(c.activeMs))}" x2="${x(h(c.activeMs))}" y1="${T}" y2="${H - B}" stroke="#7a3" stroke-width="1.5" stroke-dasharray="5 2"/><text x="${x(h(c.activeMs)) + 6}" y="${T + 62}" fill="#7a3">${c.agents} agents on big rewrites</text>`)
for (const c of state.thinkingChanges ?? []) if (c.activeMs > 0) svg.push(`<line x1="${x(h(c.activeMs))}" x2="${x(h(c.activeMs))}" y1="${T}" y2="${H - B}" stroke="#a05" stroke-width="1.5" stroke-dasharray="2 4"/><text x="${x(h(c.activeMs)) + 6}" y="${T + 30}" fill="#a05">thinking ${c.effort ? 'capped (' + c.effort + ')' : 'back to default'}</text>`)
for (const p of state.pauses ?? []) svg.push(`<line x1="${x(h(p.activeMs))}" x2="${x(h(p.activeMs))}" y1="${T}" y2="${H - B}" stroke="#c60" stroke-width="2" stroke-dasharray="8 3"/><text x="${x(h(p.activeMs)) + (x(h(p.activeMs)) > W / 2 ? -6 : 6)}" y="${T + 46}" text-anchor="${x(h(p.activeMs)) > W / 2 ? 'end' : 'start'}" fill="#c60">paused ${p.start.slice(5, 16).replace('T', ' ')}${p.end ? ' to ' + p.end.slice(5, 16).replace('T', ' ') : ''} UTC (${p.short ?? 'paused'})</text>`)
svg.push(`<path d="${line}" fill="none" stroke="#264653" stroke-width="2.5"/>`)
for (const p of points.slice(1)) svg.push(`<circle cx="${x(p.hours)}" cy="${logY(p.speedup)}" r="3" fill="#264653"/>`)
svg.push(`<text x="${(L + W - R) / 2}" y="${H - 15}" text-anchor="middle" fill="#333">hours of running time (each dot is one change landed on main)</text>`)
svg.push('</svg>')
  return svg.join('\n') + '\n'
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const name = arg('name', 'pushmain')
  const dir = arg('dir', path.join(ROOT, '.amp/in/orb-backup/pushmain'))
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'data/state.json'), 'utf8'))
  const result = JSON.parse(fs.readFileSync(path.join(ROOT, `results/${name}.json`), 'utf8'))
  fs.writeFileSync(path.join(ROOT, `results/${name}.svg`), drawGraph(state, result.curve, result.milestones))
}
