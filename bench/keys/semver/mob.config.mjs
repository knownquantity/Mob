// MobBench task semver: Mob's contract for semver 7.8.6. Every exported
// function must return exactly what it returns today, on every recorded input,
// and get faster. The same as experiments/semver-hermes/mob.config.mjs, except
// that the generator takes a seed (the hidden holdout uses secret seeds) and
// run() also knows 'seq', the holdout's object-mutation sequences.
// Each input is [function, ...args]; null stands for undefined (JSON has none).

function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}
let r = rng(20261130)
const pick = (a) => a[Math.floor(r() * a.length)]
const int = (n) => Math.floor(r() * n)

const FIXED_VERSIONS = [
  '1.2.3', '0.0.0', '0.0.1', '1.0.0', '10.20.30', '1.2.3-alpha', '1.2.3-alpha.1', '1.2.3-0', '1.2.3-0.3.7',
  '1.2.3-x.7.z.92', '1.2.3-beta.11+build.5', '1.2.3+build', '1.2.3+001', '1.0.0-alpha.beta', '1.0.0-rc.1',
  '1.0.0-alpha-a.b-c', '1.2.3----RC-SNAPSHOT.12.9.1--.12+788', '2.0.0-rc.1+build.123', '1.2.3-01', '01.2.3',
  '1.02.3', '1.2.03', '=1.2.3', 'v1.2.3', ' 1.2.3 ', 'v 1.2.3', '=v1.2.3', '1.2.3foo', '1.2.3-', '1.2.3+',
  '1.2', '1', 'a.b.c', '', ' ', '1.2.3.4', '1.2.3-alpha..1', '1.2.3-ålpha', '9007199254740991.0.0',
  '9007199254740992.0.0', '99999999999999999999.0.0', '1.2.3-' + 'a'.repeat(300), 'x', '*', '1.x', 'latest',
  '~1.2.3', '>=1.2.3', '1.2.3-alpha.01', '1.2.3-alpha.-1', '1.2.3-a.b.c.d.e.f.g', '0.0.0-0', '1.2.3-1.2.3',
  '\t1.2.3\n', '1.2.3 ', '01.02.03', 'v1.2.3-pre+build', '1.2.3-SNAPSHOT', '1.2.3-alpha.1.beta.2'
]

function version() {
  const k = r()
  if (k < 0.12) return pick(FIXED_VERSIONS)
  const n = () => String(pick([0, 0, 1, 1, 2, 3, 5, 10, 12, 99, 100, 1000, int(40)]))
  let v = `${n()}.${n()}.${n()}`
  if (r() < 0.35) v += '-' + Array.from({ length: 1 + int(3) }, () => pick(['alpha', 'beta', 'rc', 'pre', '0', '1', '2', '10', 'x', 'next', 'dev'])).join('.')
  if (r() < 0.12) v += '+' + pick(['build', 'b.1', '001', 'sha.5114f85', 'exp.sha'])
  if (r() < 0.08) v = pick(['v', '=', ' ', 'v ', '=v']) + v
  if (r() < 0.04) v = v + pick([' ', 'x', '.1', '-'])
  return v
}

