// The self-test `mob init` runs after recording: how good are the recorded
// inputs at noticing a broken change? It plants one small bug at a time at
// every place in the code where one fits, and runs the normal output check on
// each. For each bug the recorded outputs miss, it searches for an input that
// shows the bug, so the report can say which inputs to add. Which code the
// inputs ran comes from V8 coverage of the recording run. Rust files are
// planted too when the project has a build step: each such bug is compiled
// with that step before it is checked, and one that no longer compiles is left
// out (the gate would refuse it as build-failed, which says nothing about the
// inputs). There is no Rust coverage, so every Rust place counts as run.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildTree, runJob } from './gate.mjs'

const SWAPS = [[' === ', ' !== '], [' !== ', ' === '], [' == ', ' != '], [' != ', ' == '], [' < ', ' <= '], [' > ', ' >= '], [' <= ', ' < '], [' >= ', ' > '],
  [' && ', ' || '], [' || ', ' && '], [' + ', ' - '], [' - ', ' + '], ['true', 'false'], ['false', 'true']]

const PY_SWAPS = [[' == ', ' != '], [' != ', ' == '], [' < ', ' <= '], [' > ', ' >= '], [' <= ', ' < '], [' >= ', ' > '],
  [' and ', ' or '], [' or ', ' and '], [' + ', ' - '], [' - ', ' + '], [' is not ', ' is '], [' not in ', ' in '], ['True', 'False'], ['False', 'True']]
const RS_SWAPS = [[' == ', ' != '], [' != ', ' == '], [' < ', ' <= '], [' > ', ' >= '], [' <= ', ' < '], [' >= ', ' > '],
  [' && ', ' || '], [' || ', ' && '], [' + ', ' - '], [' - ', ' + '], ['true', 'false'], ['false', 'true']]
