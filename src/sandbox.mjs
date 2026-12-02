// The operating-system sandbox every gate job runs in. Node's permission
// model and runner.py's audit hook stop accidents, but neither is a security
// boundary: code written to get around them can. The sandbox is the wall:
//   - no network (including local sockets such as Docker's),
//   - no writes outside the job's own output files,
//   - the home folder, /tmp and other users' files are hidden, except the
//     paths the job names (the code, the recording, its dependencies),
//   - no environment variables beyond a short safe list, so API keys in the
//     shell that runs Mob never reach the code.
// Linux uses bubblewrap (bwrap); macOS uses its built-in sandbox-exec.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const SAFE_ENV = ['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'MOB_PYTHON', 'SYSTEMROOT']
/**
 * The environment a sandboxed job gets: the safe variables that are set, HOME,
 * and `extra` on top.
 * @param {Record<string, string>} [extra]
 * @returns {Record<string, string>}
 */
export function sandboxEnv(extra = {}) {
  const safe = SAFE_ENV.filter((k) => process.env[k] != null).map((k) => [k, process.env[k]])
  return { ...Object.fromEntries(safe), HOME: os.homedir(), ...extra }
}

const real = (p) => { try { return fs.realpathSync(p) } catch { return null } }
const unique = (paths) => [...new Set(paths.filter(Boolean))]

/**
 * Why bubblewrap cannot start a sandbox here, or undefined if it can.
 * @param {string} fix What to do instead, appended to the reason.
 * @returns {string | undefined}
 */
function bwrapProblem(fix) {
  try { execFileSync('bwrap', ['--ro-bind', '/', '/', '--unshare-all', '--die-with-parent', 'true'], { stdio: 'pipe' }) } catch (error) {
    return error.code === 'ENOENT'
      ? `Mob runs agent code in a sandbox, which needs bubblewrap: sudo apt install bubblewrap (or dnf / pacman install bubblewrap). ${fix}`
      : `bubblewrap is installed but cannot start a sandbox here (${String(error.stderr || error.message).trim().split('\n')[0]}). On Ubuntu 24.04+, unprivileged user namespaces may need enabling. ${fix}`
  }
}

let checked = null
// Whether this machine can run the sandbox; null if yes, else what to do.
export function sandboxProblem() {
  if (checked !== null) return checked || null
  const fix = 'Install it, or set sandbox: false in mob.config.mjs to run agent code without it (only for code you trust).'
  try {
    if (process.platform === 'linux') {
      checked = bwrapProblem(fix)
    } else if (process.platform === 'darwin') {
      try { execFileSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true'], { stdio: 'pipe' }) } catch { checked = `Mob runs agent code in a sandbox, and /usr/bin/sandbox-exec did not work. ${fix}` }
    } else {
      checked = `Mob's sandbox supports Linux and macOS, not ${process.platform}. Run Mob in WSL or a Linux container, or set sandbox: false in mob.config.mjs (only for code you trust).`
    }
  } finally { checked ??= '' }
  return checked || null
}

// The full path of the python Mob starts (the sandbox may refuse to search
// PATH for it), and the folders its standard library and packages live in.
// Prints, one per line: the executable, its three prefixes, and the
// executable with links resolved.
const PYTHON_PATHS_SCRIPT = 'import sys,os;print(sys.executable);print(sys.prefix);print(sys.base_prefix);print(sys.exec_prefix);print(os.path.realpath(sys.executable))'
const pythons = new Map()
/**
 * @param {string} python The python command or path Mob starts.
 * @returns {{ exe: string, dirs: string[] }}
 */
export function pythonPaths(python) {
  if (!pythons.has(python)) {
    let found = []
    try {
      found = execFileSync(python, ['-I', '-c', PYTHON_PATHS_SCRIPT], { encoding: 'utf8' }).trim().split('\n')
    } catch {}
    const exe = found.at(-1)
    pythons.set(python, { exe: found[0] || python, dirs: unique([...found.slice(1, 4), exe && path.dirname(exe)]) })
  }
  return pythons.get(python)
}

/**
 * The bubblewrap command that runs `argv` with the hidden folders replaced by
 * empty ones, `shown` read-only and `writable` writable.
 * @param {string[]} argv
 * @param {string[]} shown
 * @param {string[]} writable
 * @returns {[string, string[]]}
 */
function bwrapCommand(argv, shown, writable) {
  const hide = unique([os.homedir(), '/home', '/root', '/tmp', '/var/tmp', '/run', '/var/run', '/mnt', '/media'].map(real)).filter((d) => d !== '/')
  const args = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc']
  for (const dir of hide) args.push('--tmpfs', dir)
  for (const p of shown) args.push('--ro-bind', p, p)
  for (const p of writable) args.push('--bind', p, p)
  args.push('--unshare-all', '--die-with-parent', '--new-session', '--', ...argv)
  return ['bwrap', args]
}

/**
 * The command that runs `argv` inside the sandbox, as [program, args].
 * @param {string[]} argv
 * @param {object} options
 * @param {string[]} options.reads Paths the job may read.
 * @param {string[]} [options.writes] Paths the job may write.
 * @param {string | null} [options.python] The Python the job starts, if any.
 * @param {string[]} [options.exec] More folders whose programs the job may run (macOS; Linux allows any it can see).
 * @returns {[string, string[]]}
 */
export function sandboxed(argv, { reads, writes = [], python = null, exec: extraExec = [] }) {
  const node = real(process.execPath)
  const shown = unique([...reads, node, path.dirname(path.dirname(node)), ...(python ? pythonPaths(python).dirs : [])].map(real))
  const writable = unique(writes.map(real)) // existing files and folders only
  if (process.platform === 'linux') return bwrapCommand(argv, shown, writable)
  // macOS: later rules win. Reading file contents in the home folder, temp
  // folders and other volumes is denied except for the shown paths; looking up
  // names (metadata) stays allowed so paths still resolve.
  const q = (p) => JSON.stringify(p)
  const subpaths = (paths) => paths.map((p) => `(subpath ${q(p)})`).join(' ')
  const hidden = unique([os.homedir(), '/Users', '/private/tmp', '/private/var/folders', '/Volumes'].map(real))
  // Python may exec itself again under another path (a framework build starts
  // Python.app inside its prefix), so its folders are allowed both as named
  // and with links resolved.
  const py = python && pythonPaths(python)
  const allowed = [node, ...(py ? [py.exe, ...py.dirs] : []), '/usr/bin/python3', '/Library/Developer/CommandLineTools', '/Applications/Xcode.app', ...extraExec]
  const exec = unique([...allowed, ...allowed.map(real)])
  const profile = [
    '(version 1)',
    '(allow default)',
    '(deny network*)',
    '(deny file-write*)',
    `(allow file-write* (literal "/dev/null") (regex #"^/dev/fd/")${writable.map((p) => ` (subpath ${q(p)})`).join('')})`,
    `(deny file-read-data ${subpaths(hidden)})`,
    `(allow file-read-data ${subpaths(shown)})`,
    '(deny process-exec*)',
    `(allow process-exec* ${subpaths(exec)})`
  ].join('\n')
  return ['/usr/bin/sandbox-exec', ['-p', profile, ...argv]]
}
