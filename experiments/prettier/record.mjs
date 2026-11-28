// Recorder: copies the collected corpus into data/, freezes a copy of the
// baseline Prettier (the target repo's `baseline` tag: 3.10.1 with the
// debug-only checks off, as in the npm package), saves the original's
// output for every corpus file in both option modes, and picks the timing
// workload (every Nth corpus file, so every language is in it).
// Usage: node experiments/prettier/record.mjs [--every=24]
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { CORPUS, DATA, EXPECTED, ORIGINAL, TARGET, WORK, WORKLOAD, runJob } from './paths.mjs'

const every = Number(process.argv.find((a) => a.startsWith('--every='))?.split('=')[1] ?? 24)
fs.mkdirSync(DATA, { recursive: true })
if (!fs.existsSync(ORIGINAL)) {
  const root = execFileSync('git', ['-C', TARGET, 'rev-parse', 'baseline^{commit}'], { encoding: 'utf8' }).trim()
  fs.mkdirSync(ORIGINAL, { recursive: true })
  execFileSync('sh', ['-c', `git -C "${TARGET}" archive ${root} | tar -x -C "${ORIGINAL}"`])
}
const files = JSON.parse(fs.readFileSync(path.join(WORK, 'corpus/files.json'), 'utf8'))
fs.writeFileSync(CORPUS, JSON.stringify(files))
const started = Date.now()
const result = await runJob({ mode: 'record', lib: ORIGINAL, corpus: CORPUS, out: EXPECTED }, { timeoutMs: 1800000 })
// Files that throw in the original are kept in the recording (the error must
// stay the same) but left out of the timing workload.
const expected = JSON.parse(fs.readFileSync(EXPECTED, 'utf8'))
const work = files.filter((f, i) => i % every === 0 && !expected.default[i].startsWith('THROWS: '))
fs.writeFileSync(WORKLOAD, JSON.stringify(work))
const tally = {}
for (const f of work) tally[f.parser] = (tally[f.parser] ?? 0) + 1
console.log(JSON.stringify({ ...result, characters: files.reduce((n, f) => n + f.text.length, 0), seconds: (Date.now() - started) / 1000, workload: { files: work.length, characters: work.reduce((n, f) => n + f.text.length, 0), byParser: tally } }))
