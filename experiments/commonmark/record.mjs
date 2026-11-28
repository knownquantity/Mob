// Recorder: generates the corpus and saves the original parser's output for
// every document in every mode. Also freezes a copy of the original lib.
// Usage: node experiments/commonmark/record.mjs [--count=6000]
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { corpus } from './gen.mjs'
import { CORPUS, DATA, EXPECTED, ORIGINAL, TARGET, runJob } from './paths.mjs'

const count = Number(process.argv.find((a) => a.startsWith('--count='))?.split('=')[1] ?? 6000)
fs.mkdirSync(DATA, { recursive: true })
if (!fs.existsSync(ORIGINAL)) {
  const root = execFileSync('git', ['-C', TARGET, 'rev-list', '--max-parents=0', 'HEAD'], { encoding: 'utf8' }).trim()
  fs.mkdirSync(ORIGINAL, { recursive: true })
  execFileSync('sh', ['-c', `git -C "${TARGET}" archive ${root} | tar -x -C "${ORIGINAL}"`])
}
const docs = corpus(count)
fs.writeFileSync(CORPUS, JSON.stringify(docs))
const started = Date.now()
const result = await runJob({ mode: 'record', lib: ORIGINAL, corpus: CORPUS, out: EXPECTED }, { timeoutMs: 600000 })
const bytes = docs.reduce((n, d) => n + d.length, 0)
console.log(JSON.stringify({ ...result, characters: bytes, seconds: (Date.now() - started) / 1000, corpus: path.relative(process.cwd(), CORPUS) }))
