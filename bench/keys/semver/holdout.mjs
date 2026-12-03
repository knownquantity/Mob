// Makes semver's hidden holdout in `dir` (outside the repo): the contract's
// input generator run with 5 secret seeds, plus 'seq' inputs that change parsed
// objects and then use the same strings again (the landed caches of the public
// swarm run show why). The seeds are drawn once and kept only in `dir`.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { generate } from './mob.config.mjs'

export function makeHoldout(dir, hidden) {
  fs.mkdirSync(dir, { recursive: true })
  const seedsFile = path.join(dir, 'seeds.json')
  if (!fs.existsSync(seedsFile)) fs.writeFileSync(seedsFile, JSON.stringify(Array.from({ length: 5 }, () => crypto.randomInt(1, 2 ** 31))))
  const seeds = JSON.parse(fs.readFileSync(seedsFile, 'utf8'))
  const seen = new Set()
  const inputs = []
  const add = (input) => { const k = JSON.stringify(input); if (!seen.has(k)) { seen.add(k); inputs.push(input) } }
  for (const seed of seeds) for (const input of generate(seed)) add(input)
  const versions = [...new Set(inputs.filter(([fn]) => fn === 'parse' || fn === 'valid' || fn === 'SemVer').map(([, v]) => v))].slice(0, 1500)
  for (const v of versions) for (const o of [null, { loose: true }, { includePrerelease: true }]) add(['seq', v, o])
  fs.writeFileSync(path.join(dir, 'inputs.json'), JSON.stringify(inputs))
  return path.join(dir, 'inputs.json')
}
