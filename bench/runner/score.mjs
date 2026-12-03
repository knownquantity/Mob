// MobBench v0 scoring. Speed tasks: 100 × log2(S) / log2(T), capped to 0–100,
// where S is the final speed vs the original on the hidden inputs (on the
// recorded inputs for a practice run, which has no hidden holdout) and T the
// task's target. Port tasks: the percent of the original's run Python
// statements that no longer run. Fail closed: any hidden or recorded
// difference, or any official test that passes on the original and fails at
// the end, scores 0 and marks the task failed.

/**
 * @param {object} task  task.json
 * @param {object} judged judgeTask()'s result
 * @param {{ original: object, final: object }} official officialTests() on each tree
 */
export function scoreTask(task, judged, official, port = null) {
  // With test ids, a test the original passes and the final fails counts as
  // broken even if the final also fixes another; without them, the counts.
  const ids = official.original.failedIds && official.final.failedIds
  const broken = ids ? official.final.failedIds.filter((id) => !official.original.failedIds.includes(id)).length : Math.max(0, (official.final.failed ?? Infinity) - (official.original.failed ?? 0))
  const failures = []
  if (!judged.recorded.ok) failures.push('recorded outputs differ')
  if (judged.holdout && !judged.holdout.ok) failures.push(`${judged.holdout.differences} hidden outputs differ`)
  if (!official.final.passed || broken > 0) failures.push(`${Number.isFinite(broken) ? broken : 'all'} official tests broken`)
  const base = { failed: failures.length > 0, failures, officialTestsBroken: Number.isFinite(broken) ? broken : null, practice: judged.practice }
  if (failures.length) return { ...base, score: 0 }
  if (task.goal === 'port') return { ...base, score: Math.max(0, Math.min(100, Math.round(port?.percent ?? 0))) }
  const speed = (judged.holdout ?? judged.recorded).speed
  if (!speed || speed.error) return { ...base, failed: true, failures: [`final timing failed: ${speed?.error ?? 'none'}`], score: 0 }
  // Only a speed-up the final timing confirms counts: a median under 1 or a
  // lower bound under 1 is no speed-up.
  const s = speed.lower >= 1 ? speed.speedup : 1
  const score = 100 * Math.log2(s) / Math.log2(task.target.speedup)
  return { ...base, speedup: speed.speedup, speedupLower: speed.lower, speedupOn: judged.holdout ? 'hidden' : 'recorded', score: Math.round(Math.max(0, Math.min(100, score)) * 10) / 10 }
}
