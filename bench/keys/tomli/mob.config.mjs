// MobBench task tomli: Mob's contract for tomli 2.5.0 (pure Python). Every
// document must parse to exactly the same values (with their types), and
// every invalid document must fail with the same message at the same place.
// Each input is [op, document]; op is 'loads', 'decimal' (parse_float=Decimal)
// or 'load' (bytes). The generator takes a seed: the recording uses 20261203,
// the hidden holdout other, secret seeds.

function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}
let r = rng(20261203)
const pick = (a) => a[Math.floor(r() * a.length)]
const int = (n) => Math.floor(r() * n)

const BARE = ['a', 'b', 'key', 'name', 'version', 'x_1', 'dep-2', 'A', '1', '_', 'z9', 'server', 'port', 'tool', 'deps']
const bareKey = () => pick(BARE) + (r() < 0.3 ? String(int(100)) : '')
function key() {
  const k = r()
  if (k < 0.65) return bareKey()
  if (k < 0.8) return `"${pick(['quoted key', 'ʎǝʞ', 'a.b', '', 'tab\\there', 'q\\"x', '\\u00e9'])}"`
  if (k < 0.9) return `'${pick(['literal key', 'c:\\path', 'a.b', ''])}'`
  return Array.from({ length: 2 + int(2) }, bareKey).join(pick(['.', ' . ', '.']))
}

