// The self-test `mob init` runs after recording: how good are the recorded
// inputs at noticing a broken change? It reads which code the inputs ran
// (V8 coverage from the recording run), plants one small bug at a time in code
// that ran, and runs the normal output check on each. A planted bug the check
// does not refuse is a gap in the inputs, reported with its file and line.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runJob } from './gate.mjs'

const SWAPS = [[' === ', ' !== '], [' !== ', ' === '], [' == ', ' != '], [' != ', ' == '], [' < ', ' <= '], [' > ', ' >= '], [' <= ', ' < '], [' >= ', ' > '],
  [' && ', ' || '], [' || ', ' && '], [' + ', ' - '], [' - ', ' + '], ['true', 'false'], ['false', 'true']]

// Coverage files from the recording run, reduced to the tree's own source
// files: for each, the V8 ranges and their counts.
function readCoverage(dir, tree) {
  const files = new Map()
  for (const name of fs.readdirSync(dir)) {
    for (const script of JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).result) {
      if (!script.url.startsWith('file://')) continue
      const file = fileURLToPath(script.url)
      const rel = path.relative(tree, file)
      if (rel.startsWith('..') || rel.split(path.sep).includes('node_modules') || !/\.[cm]?js$/.test(rel)) continue
      files.set(rel, script.functions)
    }
  }
  return files
}

// How often the code at `offset` ran: the count of the innermost range around it.
function countAt(functions, offset) {
  let best = null
  for (const fn of functions) for (const r of fn.ranges) {
    if (r.startOffset <= offset && offset < r.endOffset && (!best || r.endOffset - r.startOffset < best.endOffset - best.startOffset)) best = r
  }
  return best ? best.count : 0
}

const lineOf = (source, offset) => source.slice(0, offset).split('\n').length

function insideString(line, col) {
  let quote = null
  for (let i = 0; i < col; i++) {
    const ch = line[i]
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null } else if (ch === "'" || ch === '"' || ch === '`') quote = ch
  }
  return quote !== null
}

// Every place a swap could go, split into code the inputs ran and code they never ran.
function findSites(tree, coverage) {
  const reached = []
  const unreached = []
  for (const [file, functions] of coverage) {
    const source = fs.readFileSync(path.join(tree, file), 'utf8')
    let offset = 0
    source.split('\n').forEach((text, i) => {
      if (!/^\s*(\/\/|\*|\/\*)/.test(text)) {
        for (const [from, to] of SWAPS) {
          for (let col = text.indexOf(from); col !== -1; col = text.indexOf(from, col + 1)) {
            if (insideString(text, col)) continue
            if (/^\w/.test(from) && (/\w/.test(text[col - 1] ?? '') || /\w/.test(text[col + from.length] ?? ''))) continue
            const site = { file, line: i + 1, col, from, to, code: text.trim().slice(0, 100) }
            ;(countAt(functions, offset + col) > 0 ? reached : unreached).push(site)
          }
        }
      }
      offset += text.length + 1
    })
  }
  return { reached, unreached }
}

// Named functions the inputs never called, outermost only.
function neverRun(tree, coverage) {
  const out = []
  for (const [file, functions] of coverage) {
    const source = fs.readFileSync(path.join(tree, file), 'utf8')
    const zero = functions.filter((fn) => fn.ranges[0].count === 0).map((fn) => ({ name: fn.functionName, start: fn.ranges[0].startOffset, end: fn.ranges[0].endOffset }))
    for (const fn of zero) {
      if (!fn.name || zero.some((o) => o !== fn && o.start <= fn.start && fn.end <= o.end)) continue
      out.push({ file, line: lineOf(source, fn.start), name: fn.name })
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

function sample(sites, count) {
  let seed = 7
  const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const pool = [...sites]
  const picked = []
  while (picked.length < count && pool.length) picked.push(pool.splice(Math.floor(r() * pool.length), 1)[0])
  return picked.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

export async function selfTest(p, meta, { tree, coverageDir, count, recordMs, log = () => {} }) {
  const coverage = readCoverage(coverageDir, tree)
  const { reached, unreached } = findSites(tree, coverage)
  const planted = sample(reached, count)
  const timeoutMs = Math.max(10000, 10 * recordMs)
  const work = path.join(p.dir, 'selftest')
  const results = []
  let next = 0
  let done = 0
  const slot = async () => {
    while (next < planted.length) {
      const i = next++
      const site = planted[i]
      const dir = path.join(work, String(i))
      fs.cpSync(tree, dir, { recursive: true, verbatimSymlinks: true })
      const file = path.join(dir, site.file)
      const lines = fs.readFileSync(file, 'utf8').split('\n')
      const text = lines[site.line - 1]
      lines[site.line - 1] = text.slice(0, site.col) + site.to + text.slice(site.col + site.from.length)
      fs.writeFileSync(file, lines.join('\n'))
      const checked = await runJob(p, meta, { mode: 'check', lib: dir }, { timeoutMs })
      fs.rmSync(dir, { recursive: true, force: true })
      results.push({ ...site, caught: !checked.ok, how: checked.ok ? null : checked.reason })
      if (++done % 10 === 0 || done === planted.length) log(`  ${done} of ${planted.length} planted bugs checked`)
    }
  }
  const slots = Math.max(1, Math.min(4, os.availableParallelism() - 1))
  await Promise.all(Array.from({ length: slots }, slot))
  fs.rmSync(work, { recursive: true, force: true })
  results.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
  const missed = results.filter((r) => !r.caught).map(({ file, line, from, to, code }) => ({ file, line, from: from.trim(), to: to.trim(), code }))
  return {
    files: coverage.size,
    reachedSites: reached.length,
    unreachedSites: unreached.length,
    planted: results.length,
    caught: results.length - missed.length,
    missed,
    neverRun: neverRun(tree, coverage)
  }
}
