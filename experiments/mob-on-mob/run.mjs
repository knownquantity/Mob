// Mob on Mob: the swarm side. Mob does not run agents; here the agents are
// coding agents (Amp subagents on this orb) that each work in their own clone
// of the gate and push with `git push mob HEAD:main`. This script only
// prepares their clones and briefs, and collects the results.
//   node run.mjs prepare <work> <agents>   clones + briefs for agents 1..N
//   node run.mjs report <work> <out dir>   gate log, status, landed patches, hidden tests
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { SCENARIOS } from './contract/scenarios.mjs'

const [command, workArg, arg] = process.argv.slice(2)
const WORK = path.resolve(workArg ?? '/home/user/mob-on-mob')
const TARGET = path.join(WORK, 'target')
const GATE = path.join(TARGET, '.mob/gate.git')
const MOB = path.join(WORK, 'gate-cli/bin/mob.mjs')
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim()

// One area per agent, so they do not collide.
export const ROLES = [
  { area: 'bin/mob.mjs', focus: 'the CLI: commands, argument handling, messages' },
  { area: 'src/gate.mjs and src/worker.mjs', focus: 'judging a push, and the worker that runs and compares outputs' },
  { area: 'src/selftest.mjs and src/runner.py', focus: 'the self-test and the Python runner' },
  { area: 'src/sandbox.mjs and src/config-template.mjs', focus: 'the OS sandbox and the starting contract' },
  { area: 'SKILL.md, README.md and src/agents-section.md', focus: 'wording of the docs agents and users read', docs: true }
]

export function brief(n, dir, minutes, count) {
  const deadline = () => new Date(Date.now() + minutes * 60e3).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
  const role = ROLES[(n - 1) % ROLES.length]
  return `You are agent ${n} in a small swarm refactoring Mob, a merge gate for agent swarms, behind its own gate.
Goal: refactor and clean up Mob without changing any behavior: split or simplify functions, remove duplication, add JSDoc types, clarify names and comments. Every recorded output must stay byte-identical: the gate runs ${count} scenarios of the Mob CLI (help, errors, init, status, check, pushes through a gate) on your version and compares what it prints, exit codes included.
Your area: ${role.area} (${role.focus}). Stay in it, so you do not collide with other agents.
Work in ${dir}; it is a git clone whose remote \`mob\` is the gate. Read AGENTS.md first.
Land each change with \`git commit\` and \`git push mob HEAD:main\`. One small change per push. A refused push prints why (lines starting with \`remote: mob:\`); read it, fix it or try another idea. If refused as stale or rejected as behind, run \`git pull --rebase mob main\` and push again. You can try a commit first with \`node ${MOB} check HEAD\`.
Rules: never edit mob.config.mjs, mob-contract/ or test/ (the gate refuses them); never work around the gate; do not change behavior or anything the CLI prints, only how the code is written${role.docs ? ' (in your docs files you may also improve wording)' : ''}. Do not commit as yourself: the clone is already set up with the right git identity; do not change git config.
Stop rules: stop at ${deadline()} (check with \`date -u\`), or when \`node ${MOB} status\` shows no change has landed for 2 hours, or when you run out of ideas in your area. Then reply with one line per push: commit subject, LANDED or REFUSED, and the reason.`
}

if (command === 'prepare') {
  const count = Number(arg ?? 2)
  const minutes = Number(process.env.MINUTES ?? 40)
  fs.mkdirSync(path.join(WORK, 'briefs'), { recursive: true })
  for (let n = 1; n <= count; n++) {
    const dir = path.join(WORK, `agent-${n}`)
    fs.rmSync(dir, { recursive: true, force: true })
    execFileSync('git', ['clone', '-q', '-o', 'mob', GATE, dir])
    git(dir, 'config', 'user.name', 'Noah McLaughlin')
    git(dir, 'config', 'user.email', 'noahmclaughlin12@gmail.com')
    fs.writeFileSync(path.join(WORK, 'briefs', `agent-${n}.md`), brief(n, dir, minutes, SCENARIOS.length) + '\n')
    console.log(`agent ${n}: ${dir} (${ROLES[(n - 1) % ROLES.length].area})`)
  }
} else if (command === 'report') {
  const out = path.resolve(arg)
  fs.mkdirSync(out, { recursive: true })
  const meta = JSON.parse(fs.readFileSync(path.join(TARGET, '.mob/meta.json'), 'utf8'))
  fs.copyFileSync(path.join(TARGET, '.mob/log.jsonl'), path.join(out, 'gate-log.jsonl'))
  const status = spawnSync(process.execPath, [MOB, 'status', '--json'], { cwd: TARGET, encoding: 'utf8' }).stdout
  fs.writeFileSync(path.join(out, 'status.json'), status)
  // The gate's self-test is not run here: see README (the build step hides planted JS bugs).
  const main = git(GATE, 'rev-parse', 'main')
  const patches = path.join(out, 'landed')
  fs.rmSync(patches, { recursive: true, force: true })
  git(GATE, 'format-patch', '-q', '-o', patches, `${meta.original}..${main}`)
  // Hidden tests: Mob's own 14 end-to-end tests, run on the final main.
  const final = path.join(WORK, 'final')
  fs.rmSync(final, { recursive: true, force: true })
  fs.mkdirSync(final)
  execFileSync('sh', ['-c', `git --git-dir="${GATE}" archive ${main} | tar -x -C "${final}" && cp -r "${path.join(WORK, 'hidden-tests/test')}" "${final}/"`])
  const tests = spawnSync(process.execPath, ['--test', 'test/'], { cwd: final, encoding: 'utf8' })
  const summary = (tests.stdout.match(/^ℹ (tests|pass|fail|skipped) \d+$/gm) ?? []).join('\n')
  fs.writeFileSync(path.join(out, 'hidden-tests.txt'), `node --test test/ on main ${main.slice(0, 7)}: exit ${tests.status}\n${summary}\n`)
  console.log(status)
  console.log(summary)
} else {
  console.log('usage: node run.mjs prepare <work> <agents> | report <work> <out dir>')
  process.exitCode = 1
}
