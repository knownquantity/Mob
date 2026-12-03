// A scripted "model" for testing the runner without spending money. Each call
// takes the next entry of the script:
//   { reply: '…', ms, cost }    answers after ms milliseconds, costing cost dollars (default 0)
//   { reply: '…', ms, waitMs }  as if the provider first waited out an error
//                               for waitMs (reported, not charged to the clock)
//   { hang: true }              never answers (the runner's call timeout cuts it off)
//   { error: '…' }              fails, as a provider would after its retries
// Past the end of the script, the last entry repeats. The script position is
// kept in a file, so a killed and resumed run continues where it stopped.
import fs from 'node:fs'

export function makeFakeProvider(script, { positionFile = null } = {}) {
  let position = positionFile && fs.existsSync(positionFile) ? Number(fs.readFileSync(positionFile, 'utf8')) : 0
  const chat = async (messages, options = {}) => {
    const entry = script[Math.min(position, script.length - 1)]
    position += 1
    if (positionFile) fs.writeFileSync(positionFile, String(position))
    if (entry.hang) return new Promise(() => {})
    if (entry.waitMs) { options.onWait?.(entry.waitMs); await sleep(entry.waitMs) }
    await sleep(entry.ms ?? 0)
    if (entry.error) throw new Error(entry.error)
    return { text: entry.reply, usage: { prompt_tokens: Math.round(JSON.stringify(messages).length / 4), completion_tokens: Math.round(entry.reply.length / 4), cost: entry.cost ?? 0 }, model: 'fake' }
  }
  return { mode: 'fake', model: 'fake', chat, position: () => position }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
