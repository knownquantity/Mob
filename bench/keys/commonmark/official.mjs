// commonmark.js's official tests (test/spec.txt, smart_punct.txt,
// regression.txt), run the way its test/test.js does: each example's
// Markdown through Parser and HtmlRenderer, compared with the expected HTML
// (smart punctuation on for smart_punct.txt). test.js itself needs the rollup
// build, so this runs the same examples directly on lib/.
// Usage: node official.mjs <tree> <test dir>   prints { passed: [...], failed: [...] }
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const [tree, dir] = process.argv.slice(2)
const cm = await import(pathToFileURL(path.join(tree, 'lib', 'index.js')).href)
const FENCE = '`'.repeat(32)
const passed = []
const failed = []
for (const [file, smart] of [['spec.txt', false], ['smart_punct.txt', true], ['regression.txt', false]]) {
  const text = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n?/g, '\n')
  const re = new RegExp(`^${FENCE} example\\n([\\s\\S]*?)^\\.\\n([\\s\\S]*?)^${FENCE}$`, 'gm')
  let n = 0
  for (const m of text.matchAll(re)) {
    n += 1
    const markdown = m[1].replace(/→/g, '\t')
    const expected = m[2].replace(/→/g, '\t')
    let got
    try { got = new cm.HtmlRenderer().render(new cm.Parser({ smart }).parse(markdown)) } catch (error) { got = `THROWS ${error.message}` }
    ;(got === expected ? passed : failed).push(`${file}::${n}`)
  }
}
console.log(JSON.stringify({ passed, failed }))