const INTS = ['0', '+0', '-0', '1', '-17', '+99', '1_000', '5_349_221', '9223372036854775807', '-9223372036854775808', '0xDEADBEEF', '0xdead_beef', '0o755', '0o01234567', '0b11010110', '0b1_0', '123456789012345678901234567890']
const FLOATS = ['1.0', '+1.0', '-0.01', '3.1415', '5e+22', '1e06', '-2E-2', '6.626e-34', '224_617.445_991_228', 'inf', '+inf', '-inf', 'nan', '+nan', '-nan', '0.0', '-0.0', '1e-400', '1e400', '0.1', '1.7976931348623157e308']
const DATES = ['1979-05-27T07:32:00Z', '1979-05-27T00:32:00-07:00', '1979-05-27T00:32:00.999999-07:00', '1979-05-27 07:32:00Z', '1979-05-27T07:32:00', '1979-05-27T00:32:00.999999', '1979-05-27', '07:32:00', '00:32:00.999999', '1979-05-27T07:32:00.123456789+05:30', '2000-02-29', '1987-07-05t17:45:00z', '1979-05-27T07:32Z', '07:32', '2024-01-01T00:00:00.5']
const STRINGS = [
  '"hello"', '""', '"tab\\tnewline\\n quote\\" backslash\\\\"', '"\\u00e9\\U0001F600"', '"emoji 🙂 数据"', "'C:\\Users\\nodejs\\templates'", "''", "'<\\i\\c*\\s*>'",
  '"""\nRoses are red\nViolets are blue"""', '"""line one \\\n   line two"""', "'''\nThe first newline is\ntrimmed in raw strings.\n'''", '"""""quoted"""""', "''''single'''", '"""a\\tb"""', '"\\b\\f\\r\\e"', '"\\x41"'
]
function scalar() {
  const k = r()
  if (k < 0.25) return pick(STRINGS)
  if (k < 0.45) return pick(INTS)
  if (k < 0.6) return pick(FLOATS)
  if (k < 0.7) return pick(['true', 'false'])
  if (k < 0.8) return pick(DATES)
  if (k < 0.9) return `"${Array.from({ length: int(40) }, () => pick(['a', 'b', ' ', '-', 'é', '\\n', '\\"', 'x', '9'])).join('')}"`
  return String(int(100000) - 50000)
}
function value(depth = 0) {
  const k = r()
  if (depth < 3 && k < 0.12) {
    const items = Array.from({ length: int(5) }, () => value(depth + 1))
    return `[${items.join(pick([', ', ',', ',\n  ', ' , ']))}${items.length ? pick(['', ',', ',\n']) : ''}]`
  }
  if (depth < 3 && k < 0.2) return `{ ${Array.from({ length: int(4) }, (_, i) => `${bareKey()}${i} = ${value(depth + 1)}`).join(', ')} }`
  return scalar()
}
function header() {
  const k = r()
  if (k < 0.6) return `[${Array.from({ length: 1 + int(3) }, () => r() < 0.85 ? bareKey() : `"${pick(['q t', 'x.y'])}"`).join('.')}]`
  return `[[${Array.from({ length: 1 + int(2) }, bareKey).join('.')}]]`
}
// Keys and tables get a per-line suffix most of the time, so most documents
// are valid; the rest repeat keys on purpose (redefinition errors).
// Large documents are always unique, so they parse all the way through.
let always = false
const unique = (text, i) => (always || r() < 0.9 ? text.replace(/([A-Za-z0-9_-]+)(\]*)$|(["'])(\]*)$/, (_, bare, b1, quote, b2) => (bare ? `${bare}_${i}${b1}` : `_${i}${quote}${b2}`)) : text)
function document(lines, valid = false) {
  always = valid
  const out = []
  for (let i = 0; i < lines; i++) {
    const k = r()
    if (k < 0.1) out.push(unique(header(), i))
    else if (k < 0.15) out.push(pick(['', '# comment', '   # indented comment 🙂', '\t']))
    else out.push(`${pick(['', '', '  ', '\t'])}${unique(key(), i)}${pick([' = ', '=', ' =\t'])}${value()}${pick(['', '', ' # trailing', '  '])}`)
  }
  return out.join(pick(['\n', '\n', '\r\n'])) + pick(['', '\n'])
}

// Small corruptions of a valid document, so error paths are recorded too.
const BREAKERS = ['=', '"', "'", '[', ']', '{', '}', ',', '.', '\n', '\x00', '\x7f', '\r', '#', ' ', 'x', '1', '\\', '"""', "'''", '[[', '=]', '\t']
function corrupt(text) {
  // Cut on whole characters, never inside an emoji's surrogate pair.
  const doc = Array.from(text)
  const k = r()
  const at = int(doc.length + 1)
  const join = (...parts) => parts.flat().join('')
  if (k < 0.4) return join(doc.slice(0, at), pick(BREAKERS), doc.slice(at))
  if (k < 0.7) return join(doc.slice(0, at), doc.slice(at + 1 + int(3)))
  if (k < 0.85) return join(doc.slice(0, at))
  return text + '\n' + text.split('\n')[0]
}

const FIXED_INVALID = [
  'a = 1\na = 2', '[a]\n[a]', 'a.b = 1\na = 2', '[[a]]\n[a]', 'a = [1, 2', 'a = { b = 1, }', 'a = { b = 1\n}', 'a = "unterminated',
  'a = 1 2', '= 1', 'a', 'a =', 'a = 0x', 'a = 01', 'a = 1__0', 'a = _1', 'a = 1_', 'a = 1e', 'a = .1', 'a = 1.', 'a = +inf_', 'a = 1979-13-01',
  'a = 1979-02-30', 'a = 24:00:00', 'a = 1979-05-27T07:32:00+25:00', 'a = "\\q"', 'a = "\\u12"', 'a = "\\UFFFFFFFF"', "a = '''x", 'a = """x',
  'a = "x"\x00', 'a = true\x7f', 'a = tru', 'a = nan1', '[a.]', '[.a]', '[a b]', 'a = {b = 1}\na.b.c = 2', 'a.b = 1\n[a.b]', 'x = [{a = 1}]\n[x.y]',
  'a = """\n\x08"""', '\ufeffa = 1', 'a = 1\r', 'a = "a\rb"', '[a]\nb = 1\n[a]\nc = 2', '[[a.b]]\n[a]\nb = 1', 'a = {}\n[a]', 'a = 9223372036854775808'
]

const OPS = ['loads', 'loads', 'loads', 'decimal', 'load']

// Every recorded input, from one seed.
export function generate(seed) {
  r = rng(seed)
  const out = []
  const add = (op, doc) => out.push([op, doc])
  for (const v of [...INTS, ...FLOATS, ...DATES, ...STRINGS]) for (const op of ['loads', 'decimal']) add(op, `v = ${v}`)
  for (const doc of FIXED_INVALID) for (const op of ['loads', 'load']) add(op, doc)
  add('loads', '')
  add('loads', '\n\n# only comments\n')
  for (let i = 0; i < 1800; i++) add(pick(OPS), document(1 + int(12)))
  for (let i = 0; i < 1600; i++) add(pick(OPS), corrupt(document(1 + int(10))))
  for (let i = 0; i < 300; i++) add('loads', `a = ${value()}\nb = ${value()}`)
  // Large documents, so one timing pass has enough work.
  for (let i = 0; i < 40; i++) add(pick(['loads', 'load']), document(200 + int(400), true))
  for (let i = 0; i < 10; i++) add('loads', `arr = [${Array.from({ length: 2000 }, () => scalar()).join(', ')}]`)
  return out
}

export default {
  language: 'python',
  entry: 'mob_entry.py',
  function: 'run',
  goal: 'faster',
  inputs() {
    return generate(20261203)
  },
  protect: ['mob_entry.py', 'pyproject.toml']
}
