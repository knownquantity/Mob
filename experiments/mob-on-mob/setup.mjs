// Sets up the Mob-on-Mob target: a private git repo holding a copy of Mob at
// this checkout's HEAD, with the contract in mob-contract/ and mob.config.mjs.
// Mob's own tests are moved out to <work>/hidden-tests and run only at the end.
// Then turns on the gate (mob init --bugs=0) and lands the AGENTS.md section.
// Usage: node experiments/mob-on-mob/setup.mjs <work dir>
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../..')
const WORK = path.resolve(process.argv[2] ?? '/home/user/mob-on-mob')
const TARGET = path.join(WORK, 'target')
const KEEP = ['bin', 'src', 'examples', 'package.json', 'README.md', 'SKILL.md', 'LICENSE', 'CHANGELOG.md']
const ID = ['-c', 'user.name=Noah McLaughlin', '-c', 'user.email=noahmclaughlin12@gmail.com']
const git = (...args) => execFileSync('git', ['-C', TARGET, ...ID, ...args], { encoding: 'utf8' }).trim()
const log = (...xs) => console.log(new Date().toISOString(), ...xs)

if (fs.existsSync(TARGET)) throw new Error(`${TARGET} exists; remove it to start over`)
fs.mkdirSync(TARGET, { recursive: true })
const source = execFileSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
execFileSync('sh', ['-c', `git -C "${REPO}" archive ${source} ${KEEP.join(' ')} | tar -x -C "${TARGET}"`])
fs.mkdirSync(path.join(WORK, 'hidden-tests'), { recursive: true })
execFileSync('sh', ['-c', `git -C "${REPO}" archive ${source} test | tar -x -C "${path.join(WORK, 'hidden-tests')}"`])

const contract = path.join(TARGET, 'mob-contract')
fs.mkdirSync(contract)
for (const f of ['scenarios.mjs', 'build.mjs', 'entry.mjs']) fs.copyFileSync(path.join(HERE, 'contract', f), path.join(contract, f))
fs.copyFileSync(path.join(HERE, 'contract/mob.config.mjs'), path.join(TARGET, 'mob.config.mjs'))
fs.writeFileSync(path.join(TARGET, '.gitignore'), 'node_modules/\n.mob-out/\n')
log('making fixtures with the original CLI')
execFileSync(process.execPath, [path.join(HERE, 'make-fixtures.mjs'), TARGET, path.join(contract, 'fixtures.tar')], { stdio: 'inherit' })

git('init', '-q', '-b', 'main')
git('add', '-A')
git('commit', '-qm', `Mob at ${source.slice(0, 7)}, with the Mob-on-Mob contract`)
log('mob init --bugs=0 (records every scenario)')
execFileSync(process.execPath, [path.join(TARGET, 'bin/mob.mjs'), 'init', '--bugs=0'], { cwd: TARGET, stdio: 'inherit' })
// The gate's hooks run the CLI they were made with; a copy outside the target
// keeps them working whatever lands.
const gateCli = path.join(WORK, 'gate-cli')
execFileSync('sh', ['-c', `git -C "${TARGET}" archive HEAD bin src package.json | (mkdir -p "${gateCli}" && tar -x -C "${gateCli}")`])
for (const hook of ['pre-receive', 'post-receive']) {
  const file = path.join(TARGET, '.mob/gate.git/hooks', hook)
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(path.join(TARGET, 'bin/mob.mjs'), path.join(gateCli, 'bin/mob.mjs')))
}
log('landing the AGENTS.md section')
git('add', 'AGENTS.md')
git('commit', '-qm', 'Add Mob section to AGENTS.md')
execFileSync('git', ['-C', TARGET, 'push', 'mob', 'HEAD:main'], { stdio: 'inherit' })
log(`ready: ${TARGET}`)
