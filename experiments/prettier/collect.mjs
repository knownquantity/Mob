// Collects real source files for Prettier to format, from popular GitHub
// repositories, into two disjoint sets drawn from different repositories:
//   corpus:  recorded and shown to the swarm's gate (outputs must stay identical)
//   holdout: never shown to the swarm; used only in the final report
// Everything downloaded is untrusted data: each repository's tarball is pinned
// to a commit, extracted into its own new directory, and its files are only
// read as strings, never executed. Writes <WORK>/<set>/files.json
// ([{ source, path, parser, text }]) and <WORK>/<set>/sources.json.
// Usage: taskset -c 0-4 node experiments/prettier/collect.mjs --set=corpus|holdout
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { WORK } from './paths.mjs'

function makeRng(seed) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { int: (n) => Math.floor(next() * n) }
}

const set = process.argv.find((a) => a.startsWith('--set='))?.split('=')[1]
if (!['corpus', 'holdout'].includes(set)) throw new Error('usage: collect.mjs --set=corpus|holdout')

// Extension -> Prettier parser (the parser Prettier itself infers for it).
export const PARSERS = {
  js: 'babel', mjs: 'babel', cjs: 'babel', jsx: 'babel',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  css: 'css', scss: 'scss', less: 'less',
  json: 'json', md: 'markdown', mdx: 'mdx', yml: 'yaml', yaml: 'yaml',
  graphql: 'graphql', gql: 'graphql', html: 'html', htm: 'html', vue: 'vue', hbs: 'glimmer', handlebars: 'glimmer'
}
// Per repository: which files to take and how many of each parser at most.
// The two sets share no repository.
const REPOS = {
  corpus: [
    ['facebook/react', /^packages\/[^/]+\/src\//, { babel: 450, json: 40, markdown: 20 }],
    ['eslint/eslint', /^(lib|docs\/src)\//, { babel: 250, markdown: 120, json: 20, yaml: 10 }],
    ['expressjs/express', /^(lib|examples)\//, { babel: 60 }],
    ['jquery/jquery', /^src\//, { babel: 80 }],
    ['vitejs/vite', /^(packages\/vite\/src|docs)\//, { typescript: 250, markdown: 60, css: 10, vue: 10 }],
    ['date-fns/date-fns', /^src\/[^/]+\/index\.ts$|^src\/locale\/[^/]+\/_lib\//, { typescript: 150 }],
    ['vuejs/core', /^packages\/[^/]+\/src\//, { typescript: 250 }],
    ['colinhacks/zod', /^packages\/zod\/src\/v4\/(core|classic)\/[^/]+$/, { typescript: 40 }],
    ['twbs/bootstrap', /^(scss|js\/src|site\/src\/content\/docs)\//, { scss: 90, babel: 40, markdown: 60, mdx: 60 }],
    ['animate-css/animate.css', /^source\//, { css: 100 }],
    ['Semantic-Org/Semantic-UI', /^src\/definitions\//, { less: 60 }],
    ['jgthms/bulma', /^sass\//, { scss: 70 }],
    ['actions/starter-workflows', /^(ci|deployments|automation|code-scanning)\//, { yaml: 200, json: 60 }],
    ['kubernetes/examples', /./, { yaml: 200, markdown: 40 }],
    ['mdn/learning-area', /./, { html: 120, css: 60, babel: 40 }],
    ['element-plus/element-plus', /^(packages\/components|docs\/examples)\//, { vue: 150, typescript: 60, scss: 30 }],
    ['TryGhost/Casper', /./, { glimmer: 40, css: 10 }],
    ['apollographql/apollo-client', /\.graphql$|^docs\/source\//, { graphql: 40, mdx: 40 }]
  ],
  holdout: [
    ['axios/axios', /^(lib|examples)\//, { babel: 80, typescript: 10, markdown: 10 }],
    ['nestjs/nest', /^packages\/(core|common|microservices)\//, { typescript: 250 }],
    ['sveltejs/kit', /^(packages\/kit\/src|documentation)\//, { babel: 80, markdown: 60, typescript: 40 }],
    ['necolas/normalize.css', /./, { css: 5 }],
    ['picocss/pico', /^scss\//, { scss: 50 }],
    ['PanJiaChen/vue-element-admin', /^src\//, { vue: 80, babel: 40, scss: 15 }],
    ['mdn/dom-examples', /./, { html: 60, css: 30, babel: 50 }],
    ['prometheus-community/helm-charts', /^charts\/[^/]+\/(values\.yaml|Chart\.yaml|README\.md)$/, { yaml: 150, markdown: 40 }],
    ['rust-lang/book', /^src\/.*\.md$/, { markdown: 60 }],
    ['TryGhost/Source', /./, { glimmer: 20 }],
    ['ant-design/ant-design', /^components\/[^/]+\/(index\.tsx|demo\/[^/]+\.tsx|style\/index\.ts)$/, { typescript: 150, json: 20 }]
  ]
}
const SKIP = /(^|\/)(node_modules|vendor|vendors|dist|build|coverage|__snapshots__|\.git)\//
const OUT = path.join(WORK, set)
fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isSymbolicLink() ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : e.isFile() ? [path.join(d, e.name)] : []))
const files = []
const seen = new Set()
const pins = {}
for (const [repo, keep, caps] of REPOS[set]) {
  const sha = execFileSync('gh', ['api', `repos/${repo}/commits/HEAD`, '--jq', '.sha'], { encoding: 'utf8' }).trim()
  pins[repo] = sha
  const dir = path.join(OUT, 'download', repo.replace('/', '__'))
  fs.mkdirSync(dir, { recursive: true })
  const tar = path.join(dir, 'src.tar.gz')
  execFileSync('gh', ['api', `repos/${repo}/tarball/${sha}`], { stdio: ['ignore', fs.openSync(tar, 'w'), 'inherit'], maxBuffer: 1 << 30 })
  const tree = path.join(dir, 'tree')
  fs.mkdirSync(tree)
  execFileSync('tar', ['-xzf', tar, '-C', tree, '--strip-components=1', '--no-same-owner', '--no-same-permissions'])
  fs.rmSync(tar)
  const byParser = {}
  for (const file of walk(tree).map((f) => path.relative(tree, f)).sort()) {
    const parser = PARSERS[path.extname(file).slice(1).toLowerCase()]
    if (!parser || !(parser in caps) || !keep.test(file) || SKIP.test(file) || /\.min\.|\.d\.ts$|-lock\.|lock\.json$/.test(file)) continue
    const text = fs.readFileSync(path.join(tree, file), 'utf8')
    // Real hand-written files only: no empty, huge, minified or binary-ish files.
    if (text.trim().length < 40 || text.length > 60000 || text.includes('\u0000') || text.split('\n').some((l) => l.length > 800) || seen.has(text)) continue
    seen.add(text)
    // React's .js files are Flow-typed, which Prettier formats with its flow parser.
    ;(byParser[parser] ??= []).push({ source: repo, path: file, parser: repo === 'facebook/react' && parser === 'babel' ? 'flow' : parser, text })
  }
  // A seeded sample up to each cap, then kept in path order.
  const rng = makeRng(repo.length * 7919 + set.length)
  const counts = {}
  for (const [parser, list] of Object.entries(byParser)) {
    const picked = []
    const pool = [...list]
    while (pool.length && picked.length < caps[parser]) picked.push(pool.splice(rng.int(pool.length), 1)[0])
    picked.sort((a, b) => (a.path < b.path ? -1 : 1))
    files.push(...picked)
    counts[parser] = picked.length
  }
  console.log(`${repo}@${sha.slice(0, 10)}: ${JSON.stringify(counts)}`)
  fs.rmSync(tree, { recursive: true, force: true })
}
fs.writeFileSync(path.join(OUT, 'files.json'), JSON.stringify(files))
const tally = (key) => { const t = {}; for (const f of files) t[f[key]] = (t[f[key]] ?? 0) + 1; return t }
const bytesBy = {}
for (const f of files) bytesBy[f.parser] = (bytesBy[f.parser] ?? 0) + f.text.length
fs.writeFileSync(path.join(OUT, 'sources.json'), JSON.stringify({ set, collectedAt: new Date().toISOString(), files: files.length, characters: files.reduce((a, f) => a + f.text.length, 0), byParser: tally('parser'), charactersByParser: bytesBy, bySource: tally('source'), pins, list: files.map((f) => `${f.source} ${f.path}`) }, null, 1))
console.log(JSON.stringify({ set, files: files.length, characters: files.reduce((a, f) => a + f.text.length, 0), byParser: tally('parser') }))
