// The module the Mob-on-Mob gate loads: it serves the results build.mjs
// recorded for this tree's CLI, one scenario at a time.
import fs from 'node:fs'

let results = null
export function result(name) {
  results ??= JSON.parse(fs.readFileSync(new URL('../.mob-out/results.json', import.meta.url), 'utf8'))
  if (!(name in results)) throw new Error(`no result for scenario ${JSON.stringify(name)}`)
  return results[name]
}