// Statements whose deletion would only stop the code compiling (or that are
// not statements): bindings, items, returns, jumps and attributes.
const RS_KEEP = /^(let|return|break|continue|use|mod|pub|fn|const|static|type|struct|enum|impl|trait|extern|macro_rules!|#|unsafe\s+(fn|impl))\b|^#/
const isRust = (file) => file.endsWith('.rs')

const PY_KEYWORDS = /^(return|raise|def|class|import|from|if|elif|else|for|while|with|try|except|finally|pass|break|continue|global|nonlocal|yield|async|await|match|case|lambda)\b|^@/

// Coverage from the recording run, reduced to the tree's own source files.
// JavaScript: V8 ranges and their counts. Python: the lines that ran (from
// runner.py) and each function with whether it ran.
/**
 * @param {string} dir the folder of coverage JSON files
 * @param {string} tree the source tree the files are relative to
 * @returns {Map<string, object>} coverage by file relative to the tree
 */
export function readCoverage(dir, tree) {
  const files = new Map()
  for (const name of fs.readdirSync(dir)) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
    for (const [rel, f] of Object.entries(data.files ?? {})) {
      // Several Python processes (isolate: true) each wrote a file: merge them.
      const seen = files.get(rel)
      if (!seen) { files.set(rel, { python: true, lines: new Set(f.lines), code: new Set(f.code), functions: f.functions }); continue }
      for (const n of f.lines) seen.lines.add(n)
      seen.functions = seen.functions.map((fn, i) => ({ ...fn, run: fn.run || f.functions[i]?.run }))
    }
    for (const script of data.result ?? []) {
      if (!script.url.startsWith('file://')) continue
      const rel = path.relative(tree, fileURLToPath(script.url))
      if (rel.startsWith('..') || rel.split(path.sep).includes('node_modules') || !/\.[cm]?js$/.test(rel)) continue
      files.set(rel, { functions: script.functions })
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

/**
 * Whether the inputs ran the code at `offset` (JavaScript) or on `line` (Python).
 * @param {object} cov one file's coverage from readCoverage
 * @param {number} offset
 * @param {number} line
 * @returns {boolean}
 */
export const ranAt = (cov, offset, line) => (cov.python ? cov.lines.has(line) : countAt(cov.functions, offset) > 0)

const lineOf = (source, offset) => source.slice(0, offset).split('\n').length

function insideString(line, col) {
  let quote = null
  for (let i = 0; i < col; i++) {
    const ch = line[i]
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null } else if (ch === "'" || ch === '"' || ch === '`') quote = ch
  }
  return quote !== null
}

// Where a Python line's comment starts (a # outside quotes), or its length.
function commentAt(line) {
  for (let col = line.indexOf('#'); col !== -1; col = line.indexOf('#', col + 1)) if (!insideString(line, col)) return col
  return line.length
}

const balanced = (text) => { let depth = 0; for (const ch of text) { depth += '([{'.includes(ch) ? 1 : ')]}'.includes(ch) ? -1 : 0; if (depth < 0) return false } return depth === 0 }

/**
 * Whether swapping `from` at column `c` of `text` would cut a word in two
 * (only for word swaps such as `true`, never for operators).
 * @param {string} text
 * @param {number} c
 * @param {string} from
 */
const splitsWord = (text, c, from) => /^\w/.test(from) && (/\w/.test(text[c - 1] ?? '') || /\w/.test(text[c + from.length] ?? ''))

// Every place a swap could go, each marked with whether the inputs ran it.
function findSites(tree, coverage) {
  const sites = []
  for (const [file, cov] of coverage) {
    const source = fs.readFileSync(path.join(tree, file), 'utf8')
    let offset = 0
    source.split('\n').forEach((text, i) => {
      const line = i + 1
      const end = cov.python ? commentAt(text) : text.length
      const code = text.slice(0, end)
      const add = (col, from, to) => sites.push({ file, line, col, from, to, code: text.trim().slice(0, 100), reached: ranAt(cov, offset + col, line) })
      // Python: only lines that hold code (not text inside a multi-line string).
      if (cov.python ? code.trim() !== '' && cov.code.has(line) : !/^\s*(\/\/|\*|\/\*)/.test(text)) {
        const col = text.search(/\S/)
        const body = code.trim()
        if (cov.python) {
          // Replace one simple statement with `pass`.
          if (!PY_KEYWORDS.test(body) && !/[:,\\([{]$/.test(body) && balanced(body) && !/^["']/.test(body)) add(col, code.slice(col).trimEnd(), 'pass')
        } else if (/;\s*$/.test(text) && !/[{}]/.test(text) && !/^\s*(var|let|const|return|throw|break|continue)\b/.test(text)) {
          // Delete one simple statement: a whole line ending in ';' with no braces.
          add(col, text.slice(col), '')
        }
        for (const [from, to] of cov.python ? PY_SWAPS : SWAPS) {
          for (let c = code.indexOf(from); c !== -1; c = code.indexOf(from, c + 1)) {
            if (insideString(text, c)) continue
            if (splitsWord(text, c, from)) continue
            add(c, from, to)
          }
        }
      }
      offset += text.length + 1
    })
  }
  return sites
}

// Rust source files in a tree: every .rs file outside build output (target/)
// and hidden folders.
function rustFiles(tree, dir = '') {
  const out = []
  for (const entry of fs.readdirSync(path.join(tree, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) { if (!entry.name.startsWith('.') && entry.name !== 'target' && entry.name !== 'node_modules') out.push(...rustFiles(tree, rel)) } else if (isRust(entry.name)) out.push(rel)
  }
  return out
}

// A Rust line with string and character literals and the trailing // comment
// blanked out (same length), so swaps never land inside them. Lifetimes ('a)
// are left alone: they are not literals.
function rustCode(line) {
  let code = line.replace(/'(?:\\.|[^'\\])'/g, (m) => ' '.repeat(m.length))
  code = code.replace(/"(?:\\.|[^"\\])*"/g, (m) => '"' + ' '.repeat(m.length - 2) + '"')
  const comment = code.indexOf('//')
  return comment === -1 ? code : code.slice(0, comment)
}

function rustSites(tree) {
  const sites = []
  for (const file of rustFiles(tree)) {
    let block = false
    fs.readFileSync(path.join(tree, file), 'utf8').split('\n').forEach((text, i) => {
      const line = i + 1
      if (block) { if (text.includes('*/')) block = false; return }
      if (/^\s*\/\*/.test(text)) { block = !text.includes('*/'); return }
      const code = rustCode(text)
      if (!code.trim()) return
      const add = (col, from, to) => sites.push({ file, line, col, from, to, code: text.trim().slice(0, 100), reached: true })
      const body = code.trim()
      const col = text.search(/\S/)
      // Delete one simple statement: a whole line ending in ';' with no braces.
      if (/;\s*$/.test(code) && !/[{}]/.test(code) && !RS_KEEP.test(body) && balanced(body)) add(col, text.slice(col).trimEnd(), '')
      for (const [from, to] of RS_SWAPS) {
        for (let c = code.indexOf(from); c !== -1; c = code.indexOf(from, c + 1)) {
          if (splitsWord(code, c, from)) continue
          add(c, from, to)
        }
      }
    })
  }
  return sites
}

// Python sites whose bug still parses: a syntax error would only show that
// the file no longer loads. The tree's files are read as text, never run.
const PY_PARSES = `import ast, json, sys
tree, sites, cache, ok = sys.argv[1], json.load(sys.stdin), {}, []
for s in sites:
    if s['file'] not in cache:
        cache[s['file']] = open(tree + '/' + s['file'], encoding='utf-8').read().split('\\n')
    lines = list(cache[s['file']])
    t = lines[s['line'] - 1]
    lines[s['line'] - 1] = t[:s['col']] + s['to'] + t[s['col'] + len(s['from']):]
    try:
        ast.parse('\\n'.join(lines)); ok.append(True)
    except SyntaxError:
        ok.append(False)
print(json.dumps(ok))`

function parsesInPython(tree, sites, python) {
  if (!sites.length) return sites
  const r = spawnSync(python ?? process.env.MOB_PYTHON ?? 'python3', ['-I', '-c', PY_PARSES, tree], { input: JSON.stringify(sites), encoding: 'utf8', maxBuffer: 1 << 28 })
  if (r.status !== 0) throw new Error(`python3 could not check the planted bugs: ${r.stderr.slice(-300)}`)
  const ok = JSON.parse(r.stdout)
  return sites.filter((_, i) => ok[i])
}

// Named functions the inputs never called, outermost only.
/**
 * @param {string} tree
 * @param {string} coverageDir
 * @returns {{ file: string, line: number, name: string }[]} sorted by file and line
 */
export function neverRun(tree, coverageDir) {
  const out = []
  for (const [file, cov] of readCoverage(coverageDir, tree)) {
    if (cov.python) {
      const zero = cov.functions.filter((f) => !f.run)
      for (const f of zero) if (!zero.some((o) => o !== f && o.line <= f.line && f.end <= o.end)) out.push({ file, line: f.line, name: f.name })
      continue
    }
    const source = fs.readFileSync(path.join(tree, file), 'utf8')
    const zero = cov.functions.filter((fn) => fn.ranges[0].count === 0).map((fn) => ({ name: fn.functionName, start: fn.ranges[0].startOffset, end: fn.ranges[0].endOffset }))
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

// Up to `count` sites, picked with a fixed seed so every run picks the same
// ones, in file, line and column order.
function sample(sites, count) {
  if (count >= sites.length) return sites
  let seed = 7
  const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const pool = [...sites]
  const picked = []
  while (picked.length < count && pool.length) picked.push(pool.splice(Math.floor(r() * pool.length), 1)[0])
  return picked.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col)
}

// The source with the site's bug planted: `from` at its line and column
// replaced with `to`.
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
  // Checks run side by side. A planted bug can make the code take memory
  // without limit, so each gets an equal share of 60% of the machine's memory.
  const slots = Math.min(os.availableParallelism(), sites.length) || 1
  const memoryMb = Math.max(512, Math.min(4096, Math.floor((os.totalmem() / 2 ** 20) * 0.6 / slots)))
  const words = new Map()
  const results = new Array(sites.length)
  const every = Math.max(10, Math.ceil(sites.length / 10))
  // Shared across slots: how often each recorded input caught a bug (tried
  // first next time), and the inputs found so far (tried before a new search).
  const hits = new Map()
  const pool = []
  let next = 0
  let done = 0
  // Logs a line every tenth of the way (and at the end).
  const progress = () => { if (++done % every === 0 || done === sites.length) log(`  ${done} of ${sites.length} checked`) }
  // Back to the unplanted build after a Rust bug, so the next check runs the original.
  // Builds a slot's copy again, even if it was built before.
  const buildAgain = (dir) => {
    fs.rmSync(path.join(dir, '.mob-built'), { force: true })
    return buildTree(meta, dir)
  }
  const rebuild = async (dir) => {
    const r = await buildAgain(dir)
    if (!r.ok) throw new Error(`the original no longer builds in the self-test copy: ${r.detail}`)
  }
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
      // A Rust bug is compiled first, incrementally in this slot's copy. One
      // that does not compile is left out of the counts.
      if (isRust(site.file)) {
        const built = await buildAgain(dir)
        if (!built.ok) {
          results[i] = { ...site, noBuild: true }
          fs.writeFileSync(file, source)
          await rebuild(dir)
          progress()
          continue
        }
      }
      // Code no input ran cannot change a recorded output; skip to the search.
      const check = site.reached || !hunt
      const order = [...hits].sort((a, b) => b[1] - a[1]).slice(0, 64).map(([n]) => n)
      const h = await runJob(p, meta, { mode: 'probe', lib: dir, current: tree, check, order, hunt, pool: pool.slice(-200), budgetMs: huntMs, seed: i + 1, words: words.get(site.file) }, { timeoutMs: timeoutMs + 2 * huntMs, memoryMb })
      let result
      if (!h.ok) {
        // A bug that hangs on the recorded inputs is refused by the gate for
        // running out of time; one that hangs only in the search is reported.
        const inSearch = (h.partial ?? '').includes('"phase":"hunt"')
        result = inSearch ? { caught: false, hung: true } : { caught: true }
      } else if (h.caught) {
        result = { caught: true }
        if (h.input !== undefined) hits.set(h.input, (hits.get(h.input) ?? 0) + 1)
      } else if (h.found) {
        result = { caught: false, input: h.input, expected: h.expected, got: h.got, tries: h.tries, ms: h.ms }
        if (!h.pool) pool.push(h.input)
      } else result = { caught: false }
      results[i] = { ...site, ...result }
      fs.writeFileSync(file, source)
      if (isRust(site.file)) await rebuild(dir)
      progress()
    }
  }
  await Promise.all(Array.from({ length: slots }, (_, k) => slot(k)))
  fs.rmSync(work, { recursive: true, force: true })
  return results
}

// The fields of a site the report shows.
const brief = ({ file, line, col, from, to, code }) => ({ file, line, col, from, to, code })

// A planted bug the recorded outputs missed but a found input shows.
const isExposed = (r) => !r.caught && 'input' in r

export async function selfTest(p, meta, { tree, coverageDir, count, huntMs, log = () => {} }) {
  const found = findSites(tree, readCoverage(coverageDir, tree))
  const own = meta.language === 'python' ? parsesInPython(tree, found, meta.python) : found
  // Rust only when it is compiled before checking; otherwise it never runs.
  const sites = [...own, ...(meta.build ? rustSites(tree) : [])]
  const planted = sample(sites, count)
  const all = await plantAll(p, meta, tree, planted, { hunt: true, huntMs, log })
  const noBuild = all.filter((r) => r.noBuild).map(brief)
  const results = all.filter((r) => !r.noBuild)
  const rust = results.filter((r) => isRust(r.file))
  const exposed = results.filter(isExposed).map((r) => ({ ...brief(r), input: r.input, expected: r.expected, got: r.got }))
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
    neverRun: neverRun(tree, coverageDir),
    ...(meta.build && { rust: { sites: sites.filter((s) => isRust(s.file)).length, planted: rust.length, caught: rust.filter((r) => r.caught).length, exposed: rust.filter(isExposed).length, noBuild: noBuild.length }, noBuild })
  }
}
