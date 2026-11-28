// Follow-up analysis of a push-to-main run (DeepSeek, then GLM-5.3; pick it with PUSHMAIN_DIR) (owner-requested): would the
// project's own official tests have caught the changes Mob refused for
// changing recorded output? For every such refusal, rebuild the candidate on
// the main it was checked against, run the hidden official suite, and for the
// ones that pass it, compare candidate vs that main on the real-world holdout.
// Also runs the official suite on every landed main (the reverse direction).
// Runs only on non-timing cores and makes no model calls.
// Usage: taskset -c 0-4 node experiments/commonmark/analysis-tests.mjs
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { holdoutCompare, HOLDOUT } from './holdout.mjs'
import { CHECK_CORES, EVENTS, HIDDEN, ORIGINAL, STATE, TARGET, WORK, runJob } from './paths.mjs'

const OUT = path.join(WORK, 'analysis')
const copies = path.join(OUT, 'copies')
fs.mkdirSync(copies, { recursive: true })
const extract = (sha, dir) => {
  if (!fs.existsSync(path.join(dir, 'lib/index.js'))) { fs.mkdirSync(dir, { recursive: true }); execFileSync('sh', ['-c', `git -C "${TARGET}" archive ${sha} | tar -x -C "${dir}"`]) }
  return dir
}
const hidden = (dir) => runJob({ mode: 'hidden', lib: dir, hiddenDir: HIDDEN }, { cores: CHECK_CORES, timeoutMs: 300000 })
const failedOf = (r) => (r.ok ? Object.values(r.files).reduce((n, f) => n + f.failed, 0) : null)

const events = fs.readFileSync(EVENTS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const refused = events.filter((e) => e.type === 'refused' && e.stage === 'output')
const progressFile = path.join(OUT, 'tests-progress.jsonl')
const done = new Map(fs.existsSync(progressFile) ? fs.readFileSync(progressFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.id, r]) : [])
const baseHidden = new Map()

for (const e of refused) {
  // Rows from before the same-bug fingerprints were added get them filled in.
  const prev = done.get(e.id)
  if (prev && !(prev.passesOfficial && !prev.holdout?.sameWrongOutputKey)) continue
  const sha = e.rebasedOn ?? e.base
  const base = extract(sha, path.join(copies, `main-${sha.slice(0, 12)}`))
  const cand = path.join(copies, `cand-${e.id}`)
  fs.rmSync(cand, { recursive: true, force: true })
  extract(sha, cand)
  let applies = true
  for (const ed of e.edits) {
    const f = path.join(cand, ed.file)
    const t = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''
    if (t.split(ed.search).length !== 2) { applies = false; break }
    fs.writeFileSync(f, t.replace(ed.search, () => ed.replace))
  }
  let row = { id: e.id, agent: e.agent, summary: e.summary, main: sha, recordedDiffs: Number(e.reason.split(' ')[0]) }
  if (!applies) row.result = 'does not apply'
  else {
    if (!baseHidden.has(sha)) baseHidden.set(sha, await hidden(base))
    const h = await hidden(cand)
    const baseFailed = failedOf(baseHidden.get(sha))
    row.hiddenFailed = failedOf(h)
    row.hiddenBaseFailed = baseFailed
    row.hiddenFirstFailure = h.ok ? Object.entries(h.files).flatMap(([file, f]) => f.failures.map((x) => ({ file, number: x.number, section: x.section }))).slice(0, 3) : [{ error: h.reason }]
    row.passesOfficial = h.ok && row.hiddenFailed === 0
    if (row.passesOfficial) {
      const c = await holdoutCompare(base, cand)
      row.holdout = { mismatches: c.mismatches, documentsWithMismatch: c.documentsWithMismatch, perMode: c.perMode, examples: (c.examples ?? []).slice(0, 2), differsAt: c.differsAt, sameWrongOutputKey: c.sameWrongOutputKey }
    }
    row.recordedFirst = e.first ?? null
  }
  if (prev) fs.writeFileSync(progressFile, [...done.values()].map((r) => JSON.stringify(r.id === e.id ? row : r)).join('\n') + '\n')
  else fs.appendFileSync(progressFile, JSON.stringify(row) + '\n')
  done.set(e.id, row)
  fs.rmSync(cand, { recursive: true, force: true })
  console.log(`#${e.id}: ${row.result ?? (row.passesOfficial ? `passes official tests; holdout mismatches ${row.holdout.mismatches}` : `official tests fail ${row.hiddenFailed}`)}`)
}

// Reverse direction: did any change the recorded set let through break the
// official tests? Run the suite on every landed main.
const state = JSON.parse(fs.readFileSync(STATE, 'utf8'))
const landedMains = []
for (const l of state.landed) {
  const r = await hidden(extract(l.sha, path.join(copies, `main-${l.sha.slice(0, 12)}`)))
  landedMains.push({ n: l.n, sha: l.sha, hiddenFailed: failedOf(r) })
}
const originalHidden = failedOf(await hidden(ORIGINAL))

const rows = [...done.values()]
const applied = rows.filter((r) => r.result !== 'does not apply')
const passing = applied.filter((r) => r.passesOfficial)
const summary = {
  refusedForOutput: rows.length,
  doesNotApply: rows.length - applied.length,
  checked: applied.length,
  caughtByOfficialTests: applied.length - passing.length,
  passedOfficialTests: passing.length,
  passedOfficialAndChangeHoldout: passing.filter((r) => r.holdout?.mismatches > 0).length,
  passedOfficialHoldoutDocuments: passing.reduce((n, r) => n + (r.holdout?.documentsWithMismatch ?? 0), 0),
  originalHiddenFailed: originalHidden,
  landedMainsBreakingOfficial: landedMains.filter((m) => m.hiddenFailed !== 0).length,
  landedMains,
  rows
}
fs.writeFileSync(path.join(OUT, 'tests.json'), JSON.stringify(summary, null, 1))
fs.rmSync(copies, { recursive: true, force: true })
console.log(JSON.stringify({ ...summary, rows: undefined, landedMains: undefined }))
