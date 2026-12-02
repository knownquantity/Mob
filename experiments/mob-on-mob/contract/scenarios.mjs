// The Mob-on-Mob scenarios: each one runs the candidate Mob CLI in a fresh
// temp folder and records what it prints. build.mjs runs them; the gate
// compares the recorded results byte for byte.
//
// A scenario starts from an empty folder, plus one fixture from fixtures.tar
// when it names one:
//   tiny       a small JS project with a committed Mob contract (goal 'same')
//   tiny-gate  the same project after `mob init --bugs=0`, with one landed
//              (docs-only) push and one refused push in its log
//   py         a small Python project with a committed contract
//   slow       a small JS project with goal 'faster' and a cost knob (WORK)
// Steps run in order, in `cwd` (default: the fixture's folder, else the temp
// folder). Only `mob`, `push` and `show` steps are recorded.
//   { mob: [...args] }            run the candidate CLI
//   { push: true }                git push mob HEAD:main (runs the gate's hooks)
//   { git: [...args] }            git, must succeed, not recorded
//   { write: file, text }         write a file
//   { edit: file, from, to }      replace text in a file (must be found)
//   { show: file }                record a file's contents
const commit = (message) => [{ git: ['add', '-A'] }, { git: ['commit', '-qm', message] }]
const clone = (name) => ({ git: ['clone', '-q', '-o', 'mob', 'tiny-gate/.mob/gate.git', name], cwd: '.' })
const cfg = (body) => `export default {\n${body.includes('goal:') ? '' : "  goal: 'same',\n"}${body}\n}\n`
const tinyRun = "  run(lib, [fn, ...args]) { return lib[fn](...args) }"
const tinyInputs = "  inputs() { return [['clamp', 1, 0, 3], ['clamp', 5, 0, 3]] },"
const refactor = { edit: 'index.js', from: 'return n < lo ? lo : n > hi ? hi : n', to: 'return Math.min(Math.max(n, lo), hi)' }
const wrong = { edit: 'index.js', from: "join(sep)", to: "join(sep + sep)" }

