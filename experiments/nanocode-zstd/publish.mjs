// Publishes the run: replays the landed commits onto current nanocode master
// as the `mob-speedup` branch, one commit each, and pushes it to the fork.
// Each commit keeps its subject and body; the author becomes the swarm, since
// the agents wrote them under names like `agent6 <agent6@example.com>`.
//
//   node experiments/nanocode-zstd/publish.mjs            make the branch here
//   node experiments/nanocode-zstd/publish.mjs --push     and push it to the fork
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { TARGET, WORK } from './paths.mjs'

const FORK = process.env.NANOCODE_FORK ?? 'https://github.com/knownquantity/nanocode.git'
const BRANCH = process.env.MOB_BRANCH ?? 'mob-speedup'
const AUTHOR = { name: process.env.MOB_AUTHOR_NAME ?? 'Noah McLaughlin', email: process.env.MOB_AUTHOR_EMAIL ?? 'noahmclaughlin12@gmail.com' }
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 30, ...opts })
const gate = (...args) => run('git', ['--git-dir', GATE, ...args]).trim()
const repo = (...args) => run('git', ['-C', TARGET, ...args]).trim()

const GATE = path.join(TARGET, '.mob/gate.git')
const main = gate('rev-parse', 'main')
const original = repo('rev-list', '--max-parents=0', 'main')
const landed = gate('log', '--format=%H', `${original}..${main}`).split('\n').filter(Boolean).reverse()

const dir = path.join(WORK, 'publish')
fs.rmSync(dir, { recursive: true, force: true })
run('git', ['clone', '-q', path.join(WORK, 'nanocode'), dir])
run('git', ['-C', dir, 'remote', 'set-url', 'origin', FORK])
run('git', ['-C', dir, 'fetch', '-q', 'origin', 'master'])
run('git', ['-C', dir, 'checkout', '-q', '-B', BRANCH, 'FETCH_HEAD'])

let applied = 0
for (const sha of landed) {
  const patch = run('git', ['--git-dir', GATE, 'format-patch', '-1', '--stdout', sha])
  try {
    execFileSync('git', ['-C', dir, 'am', '--3way', '--keep-cr'], { input: patch, stdio: ['pipe', 'pipe', 'pipe'] })
  } catch {
    console.log(`  could not apply ${sha.slice(0, 7)} ${gate('log', '-1', '--format=%s', sha)}`)
    try { execFileSync('git', ['-C', dir, 'am', '--abort'], { stdio: 'ignore' }) } catch {}
    continue
  }
  // The agents wrote these under their own names; the branch is the swarm's.
  // Keeping the original author date keeps the timeline, and the same replays
  // then give the same commits.
  const date = gate('log', '-1', '--format=%aI', sha)
  execFileSync('git', ['-C', dir, '-c', `user.name=${AUTHOR.name}`, '-c', `user.email=${AUTHOR.email}`, 'commit', '--amend', '--no-edit', '--reset-author', '--quiet'], { stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } })
  applied += 1
}
console.log(`${applied} of ${landed.length} landed commits replayed onto ${run('git', ['-C', dir, 'rev-parse', '--short', 'origin/master']).trim()}`)
console.log(`branch ${BRANCH} in ${dir}`)
console.log(run('git', ['-C', dir, 'log', '--oneline', `origin/master..${BRANCH}`]))
if (process.argv.includes('--push')) {
  // The branch only grows with landings, so a fast-forward is normal; a
  // rewritten replay is pushed with a lease on what is there now.
  let existing = ''
  try { existing = run('git', ['-C', dir, 'ls-remote', '--heads', 'origin', BRANCH]).trim().split('\t')[0] } catch {}
  const lease = existing ? `--force-with-lease=refs/heads/${BRANCH}:${existing}` : ''
  run('git', ['-C', dir, 'push', '-q', ...(lease ? [lease] : []), 'origin', `${BRANCH}:${BRANCH}`], { stdio: ['ignore', 'inherit', 'inherit'] })
  console.log(`pushed ${BRANCH} to ${FORK}`)
}
