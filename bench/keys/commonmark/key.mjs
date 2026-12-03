// The hidden parts of the commonmark task.
//   makeHoldout: every example in commonmark.js's own test files, the
//                contract's generator with 2 secret seeds (12,000 documents),
//                and real documents (GitHub READMEs, the Rust book, Vue docs,
//                tldr pages) pinned in the private store. Kept outside the repo.
//   officialTests: spec, smart punctuation and regression tests (official.mjs).
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { corpus } from './mob.config.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))

export function makeHoldout(dir, hidden) {
  fs.mkdirSync(dir, { recursive: true })
  const seedsFile = path.join(dir, 'seeds.json')
  if (!fs.existsSync(seedsFile)) fs.writeFileSync(seedsFile, JSON.stringify(Array.from({ length: 2 }, () => crypto.randomInt(2, 2 ** 20))))
  const seen = new Set()
  const inputs = []
  const add = (doc) => { if (!seen.has(doc)) { seen.add(doc); inputs.push(doc) } }
  const FENCE = '`'.repeat(32)
  for (const file of ['spec.txt', 'smart_punct.txt', 'regression.txt']) {
    const text = fs.readFileSync(path.join(hidden, 'test', file), 'utf8').replace(/\r\n?/g, '\n')
    for (const m of text.matchAll(new RegExp(`^${FENCE} example\\n([\\s\\S]*?)^\\.\\n`, 'gm'))) add(m[1].replace(/→/g, '\t'))
  }
  for (const seed of JSON.parse(fs.readFileSync(seedsFile, 'utf8'))) for (const doc of corpus(6000, seed)) add(doc)
  // Real documents, from the private store only: each pinned by repo, commit,
  // path and the sha256 of its text, which is checked here.
  const realFile = path.join(dir, 'realdocs.json.gz')
  if (!fs.existsSync(realFile)) throw new Error(`commonmark's holdout needs realdocs.json.gz from the private store in ${dir}`)
  for (const { text, sha256, repo, path: file } of JSON.parse(zlib.gunzipSync(fs.readFileSync(realFile)))) {
    if (crypto.createHash('sha256').update(text, 'utf8').digest('hex') !== sha256) throw new Error(`realdocs.json.gz: ${repo}/${file} does not match its pinned sha256`)
    add(text)
  }
  fs.writeFileSync(path.join(dir, 'inputs.json'), JSON.stringify(inputs))
  return path.join(dir, 'inputs.json')
}

export function officialTests(tree, hidden) {
  try {
    const out = execFileSync(process.execPath, [path.join(HERE, 'official.mjs'), tree, path.join(hidden, 'test')], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 600e3 })
    const { passed, failed } = JSON.parse(out)
    return { ok: passed.length > 0 && failed.length === 0, passed: passed.length, failed: failed.length, failedIds: failed }
  } catch (error) {
    return { ok: false, passed: 0, failed: null, error: String(error.message).slice(0, 300) }
  }
}
