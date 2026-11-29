// Sets up a fresh push-to-main run for another model, with the final settings
// and the same recorded outputs, hidden spec tests and real-world holdout as
// the first run, starting from the ORIGINAL commonmark.js. Prints the command
// that starts it as a supervised service. Never touches the first run's data.
// Usage: node experiments/commonmark/fresh.mjs --model=glm-5.3
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { ROOT } from './paths.mjs'

const model = process.argv.find((a) => a.startsWith('--model='))?.split('=')[1]
if (!model || !/^[\w.-]+$/.test(model)) throw new Error('usage: node experiments/commonmark/fresh.mjs --model=<model id>')
const FROM = process.env.PUSHMAIN_FROM ?? path.join(ROOT, 'experiments/.work/commonmark')
const DIR = process.argv.find((a) => a.startsWith('--dir='))?.split('=')[1] ?? path.join(ROOT, `experiments/.work/commonmark-${model}`)
if (fs.existsSync(path.join(DIR, 'data/state.json'))) throw new Error(`${DIR} already has a run; delete it or pass --dir=`)
fs.mkdirSync(path.join(DIR, 'data'), { recursive: true })
const copy = (rel, to = rel) => fs.cpSync(path.join(FROM, rel), path.join(DIR, to), { recursive: true })
for (const rel of ['original', 'node_modules', 'package.json', 'hidden', 'data/corpus.json', 'data/expected.json', 'holdout/holdout.json', 'holdout/sources.json']) copy(rel)
// Target: a fresh private repo holding only the original lib, one commit.
const target = path.join(DIR, 'target')
fs.rmSync(target, { recursive: true, force: true })
fs.cpSync(path.join(FROM, 'original'), target, { recursive: true })
const git = (...a) => execFileSync('git', ['-C', target, '-c', 'user.name=pushmain', '-c', 'user.email=pushmain@local', ...a], { encoding: 'utf8' })
git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'Original commonmark.js 0.31.2 lib')
fs.writeFileSync(path.join(DIR, 'data/thinking.json'), JSON.stringify({ effort: null }) + '\n')
const name = `pushmain-${model}`
console.log(`ready: ${DIR}\nstart with:\namp orb service start ${name.replace(/[^\w-]/g, '-')} --cwd ${ROOT} --command 'PUSHMAIN_DIR=${DIR} PUSHMAIN_RESULTS_NAME=${model} MOB_MODEL_BASE_URL=https://opencode.ai/inference/go/openai/v1 MOB_MODEL_API_KEY="$MOB_API_KEY" MOB_MODEL_NAME=${model} exec taskset -c 0-5 node experiments/commonmark/run.mjs >> /tmp/${name}.log 2>&1'`)
