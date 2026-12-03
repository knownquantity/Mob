// The hidden parts of the tomli task.
//   makeHoldout: the contract's generator with 5 secret seeds, plus every
//                TOML file in tomli's own test data (valid and invalid), each
//                as 'loads' and 'load'. Kept outside the repo.
//   officialTests: tomli's own test suite (pytest) on one tree.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { generate } from './mob.config.mjs'
import { runPytest } from '../../runner/pytest.mjs'

export function makeHoldout(dir, hidden) {
  fs.mkdirSync(dir, { recursive: true })
  const seedsFile = path.join(dir, 'seeds.json')
  if (!fs.existsSync(seedsFile)) fs.writeFileSync(seedsFile, JSON.stringify(Array.from({ length: 5 }, () => crypto.randomInt(1, 2 ** 31))))
  const seen = new Set()
  const inputs = []
  const add = (input) => { const k = JSON.stringify(input); if (!seen.has(k)) { seen.add(k); inputs.push(input) } }
  const files = fs.readdirSync(path.join(hidden, 'tests', 'data'), { recursive: true }).filter((f) => f.endsWith('.toml')).sort()
  for (const file of files) {
    const text = fs.readFileSync(path.join(hidden, 'tests', 'data', file))
    // Only files that are valid UTF-8 survive JSON (the rest test the decoder).
    const doc = text.toString('utf8')
    if (Buffer.from(doc, 'utf8').equals(text)) for (const op of ['loads', 'load']) add([op, doc])
  }
  for (const seed of JSON.parse(fs.readFileSync(seedsFile, 'utf8'))) for (const input of generate(seed)) add(input)
  fs.writeFileSync(path.join(dir, 'inputs.json'), JSON.stringify(inputs))
  return path.join(dir, 'inputs.json')
}

export function officialTests(tree, hidden) {
  const dir = path.join(path.dirname(hidden), `official-${path.basename(tree)}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir)
  fs.cpSync(path.join(tree, 'src'), path.join(dir, 'src'), { recursive: true })
  fs.cpSync(path.join(hidden, 'tests'), path.join(dir, 'tests'), { recursive: true })
  const result = runPytest(dir, ['tests'], { PYTHONPATH: path.join(dir, 'src') })
  fs.rmSync(dir, { recursive: true, force: true })
  return result
}
