// The hidden parts of the pygments task.
//   makeHoldout: the contract's generator with 3 secret seeds, plus every
//                example file and snippet in Pygments' own tests for the
//                task's languages (as tokens and as HTML). Kept outside the repo.
//   officialTests: Pygments' own test suite (pytest), run on the full 2.21.0
//                package with the task's files laid over it, since the task
//                ships only the modules its languages load.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { generate } from './mob.config.mjs'
import { runPytest } from '../../runner/pytest.mjs'
import { fetchPinned, readJson } from '../../runner/util.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const clean = (s) => s.toWellFormed().replace(/[\u2028\u2029]/g, ' ')
// Lexer aliases whose example folders in tests/ use the same name.
const LANGS = ['python', 'javascript', 'typescript', 'coffeescript', 'c', 'cpp', 'java', 'kotlin', 'scala', 'groovy', 'go', 'rust', 'ruby', 'php', 'html', 'xml', 'css', 'scss', 'less', 'json', 'yaml', 'toml', 'bash', 'console', 'powershell', 'batch', 'sql', 'postgresql', 'mysql', 'ini', 'docker', 'nginx', 'diff', 'perl']

export function makeHoldout(dir, hidden) {
  fs.mkdirSync(dir, { recursive: true })
  const seedsFile = path.join(dir, 'seeds.json')
  if (!fs.existsSync(seedsFile)) fs.writeFileSync(seedsFile, JSON.stringify(Array.from({ length: 3 }, () => crypto.randomInt(1, 2 ** 31))))
  const seen = new Set()
  const inputs = []
  const add = (input) => { const k = JSON.stringify(input); if (!seen.has(k)) { seen.add(k); inputs.push(input) } }
  for (const lang of LANGS) {
    for (const kind of ['examplefiles', 'snippets']) {
      const folder = path.join(hidden, 'tests', kind, lang)
      if (!fs.existsSync(folder)) continue
      for (const file of fs.readdirSync(folder).filter((f) => !f.endsWith('.output')).sort()) {
        let text = fs.readFileSync(path.join(folder, file), 'utf8')
        if (kind === 'snippets') text = text.split('\n---input---\n')[1]?.split('\n---tokens---\n')[0] ?? ''
        // Keep one example file under 200 KB so judging stays quick.
        text = clean(text).slice(0, 200000)
        add(['tokens', lang, text, null])
        add(['html', lang, text, { formatter: { linenos: 'table' } }])
      }
    }
  }
  for (const seed of JSON.parse(fs.readFileSync(seedsFile, 'utf8'))) for (const input of generate(seed)) add(input)
  fs.writeFileSync(path.join(dir, 'inputs.json'), JSON.stringify(inputs))
  return path.join(dir, 'inputs.json')
}

export async function officialTests(tree, hidden) {
  const source = readJson(path.join(HERE, 'task.json')).sources[0]
  const dir = path.join(path.dirname(hidden), `official-${path.basename(tree)}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir)
  execFileSync('tar', ['-xzf', await fetchPinned(source.url, source.sha256), '-C', dir, '--strip-components=1', '--exclude=*/doc'])
  fs.cpSync(path.join(tree, 'pygments'), path.join(dir, 'pygments'), { recursive: true })
  const result = runPytest(dir, ['tests', '-p', 'no:randomly'], { PYTHONPATH: dir })
  fs.rmSync(dir, { recursive: true, force: true })
  return result
}
