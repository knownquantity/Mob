// Prepares the work directory for a Prettier push-to-main run, the same way
// the published setup was prepared by hand:
//   - downloads the Prettier 3.10.1 release tarball from GitHub and checks its
//     sha256 (untrusted data: extracted and copied; its build scripts never run)
//   - installs its dependencies once, in the work directory, with Prettier's
//     own pinned Yarn (`enableScripts: false`); Jest for the judge comes from here
//   - makes the private `target` repo the swarm lands on: the whole source
//     tree minus tests/, jest.config.js and .yarn/, as one commit on main
//   - moves the official tests to hidden/ with a Jest config that runs only the
//     format snapshot tests against a chosen Prettier copy (see judge.mjs)
//   - adds the `baseline` commit and tag: debug-only checks off
//     (process.env.NODE_ENV → "production"), as in the published npm package,
//     except in the two files that load the built-in parsers
// Usage: node experiments/prettier/setup.mjs   (work dir: PUSHMAIN_DIR or
// experiments/.work/prettier). Then collect.mjs, record.mjs, run.mjs; see README.md.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { HIDDEN, TARGET, VERSION, WORK } from './paths.mjs'

const URL = `https://codeload.github.com/prettier/prettier/tar.gz/refs/tags/${VERSION}`
const SHA256 = 'e4b1e352073305b661e3d24e67bf575dc2a8114578e8600d2f8355ed2ee85370'
const KEEP_NODE_ENV = ['src/main/plugins/load-builtin-plugins.js', 'src/main/plugins/builtin-plugins/utilities.js']
const run = (cmd, args, cwd, env) => execFileSync(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 1 << 28 })
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'pushmain-setup', GIT_AUTHOR_EMAIL: 'setup@pushmain.local', GIT_COMMITTER_NAME: 'pushmain-setup', GIT_COMMITTER_EMAIL: 'setup@pushmain.local' }

if (fs.existsSync(TARGET)) { console.error(`${TARGET} already exists; remove ${WORK} to start over`); process.exit(1) }
const download = path.join(WORK, 'download')
const src = path.join(download, 'src')
fs.mkdirSync(src, { recursive: true })
const res = await fetch(URL)
if (!res.ok) throw new Error(`download failed: ${res.status} ${URL}`)
const tarball = Buffer.from(await res.arrayBuffer())
const sha = createHash('sha256').update(tarball).digest('hex')
if (sha !== SHA256) throw new Error(`sha256 ${sha} is not the published run's ${SHA256}`)
fs.writeFileSync(path.join(download, `prettier-${VERSION}.tar.gz`), tarball)
run('tar', ['-xzf', `../prettier-${VERSION}.tar.gz`, '--strip-components=1', '--no-same-owner', '--no-same-permissions'], src)
console.log(`downloaded ${URL} (sha256 ok)`)

// Dependencies, once, for the judge and every gate job (they resolve upward).
for (const f of ['package.json', 'yarn.lock', '.yarnrc.yml']) fs.copyFileSync(path.join(src, f), path.join(WORK, f))
fs.cpSync(path.join(src, '.yarn'), path.join(WORK, '.yarn'), { recursive: true })
const yarn = fs.readdirSync(path.join(WORK, '.yarn/releases')).find((f) => /^yarn-.*\.cjs$/.test(f))
console.log(`installing dependencies with ${yarn}…`)
run(process.execPath, [path.join(WORK, '.yarn/releases', yarn), 'install', '--immutable'], WORK, { ...process.env, NODE_ENV: '' })

// The private target, and the hidden official tests.
fs.cpSync(src, TARGET, { recursive: true, verbatimSymlinks: true })
fs.mkdirSync(HIDDEN, { recursive: true })
fs.renameSync(path.join(TARGET, 'tests'), path.join(HIDDEN, 'tests'))
fs.renameSync(path.join(TARGET, 'jest.config.js'), path.join(HIDDEN, 'jest.config.orig.js'))
fs.cpSync(path.join(TARGET, 'vendors'), path.join(HIDDEN, 'vendors'), { recursive: true })
fs.copyFileSync(path.join(TARGET, 'package.json'), path.join(HIDDEN, 'package.json'))
fs.rmSync(path.join(TARGET, '.yarn'), { recursive: true, force: true })
fs.writeFileSync(path.join(HIDDEN, 'jest.config.js'), `// Runs only the format snapshot tests, against the Prettier copy in JUDGE_PRETTIER_DIR.
// Prettier's own config sets PRETTIER_DIR to its folder when loaded, so it is set after.
if (!process.env.JUDGE_PRETTIER_DIR) throw new Error('set JUDGE_PRETTIER_DIR to the Prettier copy to judge')
const { default: config } = await import('./jest.config.orig.js')
process.env.PRETTIER_DIR = process.env.JUDGE_PRETTIER_DIR
export default { ...config, testMatch: ['<rootDir>/tests/format/**/format.test.js'], collectCoverage: false }
`)
run('git', ['init', '-q', '-b', 'main'], TARGET)
run('git', ['add', '-A'], TARGET)
run('git', ['commit', '-qm', `Prettier ${VERSION} (official tests removed; private copy for the push-to-main experiment)`], TARGET, gitEnv)

// Baseline: debug-only checks off, as in the npm package.
const files = run('git', ['grep', '-l', 'process\\.env\\.NODE_ENV', '--', 'src'], TARGET).split('\n').filter((f) => f && !KEEP_NODE_ENV.includes(f))
for (const f of files) {
  const file = path.join(TARGET, f)
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('process.env.NODE_ENV', '"production"'))
}
run('git', ['add', '-A', 'src'], TARGET)
run('git', ['commit', '-qm', 'Baseline: debug-only checks off, as in the published npm package'], TARGET, gitEnv)
run('git', ['tag', 'baseline'], TARGET)
console.log(`target ready: ${TARGET} (baseline changes ${files.length} files)\nhidden tests: ${HIDDEN}\nnext: node experiments/prettier/collect.mjs --set=corpus`)
