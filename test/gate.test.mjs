// End-to-end: mob init on the wordfreq example, then pushes through the gate.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MOB = path.join(ROOT, 'bin/mob.mjs')
const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
const run = (cwd, cmd, args) => spawnSync(cmd, args, { cwd, env: ENV, encoding: 'utf8' })
const git = (cwd, ...args) => { const r = run(cwd, 'git', args); assert.equal(r.status, 0, r.stderr); return r.stdout.trim() }
const push = (cwd) => { const r = run(cwd, 'git', ['push', 'mob', 'HEAD:main']); return { ok: r.status === 0, out: r.stderr } }
const edit = (file, from, to) => { const s = fs.readFileSync(file, 'utf8'); assert.ok(s.includes(from)); fs.writeFileSync(file, s.replace(from, to)) }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mob-test-'))
const repo = path.join(tmp, 'w')
fs.cpSync(path.join(ROOT, 'examples/wordfreq'), repo, { recursive: true })
git(repo, 'init', '-q', '-b', 'main'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'wordfreq')
const init = run(repo, process.execPath, [MOB, 'init'])
const gate = path.join(repo, '.mob/gate.git')
const clone = (name) => { const dir = path.join(tmp, name); git(tmp, 'clone', '-q', '-o', 'mob', gate, dir); return dir }

test('init records the outputs and turns on the gate', () => {
  assert.equal(init.status, 0, init.stderr)
  assert.match(init.stdout, /recorded: +305 inputs/)
})

