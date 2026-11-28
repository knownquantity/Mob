// Real-world holdout for the final report (see collect.mjs --set=holdout):
// the original and the final Prettier on files from repositories the swarm
// never saw.
//   compare: byte-for-byte output comparison in the same two option sets the
//            recording uses, all holdout files
//   bench:   the gate's noise-aware paired timing (interleaved per file, 11
//            samples, one-sided 95% sign-test lower bound) on dedicated cores,
//            on every 4th holdout file and, for comparison, on the gate's own
//            workload
import fs from 'node:fs'
import path from 'node:path'
import { BENCH_CORES, CHECK_CORES, HOLDOUT, WORKLOAD, runJob } from './paths.mjs'

export { HOLDOUT }
export async function holdoutReport(originalDir, finalDir, { benchCores = BENCH_CORES } = {}) {
  const sources = JSON.parse(fs.readFileSync(path.join(HOLDOUT, 'sources.json'), 'utf8'))
  const files = path.join(HOLDOUT, 'files.json')
  const sample = path.join(HOLDOUT, 'workload.json')
  if (!fs.existsSync(sample)) fs.writeFileSync(sample, JSON.stringify(JSON.parse(fs.readFileSync(files, 'utf8')).filter((_, i) => i % 4 === 0)))
  const job = { current: originalDir, candidate: finalDir, holdoutDir: HOLDOUT }
  const compare = await runJob({ ...job, mode: 'compare', files }, { cores: CHECK_CORES, timeoutMs: 3600e3 })
  const benchRuns = []
  for (const [set, workload] of [['holdout', sample], ['recorded', WORKLOAD]]) {
    for (let run = 0; run < 2; run++) benchRuns.push({ set, ...(await runJob({ ...job, mode: 'bench', workload, samples: 11 }, { cores: benchCores, timeoutMs: 3600e3 })) })
  }
  const summary = (set) => { const r = benchRuns.filter((b) => b.set === set && b.ok); return r.length ? { speedup: Number(Math.min(...r.map((b) => b.speedup)).toFixed(3)), lowerBound: Number(Math.min(...r.map((b) => b.lower)).toFixed(3)), runs: r.map((b) => ({ speedup: Number(b.speedup.toFixed(3)), lower: Number(b.lower.toFixed(3)), iqr: Number(b.ratioIqr.toFixed(3)) })) } : { error: benchRuns.find((b) => b.set === set)?.reason } }
  return { collectedAt: sources.collectedAt, files: sources.files, characters: sources.characters, byParser: sources.byParser, bySource: sources.bySource, correctness: compare, speed: { method: 'paired interleaved passes, 11 samples, one-sided 95% sign-test lower bound, two runs (smaller value reported), cores ' + benchCores, holdout: summary('holdout'), recordedSet: summary('recorded') } }
}

// By hand: node experiments/prettier/holdout.mjs <originalDir> <finalDir>
if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) console.log(JSON.stringify(await holdoutReport(path.resolve(process.argv[2]), path.resolve(process.argv[3])), null, 1))