const FIXED_RANGES = [
  '', '*', 'x', 'X', '1', '1.x', '1.2.x', '1.X.X', '1.*', '1.2.*', '^1.2.3', '^0.2.3', '^0.0.3', '^1.2', '^0.0',
  '^1.2.3-beta.2', '^0.0.1-beta', '~1.2.3', '~1.2', '~1', '~0.2.3', '~1.2.3-beta.2', '~>1.2', '~> 1.2.3',
  '>=1.2.3', '>1.2.3', '<1.2.3', '<=1.2.3', '=1.2.3', '1.2.3', '>= 1.2.3', '> = 1.2.3', '>=1.2.3 <2.0.0',
  '>=1.2.3 <2.0.0 || >=3.0.0', '1.2.3 - 2.3.4', '1.2 - 2.3.4', '1.2.3 - 2.3', '1.2.3 - 2', '1 - 2',
  '1.2.3 - *', '>=0.0.0', '<0.0.0-0', '>=1.0.0-0', '||', '1.2.3 || 2.x || ~3.1', '^1.2.3 || ^2', '1.2.3-alpha',
  '>1.2.3-alpha.3', '>=1.2.3-pre <1.2.3', 'blerg', 'git+https://x', '>=1.2.3 blah', '>=x.y.z', '1.2.3 | 2',
  '>=01.2.3', '=v1.2.3', 'v1', '~v1.2', '^ 1.2.3', '>= 1.0.0 <= 2.0.0', '<1.2.3 >2.0.0', '>1 <1', '<=0.0.0',
  '1.2.3 1.2.4', '>=1.2.3\t<2', ' ^1.2.3 ', '~1.2.3 || ~1.3.0 || ~1.4.0 || ~1.5.0', '>=1.0.0 <1.0.1 || >2 <3'
]

function range() {
  if (r() < 0.25) return pick(FIXED_RANGES)
  const v = () => {
    const k = r()
    if (k < 0.2) return `${int(5)}`
    if (k < 0.35) return `${int(5)}.${pick(['x', '*', String(int(10))])}`
    return version().trim()
  }
  const one = () => {
    const k = r()
    if (k < 0.3) return pick(['^', '~', '>=', '<', '>', '<=', '=', '', '~>']) + v()
    if (k < 0.45) return `${v()} - ${v()}`
    if (k < 0.6) return `>=${v()} <${v()}`
    return pick(['^', '~', '']) + v()
  }
  return Array.from({ length: 1 + (r() < 0.3 ? int(4) : 0) }, one).join(pick([' || ', '||', ' ||  ']))
}

const OPTIONS = [null, null, null, { loose: true }, { includePrerelease: true }, { loose: true, includePrerelease: true }, true, false, {}]
const opt = () => pick(OPTIONS)
const RELEASES = ['major', 'premajor', 'minor', 'preminor', 'patch', 'prepatch', 'prerelease', 'release', 'pre', 'nope', null]
const versions = (n) => Array.from({ length: n }, () => version().trim()).filter((s) => /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(s))

