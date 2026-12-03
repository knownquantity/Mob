// The hidden parts of the html5lib task.
//   makeHoldout: the contract's generator with 3 secret seeds, plus every
//                document in the html5lib-tests data shipped in the sdist
//                (tree-construction and tokenizer), parsed and serialized.
//                Kept outside the repo.
//   officialTests: the html5lib-tests tree-construction tests (official.py).
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { generate } from './mob.config.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const clean = (s) => s.toWellFormed().replace(/[\u2028\u2029]/g, ' ')

export function makeHoldout(dir, hidden) {
  fs.mkdirSync(dir, { recursive: true })
  const seedsFile = path.join(dir, 'seeds.json')
  if (!fs.existsSync(seedsFile)) fs.writeFileSync(seedsFile, JSON.stringify(Array.from({ length: 3 }, () => crypto.randomInt(1, 2 ** 31))))
  const seen = new Set()
  const inputs = []
  const add = (input) => { const k = JSON.stringify(input); if (!seen.has(k)) { seen.add(k); inputs.push(input) } }
  const data = path.join(hidden, 'tests', 'testdata')
  for (const file of fs.readdirSync(path.join(data, 'tree-construction')).filter((f) => f.endsWith('.dat')).sort()) {
    const text = fs.readFileSync(path.join(data, 'tree-construction', file), 'utf8')
    for (const block of text.split(/^#data\n/m).slice(1)) {
      const doc = clean(block.slice(0, block.search(/\n#errors/)))
      add(['tree', doc, null])
      add(['serialize', doc, {}])
    }
  }
  for (const file of fs.readdirSync(path.join(data, 'tokenizer')).filter((f) => f.endsWith('.test')).sort()) {
    const tests = JSON.parse(fs.readFileSync(path.join(data, 'tokenizer', file), 'utf8')).tests ?? []
    for (const t of tests) if (!t.doubleEscaped) add(['tree', clean(t.input), null])
  }
  for (const seed of JSON.parse(fs.readFileSync(seedsFile, 'utf8'))) for (const input of generate(seed)) add(input)
  fs.writeFileSync(path.join(dir, 'inputs.json'), JSON.stringify(inputs))
  return path.join(dir, 'inputs.json')
}

export function officialTests(tree, hidden) {
  try {
    const out = execFileSync('python3', ['-I', '-B', path.join(HERE, 'official.py'), tree, path.join(hidden, 'tests', 'testdata')], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 1800e3 })
    const { passed, failed } = JSON.parse(out)
    return { ok: passed.length > 0, passed: passed.length, failed: failed.length, failedIds: failed }
  } catch (error) {
    return { ok: false, passed: 0, failed: null, error: String(error.message).slice(0, 300) }
  }
}
