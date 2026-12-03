// The hidden parts of the markdown task.
//   makeHoldout: the contract's generator with 3 secret seeds, plus every
//                Markdown test document in Python-Markdown's own test suite
//                (tests/**/*.txt), each in every profile. Kept outside the repo.
//   officialTests: Python-Markdown's own test suite (pytest) on one tree.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { generate } from './mob.config.mjs'
import { runPytest } from '../../runner/pytest.mjs'

const PROFILES = ['plain', 'extra', 'docs', 'html', 'smart']

export function makeHoldout(dir, hidden) {
  fs.mkdirSync(dir, { recursive: true })
  const seedsFile = path.join(dir, 'seeds.json')
  if (!fs.existsSync(seedsFile)) fs.writeFileSync(seedsFile, JSON.stringify(Array.from({ length: 3 }, () => crypto.randomInt(1, 2 ** 31))))
  const seen = new Set()
  const inputs = []
  const add = (input) => { const k = JSON.stringify(input); if (!seen.has(k)) { seen.add(k); inputs.push(input) } }
  const files = fs.readdirSync(path.join(hidden, 'tests'), { recursive: true }).filter((f) => f.endsWith('.txt')).sort()
  for (const file of files) {
    const doc = fs.readFileSync(path.join(hidden, 'tests', file), 'utf8').toWellFormed().replace(/[\u2028\u2029]/g, ' ')
    for (const profile of PROFILES) add([doc, profile])
  }
  for (const seed of JSON.parse(fs.readFileSync(seedsFile, 'utf8'))) for (const input of generate(seed)) add(input)
  fs.writeFileSync(path.join(dir, 'inputs.json'), JSON.stringify(inputs))
  return path.join(dir, 'inputs.json')
}

export function officialTests(tree, hidden) {
  const dir = path.join(path.dirname(hidden), `official-${path.basename(tree)}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir)
  fs.cpSync(path.join(tree, 'markdown'), path.join(dir, 'markdown'), { recursive: true })
  // The package metadata lets the tests load extensions by short name.
  for (const sub of ['tests', 'Markdown.egg-info']) fs.cpSync(path.join(hidden, sub), path.join(dir, sub), { recursive: true })
  // test_legacy.py turns every warning into an error when imported, so pytest's
  // warning about the non-test helper class TestSuite aborts collection. The
  // tests are all unittest.TestCase classes, which pytest collects regardless
  // of python_classes, so a pattern matching nothing skips only the helper.
  const result = runPytest(dir, ['tests', '-o', 'python_classes=UnittestOnly'], { PYTHONPATH: dir })
  fs.rmSync(dir, { recursive: true, force: true })
  return result
}
