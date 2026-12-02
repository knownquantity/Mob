// A tiny text toolkit: the project the Mob-on-Mob scenarios put behind a gate.
export function slugify(text, sep = '-') {
  if (typeof text !== 'string') throw new TypeError('slugify needs a string')
  const words = text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/)
  return words.filter((w) => w !== '').join(sep)
}

export function wordCount(text) {
  const counts = {}
  for (const w of text.toLowerCase().split(/\W+/)) if (w) counts[w] = (counts[w] ?? 0) + 1
  return counts
}

export function clamp(n, lo, hi) {
  if (lo > hi) throw new RangeError('lo must not be above hi')
  return n < lo ? lo : n > hi ? hi : n
}

// No recorded input calls this one.
export function legacyFormat(x) {
  return `<${x}>`
}
