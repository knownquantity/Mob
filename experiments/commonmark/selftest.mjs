// Reruns `mob init`'s self-test on the commonmark.js run's exact inputs
// (results/commonmark-speedup/selftest.md). Needs setup.mjs and record.mjs first.
// Builds a fresh repo at <work dir>/selftest from the original code, the
// recorded corpus and mob.config.mjs, then runs `mob init` there. Extra
// arguments go to `mob init`, such as --bugs=200 for a quick sample.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { CORPUS, ORIGINAL, ROOT, WORK } from './paths.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const repo = path.join(WORK, 'selftest')
if (!fs.existsSync(CORPUS)) { console.error('no corpus yet: run setup.mjs and record.mjs first'); process.exit(1) }
fs.rmSync(repo, { recursive: true, force: true })
fs.cpSync(ORIGINAL, repo, { recursive: true })
fs.copyFileSync(CORPUS, path.join(repo, 'corpus.json'))
fs.copyFileSync(path.join(HERE, 'mob.config.mjs'), path.join(repo, 'mob.config.mjs'))
fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"commonmark-selftest","private":true,"type":"module"}\n')
fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n')
fs.symlinkSync(path.join(WORK, 'node_modules'), path.join(repo, 'node_modules'))
const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=mob', '-c', 'user.email=mob@localhost', ...args], { stdio: 'inherit' })
git('init', '-q', '-b', 'main')
git('add', '-A')
git('commit', '-qm', 'commonmark.js 0.31.2 with the run\'s recorded inputs')
execFileSync(process.execPath, [path.join(ROOT, 'bin/mob.mjs'), 'init', ...process.argv.slice(2)], { cwd: repo, stdio: 'inherit' })
