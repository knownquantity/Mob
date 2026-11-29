// Mob's contract for this example: top_words must return exactly what it
// returns today, for every recorded input, and get faster.
const SYLLABLES = ['ka', 'mo', 'bu', 'ré', 'SH', 'ü', 'tion', '数', '据', 'x', '7', 'la', 'pe', 'n']

// A small deterministic random source, so the recorded inputs never change.
function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

export default {
  language: 'python',
  entry: 'wordfreq.py',
  function: 'top_words',
  goal: 'faster',
  inputs() {
    const r = rng(7)
    const out = [['', 3], ['   ', 1], ['One one ONE two', 5], ['a-b_c d', 0], ['Ünïcödé ünïcödé', 2]]
    for (let i = 0; i < 300; i++) {
      const len = Math.floor(r() * (i % 10 === 0 ? 3000 : 200))
      const word = () => Array.from({ length: 1 + Math.floor(r() * 3) }, () => SYLLABLES[Math.floor(r() * SYLLABLES.length)]).join('')
      const words = Array.from({ length: len }, word)
      const seps = [' ', '  ', ', ', '\n', '!? ', '—']
      out.push([words.map((w, k) => w + seps[k % seps.length]).join(''), 1 + Math.floor(r() * 12)])
    }
    return out
  }
  // Each input is [text, n]; a list is passed to top_words as its arguments.
}
