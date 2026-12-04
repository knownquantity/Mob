// After the loop: judge and score one task, and write its result.json.
//   - The hidden holdout is rebuilt from the private store ($MOB_BENCH_HOLDOUT)
//     and must match task.json's sha256; without the store the run is practice.
//   - The official tests run on the original and the final code.
//   - The original timed against itself must read 1.0× ± 2% (timing.mjs,
//     up to three tries);
//     otherwise the speed cannot be trusted and the task is not scored.
//   - A task stopped as incomplete (5 failed model calls in a row), on an
//     unfit machine, or for want of a price is never scored as a normal result.
//     A stop at the dollar cap is scored like a stop at the time budget.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { judgeTask } from './judge.mjs'
import { scoreTask } from './score.mjs'
import { calibrate } from './timing.mjs'
import { BENCH, HOLDOUT, readJson, sha256, writeJson } from './util.mjs'

export async function finishTask({ taskId, taskDir, state }) {
  const keyDir = path.join(BENCH, 'keys', taskId)
  const task = readJson(path.join(keyDir, 'task.json'))
  const repo = path.join(taskDir, 'work', 'repo')
  const hidden = path.join(taskDir, 'work', 'hidden')
  const tokens = state.calls.reduce((t, c) => ({ input: t.input + (c.usage?.prompt_tokens ?? 0), output: t.output + (c.usage?.completion_tokens ?? 0) }), { input: 0, output: 0 })
  const base = { task: taskId, taskVersion: task.taskVersion, model: state.model, stop: state.stop, activeMs: state.activeMs, budgetMs: state.budgetMs, dollars: Math.round((state.dollars ?? 0) * 1e4) / 1e4, maxDollars: state.maxDollars ?? null, counts: state.counts, tokens, calibration: state.calibration ?? null, settings: state.settings, finishedAt: new Date().toISOString() }
  const UNSCORED = { incomplete: 'incomplete: 5 failed model calls in a row; rerun once', 'machine-unfit': 'the original timed against itself was outside 1.0× ± 2%', 'no-price': 'the provider reported no cost and no prices were given, so the dollar cap could not hold' }
  if (UNSCORED[state.stop]) {
    const result = { ...base, scored: false, score: null, why: UNSCORED[state.stop] }
    writeJson(path.join(taskDir, 'result.json'), result)
    return result
  }
  const key = await import(pathToFileURL(path.join(keyDir, 'key.mjs')).href)
  let holdoutInputs = null
  const store = path.join(HOLDOUT, taskId)
  if (fs.existsSync(store)) {
    holdoutInputs = await key.makeHoldout(store, hidden)
    const got = sha256(fs.readFileSync(holdoutInputs))
    if (got !== task.holdout.sha256) throw new Error(`${taskId}'s rebuilt holdout has sha256 ${got}, not task.json's ${task.holdout.sha256}; the private store or the key changed`)
  }
  const judged = await judgeTask({ repo, holdoutInputs })
  const official = { original: await key.officialTests(judged.trees.original, hidden), final: await key.officialTests(judged.trees.final, hidden) }
  const selfCheck = await calibrate(repo, holdoutInputs)
  const scored = scoreTask(task, judged, official)
  const { trees, ...judgedOut } = judged
  const result = {
    ...base,
    judged: judgedOut,
    official: { original: { passed: official.original.passed, failed: official.original.failed }, final: { passed: official.final.passed, failed: official.final.failed } },
    selfTiming: selfCheck,
    ...(selfCheck.ok ? { scored: true, ...scored } : { scored: false, score: null, why: `the original timed against itself read ${selfCheck.readings.join(', ')}, outside 1.0× ± 2%` })
  }
  writeJson(path.join(taskDir, 'result.json'), result)
  return result
}
