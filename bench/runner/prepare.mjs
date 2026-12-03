// Prepares a fresh workspace for one task from its task.json:
//   <work>/repo     the pinned library (only the paths task.json names), the
//                   key's files, committed, and Mob's gate turned on
//   <work>/hidden   the official tests, never inside the repo or the gate
// task.json's `sources` list each download ({ url, sha256 }) with `repo` and
// `hidden` maps of destination path → path inside the unpacked archive.
// `keyFiles` are copied from the key's folder into the repo.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fetchPinned, git, mob, readJson, sha256 } from './util.mjs'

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
    fs.rmSync(unpacked, { recursive: true, force: true })
  }
  for (const file of task.keyFiles) fs.cpSync(path.join(keyDir, file), path.join(repo, file), { recursive: true })
  fs.writeFileSync(path.join(repo, '.gitignore'), '__pycache__/\n*.pyc\nnode_modules/\n')
  const dated = { env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-03T00:00:00Z', GIT_COMMITTER_DATE: '2026-12-03T00:00:00Z' } }
  git(repo, ['init', '-q', '-b', 'main'])
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-q', '-m', `${task.library.name} ${task.library.version} (official tests removed)`], dated)
  const initOutput = mob(repo, ['init', `--bugs=${bugs}`], env)
  const got = fingerprints(repo)
  if (check && (got.inputs !== task.inputs.fingerprint || got.recorded !== task.recorded.fingerprint)) {
    throw new Error(`${task.id}'s recording does not match task.json (inputs ${got.inputs}, outputs ${got.recorded}); the task changed`)
  }
  return { task, repo, hidden, initOutput, fingerprints: got }
}
