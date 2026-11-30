// Reruns `mob init`'s self-test on the gate's current main (results in
// results/chardet-rewrite/selftest.md): the Python still in chardet/ and the
// Rust ported so far in rust/src, with the recorded inputs. Builds a fresh
// repo at <work dir>/selftest from main, so the gate and its history are left
// alone. Extra arguments go to `mob init`, such as --bugs=200 for a sample.
// Usage: node experiments/chardet/selftest.mjs   (after setup.mjs and mob init)
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { ROOT, TARGET, WORK } from './paths.mjs'

const repo = path.join(WORK, 'selftest')
fs.rmSync(repo, { recursive: true, force: true })
execFileSync('git', ['clone', '-q', '--branch', 'main', path.join(TARGET, '.mob/gate.git'), repo], { stdio: 'inherit' })
execFileSync(process.execPath, [path.join(ROOT, 'bin/mob.mjs'), 'init', ...process.argv.slice(2)], { cwd: repo, stdio: 'inherit' })
