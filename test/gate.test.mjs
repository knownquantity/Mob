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

test('init self-test reports planted bugs the inputs miss and functions they never run', () => {
  const dir = path.join(tmp, 'weak')
  fs.mkdirSync(dir)
  // Inputs 5 and 7 never reach x === 0 or below, and never call unused().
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
  const r = run(dir, process.execPath, [MOB, 'init'])
  assert.equal(r.status, 0, r.stderr)
  const t = JSON.parse(fs.readFileSync(path.join(dir, '.mob/selftest.json'), 'utf8'))
  // Reached swaps: x < 0 → x <= 0 changes nothing for 5 and 7 (missed);
  // x === 0 → x !== 0 turns 'pos' into 'zero' (caught). a + 1 never ran.
  assert.deepEqual(t.missed.map((m) => `${m.line} ${m.from}→${m.to}`), ['2 <→<='])
  assert.equal(t.caught, 1)
  assert.deepEqual(t.neverRun.map((f) => `${f.line} ${f.name}`), ['6 unused'])
  assert.match(r.stdout, /caught 1 of 2 planted bugs/)
  assert.match(r.stdout, /index\.js:2 +< → <=/)
})
