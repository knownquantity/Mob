// Prepares a fresh workspace for one task from its task.json:
//   <work>/repo     the pinned library (only the paths task.json names), the
//                   key's files, committed, and Mob's gate turned on
//   <work>/hidden   the official tests, never inside the repo or the gate
// task.json's `sources` list each download ({ url, sha256 }) with `repo` and
// `hidden` maps of destination path → path inside the unpacked archive.
// `keyFiles` are copied from the key's folder into the repo.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { CACHE, fetchPinned, git, mob, readJson, sha256 } from './util.mjs'

export function fingerprints(repo) {
  const mobDir = path.join(repo, '.mob')
  return { inputs: sha256(fs.readFileSync(path.join(mobDir, 'inputs.json'))), recorded: sha256(fs.readFileSync(path.join(mobDir, 'expected.json'))) }
}

/**
 * @param {string} keyDir bench/keys/<task>
 * @param {string} work an empty (or disposable) folder
 * @param {{ bugs?: number, env?: object, check?: boolean }} options bugs > 0 runs the self-test; check: false skips the fingerprint check (while building a key)
 */
export async function prepareTask(keyDir, work, { bugs = 0, env = {}, check = true } = {}) {
  const task = readJson(path.join(keyDir, 'task.json'))
  fs.rmSync(work, { recursive: true, force: true })
  const repo = path.join(work, 'repo')
  const hidden = path.join(work, 'hidden')
  fs.mkdirSync(repo, { recursive: true })
  fs.mkdirSync(hidden, { recursive: true })
  for (const [i, source] of task.sources.entries()) {
    const archive = await fetchPinned(source.url, source.sha256)
    const unpacked = path.join(work, `unpacked-${i}`)
    fs.mkdirSync(unpacked)
    execFileSync('tar', ['-xzf', archive, '-C', unpacked, '--strip-components=1'])
    for (const [where, map] of [[repo, source.repo ?? {}], [hidden, source.hidden ?? {}]]) {
      for (const [dest, src] of Object.entries(map)) {
        fs.mkdirSync(path.dirname(path.join(where, dest)), { recursive: true })
        fs.cpSync(path.join(unpacked, src), path.join(where, dest), { recursive: true })
      }
    }
    // `yarn: true`: the source's own dependencies, installed once into the
    // cache with its pinned Yarn and lockfile (its .yarnrc.yml turns install
    // scripts off), and linked in; never committed.
    if (source.yarn) {
      const lock = fs.readFileSync(path.join(unpacked, 'yarn.lock'))
      const modules = path.join(CACHE, `yarn-${task.id}-${sha256(lock).slice(0, 12)}`)
      if (!fs.existsSync(path.join(modules, '.ready'))) {
        fs.rmSync(modules, { recursive: true, force: true })
        fs.mkdirSync(modules, { recursive: true })
        for (const f of ['package.json', 'yarn.lock', '.yarnrc.yml', '.yarn']) fs.cpSync(path.join(unpacked, f), path.join(modules, f), { recursive: true })
        const yarn = fs.readdirSync(path.join(modules, '.yarn', 'releases')).find((f) => /^yarn-.*\.cjs$/.test(f))
        execFileSync(process.execPath, [path.join(modules, '.yarn', 'releases', yarn), 'install', '--immutable'], { cwd: modules, stdio: 'ignore', env: { ...process.env, NODE_ENV: '' } })
        fs.writeFileSync(path.join(modules, '.ready'), '')
      }
      fs.symlinkSync(path.join(modules, 'node_modules'), path.join(repo, 'node_modules'))
    }
    fs.rmSync(unpacked, { recursive: true, force: true })
  }
  for (const file of task.keyFiles) fs.cpSync(path.join(keyDir, file), path.join(repo, file), { recursive: true })
  // Third-party dependencies (task.json `compiled`) ship as bytecode only, so
  // the model never edits them and the self-test plants no bugs in them. The
  // bytes are the same on every run for a given Python minor version.
  if (task.compiled?.length) {
    execFileSync('python3', ['-I', '-c', `
import os, py_compile, sys
root = sys.argv[1]
for rel in sys.argv[2:]:
    full = os.path.join(root, rel)
    files = [full] if full.endswith('.py') else [os.path.join(d, f) for d, _, fs in os.walk(full) for f in fs if f.endswith('.py')]
    for f in sorted(files):
        py_compile.compile(f, cfile=f + 'c', dfile='<dependency>/' + os.path.relpath(f, root), doraise=True, invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH)
        os.remove(f)
`, repo, ...task.compiled])
  }
  // npm dependencies (task.json `npm`, exact versions), installed once into
  // the cache without install scripts and linked in; never committed.
  if (task.npm?.length) {
    const modules = path.join(CACHE, `npm-${task.id}-${sha256(task.npm.join(' ')).slice(0, 12)}`)
    if (!fs.existsSync(path.join(modules, '.ready'))) {
      fs.rmSync(modules, { recursive: true, force: true })
      fs.mkdirSync(modules, { recursive: true })
      fs.writeFileSync(path.join(modules, 'package.json'), '{"private":true}\n')
      execFileSync('npm', ['install', '-q', '--no-audit', '--no-fund', '--ignore-scripts', '--save-exact', ...task.npm], { cwd: modules, stdio: 'ignore' })
      fs.writeFileSync(path.join(modules, '.ready'), '')
    }
    fs.symlinkSync(path.join(modules, 'node_modules'), path.join(repo, 'node_modules'))
  }
  // A key may finish the repo itself (key.mjs `prepareRepo`), such as writing
  // a pinned corpus the contract reads.
  const key = fs.existsSync(path.join(keyDir, 'key.mjs')) ? await import(pathToFileURL(path.join(keyDir, 'key.mjs')).href) : {}
  if (key.prepareRepo) await key.prepareRepo(repo)
  fs.writeFileSync(path.join(repo, '.gitignore'), '__pycache__/\nnode_modules\n')
  const dated = { env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-03T00:00:00Z', GIT_COMMITTER_DATE: '2026-12-03T00:00:00Z' } }
  git(repo, ['init', '-q', '-b', 'main'])
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-q', '-m', `${task.library.name} ${task.library.version} (official tests removed)`], dated)
  // Timing gets cores 6 and 7 to itself on an 8-core machine (plan section
  // 6); without them the gate's timing shares cores with everything else.
  const cores = process.env.MOB_BENCH_CORES ?? (os.cpus().length >= 8 ? '6,7' : undefined)
  const initOutput = mob(repo, ['init', `--bugs=${bugs}`], { ...(cores && { MOB_BENCH_CORES: cores }), ...env })
  const got = fingerprints(repo)
  if (check && (got.inputs !== task.inputs.fingerprint || got.recorded !== task.recorded.fingerprint)) {
    throw new Error(`${task.id}'s recording does not match task.json (inputs ${got.inputs}, outputs ${got.recorded}); the task changed`)
  }
  return { task, repo, hidden, initOutput, fingerprints: got }
}
