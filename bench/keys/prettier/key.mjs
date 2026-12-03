// The parts of the prettier task outside the contract.
//   prepareRepo:   debug-only checks off (process.env.NODE_ENV → "production"),
//                  as in the published npm package; oxc-parser (a native
//                  addon) loaded on first use; and mob.corpus.json: every file
//                  of corpus.pinned.json, downloaded at its pinned commit and
//                  checked against its sha256.
//   makeHoldout:   1,153 files from 11 other repositories, in both option sets,
//                  from the private store only (files.json.gz, each file
//                  pinned and checked the same way). Kept outside the repo.
//   officialTests: Prettier's own format snapshot tests (Jest).
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { CACHE } from '../../runner/util.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const sha = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex')
const MODES = ['default', 'alt']
// These two files load the built-in parsers and keep their NODE_ENV check.
const KEEP_NODE_ENV = ['src/main/plugins/load-builtin-plugins.js', 'src/main/plugins/builtin-plugins/utilities.js']

// Downloads each pinned repository once (cached by repo and commit) and returns
// the pinned files with their text, each checked against its sha256.
function pinnedTexts(pins) {
  const commits = [...new Set(pins.map((p) => `${p.repo}@${p.commit}`))]
  const trees = {}
  for (const rc of commits) {
    const [repo, commit] = rc.split('@')
    const tree = path.join(CACHE, 'github', `${repo.replace('/', '__')}-${commit}`)
    if (!fs.existsSync(path.join(tree, '.ready'))) {
      fs.rmSync(tree, { recursive: true, force: true })
      fs.mkdirSync(tree, { recursive: true })
      const tar = `${tree}.tar.gz`
      execFileSync('curl', ['-sfL', '--retry', '3', '-o', tar, `https://codeload.github.com/${repo}/tar.gz/${commit}`])
      execFileSync('tar', ['-xzf', tar, '-C', tree, '--strip-components=1', '--no-same-owner', '--no-same-permissions'])
      fs.rmSync(tar)
      fs.writeFileSync(path.join(tree, '.ready'), '')
    }
    trees[rc] = tree
  }
  return pins.map((p) => {
    const text = fs.readFileSync(path.join(trees[`${p.repo}@${p.commit}`], p.path), 'utf8')
    if (sha(text) !== p.sha256) throw new Error(`${p.repo}@${p.commit} ${p.path} does not match its pinned sha256`)
    return { ...p, text }
  })
}

export function prepareRepo(repo) {
  const files = execFileSync('git', ['grep', '--no-index', '-l', 'process\\.env\\.NODE_ENV', '--', 'src'], { cwd: repo, encoding: 'utf8' }).split('\n').filter((f) => f && !KEEP_NODE_ENV.includes(f))
  for (const f of files) {
    const file = path.join(repo, f)
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('process.env.NODE_ENV', '"production"'))
  }
  // The source tree's JS plugin imports every JS parser up front, and oxc's
  // is a native addon, which Mob's sandbox (Node's permission model) cannot
  // load, so every JS file would throw. Load it on first use instead, as the
  // npm package's separate parser bundles do in effect; no corpus file uses it.
  const oxc = path.join(repo, 'src/language-js/parse/oxc.js')
  const eager = 'import { parseSync as oxcParse } from "oxc-parser";'
  const source = fs.readFileSync(oxc, 'utf8')
  if (source.split(eager).length !== 2) throw new Error(`${oxc}: the oxc-parser import changed`)
  fs.writeFileSync(oxc, source.replace(eager, 'import { createRequire } from "node:module";\nconst oxcParse = (...args) => createRequire(import.meta.url)("oxc-parser").parseSync(...args);'))
  const pins = JSON.parse(fs.readFileSync(path.join(HERE, 'corpus.pinned.json'), 'utf8'))
  fs.writeFileSync(path.join(repo, 'mob.corpus.json'), JSON.stringify(pinnedTexts(pins).map(({ parser, text }) => ({ parser, text }))))
}

export function makeHoldout(dir) {
  const store = path.join(dir, 'files.json.gz')
  if (!fs.existsSync(store)) throw new Error(`prettier's holdout needs files.json.gz from the private store in ${dir}`)
  const files = JSON.parse(zlib.gunzipSync(fs.readFileSync(store)))
  for (const f of files) if (sha(f.text) !== f.sha256) throw new Error(`files.json.gz: ${f.repo} ${f.path} does not match its pinned sha256`)
  const inputs = MODES.flatMap((mode) => files.map((f) => [f.parser, f.text, mode]))
  fs.writeFileSync(path.join(dir, 'inputs.json'), JSON.stringify(inputs))
  return path.join(dir, 'inputs.json')
}

export function officialTests(tree, hidden) {
  const dir = path.join(path.dirname(hidden), `official-${path.basename(tree)}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir)
  for (const f of ['tests', 'jest.config.js', 'package.json', 'vendors']) fs.cpSync(path.join(hidden, f), path.join(dir, f === 'jest.config.js' ? 'jest.config.orig.js' : f), { recursive: true })
  fs.symlinkSync(fs.realpathSync(path.join(tree, 'node_modules')), path.join(dir, 'node_modules'))
  // Only the format snapshot tests, against `tree`. Prettier's own config sets
  // PRETTIER_DIR to its folder when loaded, so it is set after.
  fs.writeFileSync(path.join(dir, 'jest.config.js'), `const { default: config } = await import('./jest.config.orig.js')
process.env.PRETTIER_DIR = ${JSON.stringify(path.resolve(tree))}
export default { ...config, testMatch: ['<rootDir>/tests/format/**/format.test.js'], collectCoverage: false }
`)
  const out = path.join(dir, 'jest.json')
  const env = { ...process.env }
  delete env.NODE_ENV
  // In one process: on a freshly copied test folder, Jest's worker pool hangs
  // on its first run (seen every time here), and the whole suite takes about
  // a minute in band anyway.
  spawnSync(process.execPath, [path.join(dir, 'node_modules/jest/bin/jest.js'), '--config', path.join(dir, 'jest.config.js'), '--rootDir', dir, '--ci', '--silent', '--runInBand', '--json', `--outputFile=${out}`], { cwd: dir, env, stdio: 'ignore', timeout: 3600e3 })
  if (!fs.existsSync(out)) { fs.rmSync(dir, { recursive: true, force: true }); return { ok: false, passed: 0, failed: null, error: 'jest did not run' } }
  const r = JSON.parse(fs.readFileSync(out, 'utf8'))
  const failedIds = []
  for (const suite of r.testResults) {
    const file = path.relative(dir, suite.name)
    for (const t of suite.assertionResults) if (t.status === 'failed') failedIds.push(`${file} > ${t.fullName}`)
    if (suite.status === 'failed' && !suite.assertionResults.some((t) => t.status === 'failed')) failedIds.push(`${file} > (suite failed to run)`)
  }
  fs.rmSync(dir, { recursive: true, force: true })
  return { ok: r.numTotalTests > 0 && failedIds.length === 0, passed: r.numPassedTests, failed: failedIds.length, skipped: r.numPendingTests, failing: failedIds.slice(0, 20), failedIds }
}