export const SCENARIOS = [
  // Help and unknown commands.
  { name: 'help: no arguments', steps: [{ mob: [] }] },
  { name: 'help: help', steps: [{ mob: ['help'] }] },
  { name: 'help: --help', steps: [{ mob: ['--help'] }] },
  { name: 'help: -h', steps: [{ mob: ['-h'] }] },
  { name: 'help: --version', steps: [{ mob: ['--version'] }] },
  { name: 'help: unknown command', steps: [{ mob: ['frobnicate'] }] },

  // Outside a repo, and in a repo without Mob.
  { name: 'no repo: status', steps: [{ mob: ['status'] }] },
  { name: 'no repo: check', steps: [{ mob: ['check'] }] },
  { name: 'no repo: init', steps: [{ mob: ['init'] }] },
  { name: 'not set up: status', fixture: 'tiny', steps: [{ mob: ['status'] }] },
  { name: 'not set up: status --json', fixture: 'tiny', steps: [{ mob: ['status', '--json'] }] },
  { name: 'not set up: check', fixture: 'tiny', steps: [{ mob: ['check', 'HEAD'] }] },

  // First init: the template and the AGENTS.md section.
  { name: 'init: writes the template', fixture: 'tiny', steps: [{ git: ['rm', '-q', 'mob.config.mjs'] }, { git: ['commit', '-qm', 'no contract'] }, { mob: ['init'] }, { show: 'mob.config.mjs' }, { show: 'AGENTS.md' }] },
  { name: 'init: appends to an existing AGENTS.md', fixture: 'tiny', steps: [{ git: ['rm', '-q', 'mob.config.mjs'] }, { write: 'AGENTS.md', text: '# Notes\n\nBe kind.\n' }, ...commit('notes'), { mob: ['init'] }, { show: 'AGENTS.md' }] },
  { name: 'init: unfilled template, every input throws', fixture: 'tiny', steps: [{ git: ['rm', '-q', 'mob.config.mjs'] }, ...commit('no contract'), { mob: ['init'] }, { git: ['add', '-A'] }, { git: ['commit', '-qm', 'template'] }, { mob: ['init', '--bugs=0'] }] },

  // Init refusing bad setups.
  { name: 'init: no commits yet', steps: [{ git: ['init', '-q', '-b', 'main', 'e'] }, { write: 'e/mob.config.mjs', text: 'export default {}\n' }, { mob: ['init'], cwd: 'e' }] },
  { name: 'init: wrong branch', fixture: 'tiny', steps: [{ git: ['checkout', '-qb', 'work'] }, { mob: ['init'] }] },
  { name: 'init: uncommitted contract', fixture: 'tiny', steps: [{ edit: 'mob.config.mjs', from: "goal: 'same',", to: "goal: 'same', // edited" }, { mob: ['init'] }] },
  { name: 'init: bad goal', fixture: 'tiny', steps: [{ write: 'mob.config.mjs', text: cfg(`  entry: 'index.js',\n  goal: 'quick',\n${tinyInputs}\n${tinyRun}`) }, ...commit('bad goal'), { mob: ['init'] }] },
  { name: 'init: bad language', fixture: 'tiny', steps: [{ write: 'mob.config.mjs', text: cfg(`  language: 'ruby',\n  entry: 'index.js',\n${tinyInputs}\n${tinyRun}`) }, ...commit('bad language'), { mob: ['init'] }] },
  { name: 'init: missing run', fixture: 'tiny', steps: [{ write: 'mob.config.mjs', text: cfg(`  entry: 'index.js',\n${tinyInputs}`) }, ...commit('no run'), { mob: ['init'] }] },
  { name: 'init: empty inputs', fixture: 'tiny', steps: [{ write: 'mob.config.mjs', text: cfg(`  entry: 'index.js',\n  inputs() { return [] },\n${tinyRun}`) }, ...commit('no inputs'), { mob: ['init'] }] },
  { name: 'init: a NaN input is recorded as null', fixture: 'tiny', steps: [{ write: 'mob.config.mjs', text: cfg(`  entry: 'index.js',\n  inputs() { return [['clamp', NaN, 0, 3]] },\n${tinyRun}`) }, ...commit('NaN'), { mob: ['init', '--bugs=0'] }] },
  { name: 'init: build without a command', fixture: 'tiny', steps: [{ write: 'mob.config.mjs', text: cfg(`  entry: 'index.js',\n  build: {},\n${tinyInputs}\n${tinyRun}`) }, ...commit('build'), { mob: ['init'] }] },
  { name: 'init: .gitignore hides the contract', fixture: 'tiny', steps: [{ write: '.gitignore', text: '/*\n!/.gitignore\n!/index.js\n' }, ...commit('ignore'), { mob: ['init'] }] },
  { name: 'init: outputs depend on input order', fixture: 'tiny', steps: [{ write: 'mob.config.mjs', text: `let calls = 0\n${cfg(`  entry: 'index.js',\n  goal: 'same',\n${tinyInputs}\n  run(lib, [fn, ...args]) { calls++; return calls + ':' + lib[fn](...args) }`)}` }, ...commit('stateful'), { mob: ['init', '--bugs=0'] }] },
  { name: 'init: gate already exists', fixture: 'tiny-gate', steps: [{ mob: ['init'] }] },

  // Successful inits.
  { name: 'init: records, then status', fixture: 'tiny', steps: [{ mob: ['init', '--bugs=0'] }, { mob: ['status'] }, { mob: ['status', '--json'] }, { show: 'AGENTS.md' }] },
  { name: 'init: on another branch with --branch', fixture: 'tiny', steps: [{ git: ['checkout', '-qb', 'work'] }, { mob: ['init', '--bugs=0', '--branch=work'] }, { mob: ['status'] }] },
  { name: 'init: --force over an existing gate', fixture: 'tiny-gate', steps: [{ mob: ['init', '--force', '--bugs=0'] }, { mob: ['status'] }] },
  { name: 'init: self-test', fixture: 'tiny', steps: [{ mob: ['init', '--hunt-ms=200'] }, { mob: ['status', '--json'] }] },
  { name: 'init: python', fixture: 'py', steps: [{ mob: ['init', '--bugs=0'] }, { edit: 'textkit.py', from: '    return n\n', to: '    return n + 0\n' }, ...commit('same'), { mob: ['check'] }, { edit: 'textkit.py', from: 'return lo\n', to: 'return lo - 1\n' }, ...commit('wrong'), { mob: ['check'] }] },

  // Goal 'faster': timing noise at init, a clear speed-up lands, a clear slow-down is refused.
  { name: 'faster: init, then status', fixture: 'slow', steps: [{ mob: ['init', '--bugs=0'] }, { mob: ['status'] }, { mob: ['status', '--json'] }] },
  { name: 'faster: a 10x speed-up lands', fixture: 'slow', steps: [{ mob: ['init', '--bugs=0'] }, { edit: 'index.js', from: 'const WORK = 20000', to: 'const WORK = 2000' }, ...commit('less work'), { mob: ['check'] }, { push: true }, { mob: ['status'] }, { mob: ['status', '--json'] }] },
  { name: 'faster: a 3x slow-down is refused; docs land untimed', fixture: 'slow', steps: [{ mob: ['init', '--bugs=0'] }, { edit: 'index.js', from: 'const WORK = 20000', to: 'const WORK = 60000' }, ...commit('more work'), { push: true }, { git: ['reset', '-q', '--hard', 'HEAD~1'] }, { edit: 'README.md', from: 'A tiny', to: 'A small' }, ...commit('docs'), { push: true }, { mob: ['status', '--json'] }] },

  // A prepared gate: status and check.
  { name: 'gate: status', fixture: 'tiny-gate', steps: [{ mob: ['status'] }] },
  { name: 'gate: status --json', fixture: 'tiny-gate', steps: [{ mob: ['status', '--json'] }] },
  { name: 'gate: check main itself', fixture: 'tiny-gate', steps: [{ mob: ['check'] }] },
  { name: 'gate: check a refactor', fixture: 'tiny-gate', steps: [refactor, ...commit('clamp with min/max'), { mob: ['check', 'HEAD'] }, { mob: ['status'] }] },
  { name: 'gate: check a wrong output', fixture: 'tiny-gate', steps: [wrong, ...commit('double separator'), { mob: ['check'] }] },
  { name: 'gate: check a protected file', fixture: 'tiny-gate', steps: [{ edit: 'mob.config.mjs', from: "goal: 'same',", to: "goal: 'same', // mine" }, ...commit('edit contract'), { mob: ['check'] }] },
  { name: 'gate: check code that does not load', fixture: 'tiny-gate', steps: [{ write: 'index.js', text: 'export function clamp( {\n' }, ...commit('broken'), { mob: ['check'] }] },
  { name: 'gate: check code that exits', fixture: 'tiny-gate', steps: [{ edit: 'index.js', from: '// A tiny', to: 'process.exit(3)\n// A tiny' }, ...commit('exit'), { mob: ['check'] }] },
  { name: 'gate: check from an agent clone', steps: [clone('a'), refactor, ...commit('refactor'), { mob: ['check'] }, wrong, ...commit('wrong'), { mob: ['check', 'HEAD'] }], fixture: 'tiny-gate', cwd: 'a' },
  { name: 'gate: check a commit not built on main', steps: [clone('a'), { git: ['reset', '-q', '--hard', 'HEAD~1'] }, { edit: 'README.md', from: 'A tiny', to: 'A small' }, ...commit('docs'), { mob: ['check'] }], fixture: 'tiny-gate', cwd: 'a' },
  { name: 'gate: status from an agent clone', steps: [clone('a'), { mob: ['status'] }], fixture: 'tiny-gate', cwd: 'a' },

  // Pushes through the gate's hooks.
  { name: 'push: a refactor lands', steps: [clone('a'), refactor, ...commit('clamp with min/max'), { push: true }, { mob: ['status'] }, { mob: ['status', '--json'] }], fixture: 'tiny-gate', cwd: 'a' },
  { name: 'push: a wrong output is refused', steps: [clone('a'), wrong, ...commit('double separator'), { push: true }, { mob: ['status', '--json'] }], fixture: 'tiny-gate', cwd: 'a' },
  { name: 'push: a protected file is refused', steps: [clone('a'), { write: 'mob.inputs.json', text: '[]\n' }, ...commit('inputs'), { push: true }], fixture: 'tiny-gate', cwd: 'a' },
  { name: 'push: docs only lands', steps: [clone('a'), { edit: 'README.md', from: 'A tiny', to: 'A very small' }, ...commit('docs'), { push: true }], fixture: 'tiny-gate', cwd: 'a' },
  { name: 'push: behind main, git rejects it', steps: [clone('a'), clone('b'), refactor, ...commit('refactor'), { push: true }, { edit: 'README.md', from: 'A tiny', to: 'A small', cwd: 'b' }, { git: ['add', '-A'], cwd: 'b' }, { git: ['commit', '-qm', 'docs'], cwd: 'b' }, { push: true, cwd: 'b' }, { mob: ['status'] }], fixture: 'tiny-gate', cwd: 'a' },
  { name: 'push: another branch is refused', steps: [clone('a'), { edit: 'README.md', from: 'A tiny', to: 'A small' }, ...commit('docs'), { push: 'HEAD:other' }], fixture: 'tiny-gate', cwd: 'a' }
]
