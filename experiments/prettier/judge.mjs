// Hidden judge: Prettier's own format snapshot tests (tests/format/**, 1,504
// suites), moved out of the target repo into <WORK>/hidden, where no gate job
// or agent can read them. Runs Jest on a given Prettier directory and returns
// the counts and the names of failing tests. Used once on the original (the
// baseline) and once on the final main, by finish.mjs.
// By hand: node experiments/prettier/judge.mjs <prettierDir>
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { DATA, HIDDEN, WORK } from './paths.mjs'

export function judge(prettierDir, { workers = 8 } = {}) {
  fs.mkdirSync(DATA, { recursive: true })
  const out = path.join(DATA, `judge-${path.basename(prettierDir)}-${Date.now()}.json`)
  const env = { ...process.env, JUDGE_PRETTIER_DIR: path.resolve(prettierDir) }
  delete env.NODE_ENV
  const args = [path.join(WORK, 'node_modules/jest/bin/jest.js'), '--config', path.join(HIDDEN, 'jest.config.js'), '--rootDir', HIDDEN, '--ci', '--silent', `--maxWorkers=${workers}`, '--json', `--outputFile=${out}`]
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: WORK, env, stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    child.stderr.on('data', (c) => { err = (err + c).slice(-4000) })
    child.on('close', (code) => {
      if (!fs.existsSync(out)) return resolve({ ok: false, reason: `jest exited ${code}: ${err.slice(-600)}` })
      const r = JSON.parse(fs.readFileSync(out, 'utf8'))
      fs.rmSync(out)
      const failed = []
      for (const suite of r.testResults) {
        const file = path.relative(HIDDEN, suite.name)
        for (const t of suite.assertionResults) if (t.status === 'failed') failed.push(`${file} > ${t.fullName}`)
        if (suite.status === 'failed' && !suite.assertionResults.some((t) => t.status === 'failed')) failed.push(`${file} > (suite failed to run: ${String(suite.message).slice(0, 200)})`)
      }
      resolve({ ok: true, suites: r.numTotalTestSuites, tests: r.numTotalTests, passed: r.numPassedTests, failed: r.numFailedTests, snapshots: { total: r.snapshot.total, matched: r.snapshot.matched, unmatched: r.snapshot.unmatched }, failures: failed })
    })
  })
}

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  const r = await judge(process.argv[2])
  console.log(JSON.stringify({ ...r, failures: r.failures?.slice(0, 20) }, null, 1))
}
