// The self-test `mob init` runs after recording: how good are the recorded
// inputs at noticing a broken change? It plants one small bug at a time at
// every place in the code where one fits, and runs the normal output check on
// each. For each bug the recorded outputs miss, it searches for an input that
// shows the bug, so the report can say which inputs to add. Which code the
// inputs ran comes from V8 coverage of the recording run.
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

// Every place a swap could go, each marked with whether the inputs ran it.
function findSites(tree, coverage) {
  const sites = []
  for (const [file, functions] of coverage) {
    const source = fs.readFileSync(path.join(tree, file), 'utf8')
    let offset = 0
    source.split('\n').forEach((text, i) => {
      if (!/^\s*(\/\/|\*|\/\*)/.test(text)) {
        // Delete one simple statement: a whole line ending in ';' with no braces.
        const col = text.search(/\S/)
        if (col !== -1 && /;\s*$/.test(text) && !/[{}]/.test(text) && !/^\s*(var|let|const|return|throw|break|continue)\b/.test(text)) {
          sites.push({ file, line: i + 1, col, from: text.slice(col), to: '', code: text.trim().slice(0, 100), reached: countAt(functions, offset + col) > 0 })
        }
        for (const [from, to] of SWAPS) {
          for (let col = text.indexOf(from); col !== -1; col = text.indexOf(from, col + 1)) {
            if (insideString(text, col)) continue
            if (/^\w/.test(from) && (/\w/.test(text[col - 1] ?? '') || /\w/.test(text[col + from.length] ?? ''))) continue
            sites.push({ file, line: i + 1, col, from, to, code: text.trim().slice(0, 100), reached: countAt(functions, offset + col) > 0 })
          }
        }
      }
      offset += text.length + 1
    })
  }
  return sites
}

// Named functions the inputs never called, outermost only.
export function neverRun(tree, coverageDir) {
  const out = []
  for (const [file, functions] of readCoverage(coverageDir, tree)) {
    const source = fs.readFileSync(path.join(tree, file), 'utf8')
    const zero = functions.filter((fn) => fn.ranges[0].count === 0).map((fn) => ({ name: fn.functionName, start: fn.ranges[0].startOffset, end: fn.ranges[0].endOffset }))
    for (const fn of zero) {
      if (!fn.name || zero.some((o) => o !== fn && o.start <= fn.start && fn.end <= o.end)) continue
      out.push({ file, line: lineOf(source, fn.start), name: fn.name })
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

// Short strings and numbers written in a source file, and the characters that
// numeric character codes stand for: values that code is likely to test for.
function literals(source) {
  const out = new Set()
  for (const m of source.matchAll(/'([^'\\\n]{1,16})'|"([^"\\\n]{1,16})"|\b(0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b/g)) {
    const word = m[1] ?? m[2] ?? m[3]
    out.add(word)
    const n = Number(word)
    if (m[3] && Number.isInteger(n) && n >= 32 && n < 0x110000) out.add(String.fromCodePoint(n))
  }
  return [...out].slice(0, 500)
}

function sample(sites, count) {
  if (count >= sites.length) return sites
  let seed = 7
  const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const pool = [...sites]
  const picked = []
  while (picked.length < count && pool.length) picked.push(pool.splice(Math.floor(r() * pool.length), 1)[0])
  return picked.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col)
}

function plant(source, site) {
  const lines = source.split('\n')
  const text = lines[site.line - 1]
  lines[site.line - 1] = text.slice(0, site.col) + site.to + text.slice(site.col + site.from.length)
  return lines.join('\n')
}

// Plants each site's bug, one at a time, in a copy of the tree per worker
// slot. Each is checked like a push (stopping at the first difference). With
// `hunt`, a bug the recorded outputs miss is then searched for an input that
// shows it.
export async function plantAll(p, meta, tree, sites, { hunt, huntMs = 2000, log = () => {} }) {
  const work = path.join(p.dir, 'selftest')
  // A planted bug often makes the code loop forever. Time one clean check,
  // and treat a check that takes 4 times as long as caught: the gate would
  // refuse it too, for running out of time.
  const started = Date.now()
  const clean = await runJob(p, meta, { mode: 'check', lib: tree })
  if (!clean.ok) throw new Error(`main does not pass its own check: ${clean.reason} ${clean.detail ?? ''}`)
  const timeoutMs = Math.max(3000, 4 * (Date.now() - started))
  const words = new Map()
  const results = new Array(sites.length)
  const every = Math.max(10, Math.ceil(sites.length / 10))
  let next = 0
  let done = 0
  const slot = async (k) => {
    const dir = path.join(work, String(k))
    fs.cpSync(tree, dir, { recursive: true, verbatimSymlinks: true })
    while (next < sites.length) {
      const i = next++
      const site = sites[i]
      const file = path.join(dir, site.file)
      const source = fs.readFileSync(file, 'utf8')
      if (!words.has(site.file)) words.set(site.file, literals(source))
      fs.writeFileSync(file, plant(source, site))
      let result = null
      // Code no input ran cannot change a recorded output; go straight to the search.
      if (site.reached || !hunt) {
        const checked = await runJob(p, meta, { mode: 'check', lib: dir, stopAtFirst: true }, { timeoutMs })
        if (!checked.ok) result = { caught: true }
      }
      if (!result && hunt) {
        const h = await runJob(p, meta, { mode: 'hunt', lib: dir, current: tree, budgetMs: huntMs, seed: i + 1, words: words.get(site.file) }, { timeoutMs: 2 * huntMs + timeoutMs })
        result = h.ok && h.found ? { caught: false, input: h.input, expected: h.expected, got: h.got } : { caught: false, hung: !h.ok }
      }
      results[i] = { ...site, ...(result ?? { caught: false }) }
      fs.writeFileSync(file, source)
      if (++done % every === 0 || done === sites.length) log(`  ${done} of ${sites.length} checked`)
    }
  }
  const slots = Math.max(1, os.availableParallelism() - 1)
  await Promise.all(Array.from({ length: Math.min(slots, sites.length) }, (_, k) => slot(k)))
  fs.rmSync(work, { recursive: true, force: true })
  return results
}

const brief = ({ file, line, col, from, to, code }) => ({ file, line, col, from, to, code })

export async function selfTest(p, meta, { tree, coverageDir, count, huntMs, log = () => {} }) {
  const sites = findSites(tree, readCoverage(coverageDir, tree))
  const planted = sample(sites, count)
  const results = await plantAll(p, meta, tree, planted, { hunt: true, huntMs, log })
  const exposed = results.filter((r) => !r.caught && 'input' in r).map((r) => ({ ...brief(r), input: r.input, expected: r.expected, got: r.got }))
  const seen = new Set()
  const inputsToAdd = []
  for (const r of exposed) { const key = JSON.stringify(r.input); if (!seen.has(key)) { seen.add(key); inputsToAdd.push(r.input) } }
  return {
    sites: sites.length,
    planted: results.length,
    caught: results.filter((r) => r.caught).length,
    exposed,
    unresolved: results.filter((r) => !r.caught && !('input' in r)).map((r) => ({ ...brief(r), reached: r.reached, ...(r.hung ? { hung: true } : {}) })),
    inputsToAdd,
    neverRun: neverRun(tree, coverageDir)
  }
}
