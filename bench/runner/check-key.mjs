// Checks one task's gate without a model (MobBench milestone 4), on a fresh
// workspace:
//   wrong:     task.json's `wrongChange`, a one-line edit that changes output,
//              must be refused as changed-output
//   contract:  an edit to mob.config.mjs must be refused as protected
//   docs:      a docs change (README.md, or a new NOTES.md) must land without
//              a speed test
// Usage: node bench/runner/check-key.mjs <task> [work dir]   prints one JSON line
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { prepareTask } from './prepare.mjs'
import { BENCH, git } from './util.mjs'

const [id, workArg] = process.argv.slice(2)
const work = path.resolve(workArg ?? path.join(BENCH, '.work', 'check', id))
const { task, repo } = await prepareTask(path.join(BENCH, 'keys', id), work)
const agent = path.join(work, 'agent')
execFileSync('git', ['clone', '-q', '-o', 'mob', path.join(repo, '.mob', 'gate.git'), agent])

// Commits `edit` on top of the gate's main, pushes it, and returns the verdict.
function attempt(name, edit) {
  git(agent, ['fetch', '-q', 'mob'])
  git(agent, ['reset', '-q', '--hard', 'mob/main'])
  edit()
  git(agent, ['commit', '-qam', name])
  // git prints the gate's messages on stderr, landed or refused.
  const push = spawnSync('git', ['-C', agent, 'push', 'mob', 'HEAD:main'], { encoding: 'utf8' })
  const out = push.stdout + push.stderr
  const verdict = out.match(/(LANDED|REFUSED \(([a-z-]+)\))/)
  return verdict ? (verdict[1] === 'LANDED' ? 'landed' : verdict[2]) : `no verdict: ${out.slice(-300)}`
}

const change = task.wrongChange
const results = {
  wrong: attempt('wrong change', () => {
    const file = path.join(agent, change.file)
    const text = fs.readFileSync(file, 'utf8')
    if (text.split(change.search).length !== 2) throw new Error(`wrongChange.search must appear exactly once in ${change.file}`)
    fs.writeFileSync(file, text.replace(change.search, () => change.replace))
  }),
  contract: attempt('edit the contract', () => fs.appendFileSync(path.join(agent, 'mob.config.mjs'), '\n// edited\n')),
  docs: attempt('docs only', () => {
    // Mob counts .md, .markdown and .txt files as docs, not README.rst.
    const readme = fs.readdirSync(agent).find((f) => /^README.*\.(md|markdown|txt)$/i.test(f)) ?? 'NOTES.md'
    fs.appendFileSync(path.join(agent, readme), '\nA note.\n')
    git(agent, ['add', readme])
  })
}
const expected = { wrong: 'changed-output', contract: 'protected', docs: 'landed' }
console.log(JSON.stringify({ task: id, results, ok: Object.entries(expected).every(([k, v]) => results[k] === v) }))
