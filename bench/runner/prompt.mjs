// The fixed prompt (plan section 7). Every turn is a fresh prompt built from
// the same parts, so long runs do not favour bigger context windows:
// the task's goal and rules, the current speed and changes landed, a profile
// of current main, the allowed files with sizes, up to 3 files (the ones the
// model opened, then the hottest; one size cap for all), and the last 10
// attempts with the gate's verdicts. A file that does not fit in what is left
// of the cap is shown as its hot and opened functions plus an outline: on
// html5lib, files over the cap were cut at the start, away from the hot code,
// and the model spent most of its calls re-opening them.

const FILE_CHARS = 60000
const EXCERPT_LINES = 300
const OUTLINE_CHARS = 8000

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

Or, to see another allowed file from the next turn on (it stays shown, beside the files the profile points to):
OPEN: <path/to/file>
A file too big to show in full is shown as an outline (its functions with line numbers) and the functions the profile or you point to. To see one function or block of such a file, give the line it starts on:
OPEN: <path/to/file>:<line>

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
  // The files share FILE_CHARS, in order. A file that fits is shown in full;
  // one that does not is shown as its functions at f.lines (the opened ones,
  // then the profile's) and an outline; whatever is past what is left is cut.
  let left = FILE_CHARS
  const cut = (text) => (text.length > left ? text.slice(0, Math.max(0, left)) + `\n… (cut at ${Math.max(0, left)} of ${text.length} characters)` : text)
  for (const f of shown) {
    if (left <= 0) { lines.push('', `## ${f.file}: not shown (the files above fill the space); OPEN it to see it first`); continue }
    if (f.text.length <= left) {
      left -= f.text.length
      lines.push('', `## ${f.file} (current main)`, '```', f.text, '```')
      continue
    }
    const fileLines = f.text.split('\n')
    lines.push('', `## ${f.file} (current main, ${f.text.length} characters: too big to show in full; an outline, then the functions the profile or you point to; OPEN: ${f.file}:<line> shows another)`)
    const toc = outline(fileLines)
    const shownToc = cut(toc.length > OUTLINE_CHARS ? toc.slice(0, OUTLINE_CHARS) + '\n…' : toc)
    left -= shownToc.length
    lines.push('### outline (line: definition)', '```', shownToc || '(no functions or classes found)', '```')
    for (const start of [...new Set(f.lines ?? [])].filter((n) => n >= 1 && n <= fileLines.length)) {
      if (left <= 0) break
      const block = excerpt(fileLines, start)
      const text = cut(block.join('\n'))
      left -= text.length
      lines.push(`### lines ${start}–${start + block.length - 1}`, '```', text, '```')
    }
  }
  const recent = attempts.slice(-10)
  if (recent.length) {
    lines.push('', `## Your last ${recent.length} attempts`)
    for (const a of recent) lines.push(`- ${a.summary ? `"${a.summary}": ` : ''}${a.verdict}${a.detail ? ` (${a.detail.replace(/\s+/g, ' ').slice(0, 600)})` : ''}`)
  }
  return [{ role: 'system', content: SYSTEM }, { role: 'user', content: lines.join('\n') }]
}

// The function or block that starts at line `start` (1-based), by
// indentation, which works for Python and for formatted JavaScript: its
// decorators and header, then every line indented deeper, then the line that
// closes it at the same indentation (`}`, `})` and the like). A header that
// runs over several lines (`def f(\n    a,\n):`) carries on past its `):`.
// At most EXCERPT_LINES lines.
export function excerpt(fileLines, start) {
  const indent = (l) => l.length - l.trimStart().length
  const base = indent(fileLines[start - 1])
  let i = start - 1
  while (i < fileLines.length - 1 && fileLines[i].trimStart().startsWith('@') && indent(fileLines[i + 1]) === base) i += 1
  i += 1
  for (; i < fileLines.length && i - start + 1 < EXCERPT_LINES; i++) {
    const l = fileLines[i]
    if (!l.trim() || indent(l) > base) continue
    if (/^[)\]}]/.test(l.trimStart())) {
      if (/[:{]\s*$/.test(l)) continue
      i += 1
    }
    break
  }
  const block = fileLines.slice(start - 1, Math.min(i, start - 1 + EXCERPT_LINES))
  while (block.length > 1 && !block[block.length - 1].trim()) block.pop()
  return block
}

// Function and class definitions with their line numbers (Python, and the
// common JavaScript forms), indented as in the file.
const DEFINITION = /^\s*(?:(?:async\s+)?def\s+\w|class\s+\w|(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b|(?:static\s+|async\s+|get\s+|set\s+)*(?!(?:if|for|while|switch|catch|return|function)\b)[\w$]+\s*\([^)]*\)\s*\{\s*$|(?:const|let|var)\s+[\w$]+\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[\w$]+\s*=>)|[\w$.]+\s*=\s*(?:async\s+)?function\b)/
export function outline(fileLines) {
  return fileLines.map((l, i) => (DEFINITION.test(l) ? `${i + 1}: ${l.trimEnd().slice(0, 160)}` : null)).filter(Boolean).join('\n')
}