test('a change to any output is refused, with the first difference', () => {
  const a = clone('a')
  edit(path.join(a, 'index.js'), "b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)", 'b[1] - a[1]')
  git(a, 'commit', '-qam', 'drop tie-break')
  const r = push(a)
  assert.equal(r.ok, false)
  assert.match(r.out, /REFUSED \(changed-output\)/)
  assert.match(r.out, /first difference: input #/)
})

test('mob check works in an agent\'s clone and lands nothing', () => {
  const c = clone('check')
  edit(path.join(c, 'index.js'), '`${word} ${count}`', '`${word}:${count}`')
  git(c, 'commit', '-qam', 'wrong output')
  const r = run(c, process.execPath, [MOB, 'check', 'HEAD'])
  assert.equal(r.status, 1, r.stderr)
  assert.match(r.stdout, /WOULD BE REFUSED \(changed-output\)/)
  assert.notEqual(git(gate, 'rev-parse', 'main'), git(c, 'rev-parse', 'HEAD'))
})

test('init stops when .gitignore hides the contract', () => {
  const dir = path.join(tmp, 'ignored')
  fs.cpSync(path.join(ROOT, 'examples/wordfreq'), dir, { recursive: true })
  fs.writeFileSync(path.join(dir, '.gitignore'), '/*\n!/.gitignore\n!/index.js\n!/README.md\n')
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'w')
  const r = run(dir, process.execPath, [MOB, 'init'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /\.gitignore hides mob\.config\.mjs.*!\/mob\.config\.mjs/)
  assert.equal(fs.existsSync(path.join(dir, '.mob')), false)
})

test('a change to the contract is refused', () => {
  const b = clone('b')
  fs.appendFileSync(path.join(b, 'mob.config.mjs'), '\n// harmless\n')
  git(b, 'commit', '-qam', 'touch config')
  assert.match(push(b).out, /REFUSED \(protected\)/)
})

test('init adds the Mob section to AGENTS.md, and a docs-only commit lands untimed', () => {
  const agents = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8')
  assert.match(agents, /git push mob HEAD:main/)
  const e = clone('e')
  fs.writeFileSync(path.join(e, 'NOTES.md'), 'notes\n')
  git(e, 'add', 'NOTES.md'); git(e, 'commit', '-qm', 'notes')
  const r = push(e)
  assert.equal(r.ok, true, r.out)
  assert.match(r.out, /LANDED: only documentation changed/)
})

test('a real speed-up lands; a push built on old main is refused as stale', () => {
  const c = clone('c')
  const d = clone('d')
  edit(path.join(c, 'index.js'), `  const seen = []
  const counts = []
  for (const word of words) {
    const i = seen.indexOf(word)
    if (i === -1) { seen.push(word); counts.push(1) } else counts[i] += 1
  }
  const pairs = seen.map((word, i) => [word, counts[i]])`, `  const counts = new Map()
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
  const pairs = [...counts]`)
  git(c, 'commit', '-qam', 'count with a Map')
  const landed = push(c)
  assert.equal(landed.ok, true, landed.out)
  assert.match(landed.out, /LANDED/)
  fs.appendFileSync(path.join(d, 'index.js'), '\n// note\n')
  git(d, 'commit', '-qam', 'comment')
  assert.equal(push(d).ok, false)
  const status = JSON.parse(run(repo, process.execPath, [MOB, 'status', '--json']).stdout)
  assert.equal(status.landed, 2)
  assert.ok(status.speedup > 1)
})

test('a change that passes but that git does not apply is not reported or counted as landed', () => {
  const hook = path.join(gate, 'hooks/update')
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const f = clone('f')
  fs.writeFileSync(path.join(f, 'MORE.md'), 'more\n')
  git(f, 'add', 'MORE.md'); git(f, 'commit', '-qm', 'more')
  const r = push(f)
  fs.rmSync(hook)
  assert.equal(r.ok, false)
  assert.doesNotMatch(r.out, /LANDED/)
  const g = clone('g')
  fs.writeFileSync(path.join(g, 'OTHER.md'), 'other\n')
  git(g, 'add', 'OTHER.md'); git(g, 'commit', '-qm', 'other')
  assert.match(push(g).out, /LANDED/)
  const status = JSON.parse(run(repo, process.execPath, [MOB, 'status', '--json']).stdout)
  assert.equal(status.landed, 3)
  assert.equal(status.reasons['not-applied'], 1)
})

test('a crash keeps its whole error and the refusal names the file', () => {
  const h = clone('h')
  edit(path.join(h, 'index.js'), 'export function', "process.stderr.write(Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\\n') + '\\n'); process.exit(7)\nexport function")
  git(h, 'commit', '-qam', 'crash')
  const r = push(h)
  assert.match(r.out, /REFUSED \(crash\): exited 7/)
  assert.match(r.out, /line 39/)
  const file = r.out.match(/full error: (\S+)/)[1]
  assert.match(fs.readFileSync(file, 'utf8'), /line 0\n/)
})

test('a change to code no recorded input runs is refused, even with identical outputs', () => {
  const k = clone('k')
  edit(path.join(k, 'index.js'), 'export function topWords(text, n) {\n', "export function topWords(text, n) {\n  if (text === 'never recorded') {\n    return missingFunction(text)\n  }\n")
  git(k, 'commit', '-qam', 'unrun branch')
  const r = push(k)
  assert.equal(r.ok, false)
  assert.match(r.out, /REFUSED \(not-run\)/)
  assert.match(r.out, /index\.js:6 +return missingFunction/)
  assert.doesNotMatch(r.out, /index\.js:5 /)
})

test('init self-test finds the input a weak contract misses, and --fix adds it', () => {
  const dir = path.join(tmp, 'weak')
  fs.mkdirSync(dir)
  // The inputs 5 and 7 never reach x === 0 or below, and run() never calls unused().
  fs.writeFileSync(path.join(dir, 'index.js'), [
    'export function sign(x) {',
    "  if (x < 0) return 'neg'",
    "  if (x === 0) return 'zero'",
    "  return 'pos'",
    '}',
    'export function unused(a) {',
    '  return a + 1',
    '}',
    ''
  ].join('\n'))
  fs.writeFileSync(path.join(dir, 'mob.config.mjs'), "export default { entry: 'index.js', goal: 'same', inputs: () => [5, 7], run: (lib, x) => lib.sign(x) }\n")
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'weak')
  const r = run(dir, process.execPath, [MOB, 'init', '--hunt-ms=500'])
  assert.equal(r.status, 0, r.stderr)
  const t = JSON.parse(fs.readFileSync(path.join(dir, '.mob/selftest.json'), 'utf8'))
  // x === 0 → x !== 0 turns 5 into 'zero': caught. x < 0 → x <= 0 differs only
  // at 0, which the search must find. a + 1 → a - 1 never affects an output.
  assert.equal(t.planted, 3)
  assert.equal(t.caught, 1)
  assert.deepEqual(t.exposed.map((m) => [m.line, m.input]), [[2, 0]])
  assert.deepEqual(t.unresolved.map((m) => m.line), [7])
  assert.deepEqual(t.neverRun.map((f) => `${f.line} ${f.name}`), ['6 unused'])
  assert.match(r.stdout, /index\.js:2:8 +< → <=/)

  const fixed = run(dir, process.execPath, [MOB, 'init', '--force', '--fix', '--hunt-ms=500'])
  assert.equal(fixed.status, 0, fixed.stderr)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'mob.inputs.json'), 'utf8')), [0])
  assert.match(git(dir, 'log', '-1', '--format=%s'), /mob: add 1 inputs/)
  assert.match(fixed.stdout, /1 of those 1 are now refused\. In total 2 of 3/)
  // The gate now refuses that bug on a real push.
  const w = path.join(tmp, 'weak-agent')
  git(tmp, 'clone', '-q', '-o', 'mob', path.join(dir, '.mob/gate.git'), w)
  edit(path.join(w, 'index.js'), 'x < 0', 'x <= 0')
  git(w, 'commit', '-qam', 'off by one')
  assert.match(push(w).out, /REFUSED \(changed-output\)/)
})

