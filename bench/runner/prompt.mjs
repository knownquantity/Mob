// The fixed prompt (plan section 7). Every turn is a fresh prompt built from
// the same parts, so long runs do not favour bigger context windows:
// the task's goal and rules, the current speed and changes landed, a profile
// of current main, the allowed files with sizes, the full text of up to 3
// files (the ones the model opened, then the hottest; one size cap for all),
// and the last 10 attempts with the gate's verdicts.

const FILE_CHARS = 60000

export const SYSTEM = `You are making an open-source library faster. Your change is committed straight to main if it passes an automatic gate (Mob):
1. Every recorded output must stay byte-identical: thousands of recorded inputs, including invalid and strange ones, are run through your version and must give exactly the same output as the original, including error messages.
2. It must be measurably faster than the current main.

Make ONE focused change per reply. Correctness first: an output difference is refused. No new dependencies or imports of packages, no I/O, no caching across calls, no timers, no global state that carries over from one input to the next. Only the allowed files can be changed.

Every line you add must run on the recorded inputs, or the gate refuses the change as not-run: it cannot check code no input reaches. So do not add a fast path with fallback branches (an early return, a "not handled, fall back" exit) that only rare inputs would take; make the existing code path itself cheaper.

Reply with exactly one of these, and nothing else:

A change:
SUMMARY: <one line describing the change>
<<<<<<< SEARCH <path/to/file>
<exact lines copied from the current file, enough to be unique>
=======
<replacement lines>
>>>>>>> REPLACE

(You may use several SEARCH/REPLACE blocks, in one or more allowed files. Each SEARCH text must match the current file exactly once, including indentation.)

Or, to see another allowed file in full from the next turn on (it stays shown, beside the files the profile points to):
OPEN: <path/to/file>

Or, when you have no more ideas:
DONE`

/**
 * @param {object} p
 * @param {object} p.task task.json
 * @param {{ speedup: number | null, landed: { summary: string }[] }} p.status
 * @param {{ fn: string, selfPct: number }[] | null} p.profile
 * @param {{ file: string, bytes: number }[]} p.files allowed files in current main
 * @param {{ file: string, text: string }[]} p.shown files shown in full, in this order
 * @param {object[]} p.attempts all attempts so far (the last 10 are shown)
 * @param {number} p.minutesLeft
 */
export function buildMessages({ task, status, profile, files, shown, attempts, minutesLeft }) {
  const lines = []
  lines.push(`# Task: ${task.library.name} ${task.library.version} (${task.language})`, task.description, '')
  lines.push(`Allowed files: everything under ${task.allowed.join(', ')}. Time left: about ${Math.max(0, Math.round(minutesLeft))} minutes.`, '')
  lines.push('## Progress')
  lines.push(status.speedup ? `Current main is ${status.speedup.toFixed(3)}× as fast as the original (gate timing).` : 'Nothing has landed yet; current main is the original.')
  if (status.landed.length) lines.push('Landed so far:', ...status.landed.map((l, i) => `${i + 1}. ${l.summary}`))
  lines.push('', '## Profile of current main (self time, top functions)')
  lines.push(...(profile?.length ? profile.map((r) => `${String(r.selfPct).padStart(5)}%  ${r.fn}`) : ['(no profile)']))
  lines.push('', '## Allowed files (bytes)')
  lines.push(...files.map((f) => `${f.file} ${f.bytes}`))
  // The files share FILE_CHARS, in order: a file past what is left is cut.
  let left = FILE_CHARS
  for (const f of shown) {
    if (left <= 0) { lines.push('', `## ${f.file}: not shown (the files above fill the space); OPEN it to see it first`); continue }
    const text = f.text.length > left ? f.text.slice(0, left) + `\n… (cut at ${left} of ${f.text.length} characters)` : f.text
    left -= text.length
    lines.push('', `## ${f.file} (current main)`, '```', text, '```')
  }
  const recent = attempts.slice(-10)
  if (recent.length) {
    lines.push('', `## Your last ${recent.length} attempts`)
    for (const a of recent) lines.push(`- ${a.summary ? `"${a.summary}": ` : ''}${a.verdict}${a.detail ? ` (${a.detail.replace(/\s+/g, ' ').slice(0, 600)})` : ''}`)
  }
  return [{ role: 'system', content: SYSTEM }, { role: 'user', content: lines.join('\n') }]
}