// Every recorded input, from one seed. The recording uses 20261130; the hidden
// holdout uses other, secret seeds.
export function generate(seed) {
  r = rng(seed)
  const out = []
  const add = (...input) => out.push(input)
  for (const v of FIXED_VERSIONS) for (const o of [null, { loose: true }]) {
    for (const fn of ['valid', 'clean', 'parse', 'major', 'minor', 'patch', 'prerelease', 'coerce']) add(fn, v, o)
    add('SemVer', v, o)
  }
  for (const rg of FIXED_RANGES) for (const o of [null, { loose: true }, { includePrerelease: true }]) {
    for (const fn of ['validRange', 'minVersion', 'toComparators', 'simplifyRange']) add(fn, rg, o)
    add('Range', rg, o)
  }
  for (let i = 0; i < 1200; i++) add(pick(['valid', 'clean', 'parse', 'major', 'minor', 'patch', 'prerelease', 'coerce', 'SemVer']), version(), opt())
  for (let i = 0; i < 200; i++) add('truncate', version(), pick(RELEASES), opt())
  for (let i = 0; i < 400; i++) add('coerce', pick(['v', 'version ', 'x', '', '1.2.3.', 'abc ', '>=']) + version() + pick(['', '.4.5', ' extra', '-x', '+y']), pick([null, { rtl: true }, { includePrerelease: true }, { rtl: true, includePrerelease: true }, { loose: true }]))
  for (let i = 0; i < 400; i++) add('inc', version(), pick(RELEASES), pick([null, null, { loose: true }, { includePrerelease: true }]), pick([null, 'alpha', 'beta', 'rc', '0', '']), pick([null, '0', '1', false]))
  for (let i = 0; i < 300; i++) add('diff', version(), version())
  for (let i = 0; i < 700; i++) add(pick(['compare', 'rcompare', 'compareLoose', 'compareBuild', 'gt', 'lt', 'eq', 'neq', 'gte', 'lte']), version(), version(), opt())
  for (let i = 0; i < 300; i++) add('cmp', version(), pick(['===', '!==', '', '=', '==', '!=', '>', '>=', '<', '<=', '~']), version(), opt())
  for (let i = 0; i < 1500; i++) add('satisfies', version(), range(), opt())
  for (let i = 0; i < 400; i++) add(pick(['validRange', 'minVersion', 'toComparators', 'Range']), range(), opt())
  for (let i = 0; i < 300; i++) add(pick(['gtr', 'ltr']), version(), range(), opt())
  for (let i = 0; i < 300; i++) add('outside', version(), range(), pick(['>', '<', '=']), opt())
  for (let i = 0; i < 500; i++) add('intersects', range(), range(), opt())
  for (let i = 0; i < 400; i++) add('subset', range(), range(), opt())
  for (let i = 0; i < 150; i++) add('simplifyRange', versions(5 + int(40)), range(), opt())
  for (let i = 0; i < 120; i++) add(pick(['maxSatisfying', 'minSatisfying']), versions(20 + int(400)), range(), opt())
  for (let i = 0; i < 60; i++) add(pick(['sort', 'rsort']), versions(50 + int(600)), opt())
  const IDS = ['0', '1', '2', '10', '01', 'a', 'b', 'alpha', 'beta', 'rc', '', 'x1', '1x', '99999999999999999999']
  for (let i = 0; i < 200; i++) add(pick(['compareIdentifiers', 'rcompareIdentifiers']), pick(IDS), pick(IDS))
  for (let i = 0; i < 40; i++) add('satisfiesMany', versions(300 + int(500)), range(), opt())
  return out
}

export default {
  entry: 'index.js',
  goal: 'faster',
  protect: ['package.json'],

  inputs() {
    return generate(20261130)
  },

  run(lib, [fn, ...args]) {
    const s = lib.default ?? lib
    args = args.map((a) => (a === null ? undefined : a))
    const ver = (v) => v && { raw: v.raw, version: v.version, major: v.major, minor: v.minor, patch: v.patch, prerelease: v.prerelease, build: v.build, string: String(v) }
    const rng = (x) => x && { range: x.range, raw: x.raw, set: x.set.map((cs) => cs.map((c) => [c.operator, c.value, String(c.semver)])), string: String(x), format: x.format() }
    switch (fn) {
      case 'parse': case 'coerce': case 'minVersion': return ver(s[fn](...args))
      case 'SemVer': return ver(new s.SemVer(...args))
      case 'Range': return rng(new s.Range(...args))
      // Holdout only: change a parsed object, then parse and compare the same
      // strings again, so a cache that hands out shared objects shows.
      case 'seq': {
        const [v, o] = args
        const t = (f) => { try { return JSON.stringify(f()) } catch (e) { return 'THROWS ' + e.message } }
        const p = s.parse(v, o)
        const before = t(() => p && String(p))
        if (p) { p.inc('prerelease', 'beta'); p.prerelease.push('x'); p.build.push('y') }
        const q = t(() => { const x = new s.SemVer(v, o); x.inc('major'); return String(x) })
        const rg = '^1.2.3 || ' + v.trim().replace(/^v/, '')
        return [before, t(() => String(p)), q, t(() => ver(s.parse(v, o))), t(() => s.satisfies(v, rg, o)), t(() => s.valid(v, o)), t(() => rng(new s.Range(rg, o))), t(() => s.compare(v, '1.2.3', o))]
      }
      case 'satisfiesMany': { const [list, range, o] = args; return list.map((v) => s.satisfies(v, range, o)) }
      default: return s[fn](...args)
    }
  }
}