test('a Python project: the self-test plants bugs, a changed output is refused, a real speed-up lands', () => {
  const dir = path.join(tmp, 'py')
  fs.cpSync(path.join(ROOT, 'examples/wordfreq-py'), dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'wordfreq-py')
  const r = run(dir, process.execPath, [MOB, 'init', '--hunt-ms=300'])
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.match(r.stdout, /recorded: +305 inputs \(0 of them throw/)
  const t = JSON.parse(fs.readFileSync(path.join(dir, '.mob/selftest.json'), 'utf8'))
  assert.ok(t.planted >= 5 && t.caught >= t.planted - 1, JSON.stringify(t))
  assert.deepEqual(t.neverRun, [])
  const a = path.join(tmp, 'py-a')
  git(tmp, 'clone', '-q', '-o', 'mob', path.join(dir, '.mob/gate.git'), a)
  edit(path.join(a, 'wordfreq.py'), 'key=lambda p: (-p[1], p[0])', 'key=lambda p: -p[1]')
  git(a, 'commit', '-qam', 'drop tie-break')
  assert.match(push(a).out, /REFUSED \(changed-output\)/)
  // The chardet bug: a branch no recorded input reaches calls code that does not exist.
  git(a, 'reset', '-q', '--hard', 'mob/main')
  edit(path.join(a, 'wordfreq.py'), '    seen = []\n', "    if text == 'never recorded':\n        return _rs.missing(text)\n    seen = []\n")
  git(a, 'commit', '-qam', 'unrun branch')
  const unrun = push(a).out
  assert.match(unrun, /REFUSED \(not-run\)/)
  assert.match(unrun, /wordfreq\.py:\d+ +return _rs\.missing/)
  const b = path.join(tmp, 'py-b')
  git(tmp, 'clone', '-q', '-o', 'mob', path.join(dir, '.mob/gate.git'), b)
  edit(path.join(b, 'wordfreq.py'), `    seen = []
    counts = []
    for word in words:
        if word in seen:
            counts[seen.index(word)] += 1
        else:
            seen.append(word)
            counts.append(1)
    pairs = list(zip(seen, counts))`, `    counts = {}
    for word in words:
        counts[word] = counts.get(word, 0) + 1
    pairs = list(counts.items())`)
  git(b, 'commit', '-qam', 'count with a dict')
  const landed = push(b)
  assert.equal(landed.ok, true, landed.out)
  assert.match(landed.out, /LANDED: [\d.]+× faster/)
})

test('a project with a build step: each push is built first, and one that does not build is refused', () => {
  const dir = path.join(tmp, 'built')
  fs.cpSync(path.join(ROOT, 'examples/wordfreq-py'), dir, { recursive: true })
  // The "compiler": wordfreq.py is made from wordfreq_src.py, refusing a syntax error.
  fs.renameSync(path.join(dir, 'wordfreq.py'), path.join(dir, 'wordfreq_src.py'))
  fs.writeFileSync(path.join(dir, 'build.sh'), `"$MOB_PYTHON" -I -c "import ast; s = open('wordfreq_src.py').read(); ast.parse(s); open('wordfreq.py', 'w').write(s)"\n`)
  fs.writeFileSync(path.join(dir, '.gitignore'), 'wordfreq.py\n')
  edit(path.join(dir, 'mob.config.mjs'), "goal: 'faster',", "goal: 'same',\n  build: { command: ['sh', 'build.sh'] },\n  protect: ['build.sh'],")
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'wordfreq-py, built')
  const r = run(dir, process.execPath, [MOB, 'init', '--bugs=0'])
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.match(r.stdout, /recorded: +305 inputs \(0 of them throw/)
  const a = path.join(tmp, 'built-a')
  git(tmp, 'clone', '-q', '-o', 'mob', path.join(dir, '.mob/gate.git'), a)
  edit(path.join(a, 'wordfreq_src.py'), 'pairs = list(zip(seen, counts))', 'pairs = list(zip(seen, counts)')
  // A committed marker must not skip the build.
  fs.writeFileSync(path.join(a, '.mob-built'), '')
  git(a, 'add', '.mob-built')
  git(a, 'commit', '-qam', 'typo')
  const broken = push(a)
  assert.match(broken.out, /REFUSED \(build-failed\)/)
  assert.match(broken.out, /SyntaxError/)
  edit(path.join(a, 'wordfreq_src.py'), 'pairs = list(zip(seen, counts)', 'pairs = [*zip(seen, counts)]')
  git(a, 'commit', '-qam', 'fix the typo')
  const landed = push(a)
  assert.equal(landed.ok, true, landed.out)
  assert.match(landed.out, /LANDED: all 305 recorded outputs identical/)
})

const rustc = spawnSync('rustc', ['--print', 'sysroot'], { encoding: 'utf8' })
test('the self-test plants bugs in Rust files, builds each one, and leaves out those that do not compile', { skip: rustc.status !== 0 && 'rustc is not installed' }, () => {
  const sysroot = rustc.stdout.trim()
  const dir = path.join(tmp, 'rust')
  fs.mkdirSync(dir)
  // The Rust program writes the table the Python entry answers from.
  fs.writeFileSync(path.join(dir, 'gen.rs'), `fn classify(n: i64) -> i64 {
    let bonus: i64;
    bonus = 2;
    let mut score = n * 3;
    if n % 7 == 0 {
        score = score + bonus;
    }
    if n > 50 && n < 80 {
        return score - 2;
    }
    score
}

fn main() {
    let v: Vec<String> = (0..100).map(|n| classify(n).to_string()).collect();
    println!("TABLE = [{}]  # a + b < c", v.join(", "));
}
`)
  fs.writeFileSync(path.join(dir, 'build.sh'), 'rustc -O -o gen gen.rs && ./gen > table.py\n')
  fs.writeFileSync(path.join(dir, 'entry.py'), 'from table import TABLE\n\n\ndef check(n):\n    return TABLE[n]\n')
  fs.writeFileSync(path.join(dir, '.gitignore'), 'gen\ntable.py\n')
  fs.writeFileSync(path.join(dir, 'mob.config.mjs'), `export default { language: 'python', entry: 'entry.py', function: 'check', goal: 'same', inputs: () => Array.from({ length: 100 }, (_, i) => i),
  build: { command: ['sh', 'build.sh'], reads: [${JSON.stringify(sysroot)}], env: { PATH: ${JSON.stringify(sysroot + '/bin:/usr/bin:/bin')} } }, protect: ['build.sh'] }\n`)
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'rust table')
  const r = run(dir, process.execPath, [MOB, 'init', '--hunt-ms=200'])
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const t = JSON.parse(fs.readFileSync(path.join(dir, '.mob/selftest.json'), 'utf8'))
  // 8 bugs that compile and change the table; deleting `bonus = 2;` does not compile.
  // Nothing is planted inside the string literal.
  assert.deepEqual(t.rust, { sites: 9, planted: 8, caught: 8, exposed: 0, noBuild: 1 }, JSON.stringify(t.rust))
  assert.deepEqual(t.noBuild.map((s) => s.code), ['bonus = 2;'])
  assert.match(r.stdout, /Rust: 8 of 8 planted bugs refused; 1 more did not compile/)
})

test('outputs that mention the code\'s own folder do not count as a difference', () => {
  const dir = path.join(tmp, 'paths')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'index.js'), "export function where(x) {\n  if (x < 0) throw new Error(`negative in ${import.meta.url}`)\n  return `${x} from ${new URL('.', import.meta.url).pathname}`\n}\n")
  fs.writeFileSync(path.join(dir, 'mob.config.mjs'), "export default { entry: 'index.js', goal: 'same', inputs: () => [-1, 2], run: (lib, x) => lib.where(x) }\n")
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'paths')
  const r = run(dir, process.execPath, [MOB, 'init', '--bugs=0'])
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const a = path.join(tmp, 'paths-a')
  git(tmp, 'clone', '-q', '-o', 'mob', path.join(dir, '.mob/gate.git'), a)
  fs.appendFileSync(path.join(a, 'index.js'), '// a comment\n')
  git(a, 'commit', '-qam', 'comment')
  const landed = push(a)
  assert.equal(landed.ok, true, landed.out)
})
