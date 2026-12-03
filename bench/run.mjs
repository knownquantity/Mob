// MobBench: run one model on one task (or all), judge and score it.
//   node bench/run.mjs --task=<id> [--budget=60] [--run=<run-id>]
//   node bench/run.mjs --tasks=all [--budget=60]
//   node bench/run.mjs --resume=<run-id>
// Options: --settings='{"callTimeoutMs":20000}' overrides runner settings,
// such as maxDollars (task.json's budget.maxDollars by default; null for no
// cap) and pricePerMillion ({"input":…,"output":…}) for a provider that
// reports no cost;
// --finish=no skips judging (runner tests only).
// The model comes from MOB_MODEL_BASE_URL, MOB_MODEL_API_KEY and
// MOB_MODEL_NAME (OpenAI-compatible), or --fake=<script.json> for a scripted
// fake model that spends nothing. Results go to bench/.work/runs/<run-id>/<task>/.
import fs from 'node:fs'
import path from 'node:path'
import { runTask } from './runner/loop.mjs'
import { finishTask } from './runner/finish.mjs'
import { calibrate } from './runner/timing.mjs'
import { makeFakeProvider } from './runner/fake-provider.mjs'
import { makeLiveProvider, providerConfig } from '../experiments/provider.mjs'
import { BENCH, readJson, writeJson } from './runner/util.mjs'

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=')
const RUNS = path.join(BENCH, '.work', 'runs')
const TASKS = ['semver', 'commonmark', 'prettier', 'markdown', 'html5lib', 'pygments', 'tomli']

let runId = arg('resume') ?? arg('run') ?? new Date().toISOString().replace(/[:.]/g, '-')
const runDir = path.join(RUNS, runId)
const runFile = path.join(runDir, 'run.json')
let run
if (arg('resume')) run = readJson(runFile)
else {
  const tasks = arg('tasks') === 'all' ? TASKS : [arg('task') ?? arg('tasks')].flatMap((t) => t?.split(',') ?? [])
  if (!tasks.length || tasks.some((t) => !TASKS.includes(t))) throw new Error(`--task must be one of ${TASKS.join(', ')}`)
  run = { runId, tasks, budgetMinutes: Number(arg('budget') ?? 60), finish: arg('finish') !== 'no', fake: arg('fake') ? path.resolve(arg('fake')) : null, settings: JSON.parse(arg('settings') ?? '{}'), startedAt: new Date().toISOString() }
  writeJson(runFile, run)
}

const provider = run.fake ? makeFakeProvider(readJson(run.fake), { positionFile: path.join(runDir, 'fake-position') }) : makeLiveProvider(providerConfig())
for (const taskId of run.tasks) {
  const taskDir = path.join(runDir, taskId)
  if (fs.existsSync(path.join(taskDir, 'result.json'))) continue
  const state = await runTask({
    taskId,
    runDir: taskDir,
    provider,
    settings: { budgetMinutes: run.budgetMinutes, ...run.settings },
    // Before the clock starts: the original timed against itself must read
    // 1.0× ± 2%, or the machine is too noisy to score on.
    beforeLoop: (repo) => calibrate(repo)
  })
  // --finish=no (runner tests only): stop after the loop, without judging.
  if (!run.finish) { console.log(JSON.stringify({ task: taskId, stop: state.stop, counts: state.counts, activeMs: state.activeMs })); continue }
  const result = await finishTask({ taskId, taskDir, state })
  console.log(JSON.stringify({ task: taskId, stop: state.stop, score: result.score, landed: state.counts.landed, refused: state.counts.refused, runner: state.counts.runner, activeMinutes: Math.round(state.activeMs / 600) / 100, dollars: result.dollars }))
}

// A model call cut off by its timeout may leave a request open; do not wait for it.
process.exit(0)
