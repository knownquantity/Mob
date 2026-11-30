// Compare original vs final semver on unseen inputs (another seed) and on
// call sequences that mutate SemVer objects. Usage: node holdout.mjs <orig dir> <final dir> <config>
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
const [orig, fin, cfgPath] = process.argv.slice(2)
const src = fs.readFileSync(cfgPath, 'utf8')
let total = 0, diffs = 0, firstDiff = null
for (const seed of [1, 2, 3, 4, 5]) {
  const tmp = `${cfgPath}.seed${seed}.mjs`
  fs.writeFileSync(tmp, src.replace('rng(20261130)', `rng(${seed * 7919})`))
  const c = (await import(pathToFileURL(tmp).href + `?s=${seed}`)).default
  const inputs = c.inputs()
  const a = (await import(pathToFileURL(`${orig}/index.js`).href)).default
  const b = (await import(pathToFileURL(`${fin}/index.js`).href)).default
  const out = (lib, i) => { try { return JSON.stringify(c.run(lib, JSON.parse(JSON.stringify(i)))) } catch (e) { return 'THROWS ' + e.message } }
  for (const i of inputs) {
    total++
    const x = out(a, i), y = out(b, i)
    if (x !== y) { diffs++; firstDiff ??= { i, x, y } }
  }
  fs.rmSync(tmp)
}
// Mutation sequences: change a parsed object, then parse/compare the same strings again.
const seq = (s) => {
  const log = []
  const t = (f) => { try { return JSON.stringify(f()) } catch (e) { return 'THROWS ' + e.message } }
  for (const v of ['1.2.3-alpha.1', '1.2.3', '2.0.0-rc.1+b', 'v1.2.3']) {
    const rv = '^1.2.3 || ' + v.replace('v', '')
    log.push(t(() => { const p = s.parse(v, { loose: true }); p.inc('prerelease', 'beta'); p.prerelease.push('x'); p.build.push('y'); return String(p) }))
    log.push(t(() => { const q = new s.SemVer(v, { loose: true }); q.inc('major'); return String(q) }))
    log.push(t(() => String(s.parse(v, { loose: true }))), t(() => s.valid(v, true)), t(() => s.parse(v, { loose: true }).prerelease), t(() => s.parse(v, { loose: true }).build))
    log.push(t(() => s.satisfies(v.replace('v', ''), rv, { loose: true })), t(() => s.maxSatisfying(['1.2.3', '1.9.0', v.replace('v', '')], '^1.2.3')))
    log.push(t(() => { const r = new s.Range(rv, { loose: true }); r.set[0].length = 0; return r.format() }), t(() => new s.Range(rv, { loose: true }).format()), t(() => s.satisfies('1.9.9', rv, { loose: true })))
  }
  return JSON.stringify(log)
}
const A = (await import(pathToFileURL(`${orig}/index.js`).href)).default
const B = (await import(pathToFileURL(`${fin}/index.js`).href)).default
const sa = seq(A), sb = seq(B)
const seqSame = sa === sb
if (!seqSame) console.log('orig:', sa, '\nfinal:', sb)
console.log(`unseen inputs: ${total}, differences: ${diffs}`)
if (firstDiff) console.log('first difference:', JSON.stringify(firstDiff).slice(0, 600))
console.log(`mutation sequences identical: ${seqSame}`)
