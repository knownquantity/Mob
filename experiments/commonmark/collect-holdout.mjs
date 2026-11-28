// Collects the real-world holdout set for the final report: Markdown the swarm
// never saw. README files of the most-starred GitHub repositories (via the
// authenticated gh CLI) plus the Markdown pages of three documentation repos.
// Everything is untrusted data: it is downloaded into its own new directory
// outside data/ (which gate jobs can read), stored only as strings, and never
// executed. Writes <WORK>/holdout/holdout.json: [{ source, path, text }].
// Usage: taskset -c 0-4 node experiments/commonmark/collect-holdout.mjs [--readmes=2500]
import fs from 'node:fs'
import path from 'node:path'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { WORK } from './paths.mjs'

const run = promisify(execFile)
const OUT = path.join(WORK, 'holdout')
const want = Number(process.argv.find((a) => a.startsWith('--readmes='))?.split('=')[1] ?? 2500)
fs.mkdirSync(OUT, { recursive: true })
const docs = []
const seen = new Set()
const add = (source, file, text) => {
  if (typeof text !== 'string' || !text.trim() || text.length > 400000 || seen.has(text)) return
  seen.add(text)
  docs.push({ source, path: file, text })
}

// 1. READMEs of the most-starred repositories, one star band at a time (the
// search API returns at most 1,000 results per query).
const repos = []
const bands = ['>100000', '50000..100000', '30000..50000', '20000..30000', '15000..20000', '10000..15000', '8000..10000', '6000..8000']
for (const band of bands) {
  for (let page = 1; page <= 10 && repos.length < want * 1.25; page++) {
    const { stdout } = await run('gh', ['api', '-X', 'GET', 'search/repositories', '-f', `q=stars:${band}`, '-f', 'sort=stars', '-f', 'per_page=100', '-f', `page=${page}`, '--jq', '.items[].full_name'], { maxBuffer: 1 << 24 }).catch(() => ({ stdout: '' }))
    const names = stdout.split('\n').filter(Boolean)
    repos.push(...names.filter((n) => !repos.includes(n)))
    if (names.length < 100) break
  }
  console.log(`band ${band}: ${repos.length} repos so far`)
}
let fetched = 0
const queue = [...repos]
await Promise.all(Array.from({ length: 8 }, async () => {
  while (queue.length && fetched < want) {
    const repo = queue.shift()
    try {
      const { stdout } = await run('gh', ['api', `repos/${repo}/readme`, '--jq', '[.name, .content] | @json'], { maxBuffer: 1 << 26 })
      const [name, content] = JSON.parse(stdout)
      if (/\.(md|markdown)$/i.test(name)) { const before = docs.length; add('github-readme', `${repo}/${name}`, Buffer.from(content, 'base64').toString('utf8')); if (docs.length > before) fetched += 1 }
    } catch {}
  }
}))
console.log(`readmes: ${fetched}`)

// 2. Documentation pages: tarballs extracted into their own empty directories.
const DOC_REPOS = [['rust-lang/book', /^src\/.*\.md$/], ['vuejs/docs', /^src\/.*\.md$/], ['tldr-pages/tldr', /^pages\/(common|linux|osx)\/.*\.md$/]]
for (const [repo, keep] of DOC_REPOS) {
  const dir = path.join(OUT, 'docs-' + repo.replace('/', '__'))
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const tar = path.join(dir, 'src.tar.gz')
  execFileSync('gh', ['api', `repos/${repo}/tarball`, '-H', 'Accept: application/vnd.github+json'], { stdio: ['ignore', fs.openSync(tar, 'w'), 'inherit'], maxBuffer: 1 << 30 })
  const tree = path.join(dir, 'tree')
  fs.mkdirSync(tree)
  execFileSync('tar', ['-xzf', tar, '-C', tree, '--strip-components=1', '--no-same-owner', '--no-same-permissions'])
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isSymbolicLink() ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))
  let n = 0
  for (const file of walk(tree)) {
    const rel = path.relative(tree, file)
    if (keep.test(rel)) { const before = docs.length; add(`docs:${repo}`, rel, fs.readFileSync(file, 'utf8')); n += docs.length - before }
  }
  console.log(`${repo}: ${n} pages`)
}

fs.writeFileSync(path.join(OUT, 'holdout.json'), JSON.stringify(docs))
const bySource = {}
for (const d of docs) bySource[d.source] = (bySource[d.source] ?? 0) + 1
fs.writeFileSync(path.join(OUT, 'sources.json'), JSON.stringify({ collectedAt: new Date().toISOString(), documents: docs.length, characters: docs.reduce((a, d) => a + d.text.length, 0), bySource, files: docs.map((d) => `${d.source} ${d.path}`) }, null, 1))
console.log(JSON.stringify({ documents: docs.length, bySource }))
