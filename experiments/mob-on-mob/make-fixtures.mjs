// Builds fixtures.tar for the Mob-on-Mob contract, with the original Mob CLI:
//   tiny       fixtures/tiny, committed (contract included), no gate
//   tiny-gate  the same after `mob init --bugs=0`, then one docs-only push
//              that lands and one wrong-output push that is refused
//   py         fixtures/py, committed, no gate
//   slow       fixtures/slow (goal 'faster', a cost knob), committed, no gate
// Git dates and names are fixed. Absolute paths inside the prepared gate are
// rewritten to /mob-on-mob-fixtures; build.mjs points them at each scenario's
// own folder.
// Usage: node make-fixtures.mjs <mob repo with bin/mob.mjs> <out.tar>
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const [mobRepo, outTar] = process.argv.slice(2).map((p) => path.resolve(p))
const MOB = path.join(mobRepo, 'bin/mob.mjs')
const FIXTURE_ROOT = '/mob-on-mob-fixtures'
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mob-fixtures-')))
const env = {
  PATH: process.env.PATH, HOME: dir, LANG: 'C.UTF-8', TZ: 'UTC', NO_COLOR: '1', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z'
}
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
const mob = (cwd, ...args) => {
  const r = spawnSync(process.execPath, [MOB, ...args], { cwd, env, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`mob ${args.join(' ')} failed:\n${r.stdout}\n${r.stderr}`)
  return r.stdout
}
const push = (cwd) => spawnSync('git', ['push', 'mob', 'HEAD:main'], { cwd, env, encoding: 'utf8' }).stderr

for (const name of ['tiny', 'py', 'slow']) {
  fs.cpSync(path.join(HERE, 'fixtures', name), path.join(dir, name), { recursive: true })
  git(path.join(dir, name), 'init', '-q', '-b', 'main')
  git(path.join(dir, name), 'add', '-A')
  git(path.join(dir, name), 'commit', '-qm', name)
}

const gate = path.join(dir, 'tiny-gate')
fs.cpSync(path.join(HERE, 'fixtures/tiny'), gate, { recursive: true })
git(gate, 'init', '-q', '-b', 'main')
git(gate, 'add', '-A')
git(gate, 'commit', '-qm', 'tiny')
console.log(mob(gate, 'init', '--bugs=0'))
git(gate, 'add', 'AGENTS.md')
git(gate, 'commit', '-qm', 'Add Mob section to AGENTS.md')
console.log(push(gate))
const agent = path.join(dir, 'agent')
git(dir, 'clone', '-q', '-o', 'mob', path.join(gate, '.mob/gate.git'), agent)
fs.writeFileSync(path.join(agent, 'index.js'), fs.readFileSync(path.join(agent, 'index.js'), 'utf8').replace('join(sep)', 'join(sep + sep)'))
git(agent, 'commit', '-qam', 'double the separator')
console.log(push(agent))
git(gate, 'pull', '-q', 'mob', 'main')
fs.rmSync(agent, { recursive: true, force: true })

for (const file of [path.join(gate, '.mob/meta.json'), path.join(gate, '.git/config'), path.join(gate, '.mob/gate.git/config'), path.join(gate, '.mob/gate.git/hooks/pre-receive'), path.join(gate, '.mob/gate.git/hooks/post-receive')]) {
  if (fs.existsSync(file)) fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll(dir, FIXTURE_ROOT))
}
fs.rmSync(path.join(gate, '.mob/lock'), { force: true })
execFileSync('tar', ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner', '-c', '-f', outTar, '-C', dir, 'tiny', 'tiny-gate', 'py', 'slow'])
fs.rmSync(dir, { recursive: true, force: true })
console.log(`wrote ${outTar} (${fs.statSync(outTar).size} bytes)`)
