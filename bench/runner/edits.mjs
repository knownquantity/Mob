// Reads a model's reply and applies its edits to the allowed files only.
// A reply is exactly one of:
//   SUMMARY: <one line> plus SEARCH/REPLACE blocks   one focused change
//   OPEN: <file>                                      show that file from next turn on
//   DONE                                              no more ideas; ends the task
import fs from 'node:fs'
import path from 'node:path'

const BLOCK = /<<<<<<< SEARCH[ \t]+(\S+)[ \t]*\n([\s\S]*?)\n?=======\n([\s\S]*?)\n?>>>>>>> REPLACE/g

/** @returns {{ kind: 'empty' | 'change' | 'open' | 'done' | 'malformed', summary?: string, edits?: object[], file?: string }} */
export function parseReply(text) {
  if (!text || !text.trim()) return { kind: 'empty' }
  const edits = [...text.matchAll(BLOCK)].map((m) => ({ file: m[1].replace(/^\.?\//, ''), search: m[2], replace: m[3] }))
  if (edits.length) return { kind: 'change', summary: (text.match(/^SUMMARY:\s*(.+)$/m)?.[1] ?? '').trim().slice(0, 300), edits }
  const open = text.match(/^\s*OPEN:\s*(\S+)\s*$/m)
  if (open) return { kind: 'open', file: open[1].replace(/^\.?\//, '') }
  if (/^\s*DONE\s*$/m.test(text)) return { kind: 'done' }
  return { kind: 'malformed' }
}

/** True when `file` (relative to the repo) is inside one of task.json's `allowed` rules. */
export const isAllowed = (file, allowed) => !file.split('/').includes('..') && allowed.some((rule) => (rule.endsWith('/') ? file.startsWith(rule) : file === rule))

/**
 * Applies the edits to the files in `dir`. Each SEARCH text must match its
 * file exactly once. Nothing is written unless every edit applies.
 * @returns {{ ok: true, files: string[] } | { ok: false, reason: 'not-allowed-file' | 'edit-did-not-apply', detail: string }}
 */
export function applyEdits(dir, edits, allowed) {
  const texts = new Map()
  for (const edit of edits) {
    if (!isAllowed(edit.file, allowed)) return { ok: false, reason: 'not-allowed-file', detail: `${edit.file} is not an allowed file (allowed: ${allowed.join(', ')})` }
    const file = path.join(dir, edit.file)
    if (!texts.has(edit.file) && !fs.existsSync(file)) return { ok: false, reason: 'edit-did-not-apply', detail: `${edit.file} does not exist` }
    const text = texts.get(edit.file) ?? fs.readFileSync(file, 'utf8')
    const count = edit.search ? text.split(edit.search).length - 1 : 0
    if (count !== 1) return { ok: false, reason: 'edit-did-not-apply', detail: `a SEARCH block for ${edit.file} matches ${count} places (it must match exactly 1): ${JSON.stringify(edit.search.slice(0, 160))}` }
    texts.set(edit.file, text.replace(edit.search, () => edit.replace))
  }
  if ([...texts].every(([file, text]) => text === fs.readFileSync(path.join(dir, file), 'utf8'))) return { ok: false, reason: 'edit-did-not-apply', detail: 'the edits change nothing' }
  for (const [file, text] of texts) fs.writeFileSync(path.join(dir, file), text)
  return { ok: true, files: [...texts.keys()] }
}
