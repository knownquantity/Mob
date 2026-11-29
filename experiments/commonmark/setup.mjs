// Prepares the work directory for a commonmark.js push-to-main run, the same
// way the published run was prepared by hand:
//   - downloads the commonmark.js 0.31.2 release tarball from GitHub (untrusted
//     data: only extracted and copied, never run here)
//   - moves its test/ (spec.txt, smart_punct.txt, regression.txt) to hidden/,
//     where no agent or gate job can read it
//   - installs the parser's two dependencies (entities 3.0.1, mdurl 1.0.1) in
//     the work directory, without install scripts
//   - makes the private `target` repo the swarm lands on: lib/, LICENSE and a
//     minimal package.json, as one commit on main
// Usage: node experiments/commonmark/setup.mjs   (work dir: PUSHMAIN_DIR or
// experiments/.work/commonmark). Then record.mjs, run.mjs; see README.md.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { HIDDEN, TARGET, WORK } from './paths.mjs'

const VERSION = '0.31.2'
const URL = `https://codeload.github.com/commonmark/commonmark.js/tar.gz/refs/tags/${VERSION}`
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' })

if (fs.existsSync(TARGET)) { console.error(`${TARGET} already exists; remove ${WORK} to start over`); process.exit(1) }
const download = path.join(WORK, 'download')
fs.mkdirSync(download, { recursive: true })
const res = await fetch(URL)
if (!res.ok) throw new Error(`download failed: ${res.status} ${URL}`)
const tarball = Buffer.from(await res.arrayBuffer())
fs.writeFileSync(path.join(download, 'src.tar.gz'), tarball)
console.log(`downloaded ${URL} (${tarball.length} bytes, sha256 ${createHash('sha256').update(tarball).digest('hex')})`)
run('tar', ['-xzf', 'src.tar.gz', '--no-same-owner', '--no-same-permissions'], download)
const src = path.join(download, `commonmark.js-${VERSION}`)

fs.mkdirSync(path.dirname(HIDDEN), { recursive: true })
fs.renameSync(path.join(src, 'test'), HIDDEN)

fs.writeFileSync(path.join(WORK, 'package.json'), '{"name":"pushmain-deps","private":true}\n')
run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', 'entities@3.0.1', 'mdurl@1.0.1'], WORK)

fs.mkdirSync(TARGET)
fs.cpSync(path.join(src, 'lib'), path.join(TARGET, 'lib'), { recursive: true })
fs.copyFileSync(path.join(src, 'LICENSE'), path.join(TARGET, 'LICENSE'))
fs.writeFileSync(path.join(TARGET, 'package.json'), '{\n  "name": "commonmark-swarm",\n  "private": true,\n  "type": "module"\n}\n')
const env = { ...process.env, GIT_AUTHOR_NAME: 'pushmain', GIT_AUTHOR_EMAIL: 'pushmain@local', GIT_COMMITTER_NAME: 'pushmain', GIT_COMMITTER_EMAIL: 'pushmain@local' }
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: TARGET })
execFileSync('git', ['add', '-A'], { cwd: TARGET })
execFileSync('git', ['commit', '-qm', `Original commonmark.js ${VERSION} lib`], { cwd: TARGET, env })
const tree = run('git', ['rev-parse', 'HEAD^{tree}'], TARGET).trim()
console.log(`target ready: ${TARGET} (tree ${tree})\nhidden tests: ${HIDDEN}\nnext: node experiments/commonmark/record.mjs`)
